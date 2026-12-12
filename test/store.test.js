'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('SQLite store persists conversation updates across processes', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hidestina-store-'));
  const databasePath = path.join(directory, 'test.db');
  const cwd = path.join(__dirname, '..');

  const createScript = `
    const store = require('./src/store');
    const conversation = store.createConversation({ title: 'SQLite test', model: 'test-model' });
    store.addMessage(conversation.id, { role: 'user', content: 'persist me' });
    store.addMessage(conversation.id, { role: 'assistant', content: 'saved', runId: 'run-1' });
    console.log(conversation.id);
  `;
  const readScript = `
    const store = require('./src/store');
    const conversation = store.getConversation(process.argv[1]);
    if (!conversation || conversation.messages[0]?.content !== 'persist me') process.exit(1);
    if (conversation.messages[1]?.runId !== 'run-1') process.exit(2);
    console.log(conversation.title);
  `;

  try {
    const id = execFileSync(process.execPath, ['-e', createScript], {
      cwd,
      env: { ...process.env, HIDESTINA_DB_PATH: databasePath },
      encoding: 'utf8',
    }).trim();
    const title = execFileSync(process.execPath, ['-e', readScript, id], {
      cwd,
      env: { ...process.env, HIDESTINA_DB_PATH: databasePath },
      encoding: 'utf8',
    }).trim();
    assert.equal(title, 'persist me');
    assert.equal(fs.existsSync(databasePath), true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
