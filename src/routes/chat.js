'use strict';

const { Router } = require('express');
const store = require('../store');
const harnessService = require('../services/harnessService');
const logger = require('../logger');

const router = Router();
const MAX_FILE_LENGTH = 1024 * 1024;
const MAX_ACTIVE_SKILL_CONTENT_LENGTH = 64_000;

function streamRun(runId, res, afterSequence = 0) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  let ended = false;
  const send = (event) => {
    if (ended || res.destroyed || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(event)}\n\n`);
    if (['done', 'error', 'cancelled', 'interrupted'].includes(event.type)) {
      ended = true;
      res.end();
    }
  };

  const unsubscribe = harnessService.subscribe(runId, afterSequence, send);
  res.on('close', () => {
    ended = true;
    unsubscribe();
  });
}

router.post('/:conversationId', (req, res) => {
  const { conversationId } = req.params;
  const conversation = store.getConversation(conversationId);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found' });

  const request = req.body || {};
  const model = request.model || conversation.model || '';
  const providerId = request.providerId || conversation.providerId || undefined;
  if ((!request.message && (!request.files || request.files.length === 0)) || !model) {
    return res.status(400).json({ error: 'message (or files) and model are required' });
  }

  const files = [];
  const rejectedFiles = [];
  if (Array.isArray(request.files)) {
    for (const file of request.files) {
      if (!file || typeof file.name !== 'string' || typeof file.content !== 'string') continue;
      if (file.content.length > MAX_FILE_LENGTH) {
        rejectedFiles.push(file.name);
        continue;
      }
      files.push({ name: file.name.slice(0, 255), content: file.content });
    }
  }
  if (rejectedFiles.length > 0) {
    logger.warn('CHAT', `Files rejected (size limit): ${rejectedFiles.join(', ')}`);
  }

  const updates = {};
  if (model !== conversation.model) updates.model = model;
  if (providerId && providerId !== conversation.providerId) updates.providerId = providerId;
  if (request.enabledMcpServers !== undefined) updates.enabledMcpServers = request.enabledMcpServers;
  if (request.enabledSkills !== undefined) updates.enabledSkills = request.enabledSkills;
  if (Object.keys(updates).length > 0) store.updateConversation(conversationId, updates);

  const enabledSkills = request.enabledSkills !== undefined
    ? request.enabledSkills
    : conversation.enabledSkills;
  const selectedSkillIds = Array.isArray(enabledSkills) ? new Set(enabledSkills) : null;
  const activeSkills = store.listSkills().filter((skill) => (
    skill.enabled &&
    skill.content &&
    (selectedSkillIds === null || selectedSkillIds.has(skill.id))
  ));
  const activeSkillContentLength = activeSkills.reduce((total, skill) => total + skill.content.length, 0);
  if (activeSkillContentLength > MAX_ACTIVE_SKILL_CONTENT_LENGTH) {
    return res.status(400).json({
      error: `Selected skills use too much context (${activeSkillContentLength} characters; max ${MAX_ACTIVE_SKILL_CONTENT_LENGTH}).`,
    });
  }

  const run = harnessService.startRun({
    message: request.message || '',
    files,
    providerId,
    model,
    useTools: request.useTools !== false,
    enabledMcpServers: request.enabledMcpServers,
    enabledSkills,
    options: request.options || {},
  }, conversation, files);
  streamRun(run.id, res);
});

router.get('/runs/:runId', (req, res) => {
  const afterSequence = Number.parseInt(req.query.after || '0', 10) || 0;
  const run = store.getRun(req.params.runId);
  if (!run) return res.status(404).json({ error: 'Run not found' });
  streamRun(run.id, res, afterSequence);
});

module.exports = router;
