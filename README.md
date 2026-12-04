# Recall — the coding agent that remembers every bug your team already fixed

Built for **HackerEarth ContextCon: Remember Everything** (YugabyteDB / Meko).
Solo build by Muhammad Hateem Hussain.

> Every dev team re-debugs the same bugs. The fix already exists — in a closed
> chat, a departed teammate's head, a forgotten thread. Recall stores every
> diagnosis, fix and decision in a **Meko datapack** shared by the whole team,
> so no agent ever starts from zero again.

## The demo in 60 seconds

1. Paste a CORS error → Recall searches Meko first and **recalls the fix**
   from a past incident (who fixed it, when, in which repo) — no LLM call.
2. Paste a brand-new error → no memory hit, so Recall diagnoses it (LLM, or
   the built-in offline demo diagnoser) and you **mark it resolved**.
3. Start a **brand-new session**, paste the same error → Recall remembers it.
   The fix survived the session because memory lives in Meko, not in the chat.
4. **Promote** the fix → it moves from private memory into the datapack's
   collective memory, so every teammate's agent retrieves it next time.

The dashboard shows live numbers: recall hit rate, tokens saved by Meko
(reported by the context engine itself per search), LLM tokens spent, and
promotions.

## How Meko is used (Meko is the only store — there is no other database)

| Meko MCP tool | Where Recall uses it |
|---|---|
| `context_search` | Every diagnosis: memory + knowledge base + past conversations in one call, with Meko-reported `token_savings` |
| `memory_add` / `memory_search` / `memory_get_all` | Resolved fixes, decisions and preferences |
| `memory_promote` | Private fix → shared collective memory (the headline workflow) |
| `conversation_create` / `conversation_add_message` / `conversation_list` | Full exchanges saved; Meko extracts facts from them |
| `knowledgebase_upload_document` / `knowledgebase_search` | Team runbooks & coding standards, hybrid-searched |
| `track_token_usage` | Real LLM token spend attributed (where the deployment supports it) |
| `selflearning_status` / `selflearning_verify` | Weak-search to-dos + before/after replay (Meko Cloud) |
| `datapack_list` / `datapack_describe` | Datapack health and counts |

The app is a real MCP client (`@modelcontextprotocol/sdk`, Streamable HTTP),
not a wrapper around a local JSON file. Swap the datapack and you swap the
team's entire memory.

## Run locally

**Prerequisites:** Node.js 20+, and Meko running locally *or* a Meko Cloud account.

```bash
# 1. Install Meko locally (open source, Apache 2.0) and start it
curl -fsSL https://mekodata.ai/install.sh | sh
meko start            # web UI http://127.0.0.1:7777, MCP at /mcp
meko token            # copy the token

# 2. Configure Recall
cp .env.example .env
# set MEKO_TOKEN to the token from `meko token`

# 3. Install, seed the demo datapack, run
npm install
npm run seed         # creates datapack `recall-debug`: 8 incidents, 2 preferences, 3 KB docs
npm start            # http://localhost:3000
```

Open http://localhost:3000, click a sample error (CORS, Prisma P1001, JWT,
Supabase RLS, hydration), and watch it recall. Then try the "something new"
sample, resolve it, open a new session, and watch Recall remember.

**No LLM key?** Recall runs in demo mode: a deterministic diagnoser grounded
in the seeded incident patterns. The memory loop is identical. To use a real
model, set `OPENAI_API_KEY` in `.env` (any OpenAI-compatible endpoint works
via `OPENAI_BASE_URL` / `OPENAI_MODEL`), or paste a key in Settings — it is
stored in your browser only, never on disk.

## Tests

```bash
npm test   # 9 diagnoser unit tests + 3 live Meko integration tests (skipped without MEKO_TOKEN)
```

## Deploy

See [DEPLOY.md](DEPLOY.md) — Vercel + Meko Cloud free tier, exact steps.

## Project structure

```
server/
  index.js    Express API — thin layer over Meko MCP tools
  meko.js     Meko MCP client (connect, tools, uploads, self-learning)
  llm.js      OpenAI-compatible diagnosis + offline demo diagnoser
  seed.js     Seeds the `recall-debug` datapack
  stats.js    Anonymous usage counters for the dashboard (JSON file)
public/       Single-page app: Diagnose / Shared memory / Dashboard / Settings
seed-data/    8 incidents + 2 preferences + 3 knowledge-base docs
tests/        Unit + live-Meko integration tests
```

## Notes for judges

- **30% Use of Meko:** without the datapack there is no product. Every
  diagnosis starts with `context_search`; promotion to collective memory is
  the demo's climax; token savings are Meko's own numbers.
- **Token efficiency:** a recalled diagnosis costs ~0 LLM tokens. The
  dashboard shows Meko-reported savings per search and cumulative totals.
- **Auditability:** every recalled fix cites its source memory (id, score,
  date, author); every exchange is saved as a Meko conversation with a trace.
- **Self-learning:** on Meko Cloud the Dashboard shows weak searches and
  lets you replay them after adding the missing fact. The local binary does
  not register the self-learning tools — the UI says so instead of faking it.

## License

MIT. Original work for ContextCon 2027. No copyrighted assets.
