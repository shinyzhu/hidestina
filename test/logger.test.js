'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const logger = require('../src/logger');

test('logger redacts nested credentials and long values', () => {
  const value = logger.redact({
    apiKey: 'secret',
    Authorization: 'Bearer token',
    nested: { password: 'password', content: 'ok' },
    long: 'x'.repeat(1200),
  });

  assert.equal(value.apiKey, '[REDACTED]');
  assert.equal(value.Authorization, '[REDACTED]');
  assert.equal(value.nested.password, '[REDACTED]');
  assert.equal(value.nested.content, 'ok');
  assert.match(value.long, /200 chars omitted/);
});

test('request context survives asynchronous work', async () => {
  const originalPersist = logger.persist;
  let entry;
  logger.persist = (value) => {
    entry = value;
  };

  try {
    await logger.withContext({ requestId: 'request-1', runId: 'run-1' }, async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      logger.info('TEST', 'trace.checked');
    });

    test('request context always includes an id', () => {
      const context = logger.createRequestContext({ method: 'GET', requestId: undefined });
      assert.match(context.requestId, /^[0-9a-f-]{36}$/);
      assert.equal(context.method, 'GET');
    });
    assert.equal(entry.requestId, 'request-1');
    assert.equal(entry.runId, 'run-1');
  } finally {
    logger.persist = originalPersist;
  }
});
