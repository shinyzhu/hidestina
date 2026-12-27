# HiDestina

A modern, beautiful Express chat application for conversing with **custom LLMs**, using **custom MCP tools**, and applying reusable **skills** (system prompt instructions).

## Features

- 💬 **Multi-conversation history** — create, browse, and delete chat histories
- 🤖 **Custom LLM providers** — connect any OpenAI-compatible API (OpenAI, Ollama, DeepSeek, LM Studio, etc.)
- 🔧 **MCP tools** — add Model Context Protocol servers to give the LLM tools (web search, file access, databases…)
- 🧠 **Skills** — define reusable system prompt instructions and selectively enable them per conversation
- ⚡ **Streaming responses** — real-time token streaming with an agentic tool-call loop
- 📎 **Text file attachments** — attach up to 10 files per message, 1 MB per file
- 🛡️ **Harness runtime** — persisted run events, resumable streams, tool approval, timeout and explicit cancellation
- 🌙 **Dark / light mode** — toggle with one click
- 📱 **Responsive** — works on desktop and mobile

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Copy and edit environment variables (optional)
cp .env.example .env

# 3. Start the server
npm start
```

Then open **http://localhost:3000** in your browser.

## Configuration

### LLM Providers

Click **🤖 LLMs** in the sidebar → **＋** to add a provider.

| Field | Example |
|---|---|
| Name | OpenAI |
| Base URL | `https://api.openai.com/v1` |
| API Key | `sk-…` |

**Works with**: OpenAI, Azure OpenAI, Anthropic (via proxy), Ollama (`http://localhost:11434/v1`), LM Studio, DeepSeek, Groq, Together AI, and any OpenAI-compatible endpoint.

### MCP Tools

Click **🔧 MCP** in the sidebar → **＋** to add an MCP server.

| Field | Example |
|---|---|
| Name | File System |
| Server URL | `http://localhost:3001/mcp` |

MCP servers must expose a Streamable HTTP or SSE endpoint.
Click the **⟳** icon next to a server to discover its tools.

### Skills

Click **🧠 Skills** in the sidebar → **＋** to create a skill.

| Field | Description |
|---|---|
| Name | Short label shown in the UI |
| Description | Optional summary of what the skill does |
| Content | Full system prompt instructions loaded only when the model selects the skill |

Enabled skills contribute only their name and description to the system context. The model uses the built-in `load_skill` tool to retrieve full instructions when a skill is relevant. You can toggle individual skills on/off globally or select a specific subset per conversation using the skills dropdown next to the chat input.

## Architecture

```
HiDestina/
├── src/
│   ├── server.js              # Express entry point
│   ├── store.js               # SQLite-backed transactional store
│   ├── routes/
│   │   ├── chat.js            # Streaming chat + agentic tool loop
│   │   ├── runs.js            # Run inspection, approval, and cancellation
│   │   ├── conversations.js   # Conversation CRUD
│   │   ├── llm.js             # LLM provider CRUD
│   │   ├── mcp.js             # MCP server CRUD + tool refresh
│   │   └── skills.js          # Skills CRUD
│   └── services/
│       ├── contextService.js  # Conversation and Skill context builder
│       ├── harnessService.js  # Run lifecycle, event store, and tool policy orchestration
│       ├── llmService.js      # OpenAI-compatible streaming
│       ├── policyService.js   # Tool risk classification
│       └── mcpService.js      # MCP client (Streamable HTTP / SSE)
├── public/
│   └── index.html             # Single-page chat UI
└── data/
    ├── hidestina.db           # SQLite database (auto-created)
    └── store.json             # Legacy data, imported once when present
```

## Development

```bash
npm run dev   # auto-restarts on file changes (uses node --watch)
```

See [LOGGING.md](./LOGGING.md) for structured log, trace, and run diagnostic
configuration.

Completed assistant replies include a **View run** control that opens the Run
Inspector. It provides a compact status overview, ordered event timeline, level
filtering, and copyable raw JSON. Active runs can also be inspected while they
are streaming.

Application data is stored in `data/hidestina.db`. On first startup, an
existing `data/store.json` is imported transactionally and left in place as a
recovery backup. Set `HIDESTINA_DB_PATH` to use a different database location.

## Harness API

Each chat request creates a persisted run. Stream events include `run_started`,
`delta`, `tool_call`, `approval_required`, `tool_result`, `done`, `error`, and
`cancelled`.

Useful endpoints:

```text
GET  /api/runs
GET  /api/runs/:id
POST /api/runs/:id/cancel
POST /api/runs/:id/approvals/:toolCallId
GET  /api/chat/runs/:runId?after=SEQUENCE
```

The final endpoint replays persisted events after the supplied sequence and
continues subscribing while the run is active. Disconnecting the SSE client
does not stop a run; call the cancellation endpoint for an intentional stop.
Tool names classified as write operations require an explicit approval.
