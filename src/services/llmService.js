'use strict';

const OpenAI = require('openai');
const { randomUUID } = require('crypto');
const store = require('../store');
const logger = require('../logger');

/**
 * Build an OpenAI client for the given provider id.
 * Falls back to env vars when no provider is configured.
 */
function buildClient(providerId) {
  let baseURL, apiKey;

  if (providerId) {
    const provider = store.getLLMProvider(providerId);
    if (!provider) throw new Error(`LLM provider "${providerId}" not found`);
    baseURL = provider.baseURL || undefined;
    apiKey = provider.apiKey || 'not-set';
  } else {
    // Fall back to environment variables
    baseURL = process.env.OPENAI_BASE_URL || undefined;
    apiKey = process.env.OPENAI_API_KEY || 'not-set';
  }

  return new OpenAI({ apiKey, baseURL });
}

/**
 * Stream a chat completion.
 * @param {Object} opts
 * @param {string} opts.providerId
 * @param {string} opts.model
 * @param {Array}  opts.messages
 * @param {Array}  [opts.tools]
 * @param {Object} [opts.options]   extra params (temperature, max_tokens, …)
 * @param {AbortSignal} [opts.signal] abort signal for the upstream request
 * @param {function} opts.onChunk  called for each text delta (string)
 * @param {function} opts.onDone   called with final message object
 */
async function streamCompletion({ providerId, model, messages, tools, options = {}, signal, onChunk, onDone }) {
  const client = buildClient(providerId);

  const params = {
    model,
    messages,
    stream: true,
    ...options,
  };

  if (tools && tools.length > 0) {
    params.tools = tools;
    params.tool_choice = 'auto';
    logger.tools(tools.map((t) => t.function?.name || 'unknown'));
  }

  const startedAt = Date.now();
  logger.info('LLM', 'stream.started', {
    providerId: providerId || 'environment',
    model,
    messageCount: messages.length,
    toolCount: tools?.length || 0,
  });

  try {
    const stream = await client.chat.completions.create(params, { signal });

    let fullContent = '';
    let toolCallsMap = {};  // index -> {id, type, function: {name, arguments}}
    let chunkCount = 0;

    for await (const chunk of stream) {
      chunkCount++;
      const delta = chunk.choices[0]?.delta;
      if (!delta) continue;

      // Text delta
      if (delta.content) {
        fullContent += delta.content;
        onChunk && onChunk(delta.content);
      }

      // Tool call deltas
      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index;
          if (!toolCallsMap[idx]) {
            toolCallsMap[idx] = { id: tc.id || '', type: tc.type || 'function', function: { name: '', arguments: '' } };
          }
          if (tc.id) toolCallsMap[idx].id = tc.id;
          if (tc.function?.name) toolCallsMap[idx].function.name += tc.function.name;
          if (tc.function?.arguments) toolCallsMap[idx].function.arguments += tc.function.arguments;
        }
      }
    }

    const seenToolCallIds = new Set();
    const toolCalls = Object.values(toolCallsMap).map((toolCall) => {
      let id = typeof toolCall.id === 'string' ? toolCall.id : '';
      if (!id || seenToolCallIds.has(id)) id = `call_${randomUUID().replaceAll('-', '')}`;
      seenToolCallIds.add(id);
      return { ...toolCall, id };
    });
    logger.info('LLM', 'stream.completed', {
      providerId: providerId || 'environment',
      model,
      durationMs: Date.now() - startedAt,
      chunkCount,
      outputChars: fullContent.length,
      toolCallCount: toolCalls.length,
    });

    onDone && onDone({
      role: 'assistant',
      content: fullContent,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
    });
  } catch (err) {
    logger.error('LLM', 'stream.failed', err, {
      providerId: providerId || 'environment',
      model,
      durationMs: Date.now() - startedAt,
      cancelled: Boolean(signal?.aborted),
    });
    throw err;
  }
}

/**
 * Non-streaming completion (used for tool result follow-ups internally).
 */
async function complete({ providerId, model, messages, tools, options = {} }) {
  const client = buildClient(providerId);
  const params = { model, messages, ...options };
  if (tools && tools.length > 0) {
    params.tools = tools;
    params.tool_choice = 'auto';
    logger.tools(tools.map((t) => t.function?.name || 'unknown'));
  }

  logger.debug('LLM', 'completion.started', { model, messageCount: messages.length });

  const resp = await client.chat.completions.create(params);
  const message = resp.choices[0].message;
  if (message && (message.content === null || message.content === undefined)) {
    message.content = '';
  }
  return message;
}

/**
 * List available models from the provider.
 * @param {string} [providerId]  provider id, or falsy to use env defaults
 * @returns {Promise<Array<{id: string, owned_by?: string}>>}
 */
async function listModels(providerId) {
  const client = buildClient(providerId);
  const list = await client.models.list();
  const models = [];
  for await (const model of list) {
    models.push({ id: model.id, owned_by: model.owned_by });
  }
  models.sort((a, b) => a.id.localeCompare(b.id));
  return models;
}

module.exports = { streamCompletion, complete, buildClient, listModels };
