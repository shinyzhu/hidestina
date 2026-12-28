'use strict';

const { randomUUID } = require('crypto');
const store = require('../store');

function repairToolCallSequence(messages) {
  const repaired = [];
  let pending = new Map();

  const addMissingResults = () => {
    for (const [toolCallId, name] of pending) {
      repaired.push({
        role: 'tool',
        tool_call_id: toolCallId,
        name,
        content: JSON.stringify({ error: 'The previous run stopped before this tool call completed.' }),
      });
    }
    pending = new Map();
  };

  for (const message of messages) {
    if (message.role === 'tool') {
      const toolCallId = message.tool_call_id;
      if (!toolCallId || !pending.has(toolCallId)) continue;
      pending.delete(toolCallId);
      repaired.push(message);
      continue;
    }

    if (pending.size > 0) addMissingResults();
    if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
      const seenIds = new Set();
      message.tool_calls = message.tool_calls.map((toolCall) => {
        let id = typeof toolCall.id === 'string' ? toolCall.id : '';
        if (!id || seenIds.has(id)) id = `call_recovered_${randomUUID().replaceAll('-', '')}`;
        seenIds.add(id);
        return { ...toolCall, id };
      });
    }
    repaired.push(message);
    if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
      pending = new Map(message.tool_calls.map((toolCall) => [
        toolCall.id,
        toolCall.function?.name || 'unknown_tool',
      ]).filter(([id]) => Boolean(id)));
    }
  }

  if (pending.size > 0) addMissingResults();
  return repaired;
}

function buildMessages(conversation, files = [], skills) {
  const messages = conversation.messages.map((message) => {
    const result = {
      role: message.role,
      content: typeof message.content === 'string' ? message.content : '',
    };
    if (message.toolCalls) result.tool_calls = message.toolCalls;
    if (message.toolCallId) result.tool_call_id = message.toolCallId;
    if (message.name) result.name = message.name;
    return result;
  });

  if (files.length > 0 && messages.length > 0) {
    const lastMessage = messages[messages.length - 1];
    const fileBlocks = files
      .map((file) => `[File: ${file.name}]\n\`\`\`\n${file.content}\n\`\`\``)
      .join('\n\n');
    lastMessage.content = fileBlocks + (lastMessage.content ? `\n\n${lastMessage.content}` : '');
  }

  const validMessages = repairToolCallSequence(messages);

  if (skills.length > 0) {
    const skillCatalog = skills
      .map((skill) => `- ${skill.name} (id: ${skill.id})${skill.description ? `: ${skill.description}` : ''}`)
      .join('\n');
    validMessages.unshift({
      role: 'system',
      content: `The following skills are available. Their descriptions are provided below. Use the load_skill tool when a skill is relevant to the user's task, then follow the returned instructions:\n\n${skillCatalog}`,
    });
  }

  return validMessages;
}

function resolveActiveSkills(selection) {
  const selectedIds = Array.isArray(selection) ? new Set(selection) : null;
  return store.listSkills().filter((skill) => (
    skill.enabled &&
    skill.content &&
    (selectedIds === null || selectedIds.has(skill.id))
  ));
}

function buildSkillLoadTool(skills) {
  if (!Array.isArray(skills) || skills.length === 0) return null;
  return {
    type: 'function',
    function: {
      name: 'load_skill',
      description: 'Load the full instructions for an enabled, relevant skill. Call this only when the skill may help with the current task.',
      parameters: {
        type: 'object',
        properties: {
          skill_id: {
            type: 'string',
            enum: skills.map((skill) => skill.id),
            description: 'The id of the skill to load.',
          },
        },
        required: ['skill_id'],
        additionalProperties: false,
      },
    },
  };
}

function loadSkillContent(argumentsJson, skills) {
  let args = {};
  try {
    args = JSON.parse(argumentsJson || '{}');
  } catch {
    return { error: 'Invalid load_skill arguments.' };
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return { error: 'Invalid load_skill arguments.' };
  }

  const skillId = typeof args.skill_id === 'string'
    ? args.skill_id
    : typeof args.skillId === 'string'
      ? args.skillId
      : '';
  const skill = skills.find((candidate) => candidate.id === skillId);
  if (!skill) return { error: 'Skill not found or not enabled for this conversation.' };

  return {
    skillId: skill.id,
    name: skill.name,
    description: skill.description || '',
    content: skill.content,
  };
}

module.exports = {
  buildMessages,
  resolveActiveSkills,
  buildSkillLoadTool,
  loadSkillContent,
};
