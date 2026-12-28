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

module.exports = router;
