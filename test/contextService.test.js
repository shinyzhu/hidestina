'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const store = require('../src/store');
const { buildMessages, resolveActiveSkills } = require('../src/services/contextService');

test('context builder injects files into the latest message', () => {
  const messages = buildMessages(
    { messages: [{ role: 'user', content: 'review it' }] },
    [{ name: 'index.js', content: 'console.log("ok");' }],
    []
  );

  assert.equal(messages.length, 1);
  assert.match(messages[0].content, /\[File: index\.js\]/);
  assert.match(messages[0].content, /console\.log/);
  assert.match(messages[0].content, /review it/);
});

test('skill selection only returns explicitly enabled skills', () => {
  const originalListSkills = store.listSkills;
  store.listSkills = () => [
    { id: 'selected', content: 'selected instructions', enabled: true },
    { id: 'other', content: 'other instructions', enabled: true },
    { id: 'disabled', content: 'disabled instructions', enabled: false },
  ];

  try {
    assert.deepEqual(resolveActiveSkills(['selected']).map((skill) => skill.id), ['selected']);
    assert.deepEqual(resolveActiveSkills([]), []);
  } finally {
    store.listSkills = originalListSkills;
  }
});
