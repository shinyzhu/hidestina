# Logging

HiDestina emits structured operational logs and stores them in the SQLite
`logs` table.

## Context

Each API request receives an `x-request-id` header. Harness work propagates:

- `requestId`
- `conversationId`
- `runId`

Run-linked logs are available from:

```text
GET /api/runs/:id/logs?limit=500
```

## Formats

Development defaults to readable colored output. Production defaults to
newline-delimited JSON. Override with:

```bash
LOG_LEVEL=debug
LOG_FORMAT=json
```

Supported levels are `debug`, `info`, `warn`, and `error`.

## Runtime events

The Harness records run, model, tool, policy, approval, cancellation, and
stream-checkpoint stages. Tool arguments are debug-only and redacted; tool
results log only their type and size.

Log values with names containing `apiKey`, `authorization`, `token`, `secret`,
`password`, `cookie`, or `credential` are replaced with `[REDACTED]`. Long
strings are truncated before console output or SQLite persistence.
