'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('SQLite persists and filters run logs', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hidestina-logs-'));
  const databasePath = path.join(directory, 'test.db');
  const script = `
    const store = require('./src/store');
    store.appendLog({
      timestamp: new Date().toISOString(),
      level: 'info',
      component: 'HARNESS',
      event: 'run.started',
      requestId: 'request-1',
      conversationId: 'conversation-1',
      runId: 'run-1',
    });
    store.appendLog({
      timestamp: new Date().toISOString(),
      level: 'info',
      component: 'HARNESS',
      event: 'run.started',
      runId: 'run-2',
    });
    const logs = store.listRunLogs('run-1');
    if (logs.length !== 1 || logs[0].requestId !== 'request-1') process.exit(1);
  `;

  try {
    execFileSync(process.execPath, ['-e', script], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, HIDESTINA_DB_PATH: databasePath },
    });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
