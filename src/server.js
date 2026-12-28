'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const logger = require('./logger');
const { version } = require('../package.json');

const conversationsRouter = require('./routes/conversations');
const chatRouter = require('./routes/chat');
const llmRouter = require('./routes/llm');
const mcpRouter = require('./routes/mcp');
const skillsRouter = require('./routes/skills');
const runsRouter = require('./routes/runs');
const harnessService = require('./services/harnessService');
const store = require('./store');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';
logger.persist = (entry) => {
  try {
    store.appendLog(entry);
  } catch (err) {
    process.stderr.write(`[LOGGER] failed to persist log: ${err.message}\n`);
  }
};

// ── Rate limiting ─────────────────────────────────────────────────────────────

// General API limiter — 300 requests per minute per IP
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

// Stricter limiter for chat completions (calls external LLM APIs)
const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Chat rate limit exceeded, please slow down.' },
});

// Static file limiter
const staticLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
});

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(express.json({ limit: '12mb' }));
app.use((req, res, next) => {
  const context = logger.createRequestContext({
    requestId: req.get('x-request-id') || undefined,
    method: req.method,
    path: req.originalUrl.split('?')[0],
  });
  const startedAt = process.hrtime.bigint();
  res.setHeader('x-request-id', context.requestId);
  logger.withContext(context, () => {
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      logger.withContext(context, () => logger.info('HTTP', 'request.completed', {
        status: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
      }));
    });
    next();
  });
});
app.use(express.static(path.join(__dirname, '..', 'public')));

// ── API Routes ────────────────────────────────────────────────────────────────
app.use('/api/conversations', apiLimiter, conversationsRouter);
app.use('/api/chat', chatLimiter, chatRouter);
app.use('/api/llm', apiLimiter, llmRouter);
app.use('/api/mcp', apiLimiter, mcpRouter);
app.use('/api/skills', apiLimiter, skillsRouter);
app.use('/api/runs', apiLimiter, runsRouter);
harnessService.recoverInterruptedRuns();

// ── Health check ──────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', version });
});

// ── SPA fallback ──────────────────────────────────────────────────────────────
app.get('/{*path}', staticLimiter, (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// ── Start ─────────────────────────────────────────────────────────────────────
app.listen(PORT, HOST, () => {
  logger.info('SERVER', 'server.started', { url: `http://${HOST}:${PORT}`, version });
});

module.exports = app;
