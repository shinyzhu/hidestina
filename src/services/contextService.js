'use strict';

const store = require('../store');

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

  if (skills.length > 0) {
    const skillContent = skills
      .map((skill) => `## ${skill.name}\n\n${skill.content}`)
      .join('\n\n---\n\n');
    messages.unshift({
      role: 'system',
      content: `The following are skill instructions:\n\n${skillContent}`,
    });
  }

  return messages;
}

function resolveActiveSkills(selection) {
  const selectedIds = Array.isArray(selection) ? new Set(selection) : null;
  return store.listSkills().filter((skill) => (
    skill.enabled &&
    skill.content &&
    (selectedIds === null || selectedIds.has(skill.id))
  ));
}

module.exports = { buildMessages, resolveActiveSkills };
