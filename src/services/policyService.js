'use strict';

const APPROVAL_PATTERNS = [
  /(?:^|[_-])(create|delete|destroy|disable|enable|remove|send|write|update|modify|execute|book|buy|order|pay|purchase|submit)(?:$|[_-])/i,
  /^(post|put|patch|delete)(?:_|-)/i,
];

function evaluateToolCall(toolName) {
  const normalized = String(toolName || '').toLowerCase();
  const requiresApproval = APPROVAL_PATTERNS.some((pattern) => pattern.test(normalized));

  return {
    risk: requiresApproval ? 'write' : 'read',
    requiresApproval,
  };
}

module.exports = { evaluateToolCall };
