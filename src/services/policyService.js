'use strict';

const APPROVAL_PATTERNS = [
  /(?:^|[_-])(create|delete|destroy|disable|enable|remove|send|write|update|modify|execute|book|buy|order|pay|purchase|submit)(?:$|[_-])/i,
  /^(post|put|patch|delete)(?:_|-)/i,
];

function evaluateToolCall(toolName) {
  const normalized = String(toolName || '').toLowerCase();
  const matchedPattern = APPROVAL_PATTERNS.find((pattern) => pattern.test(normalized));
  const requiresApproval = Boolean(matchedPattern);

  return {
    risk: requiresApproval ? 'write' : 'read',
    requiresApproval,
    reason: requiresApproval
      ? 'matched write-operation policy'
      : 'no write-operation pattern matched',
  };
}

module.exports = { evaluateToolCall };
