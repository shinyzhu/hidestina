'use strict';

const { EventEmitter } = require('events');
const { createHash } = require('crypto');
const store = require('../store');
const llmService = require('./llmService');
const mcpService = require('./mcpService');
const {
  buildMessages,
  resolveActiveSkills,
  buildSkillLoadTool,
  loadSkillContent,
} = require('./contextService');
const { evaluateToolCall } = require('./policyService');
const logger = require('../logger');

const MAX_ROUNDS = 10;
const MAX_TOOL_TIMEOUT_MS = 60 * 1000;
const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;
const activeRuns = new Map();
const pendingApprovals = new Map();
const runEvents = new EventEmitter();
runEvents.setMaxListeners(1000);

function emitRunEvent(runId, event, { persist = true } = {}) {
  const storedEvent = persist ? store.appendRunEvent(runId, event) : {
    ...event,
    sequence: store.getRun(runId)?.nextEventSequence || 0,
    createdAt: new Date().toISOString(),
  };
  runEvents.emit(runId, storedEvent);
  logger.debug('HARNESS', 'run.event', { runId, eventType: event.type, sequence: storedEvent?.sequence });
  return storedEvent;
}

function subscribe(runId, afterSequence, listener) {
  const run = store.getRun(runId);
  if (!run) throw new Error(`Run "${runId}" not found`);

  const replay = run.events.filter((event) => event.sequence > afterSequence);
  for (const event of replay) listener(event);

  const onEvent = (event) => {
    if (event.sequence > afterSequence) listener(event);
  };
  if (activeRuns.has(runId)) runEvents.on(runId, onEvent);

  return () => runEvents.off(runId, onEvent);
}

function createLinkedAbortController(parentSignal) {
  const controller = new AbortController();
  if (parentSignal) {
    const abort = () => controller.abort(parentSignal.reason);
    if (parentSignal.aborted) abort();
    else parentSignal.addEventListener('abort', abort, { once: true });
  }
  return controller;
}

function withTimeout(parentSignal, timeoutMs) {
  const controller = createLinkedAbortController(parentSignal);
  const timeout = setTimeout(() => {
    controller.abort(new Error(`Tool call timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  if (controller.signal.aborted) clearTimeout(timeout);
  else controller.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true });
  return controller;
}

async function waitForApproval(runId, toolCall) {
  const approval = evaluateToolCall(toolCall.function.name);
  logger.info('POLICY', 'tool.policy.evaluated', {
    runId,
    toolCallId: toolCall.id,
    toolName: toolCall.function.name,
    risk: approval.risk,
    requiresApproval: approval.requiresApproval,
    reason: approval.reason,
  });
  if (!approval.requiresApproval) return true;

  const approvalStartedAt = Date.now();
  store.updateRun(runId, { status: 'waiting_approval' });
  emitRunEvent(runId, {
    type: 'approval_required',
    toolCall: {
      id: toolCall.id,
      name: toolCall.function.name,
      arguments: toolCall.function.arguments,
      risk: approval.risk,
    },
  });

  const decision = await new Promise((resolve) => {
    const timeout = setTimeout(() => {
      pendingApprovals.delete(toolCall.id);
      resolve(false);
    }, APPROVAL_TIMEOUT_MS);
    pendingApprovals.set(toolCall.id, { runId, resolve, timeout });
  });

  if (store.getRun(runId)?.status === 'waiting_approval') {
    store.updateRun(runId, { status: 'running' });
  }
  emitRunEvent(runId, {
    type: 'approval_resolved',
    toolCallId: toolCall.id,
    approved: decision,
  });
  logger.info('POLICY', 'tool.approval.resolved', {
    runId,
    toolCallId: toolCall.id,
    approved: decision,
    durationMs: Date.now() - approvalStartedAt,
  });
  return decision;
}

function resolveApproval(runId, toolCallId, approved) {
  const pending = pendingApprovals.get(toolCallId);
  if (!pending || pending.runId !== runId) return null;
  clearTimeout(pending.timeout);
  pendingApprovals.delete(toolCallId);
  pending.resolve(Boolean(approved));
  return store.getRun(pending.runId);
}

async function executeRun(runId, request, conversation, files) {
  const active = activeRuns.get(runId);
  if (!active) return;

  const {
    providerId,
    model,
    useTools,
    enabledMcpServers,
    options = {},
  } = request;
  const signal = active.controller.signal;
  let completed = false;
  const runStartedAt = active.startedAt;

  try {
    const effectiveSelection = Array.isArray(enabledMcpServers)
      ? enabledMcpServers
      : conversation.enabledMcpServers;
    const activeSkills = resolveActiveSkills(request.enabledSkills ?? conversation.enabledSkills);
    const messages = buildMessages(conversation, files, activeSkills);
    logger.info('HARNESS', 'context.built', {
      runId,
      messageCount: messages.length,
      skillCount: activeSkills.length,
      fileCount: files.length,
    });

    let openaiTools = [];
    let toolToServer = {};
    if (useTools) {
      try {
        ({ openaiTools, toolToServer } = await mcpService.getAllEnabledTools(
          Array.isArray(effectiveSelection) ? effectiveSelection : undefined,
          { signal }
        ));
      } catch (err) {
        if (signal.aborted) throw err;
        emitRunEvent(runId, { type: 'warning', message: `Tools unavailable: ${err.message}` });
      }
    }
    const skillLoadTool = buildSkillLoadTool(activeSkills);
    if (skillLoadTool) openaiTools.push(skillLoadTool);

    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (signal.aborted) break;
      let assistantMessage = null;
      const roundStartedAt = Date.now();
      let checkpointChars = 0;
      let streamedChunks = 0;
      let lastCheckpointAt = Date.now();
      logger.info('HARNESS', 'llm.round.started', {
        runId,
        round: round + 1,
        toolCount: openaiTools.length,
      });

      await llmService.streamCompletion({
        providerId,
        model,
        messages,
        tools: round === MAX_ROUNDS - 1 ? [] : openaiTools,
        options,
        signal,
        onChunk: (content) => {
          checkpointChars += content.length;
          streamedChunks++;
          emitRunEvent(runId, { type: 'delta', content }, { persist: false });
          if (Date.now() - lastCheckpointAt >= 500 || checkpointChars >= 2000) {
            emitRunEvent(runId, {
              type: 'stream_checkpoint',
              round: round + 1,
              outputChars: checkpointChars,
              chunkCount: streamedChunks,
            });
            lastCheckpointAt = Date.now();
            checkpointChars = 0;
          }
        },
        onDone: (message) => {
          assistantMessage = message;
        },
      });

      if (!assistantMessage || signal.aborted) break;
      const assistantContent = typeof assistantMessage.content === 'string'
        ? assistantMessage.content
        : '';
      const toolCalls = assistantMessage.toolCalls || [];
      emitRunEvent(runId, {
        type: 'assistant_output',
        content: assistantContent,
        toolCalls,
      });
      logger.info('HARNESS', 'llm.round.completed', {
        runId,
        round: round + 1,
        durationMs: Date.now() - roundStartedAt,
        outputChars: assistantContent.length,
        toolCallCount: toolCalls.length,
      });

      if (toolCalls.length === 0) {
        const finalContent = assistantContent.trim()
          ? assistantContent
          : 'The model returned an empty response. Please try again or rephrase your request.';
        store.addMessage(conversation.id, { role: 'assistant', content: finalContent, runId });
        store.updateRun(runId, { status: 'completed', completedAt: new Date().toISOString() });
        emitRunEvent(runId, { type: 'done', message: { role: 'assistant', content: finalContent } });
        completed = true;
        break;
      }

      const persistedToolCalls = toolCalls.map((toolCall) => ({
        id: toolCall.id,
        type: 'function',
        function: {
          name: toolCall.function.name,
          arguments: toolCall.function.arguments,
        },
      }));
      store.addMessage(conversation.id, {
        role: 'assistant',
        content: assistantContent,
        toolCalls: persistedToolCalls,
        runId,
      });
      messages.push({
        role: 'assistant',
        content: assistantContent,
        tool_calls: persistedToolCalls,
      });

      for (const toolCall of toolCalls) {
        if (signal.aborted) break;
        emitRunEvent(runId, {
          type: 'tool_call',
          toolCall: {
            id: toolCall.id,
            name: toolCall.function.name,
            arguments: toolCall.function.arguments,
          },
        });

        let result;
        const isSkillLoad = toolCall.function.name === 'load_skill';
        const approved = isSkillLoad ? true : await waitForApproval(runId, toolCall);
        if (!approved) {
          result = { error: 'Tool call was not approved.' };
        } else if (isSkillLoad) {
          result = loadSkillContent(toolCall.function.arguments, activeSkills);
        } else {
          const toolStartedAt = Date.now();
          const toolController = withTimeout(signal, MAX_TOOL_TIMEOUT_MS);
          logger.info('HARNESS', 'tool.started', {
            runId,
            toolCallId: toolCall.id,
            toolName: toolCall.function.name,
          });
          try {
            result = await mcpService.executeToolCall(
              toolCall.function.name,
              toolCall.function.arguments,
              toolToServer,
              { signal: toolController.signal }
            );
          } finally {
            logger.info('HARNESS', 'tool.finished', {
              runId,
              toolCallId: toolCall.id,
              toolName: toolCall.function.name,
              durationMs: Date.now() - toolStartedAt,
            });
          }
        }

        emitRunEvent(runId, { type: 'tool_result', toolCallId: toolCall.id, result });
        const resultContent = typeof result === 'string' ? result : JSON.stringify(result);
        store.addMessage(conversation.id, {
          role: 'tool',
          content: resultContent,
          toolCallId: toolCall.id,
          name: toolCall.function.name,
        });
        messages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          name: toolCall.function.name,
          content: resultContent,
        });
      }

      emitRunEvent(runId, { type: 'round_end' });
    }

    if (!completed && !signal.aborted) {
      const notice = 'The assistant reached the maximum number of tool-call rounds without producing a final answer.';
      store.addMessage(conversation.id, { role: 'assistant', content: notice, runId });
      store.updateRun(runId, { status: 'completed', completedAt: new Date().toISOString() });
      emitRunEvent(runId, { type: 'delta', content: notice });
      emitRunEvent(runId, { type: 'done', message: { role: 'assistant', content: notice } });
    }
  } catch (err) {
    if (signal.aborted) {
      const run = store.getRun(runId);
      logger.info('HARNESS', 'run.cancelled', {
        runId,
        reason: signal.reason?.message || 'client cancellation',
      });
      if (run?.status !== 'cancelled') {
        store.updateRun(runId, { status: 'cancelled', completedAt: new Date().toISOString() });
        emitRunEvent(runId, { type: 'cancelled' });
      }
    } else {
      logger.error('HARNESS', 'run.failed', err, { runId, stage: 'execution' });
      store.updateRun(runId, { status: 'failed', error: err.message, completedAt: new Date().toISOString() });
      emitRunEvent(runId, { type: 'error', error: err.message });
    }
  } finally {
    logger.info('HARNESS', 'run.settled', {
      runId,
      status: store.getRun(runId)?.status,
      durationMs: Date.now() - runStartedAt,
    });
    activeRuns.delete(runId);
  }
}

function startRun(request, conversation, files) {
  const activeSkills = resolveActiveSkills(request.enabledSkills ?? conversation.enabledSkills);
  const appliedSkills = activeSkills.map((skill) => ({
    id: skill.id,
    name: skill.name,
    contentHash: createHash('sha256').update(skill.content).digest('hex').slice(0, 12),
  }));
  const userMessage = store.addMessage(conversation.id, {
    role: 'user',
    content: request.message || '',
    files: files.length > 0 ? files.map(({ name }) => ({ name })) : undefined,
    appliedSkills,
  });
  const persistedConversation = store.getConversation(conversation.id) || conversation;

  const run = store.createRun({
    conversationId: conversation.id,
    providerId: request.providerId,
    model: request.model,
    enabledMcpServers: request.enabledMcpServers,
    enabledSkills: request.enabledSkills,
    requestId: logger.getContext().requestId,
  });
  emitRunEvent(run.id, {
    type: 'run_started',
    runId: run.id,
    conversationId: conversation.id,
    userMessageId: userMessage?.id,
  });
  activeRuns.set(run.id, { controller: new AbortController(), startedAt: Date.now() });
  logger.info('HARNESS', 'run.started', {
    runId: run.id,
    conversationId: conversation.id,
    model: request.model,
    useTools: request.useTools,
  });
  setImmediate(() => logger.withContext({ runId: run.id, conversationId: conversation.id }, () => (
    executeRun(run.id, request, persistedConversation, files)
  )));
  return run;
}

function cancelRun(runId) {
  const run = store.getRun(runId);
  if (!run) return null;
  const active = activeRuns.get(runId);
  if (active) active.controller.abort();
  if (!['completed', 'failed', 'cancelled'].includes(run.status)) {
    store.updateRun(runId, { status: 'cancelled', completedAt: new Date().toISOString() });
    emitRunEvent(runId, { type: 'cancelled' });
  }
  for (const [toolCallId, pending] of pendingApprovals) {
    if (pending.runId === runId) {
      clearTimeout(pending.timeout);
      pendingApprovals.delete(toolCallId);
      pending.resolve(false);
    }
  }
  return store.getRun(runId);
}

function recoverInterruptedRuns() {
  for (const run of store.listRuns()) {
    if (!['running', 'waiting_approval'].includes(run.status)) continue;
    store.updateRun(run.id, {
      status: 'interrupted',
      error: 'Run interrupted by server restart.',
      completedAt: new Date().toISOString(),
    });
    store.appendRunEvent(run.id, {
      type: 'interrupted',
      error: 'Run interrupted by server restart.',
    });
  }
}

module.exports = {
  startRun,
  subscribe,
  cancelRun,
  resolveApproval,
  recoverInterruptedRuns,
};
