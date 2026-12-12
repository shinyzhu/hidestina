'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateToolCall } = require('../src/services/policyService');

test('read tools execute without approval', () => {
  assert.deepEqual(evaluateToolCall('mcp_maps_search_places'), {
    risk: 'read',
    requiresApproval: false,
    reason: 'no write-operation pattern matched',
  });
});

test('write-like tool names require approval', () => {
  for (const toolName of [
    'mcp_files_create_file',
    'mcp_orders_delete_order',
    'mcp_mail_send_message',
  ]) {
    assert.equal(evaluateToolCall(toolName).requiresApproval, true, toolName);
    assert.equal(evaluateToolCall(toolName).risk, 'write', toolName);
  }
});
