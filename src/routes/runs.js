'use strict';

const { Router } = require('express');
const store = require('../store');
const harnessService = require('../services/harnessService');

const router = Router();

router.get('/', (req, res) => {
  const runs = store.listRuns().map(({ events, nextEventSequence, ...run }) => ({
    ...run,
    eventCount: events.length,
  }));
  res.json(runs);
});

router.get('/:id', (req, res) => {
  const run = store.getRun(req.params.id);
  if (!run) return res.status(404).json({ error: 'Run not found' });
  res.json(run);
});

router.get('/:id/logs', (req, res) => {
  if (!store.getRun(req.params.id)) return res.status(404).json({ error: 'Run not found' });
  res.json(store.listRunLogs(req.params.id, req.query.limit));
});

router.post('/:id/cancel', (req, res) => {
  const run = harnessService.cancelRun(req.params.id);
  if (!run) return res.status(404).json({ error: 'Run not found' });
  res.json(run);
});

router.post('/:id/approvals/:toolCallId', (req, res) => {
  const { approved } = req.body || {};
  if (typeof approved !== 'boolean') {
    return res.status(400).json({ error: 'approved must be a boolean' });
  }
  const run = store.getRun(req.params.id);
  if (!run) return res.status(404).json({ error: 'Run not found' });
  if (run.status !== 'waiting_approval') {
    return res.status(409).json({ error: 'Run is not waiting for approval' });
  }
  const resolvedRun = harnessService.resolveApproval(run.id, req.params.toolCallId, approved);
  if (!resolvedRun) {
    return res.status(404).json({ error: 'Pending approval not found' });
  }
  res.json({ approved });
});

module.exports = router;
