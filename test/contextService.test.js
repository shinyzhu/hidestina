'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const store = require('../src/store');
const {
  buildMessages,
  resolveActiveSkills,
  buildSkillLoadTool,
  loadSkillContent,
} = require('../src/services/contextService');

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

test('skill context contains descriptions and not full instructions', () => {
  const messages = buildMessages(
    { messages: [{ role: 'user', content: 'help' }] },
    [],
    [{ id: 'skill-1', name: 'Review', description: 'Review code changes', content: 'SECRET FULL INSTRUCTIONS' }]
  );

  assert.match(messages[0].content, /Review/);
  assert.match(messages[0].content, /Review code changes/);
  assert.doesNotMatch(messages[0].content, /SECRET FULL INSTRUCTIONS/);

  const tool = buildSkillLoadTool([{ id: 'skill-1', name: 'Review' }]);
  assert.equal(tool.function.name, 'load_skill');
  assert.deepEqual(tool.function.parameters.properties.skill_id.enum, ['skill-1']);

  const loaded = loadSkillContent('{"skill_id":"skill-1"}', [
    { id: 'skill-1', name: 'Review', description: 'Review code changes', content: 'SECRET FULL INSTRUCTIONS' },
  ]);
  assert.equal(loaded.content, 'SECRET FULL INSTRUCTIONS');
});
