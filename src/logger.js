'use strict';

const { AsyncLocalStorage } = require('async_hooks');
const { randomUUID } = require('crypto');

const contextStorage = new AsyncLocalStorage();
const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };
const ENV = process.env.NODE_ENV || 'development';
const CURRENT_LEVEL = LEVELS[process.env.LOG_LEVEL || (ENV === 'production' ? 'info' : 'debug')] || LEVELS.info;
const LOG_FORMAT = process.env.LOG_FORMAT || (ENV === 'production' ? 'json' : 'pretty');
const MAX_STRING_LENGTH = 1000;
const REDACTED = '[REDACTED]';
const SENSITIVE_KEYS = /authorization|cookie|api[-_]?key|token|secret|password|passwd|credential/i;

function redact(value, key = '') {
  if (SENSITIVE_KEYS.test(key)) return REDACTED;
  if (typeof value === 'string') {
    return value.length > MAX_STRING_LENGTH
      ? `${value.slice(0, MAX_STRING_LENGTH)}…[${value.length - MAX_STRING_LENGTH} chars omitted]`
      : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redact(item));
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      code: value.code,
      message: redact(value.message),
      stack: ENV === 'production' ? undefined : redact(value.stack),
    };
  }
  if (value && typeof value === 'object') {
    const result = {};
    for (const [childKey, childValue] of Object.entries(value)) {
      result[childKey] = redact(childValue, childKey);
    }
    return result;
  }
  return value;
}

function summarize(error) {
  if (!error) return undefined;
  return redact(error instanceof Error ? error : new Error(String(error)));
}

function createEntry(level, component, event, fields = {}) {
  return {
    timestamp: new Date().toISOString(),
    level,
    component,
    event,
    ...contextStorage.getStore(),
    ...redact(fields),
  };
}

function write(entry) {
  if (LOG_FORMAT === 'json') {
    const line = JSON.stringify(entry);
    (entry.level === 'error' ? console.error : console.log)(line);
    return;
  }
  const colors = {
    debug: '\x1b[36m',
    info: '\x1b[32m',
    warn: '\x1b[33m',
    error: '\x1b[31m',
  };
  const reset = '\x1b[0m';
  const { timestamp, level, component, event, ...fields } = entry;
  const context = component ? `[${component}]` : '';
  const suffix = Object.keys(fields).length ? ` ${JSON.stringify(fields)}` : '';
  (level === 'error' ? console.error : console.log)(
    `${colors[level] || ''}${timestamp.slice(11, 23)} ${level.toUpperCase().padEnd(5)}${reset} ${context} ${event}${suffix}`
  );
}

function emit(level, component, event, fields) {
  if (CURRENT_LEVEL > LEVELS[level]) return;
  const entry = createEntry(level, component, event, fields);
  write(entry);
  logger.persist?.(entry);
}

function child(fields) {
  const context = { ...contextStorage.getStore(), ...redact(fields) };
  return {
    debug: (event, data) => logger.debug(context.component || 'APP', event, { ...context, ...data }),
    info: (event, data) => logger.info(context.component || 'APP', event, { ...context, ...data }),
    warn: (event, data) => logger.warn(context.component || 'APP', event, { ...context, ...data }),
    error: (event, error, data) => logger.error(context.component || 'APP', event, error, { ...context, ...data }),
  };
}

const logger = {
  persist: null,
  redact,
  summarize,
  createRequestContext(fields = {}) {
    return {
      ...redact(fields),
      requestId: fields.requestId || randomUUID(),
    };
  },
  withContext(context, callback) {
    return contextStorage.run({ ...contextStorage.getStore(), ...context }, callback);
  },
  getContext() {
    return { ...contextStorage.getStore() };
  },
  debug(component, event, fields = {}) {
    emit('debug', component, event, fields);
  },
  info(component, event, fields = {}) {
    emit('info', component, event, fields);
  },
  warn(component, event, fields = {}) {
    emit('warn', component, event, fields);
  },
  error(component, event, error, fields = {}) {
    const errorDetails = error instanceof Error
      ? summarize(error)
      : summarize(new Error(String(error || 'Unknown error')));
    emit('error', component, event, { ...fields, error: errorDetails });
  },
  tools(toolNames) {
    emit('info', 'LLM', 'tools.enabled', { toolNames });
  },
  toolCall(toolName, args) {
    emit('debug', 'MCP', 'tool.called', {
      toolName,
      arguments: typeof args === 'object' ? redact(args) : String(args || '').slice(0, 1000),
    });
  },
  toolResult(toolName, result, success = true) {
    emit('debug', 'MCP', 'tool.result', {
      toolName,
      success,
      resultType: typeof result,
      resultSize: JSON.stringify(result || '').length,
    });
  },
  api(method, path, statusOrMessage) {
    emit('info', 'HTTP', 'request.completed', { method, path, status: statusOrMessage });
  },
  child,
};

module.exports = logger;
