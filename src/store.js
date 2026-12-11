'use strict';

const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const DATA_DIR = path.join(__dirname, '..', 'data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadStore() {
  ensureDataDir();
  if (!fs.existsSync(STORE_FILE)) {
    return getDefaultStore();
  }
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    return JSON.parse(raw);
  } catch {
    return getDefaultStore();
  }
}

function getDefaultStore() {
  return {
    conversations: [],
    llmProviders: [],
    mcpServers: [],
    skills: [],
    runs: [],
  };
}

let store = loadStore();

function saveStore() {
  ensureDataDir();
  fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2), 'utf8');
}

// ── Conversations ─────────────────────────────────────────────────────────────

function listConversations() {
  return store.conversations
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
  return store.conversations.find((c) => c.id === id) || null;
}

function createConversation({ title = 'New Chat', model = '', providerId = '', enabledMcpServers = null, enabledSkills = null } = {}) {
  const now = new Date().toISOString();
  const conv = {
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
  };
  store.conversations.push(conv);
  saveStore();
  return conv;
}

function updateConversation(id, updates) {
  const conv = store.conversations.find((c) => c.id === id);
  if (!conv) return null;
  Object.assign(conv, updates, { updatedAt: new Date().toISOString() });
  saveStore();
  return conv;
}

function deleteConversation(id) {
  const idx = store.conversations.findIndex((c) => c.id === id);
  if (idx === -1) return false;
  store.conversations.splice(idx, 1);
  saveStore();
  return true;
}

function addMessage(conversationId, { role, content, toolCalls, toolCallId, name, files, appliedSkills }) {
  const conv = store.conversations.find((c) => c.id === conversationId);
  if (!conv) return null;
  const msg = {
    id: uuidv4(),
    role,
    content: content ?? null,
    createdAt: new Date().toISOString(),
  };
  if (toolCalls) msg.toolCalls = toolCalls;
  if (toolCallId) msg.toolCallId = toolCallId;
  if (name) msg.name = name;
  if (files && files.length > 0) msg.files = files;
  if (appliedSkills && appliedSkills.length > 0) msg.appliedSkills = appliedSkills;
  conv.messages.push(msg);
  conv.messageCount = conv.messages.length;
  conv.updatedAt = new Date().toISOString();
  // Auto-title from first user message
  if (conv.messages.filter((m) => m.role === 'user').length === 1 && role === 'user') {
    conv.title = (content || '').slice(0, 60) || 'New Chat';
  }
  saveStore();
  return msg;
}

// ── Runs and events ──────────────────────────────────────────────────────────

function listRuns() {
  if (!store.runs) store.runs = [];
  return [...store.runs].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function getRun(id) {
  if (!store.runs) store.runs = [];
  return store.runs.find((run) => run.id === id) || null;
}

function createRun({ conversationId, providerId, model, enabledMcpServers, enabledSkills }) {
  if (!store.runs) store.runs = [];
  const now = new Date().toISOString();
  const run = {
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
  };
  store.runs.push(run);
  saveStore();
  return run;
}

function updateRun(id, updates) {
  const run = getRun(id);
  if (!run) return null;
  Object.assign(run, updates, { updatedAt: new Date().toISOString() });
  saveStore();
  return run;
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
  saveStore();
  return storedEvent;
}

// ── LLM Providers ─────────────────────────────────────────────────────────────

function listLLMProviders() {
  return store.llmProviders;
}

function getLLMProvider(id) {
  return store.llmProviders.find((p) => p.id === id) || null;
}

function createLLMProvider({ name, baseURL, apiKey = '', model = '', description = '', contextLength = 0 }) {
  const provider = {
    id: uuidv4(),
    name,
    baseURL,
    apiKey,
    model,
    description,
    contextLength,
    createdAt: new Date().toISOString(),
  };
  store.llmProviders.push(provider);
  saveStore();
  return provider;
}

function updateLLMProvider(id, updates) {
  const provider = store.llmProviders.find((p) => p.id === id);
  if (!provider) return null;
  Object.assign(provider, updates);
  saveStore();
  return provider;
}

function deleteLLMProvider(id) {
  const idx = store.llmProviders.findIndex((p) => p.id === id);
  if (idx === -1) return false;
  store.llmProviders.splice(idx, 1);
  saveStore();
  return true;
}

// ── MCP Servers ───────────────────────────────────────────────────────────────

function listMCPServers() {
  return store.mcpServers;
}

function getMCPServer(id) {
  return store.mcpServers.find((s) => s.id === id) || null;
}

function createMCPServer({ name, url, description = '', enabled = true, authToken = '', headers = {}, skill = '' }) {
  const server = {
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
  };
  store.mcpServers.push(server);
  saveStore();
  return server;
}

function updateMCPServer(id, updates) {
  const server = store.mcpServers.find((s) => s.id === id);
  if (!server) return null;
  Object.assign(server, updates);
  saveStore();
  return server;
}

function deleteMCPServer(id) {
  const idx = store.mcpServers.findIndex((s) => s.id === id);
  if (idx === -1) return false;
  store.mcpServers.splice(idx, 1);
  saveStore();
  return true;
}

// ── Skills ────────────────────────────────────────────────────────────────────

function listSkills() {
  if (!store.skills) store.skills = [];
  return store.skills;
}

function getSkill(id) {
  if (!store.skills) store.skills = [];
  return store.skills.find((s) => s.id === id) || null;
}

function createSkill({ name, content = '', description = '', enabled = true }) {
  if (!store.skills) store.skills = [];
  const skill = {
    id: uuidv4(),
    name,
    content,
    description,
    enabled,
    createdAt: new Date().toISOString(),
  };
  store.skills.push(skill);
  saveStore();
  return skill;
}

function updateSkill(id, updates) {
  if (!store.skills) store.skills = [];
  const skill = store.skills.find((s) => s.id === id);
  if (!skill) return null;
  Object.assign(skill, updates);
  saveStore();
  return skill;
}

function deleteSkill(id) {
  if (!store.skills) store.skills = [];
  const idx = store.skills.findIndex((s) => s.id === id);
  if (idx === -1) return false;
  store.skills.splice(idx, 1);
  saveStore();
  return true;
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
