'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { v4: uuidv4 } = require('uuid');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DATABASE_FILE = process.env.HIDESTINA_DB_PATH
  ? path.resolve(process.env.HIDESTINA_DB_PATH)
  : path.join(DATA_DIR, 'hidestina.db');
const LEGACY_STORE_FILE = path.join(DATA_DIR, 'store.json');
const COLLECTIONS = ['conversations', 'llmProviders', 'mcpServers', 'skills', 'runs'];

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.dirname(DATABASE_FILE), { recursive: true });

const db = new DatabaseSync(DATABASE_FILE);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS entities (
    collection TEXT NOT NULL,
    id TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (collection, id)
  );

  CREATE INDEX IF NOT EXISTS entities_collection_idx ON entities(collection);

  CREATE TABLE IF NOT EXISTS metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

const statements = {
  getMeta: db.prepare('SELECT value FROM metadata WHERE key = ?'),
  setMeta: db.prepare('INSERT INTO metadata(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
  list: db.prepare('SELECT data FROM entities WHERE collection = ?'),
  get: db.prepare('SELECT data FROM entities WHERE collection = ? AND id = ?'),
  put: db.prepare('INSERT INTO entities(collection, id, data) VALUES (?, ?, ?) ON CONFLICT(collection, id) DO UPDATE SET data = excluded.data'),
  delete: db.prepare('DELETE FROM entities WHERE collection = ? AND id = ?'),
};

function parseEntity(row) {
  return row ? JSON.parse(row.data) : null;
}

function listEntities(collection) {
  return statements.list.all(collection).map(parseEntity);
}

function getEntity(collection, id) {
  return parseEntity(statements.get.get(collection, id));
}

function saveEntity(collection, entity) {
  statements.put.run(collection, entity.id, JSON.stringify(entity));
  return entity;
}

function deleteEntity(collection, id) {
  return statements.delete.run(collection, id).changes > 0;
}

function migrateLegacyStore() {
  if (statements.getMeta.get('legacy_json_migrated')) return;
  if (!fs.existsSync(LEGACY_STORE_FILE)) {
    statements.setMeta.run('legacy_json_migrated', new Date().toISOString());
    return;
  }

  let legacy;
  try {
    legacy = JSON.parse(fs.readFileSync(LEGACY_STORE_FILE, 'utf8'));
  } catch (err) {
    throw new Error(`Cannot migrate legacy store.json: ${err.message}`);
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const collection of COLLECTIONS) {
      for (const entity of Array.isArray(legacy[collection]) ? legacy[collection] : []) {
        if (entity && typeof entity.id === 'string') {
          saveEntity(collection, entity);
        }
      }
    }
    statements.setMeta.run('legacy_json_migrated', new Date().toISOString());
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

migrateLegacyStore();

// ── Conversations ─────────────────────────────────────────────────────────────

function listConversations() {
  return listEntities('conversations')
    .map(({ id, title, model, providerId, enabledMcpServers, enabledSkills, createdAt, updatedAt, messageCount }) => ({
      id,
      title,
      model,
      providerId,
      enabledMcpServers,
      enabledSkills,
      createdAt,
      updatedAt,
      messageCount,
    }))
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
}

function getConversation(id) {
  return getEntity('conversations', id);
}

function createConversation({ title = 'New Chat', model = '', providerId = '', enabledMcpServers = null, enabledSkills = null } = {}) {
  const now = new Date().toISOString();
  return saveEntity('conversations', {
    id: uuidv4(),
    title,
    model,
    providerId,
    enabledMcpServers,
    enabledSkills,
    messages: [],
    messageCount: 0,
    createdAt: now,
    updatedAt: now,
  });
}

function updateConversation(id, updates) {
  const conversation = getConversation(id);
  if (!conversation) return null;
  Object.assign(conversation, updates, { updatedAt: new Date().toISOString() });
  return saveEntity('conversations', conversation);
}

function deleteConversation(id) {
  return deleteEntity('conversations', id);
}

function addMessage(conversationId, { role, content, toolCalls, toolCallId, name, files, appliedSkills }) {
  const conversation = getConversation(conversationId);
  if (!conversation) return null;
  const message = {
    id: uuidv4(),
    role,
    content: content ?? null,
    createdAt: new Date().toISOString(),
  };
  if (toolCalls) message.toolCalls = toolCalls;
  if (toolCallId) message.toolCallId = toolCallId;
  if (name) message.name = name;
  if (files && files.length > 0) message.files = files;
  if (appliedSkills && appliedSkills.length > 0) message.appliedSkills = appliedSkills;
  conversation.messages.push(message);
  conversation.messageCount = conversation.messages.length;
  conversation.updatedAt = new Date().toISOString();
  if (conversation.messages.filter((item) => item.role === 'user').length === 1 && role === 'user') {
    conversation.title = (content || '').slice(0, 60) || 'New Chat';
  }
  saveEntity('conversations', conversation);
  return message;
}

// ── Runs and events ──────────────────────────────────────────────────────────

function listRuns() {
  return listEntities('runs')
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function getRun(id) {
  return getEntity('runs', id);
}

function createRun({ conversationId, providerId, model, enabledMcpServers, enabledSkills }) {
  const now = new Date().toISOString();
  return saveEntity('runs', {
    id: uuidv4(),
    conversationId,
    providerId: providerId || null,
    model,
    enabledMcpServers,
    enabledSkills,
    status: 'running',
    events: [],
    nextEventSequence: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function updateRun(id, updates) {
  const run = getRun(id);
  if (!run) return null;
  Object.assign(run, updates, { updatedAt: new Date().toISOString() });
  return saveEntity('runs', run);
}

function appendRunEvent(id, event) {
  const run = getRun(id);
  if (!run) return null;
  const storedEvent = {
    ...event,
    sequence: run.nextEventSequence++,
    createdAt: new Date().toISOString(),
  };
  run.events.push(storedEvent);
  run.updatedAt = storedEvent.createdAt;
  saveEntity('runs', run);
  return storedEvent;
}

// ── LLM Providers ─────────────────────────────────────────────────────────────

function listLLMProviders() {
  return listEntities('llmProviders');
}

function getLLMProvider(id) {
  return getEntity('llmProviders', id);
}

function createLLMProvider({ name, baseURL, apiKey = '', model = '', description = '', contextLength = 0 }) {
  return saveEntity('llmProviders', {
    id: uuidv4(),
    name,
    baseURL,
    apiKey,
    model,
    description,
    contextLength,
    createdAt: new Date().toISOString(),
  });
}

function updateLLMProvider(id, updates) {
  const provider = getLLMProvider(id);
  if (!provider) return null;
  Object.assign(provider, updates);
  return saveEntity('llmProviders', provider);
}

function deleteLLMProvider(id) {
  return deleteEntity('llmProviders', id);
}

// ── MCP Servers ─────────────────────────────────────────────────────────────────

function listMCPServers() {
  return listEntities('mcpServers');
}

function getMCPServer(id) {
  return getEntity('mcpServers', id);
}

function createMCPServer({ name, url, description = '', enabled = true, authToken = '', headers = {}, skill = '' }) {
  return saveEntity('mcpServers', {
    id: uuidv4(),
    name,
    url,
    description,
    enabled,
    authToken,
    headers,
    skill,
    tools: [],
    createdAt: new Date().toISOString(),
  });
}

function updateMCPServer(id, updates) {
  const server = getMCPServer(id);
  if (!server) return null;
  Object.assign(server, updates);
  return saveEntity('mcpServers', server);
}

function deleteMCPServer(id) {
  return deleteEntity('mcpServers', id);
}

// ── Skills ────────────────────────────────────────────────────────────────────

function listSkills() {
  return listEntities('skills');
}

function getSkill(id) {
  return getEntity('skills', id);
}

function createSkill({ name, content = '', description = '', enabled = true }) {
  return saveEntity('skills', {
    id: uuidv4(),
    name,
    content,
    description,
    enabled,
    createdAt: new Date().toISOString(),
  });
}

function updateSkill(id, updates) {
  const skill = getSkill(id);
  if (!skill) return null;
  Object.assign(skill, updates);
  return saveEntity('skills', skill);
}

function deleteSkill(id) {
  return deleteEntity('skills', id);
}

module.exports = {
  listConversations,
  getConversation,
  createConversation,
  updateConversation,
  deleteConversation,
  addMessage,
  listRuns,
  getRun,
  createRun,
  updateRun,
  appendRunEvent,
  listLLMProviders,
  getLLMProvider,
  createLLMProvider,
  updateLLMProvider,
  deleteLLMProvider,
  listMCPServers,
  getMCPServer,
  createMCPServer,
  updateMCPServer,
  deleteMCPServer,
  listSkills,
  getSkill,
  createSkill,
  updateSkill,
  deleteSkill,
};
