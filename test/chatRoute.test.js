'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const chatRouter = require('../src/routes/chat');
const store = require('../src/store');
const harnessService = require('../src/services/harnessService');

function getChatPostHandler() {
  const layer = chatRouter.stack.find((item) => item.route?.path === '/:conversationId' && item.route.methods?.post);
  return layer?.route?.stack?.[0]?.handle;
}

function createJsonResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('chat route rejects requests with more than MAX_FILES attachments', () => {
  const handler = getChatPostHandler();
  assert.equal(typeof handler, 'function');

  const originalGetConversation = store.getConversation;
  const originalStartRun = harnessService.startRun;
  const originalListSkills = store.listSkills;
  let started = false;
  store.getConversation = () => ({ id: 'conv-1', model: 'test-model' });
  store.listSkills = () => [];
  harnessService.startRun = () => {
    started = true;
    return { id: 'run-1' };
  };

  try {
    const req = {
      params: { conversationId: 'conv-1' },
      body: {
        files: Array.from({ length: 11 }, (_, i) => ({ name: `f-${i}.txt`, content: 'ok' })),
      },
    };
    const res = createJsonResponse();
    handler(req, res);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /up to 10 files/i);
    assert.equal(started, false);
  } finally {
    store.getConversation = originalGetConversation;
    harnessService.startRun = originalStartRun;
    store.listSkills = originalListSkills;
  }
});

test('chat route enforces file size by UTF-8 bytes', () => {
  const handler = getChatPostHandler();
  assert.equal(typeof handler, 'function');

  const originalGetConversation = store.getConversation;
  const originalStartRun = harnessService.startRun;
  const originalListSkills = store.listSkills;
  let started = false;
  store.getConversation = () => ({ id: 'conv-1', model: 'test-model' });
  store.listSkills = () => [];
  harnessService.startRun = () => {
    started = true;
    return { id: 'run-1' };
  };

  try {
    const oversizedUtf8 = '你'.repeat(400_000); // 400k chars, ~1.2MB in UTF-8
    const req = {
      params: { conversationId: 'conv-1' },
      body: {
        files: [{ name: 'large.txt', content: oversizedUtf8 }],
      },
    };
    const res = createJsonResponse();
    handler(req, res);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /exceeded the 1 MB size limit/i);
    assert.equal(started, false);
  } finally {
    store.getConversation = originalGetConversation;
    harnessService.startRun = originalStartRun;
    store.listSkills = originalListSkills;
  }
});
