# Architecture — Recall

## One sentence

Recall is a thin web layer over a Meko datapack. The datapack is the only
store: memories, knowledge, conversations and traces all live there. The app
itself stores no bug data — only anonymous usage counters for the dashboard.

## Diagram

```
Browser (public/index.html + app.js)
  |  Diagnose / Shared memory / Dashboard / Settings tabs
  v
Express API (server/index.js)          <-- thin, honest layer over Meko
  |  /api/diagnose, /api/resolve, /api/promote,
  |  /api/memories, /api/conversations, /api/stats, /api/seed
  v
Meko MCP client (server/meko.js)        <-- @modelcontextprotocol/sdk
  |  Streamable HTTP, Authorization: Bearer <MEKO_TOKEN>
  v
Meko MCP endpoint
  |  local:  http://127.0.0.1:7777/mcp   (open-source binary)
  |  cloud:  https://mcp.mekodata.ai/mcp (Meko Cloud, free tier)
  v
Datapack `recall-debug`                 <-- YugabyteDB underneath
  |  memories | knowledge base | conversations | traces
  v
LLM (only when memory has no answer)
   OpenAI-compatible chat completions (BYOK) or the offline demo diagnoser
```

## Request flow: diagnose

1. Frontend POSTs `{ error, code, repo }` to `/api/diagnose`.
2. The server ensures a Meko conversation exists (the session id *is* the
   Meko `conversation_id`) and resolves the datapack (`recall-debug`).
3. **`context_search`** — one call searches memory, knowledge base and past
   conversations in parallel. Meko returns separate buckets plus
   `token_savings` (its own accounting of tokens saved vs loading the store).
4. **Hit** (best memory score ≥ 0.45): the stored fix is parsed (Error /
   Root cause / Fix / Verified by) and returned as the diagnosis. No LLM
   call is made. Tokens saved and "LLM diagnosis avoided" are recorded.
5. **Miss**: the LLM diagnoses from scratch (BYOK key) or the deterministic
   demo diagnoser runs. Real token usage is recorded and, where the
   deployment supports it, attributed with `track_token_usage`.
6. The exchange is saved with `conversation_add_message`, so Meko extracts
   facts from it and the next session can recall it.

## Request flow: learn & share

- **Resolve** (`/api/resolve`): the user writes the root cause + the fix that
  worked. The server stores it with `memory_add` in the structured
  `BUG/FIX [tags] repo=... fixed-by=... fixed-on=...` format, which makes it
  searchable by error text, tag, repo and date.
- **Promote** (`/api/promote`): `memory_promote` moves the memory from
  private memory into the datapack's collective memory. Every teammate's
  agent then retrieves it. This is a one-way, deliberate action — the UI
  asks for it explicitly, never silently.

## How Meko is used (verified against local Meko 1.20261126.1)

| Tool | Use |
|---|---|
| `conversation_create` | One Meko conversation per web session; its id is passed on every later call (the local server requires `conversation_id` and returns `conversation_id_required` without it) |
| `context_search` | Every diagnosis; buckets `memory` / `knowledge_base` / `conversation` + `token_savings` |
| `memory_add` / `memory_search` / `memory_get_all` | Fixes, decisions, preferences; the Memory tab lists them |
| `memory_promote` | Private → collective memory |
| `conversation_add_message` / `conversation_list` | Exchange capture; Dashboard lists recent conversations |
| `knowledgebase_upload_document` / `knowledgebase_upload_file` / `knowledgebase_search` | Runbooks & standards; hybrid search with rerank scores |
| `datapack_list` / `datapack_describe` | Datapack resolution + counts |
| `track_token_usage` | Real LLM usage attribution — feature-detected; the local binary does not register it, so the server skips it instead of failing |
| `selflearning_status` / `selflearning_verify` | Same treatment: shown on Meko Cloud, honestly reported as unavailable locally |

Verified quirks (Dec 2026): the `scope` argument on MCP tools is retired —
never send it. `memory_add` stores text as written with no duplicate check.
`context_search` on the local build reports `token_savings` per source but no
`match_quality` band, so the app derives the band from the best score
(high ≥ 0.7, medium ≥ 0.45). Knowledge upload via presigned URL is an
S3-style multipart POST (`fields` + `file`), not a PUT; the local path
(`knowledgebase_upload_file`, absolute server-side path) is simpler and is
used when available.

## What lives where

| State | Location |
|---|---|
| Bug fixes, preferences, runbooks, conversations, traces | Meko datapack only |
| Dashboard counters (diagnoses, hits, tokens saved/spent, promotions) | `server/data/stats.json` (local JSON, resettable) |
| LLM key (optional, browser) | `localStorage` only — never sent to disk, never committed |
| Meko token / API keys | `.env` (gitignored) or Vercel env vars — never committed |

## Deployment

Local: `npm install && npm run seed && npm start` (Meko binary on :7777).
Vercel + Meko Cloud: see `DEPLOY.md`. `server/index.js` only calls
`app.listen()` when run directly; `api/index.js` re-exports the app for the
serverless function. Switching local ↔ cloud is two env vars
(`MEKO_MCP_URL`, `MEKO_TOKEN`) — no code change.

## Tests

`npm test` — 9 unit tests for the demo diagnoser + token estimator, and 3
live integration tests against Meko (memory round-trip, `context_search`
buckets + token savings). Integration tests skip gracefully without
`MEKO_TOKEN`, so the suite passes anywhere.
