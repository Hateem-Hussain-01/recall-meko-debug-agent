// Recall — Express server.
// API routes are a thin, honest layer over Meko's MCP tools. The app stores
// NO bug knowledge itself: every memory, conversation and document lives in
// the Meko datapack. The only local state is anonymous usage counters
// (server/data/stats.json) for the dashboard.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import express from "express";
import { MekoClient } from "./meko.js";
import { demoDiagnose, llmDiagnose, estimateTokens } from "./llm.js";
import { loadStats, bump } from "./stats.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

// --- tiny .env loader (no dependency) ---------------------------------------
const envFile = join(ROOT, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const PORT = Number(process.env.PORT || 3000);
const MEKO_MCP_URL = process.env.MEKO_MCP_URL || "http://127.0.0.1:7777/mcp";
const MEKO_TOKEN = process.env.MEKO_TOKEN || "";
const MEKO_DATAPACK_ID = process.env.MEKO_DATAPACK_ID || "";
const MEKO_DATAPACK_NAME = process.env.MEKO_DATAPACK_NAME || "recall-debug";
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_BASE_URL = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";

if (!MEKO_TOKEN) {
  console.error("MEKO_TOKEN is required. Local: run `meko token` and put it in .env (see .env.example). Cloud: Settings > API Keys at cloud.mekodata.ai.");
  process.exit(1);
}

const meko = new MekoClient({ mcpUrl: MEKO_MCP_URL, token: MEKO_TOKEN });
const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(join(ROOT, "public")));

// --- datapack resolution (cached after first connect) ------------------------
let datapackCache = null;
async function resolveDatapack(conversationId) {
  if (datapackCache) return datapackCache;
  const packs = await meko.listDatapacks(conversationId);
  let pack =
    packs.find((p) => p.datapack_id === MEKO_DATAPACK_ID) ||
    packs.find((p) => p.datapack_name === MEKO_DATAPACK_NAME) ||
    packs[0];
  datapackCache = pack ? { id: pack.datapack_id, name: pack.datapack_name } : { id: null, name: null };
  return datapackCache;
}

async function sessionConversation(sessionId) {
  // The frontend keeps a Meko conversation id as its session. If it sends a
  // stale/unknown one, Meko will fail and we create a fresh conversation.
  if (sessionId) return sessionId;
  return meko.createConversation({ title: "Recall session", sessionId: `web-${Date.now()}` });
}

// --- helpers -----------------------------------------------------------------
const HIT_SCORE = 0.45; // context_search memory score at/above this = recalled

function parseBugFix(text) {
  if (!text) return null;
  // Memories are stored as one space-joined line with labels
  // "Error: ... Root cause: ... Fix: ... Verified by: ...".
  // Slice between label positions instead of relying on newlines.
  const labels = ["Error", "Root cause", "Fix", "Verified by"];
  const pick = (label) => {
    // Label may be followed by ":" ("Fix: ...") or a space ("Verified by calling ...").
    let start = text.indexOf(`${label}:`);
    let matchedLen = label.length + 1;
    if (start === -1) {
      start = text.indexOf(`${label} `);
      matchedLen = label.length + 1;
    }
    if (start === -1) return "";
    const from = start + matchedLen;
    let end = text.length;
    for (const other of labels) {
      if (other === label) continue;
      const i = text.indexOf(other, from);
      if (i !== -1 && i < end) end = i;
    }
    return text.slice(from, end).trim().replace(/^:\s*/, "").replace(/\s+$/, "");
  };
  // Header is one line: "BUG/FIX [tag1] [tag2] repo=x fixed-by=y fixed-on=date."
  const header = (text.match(/^BUG\/FIX\s+([^\n.]*)/) || [])[1] || "";
  const tags = [...header.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]);
  const repo = (header.match(/repo=(\S+)/) || [])[1] || "";
  const errorShort = pick("Error").slice(0, 90);
  const fixRaw = pick("Fix");
  return {
    title:
      tags.length || repo
        ? `Recalled fix: ${tags.join(" · ")}${repo ? ` — ${repo}` : ""}`
        : "Recalled fix",
    error: errorShort,
    cause: pick("Root cause"),
    fixSteps: fixRaw ? fixRaw.split(/;\s*|,\s+or\s+|\n\s*[-•]\s*/).map((s) => s.trim()).filter(Boolean) : [],
    verifiedBy: pick("Verified by"),
    raw: text,
  };
}

function bestScore(items) {
  let best = 0;
  for (const it of items || []) {
    if (typeof it.score === "number") best = Math.max(best, it.score);
  }
  return best;
}

// --- API ---------------------------------------------------------------------
app.get("/api/health", async (req, res) => {
  try {
    await meko.connect();
    const conversationId = await meko.createConversation({ title: "Recall health check" });
    const pack = await resolveDatapack(conversationId);
    const desc = pack.id ? await meko.describeDatapack(conversationId, pack.id) : null;
    res.json({
      ok: true,
      mekoUrl: MEKO_MCP_URL,
      datapack: pack,
      counts: desc
        ? {
            memories: desc.memory_count ?? desc.data?.memory_count ?? null,
            knowledgeChunks: desc.knowledge_count ?? desc.data?.knowledge_count ?? null,
            collective: desc.collective_memory_count ?? desc.data?.collective_memory_count ?? null,
            learnings: desc.learnings_count ?? desc.data?.learnings_count ?? null,
          }
        : null,
      tools: [...meko.tools].sort(),
      llmConfigured: Boolean(OPENAI_API_KEY),
      model: OPENAI_MODEL,
      selfLearning: meko.hasTool("selflearning_status"),
      tokenTracking: meko.hasTool("track_token_usage"),
    });
  } catch (e) {
    res.status(503).json({ ok: false, error: e.message });
  }
});

app.post("/api/session", async (req, res) => {
  try {
    const conversationId = await meko.createConversation({
      title: req.body?.title || "Recall session",
      sessionId: `web-${Date.now()}`,
    });
    const pack = await resolveDatapack(conversationId);
    res.json({ sessionId: conversationId, datapack: pack });
  } catch (e) {
    res.status(503).json({ ok: false, error: e.message });
  }
});

app.post("/api/diagnose", async (req, res) => {
  const { error, code, repo, llmKey } = req.body || {};
  if (!error || !String(error).trim()) {
    return res.status(400).json({ ok: false, error: "Paste an error or stack trace first." });
  }
  try {
    const conversationId = await sessionConversation(req.body?.sessionId);
    const pack = await resolveDatapack(conversationId);
    const query = [String(error), code ? String(code).slice(0, 2000) : "", repo ? `repo ${repo}` : ""]
      .filter(Boolean)
      .join("\n");

    // 1. Always search Meko first — memory, knowledge base, conversations.
    const search = await meko.contextSearch(conversationId, {
      query,
      datapackId: pack.id,
      limit: 5,
    });
    const buckets = search?.results || {};
    const memories = (buckets.memory || []).map((m) => ({
      id: m.id,
      memory: m.memory || m.data || "",
      score: m.score ?? m.raw_similarity_score ?? null,
      createdAt: m.created_at,
      agentId: m.agent_id,
    }));
    // Knowledge-base hits: promoted fixes live here as chunks (promotion
    // moves a memory out of the private store into shared knowledge), plus
    // the uploaded runbooks. Shape differs from memory hits: chunk_text and
    // distance/rerank_score instead of memory/score.
    const knowledge = (buckets.knowledge_base || []).map((k) => {
      let score = null;
      if (typeof k.score === "number") score = k.score;
      else if (typeof k.distance === "number") score = Math.max(0, Math.min(1, 1 - k.distance));
      else if (typeof k.rerank_score === "number") score = k.rerank_score;
      return {
        id: k.id || k.document_id,
        text: k.chunk_text || k.text || k.chunk || k.content || "",
        score,
        source: k.document_name || k.source || "knowledge base",
      };
    });
    const convHits = buckets.conversation?.hits || [];
    const mekoSavings = search?.token_savings || null;
    // A recall is a strong memory hit, OR a strong knowledge hit whose chunk
    // is a promoted BUG/FIX record (collective memory). Runbook chunks alone
    // never count as a recalled fix — they are supporting context.
    const topMemory = memories[0] || null;
    const topPromotedFix =
      knowledge.find((k) => (k.text || "").startsWith("BUG/FIX")) || null;
    const memoryScore = topMemory?.score ?? 0;
    const promotedScore = topPromotedFix?.score ?? 0;
    const topScore = Math.max(memoryScore, promotedScore, bestScore(knowledge));
    const recalledFix = memoryScore >= HIT_SCORE ? { kind: "memory", item: topMemory } : promotedScore >= HIT_SCORE ? { kind: "promoted", item: topPromotedFix } : null;
    const hit = Boolean(recalledFix);
    bump({ searches: 1 });

    let diagnosis;
    let source;
    if (hit) {
      // 2a. Recalled: ground the answer in the stored fix. No LLM call.
      // The fix may come from private memory or from a promoted fix in the
      // shared knowledge base — either way it is Meko shared memory.
      const top = recalledFix.item;
      const topText = recalledFix.kind === "memory" ? top.memory : top.text;
      const parsed = parseBugFix(topText);
      diagnosis = {
        mode: "memory",
        title: parsed?.title || "Recalled fix",
        summary: parsed?.cause || topText,
        likelyCause: parsed?.cause || "",
        fixSteps: parsed?.fixSteps?.length ? parsed.fixSteps : [topText],
        confidence: Math.min(0.97, 0.55 + (recalledFix.kind === "memory" ? memoryScore : promotedScore) * 0.5),
        verifiedBy: parsed?.verifiedBy || "",
        citedMemoryIds: recalledFix.kind === "memory" ? [top.id] : [],
        citedKnowledgeIds: recalledFix.kind === "promoted" ? [top.id] : [],
        recalledFrom: recalledFix.kind === "memory" ? "private memory" : "shared memory (promoted fix)",
        note:
          recalledFix.kind === "memory"
            ? "Answered from Meko shared memory — no LLM call was needed for this diagnosis."
            : "Answered from a fix a teammate promoted to Meko shared memory — no LLM call was needed for this diagnosis.",
      };
      source = "memory";
      bump({
        diagnoses: 1,
        recallHits: 1,
        llmDiagnosesAvoided: 1,
        tokensSavedByMeko: mekoSavings?.tokens_saved || 0,
      });
    } else {
      // 2b. Miss: diagnose from scratch (LLM if a key is available, else demo).
      const key = (llmKey || "").trim() || OPENAI_API_KEY;
      const recalledForLlm = [
        ...memories.slice(0, 3).map((m) => ({ id: m.id, memory: m.memory, score: m.score })),
        ...knowledge.slice(0, 2).map((k) => ({ id: k.id, memory: k.text, score: k.score })),
      ];
      if (key) {
        diagnosis = await llmDiagnose({
          error,
          code,
          repo,
          recalled: recalledForLlm,
          apiKey: key,
          baseUrl: OPENAI_BASE_URL,
          model: OPENAI_MODEL,
        });
        source = "llm";
        const usage = diagnosis.usage;
        if (usage) {
          bump({ tokensSpentLlm: usage.totalTokens || 0 });
          await meko.trackTokenUsage(conversationId, {
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            model: OPENAI_MODEL,
            datapackId: pack.id,
          }).catch(() => {});
        }
      } else {
        diagnosis = demoDiagnose({ error, code, repo });
        source = "demo";
        diagnosis.estimatedTokens = estimateTokens(`${error}${code || ""}`) + 1200;
      }
      bump({
        diagnoses: 1,
        recallMisses: 1,
        tokensSavedByMeko: mekoSavings?.tokens_saved || 0,
      });
    }

    // 3. Save the exchange to Meko so the next session can recall it.
    await meko.addMessage(conversationId, {
      input: `Repo: ${repo || "unknown"}\nError: ${String(error).slice(0, 2000)}${code ? `\nCode: ${String(code).slice(0, 1000)}` : ""}`,
      output: `${diagnosis.title}. ${diagnosis.summary}`,
      datapackId: pack.id,
      plan: ["context_search Meko", source === "memory" ? "answer from recalled fix" : "diagnose from scratch", "save exchange to Meko"],
    }).catch(() => {});

    res.json({
      ok: true,
      sessionId: conversationId,
      source,
      diagnosis,
      recalled: { memories, knowledge, conversations: convHits, topScore, matchQuality: topScore >= 0.7 ? "high" : topScore >= HIT_SCORE ? "medium" : "low" },
      mekoSavings,
      datapack: pack,
      stats: loadStats(),
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post("/api/resolve", async (req, res) => {
  const { sessionId, error, repo, fixSummary, cause } = req.body || {};
  if (!fixSummary || !String(fixSummary).trim()) {
    return res.status(400).json({ ok: false, error: "Describe the fix that worked." });
  }
  try {
    const conversationId = await sessionConversation(sessionId);
    const pack = await resolveDatapack(conversationId);
    const text = [
      `BUG/FIX [general] repo=${repo || "unknown"} fixed-by=Recall user fixed-on=${new Date().toISOString().slice(0, 10)}.`,
      error ? `Error: ${String(error).slice(0, 500)}` : "",
      cause ? `Root cause: ${cause}` : "",
      `Fix: ${fixSummary}`,
      "Verified by: marked resolved in Recall.",
    ]
      .filter(Boolean)
      .join(" ");
    const added = await meko.memoryAdd(conversationId, { text, datapackId: pack.id });
    const memoryId = added?.results?.[0]?.id || added?.id || null;
    await meko.addMessage(conversationId, {
      input: `Resolved: ${String(error || "").slice(0, 300)}`,
      output: `Fix recorded in Meko shared memory: ${fixSummary}`,
      datapackId: pack.id,
    }).catch(() => {});
    bump({ memoriesAdded: 1 });
    res.json({ ok: true, memoryId, text });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post("/api/promote", async (req, res) => {
  const { sessionId, memoryIds } = req.body || {};
  if (!Array.isArray(memoryIds) || !memoryIds.length) {
    return res.status(400).json({ ok: false, error: "Pass memoryIds to promote." });
  }
  try {
    const conversationId = await sessionConversation(sessionId);
    const pack = await resolveDatapack(conversationId);
    const result = await meko.memoryPromote(conversationId, { memoryIds, datapackId: pack.id });
    bump({ promotions: memoryIds.length });
    res.json({ ok: true, result, stats: loadStats() });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get("/api/memories", async (req, res) => {
  try {
    const conversationId = await meko.createConversation({ title: "Recall memory browser" });
    const pack = await resolveDatapack(conversationId);
    const promoted = req.query.promoted === "true";
    const page = Number(req.query.page || 1);
    const data = await meko.memoryGetAll(conversationId, { datapackId: pack.id, promoted, page, pageSize: 20 });
    res.json({ ok: true, datapack: pack, promoted, ...data });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get("/api/conversations", async (req, res) => {
  try {
    const conversationId = await meko.createConversation({ title: "Recall conversation browser" });
    const pack = await resolveDatapack(conversationId);
    const data = await meko.listConversations(conversationId, { datapackId: pack.id, limit: 10 });
    res.json({ ok: true, datapack: pack, ...data });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get("/api/stats", async (req, res) => {
  try {
    const stats = loadStats();
    const conversationId = await meko.createConversation({ title: "Recall stats" });
    const pack = await resolveDatapack(conversationId);
    const desc = pack.id ? await meko.describeDatapack(conversationId, pack.id) : null;
    const hitRate = stats.diagnoses ? Math.round((100 * stats.recallHits) / stats.diagnoses) : 0;
    res.json({
      ok: true,
      stats: { ...stats, hitRate },
      datapack: {
        ...pack,
        memories: desc?.memory_count ?? desc?.data?.memory_count ?? null,
        knowledgeChunks: desc?.knowledge_count ?? desc?.data?.knowledge_count ?? null,
        collective: desc?.collective_memory_count ?? desc?.data?.collective_memory_count ?? null,
        learnings: desc?.learnings_count ?? desc?.data?.learnings_count ?? null,
      },
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message, stats: loadStats() });
  }
});

app.get("/api/self-learning", async (req, res) => {
  try {
    const conversationId = await meko.createConversation({ title: "Recall self-learning" });
    const pack = await resolveDatapack(conversationId);
    const data = await meko.selfLearningStatus(conversationId, { datapackId: pack.id });
    res.json({ ok: true, datapack: pack, ...data });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.post("/api/seed", (req, res) => {
  // Re-run the seed script (fresh demo data). Runs async; poll /api/stats.
  execFile(
    process.execPath,
    [join(__dirname, "seed.js")],
    { env: { ...process.env }, timeout: 120000 },
    (err, stdout, stderr) => {
      if (err) {
        console.error("seed failed:", stderr || err.message);
        return;
      }
      datapackCache = null;
      console.log(stdout);
    },
  );
  res.json({ ok: true, message: "Seeding started — check /api/stats in a few seconds." });
});

app.get("/api/config", (req, res) => {
  res.json({ ok: true, llmConfigured: Boolean(OPENAI_API_KEY), model: OPENAI_MODEL, demoMode: !OPENAI_API_KEY });
});

export default app;

// Only listen when run directly (`node server/index.js`).
// When imported by api/index.js on Vercel, the platform serves the app.
const isMain =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  app.listen(PORT, () => {
    console.log(`Recall running at http://localhost:${PORT}`);
    console.log(`Meko MCP: ${MEKO_MCP_URL} (datapack: ${MEKO_DATAPACK_NAME})`);
    console.log(`LLM: ${OPENAI_API_KEY ? `${OPENAI_MODEL} via ${OPENAI_BASE_URL}` : "not configured — demo mode"}`);
  });
}
