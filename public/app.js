// Recall frontend — talks only to this app's /api; the browser never talks to
// Meko directly (the Meko token stays server-side).
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

let sessionId = localStorage.getItem("recall-session") || null;
let lastDiagnosis = null;
let promotedFilter = false;

const SAMPLES = {
  cors: "Access to fetch at 'https://api.codebettle.com/enroll' from origin 'http://localhost:3000' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource.",
  prisma: "PrismaClientInitializationError: P1001: Can't reach database server at db.supabase.co:5432. Please make sure your database server is running.",
  jwt: "JsonWebTokenError: invalid signature — every authenticated request fails after today's deploy.",
  rls: 'PostgresError: new row violates row-level security policy for table "enrollments"',
  hydration: "Error: Text content does not match server-rendered HTML. Hydration failed because the server rendered '10:24:11' and the client rendered '10:24:14'.",
  unknown: "TypeError: Cannot read properties of undefined (reading 'map') at Dashboard.render — only happens for students with no enrollments yet.",
};

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json;
}

// --- tabs --------------------------------------------------------------------
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const tab = btn.dataset.tab;
    ["diagnose", "memory", "dashboard", "settings"].forEach((t) => {
      $(`tab-${t}`).classList.toggle("hidden", t !== tab);
    });
    if (tab === "memory") loadMemories();
    if (tab === "dashboard") loadDashboard();
  });
});

// --- samples -----------------------------------------------------------------
document.querySelectorAll(".sample-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    $("error").value = SAMPLES[chip.dataset.sample] || "";
  });
});

// --- session -----------------------------------------------------------------
async function ensureSession() {
  if (sessionId) return sessionId;
  const data = await api("/api/session", { method: "POST", body: JSON.stringify({}) });
  sessionId = data.sessionId;
  localStorage.setItem("recall-session", sessionId);
  renderSessionLine(data.datapack);
  return sessionId;
}

function renderSessionLine(pack) {
  $("sessionLine").textContent = sessionId
    ? `Session ${sessionId.slice(0, 8)}… — memory lives in Meko datapack “${pack?.name || "?"}”. Start a new session and Recall still knows.`
    : "";
}

$("newSessionBtn").addEventListener("click", async () => {
  sessionId = null;
  localStorage.removeItem("recall-session");
  $("result").classList.add("hidden");
  $("resolveBox").classList.add("hidden");
  await ensureSession();
  $("sessionLine").textContent += " Fresh session created — diagnose the same error again and watch it recall.";
});

// --- diagnose ----------------------------------------------------------------
$("diagnoseBtn").addEventListener("click", async () => {
  const btn = $("diagnoseBtn");
  btn.disabled = true;
  btn.textContent = "Searching Meko…";
  try {
    await ensureSession();
    const data = await api("/api/diagnose", {
      method: "POST",
      body: JSON.stringify({
        sessionId,
        error: $("error").value,
        code: $("code").value,
        repo: $("repo").value,
        llmKey: localStorage.getItem("recall-llm-key") || "",
      }),
    });
    lastDiagnosis = data;
    renderResult(data);
    $("resolveBox").classList.remove("hidden");
    $("resolveMsg").textContent = "";
  } catch (e) {
    $("result").classList.remove("hidden");
    $("result").innerHTML = `<div class="card p-5 text-sm text-red-300">Diagnosis failed: ${esc(e.message)}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "🔍 Diagnose with Recall";
  }
});

function sourceBadge(source) {
  if (source === "memory")
    return `<span class="px-2 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold">✓ RECALLED FROM MEKO MEMORY</span>`;
  if (source === "llm")
    return `<span class="px-2 py-1 rounded-full bg-sky-500/20 text-sky-300 text-xs font-bold">LLM DIAGNOSIS — memory had no answer</span>`;
  return `<span class="px-2 py-1 rounded-full bg-amber-500/20 text-amber-300 text-xs font-bold">DEMO DIAGNOSIS — memory had no answer</span>`;
}

function renderResult(data) {
  const d = data.diagnosis;
  const r = data.recalled || {};
  const saved = data.mekoSavings?.tokens_saved ?? 0;
  const conf = Math.round((d.confidence || 0) * 100);
  const memHtml = (r.memories || [])
    .map(
      (m) => `
    <div class="bg-slate-900 border border-slate-700 rounded-lg p-3">
      <div class="flex justify-between gap-2">
        <span class="text-xs text-slate-400">score ${m.score != null ? m.score.toFixed(2) : "?"} · ${esc(m.createdAt ? m.createdAt.slice(0, 10) : "")}</span>
        <button class="promote-btn text-xs px-2 py-1 rounded-full bg-amber-400 text-slate-900 font-bold" data-id="${esc(m.id)}">Promote to shared memory</button>
      </div>
      <pre class="text-xs mt-2 text-slate-300">${esc(m.memory)}</pre>
    </div>`,
    )
    .join("");
  const kbHtml = (r.knowledge || [])
    .map(
      (k) => `
    <div class="bg-slate-900 border border-slate-700 rounded-lg p-3">
      <div class="text-xs text-slate-400">${esc(k.source || "knowledge base")} · score ${k.score != null ? k.score.toFixed(2) : "?"}</div>
      <pre class="text-xs mt-1 text-slate-300">${esc(k.text)}</pre>
    </div>`,
    )
    .join("");
  $("result").classList.remove("hidden");
  $("result").innerHTML = `
    <div class="card p-5">
      <div class="flex flex-wrap items-center gap-2">${sourceBadge(data.source)}
        <span class="text-xs text-slate-400">match quality: <b class="text-slate-200">${esc(r.matchQuality || "—")}</b> (best score ${r.topScore != null ? r.topScore.toFixed(2) : "—"})</span>
      </div>
      <h2 class="text-xl font-bold text-white mt-3">${esc(d.title)}</h2>
      <p class="text-sm text-slate-300 mt-2">${esc(d.summary)}</p>
      ${d.likelyCause && d.likelyCause !== d.summary ? `<p class="text-sm text-slate-400 mt-2"><b class="text-slate-200">Likely cause:</b> ${esc(d.likelyCause)}</p>` : ""}
      <h3 class="font-bold text-white mt-4 text-sm">Fix</h3>
      <ol class="list-decimal pl-5 mt-1 space-y-1 text-sm text-slate-300">
        ${(d.fixSteps || []).map((s) => `<li>${esc(s)}</li>`).join("")}
      </ol>
      <div class="mt-4">
        <div class="flex justify-between text-xs text-slate-400"><span>Confidence</span><span>${conf}%</span></div>
        <div class="bar mt-1"><div style="width:${conf}%"></div></div>
      </div>
      <p class="text-xs text-slate-500 mt-3">${esc(d.note || "")}</p>
      <div class="grid grid-cols-2 gap-3 mt-4 text-center">
        <div class="bg-slate-900 rounded-lg p-3"><div class="text-xl font-extrabold text-emerald-400">${saved.toLocaleString()}</div><div class="text-xs text-slate-400">tokens saved by Meko on this search</div></div>
        <div class="bg-slate-900 rounded-lg p-3"><div class="text-xl font-extrabold text-white">${data.stats ? data.stats.recallHits : 0} / ${data.stats ? data.stats.diagnoses : 0}</div><div class="text-xs text-slate-400">recall hits so far</div></div>
      </div>
    </div>
    ${memHtml ? `<div class="card p-5"><h3 class="font-bold text-white text-sm">What Meko recalled (${(r.memories || []).length})</h3><div class="space-y-3 mt-3">${memHtml}</div></div>` : ""}
    ${kbHtml ? `<div class="card p-5"><h3 class="font-bold text-white text-sm">From the knowledge base (${(r.knowledge || []).length})</h3><div class="space-y-3 mt-3">${kbHtml}</div></div>` : ""}
    ${!memHtml && !kbHtml ? `<div class="card p-5 text-sm text-slate-400">Meko found nothing relevant — this looks like a new incident. Diagnose it, fix it, then record it below so Recall remembers it next time.</div>` : ""}
  `;
  document.querySelectorAll(".promote-btn").forEach((b) => {
    b.addEventListener("click", () => promoteMemory(b.dataset.id, b));
  });
}

async function promoteMemory(id, btn) {
  try {
    btn.disabled = true;
    btn.textContent = "Promoting…";
    await ensureSession();
    await api("/api/promote", {
      method: "POST",
      body: JSON.stringify({ sessionId, memoryIds: [id] }),
    });
    btn.textContent = "✓ Promoted — shared with the team";
    btn.classList.remove("bg-amber-400");
    btn.classList.add("bg-emerald-500");
  } catch (e) {
    btn.disabled = false;
    btn.textContent = "Promote failed — retry";
    alert(`Promote failed: ${e.message}`);
  }
}

// --- resolve -------------------------------------------------------------------
$("resolveBtn").addEventListener("click", async () => {
  try {
    await ensureSession();
    const data = await api("/api/resolve", {
      method: "POST",
      body: JSON.stringify({
        sessionId,
        error: $("error").value,
        repo: $("repo").value,
        cause: $("resolveCause").value,
        fixSummary: $("resolveFix").value,
      }),
    });
    $("resolveMsg").innerHTML = `<span class="text-emerald-400">✓ Saved to Meko shared memory (id ${esc((data.memoryId || "").slice(0, 8))}…). Diagnose the same error in a new session — Recall will recall it.</span>`;
    $("resolveFix").value = "";
    $("resolveCause").value = "";
  } catch (e) {
    $("resolveMsg").innerHTML = `<span class="text-red-300">Failed: ${esc(e.message)}</span>`;
  }
});

// --- memory tab ----------------------------------------------------------------
async function loadMemories() {
  $("memoryList").innerHTML = "Loading from Meko…";
  try {
    const data = await api(`/api/memories?promoted=${promotedFilter}`);
    // The API returns promoted memories under `promoted_memories` when
    // promoted=true; fall back to it so the Promoted filter is not empty.
    const list = data.memories || data.promoted_memories || [];
    $("memoryList").innerHTML = list.length
      ? list
          .map(
            (m) => `
        <div class="bg-slate-900 border border-slate-700 rounded-lg p-3">
          <div class="flex justify-between gap-2">
            <span class="text-xs text-slate-400">${esc(m.created_at ? m.created_at.slice(0, 10) : "")} · ${esc(m.agent_id || "")}</span>
            ${promotedFilter ? `<span class="text-xs px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">COLLECTIVE</span>` : `<button class="promote-btn text-xs px-2 py-1 rounded-full bg-amber-400 text-slate-900 font-bold" data-id="${esc(m.id)}">Promote</button>`}
          </div>
          <pre class="text-xs mt-2 text-slate-300">${esc(m.data || m.memory || "")}</pre>
        </div>`,
          )
          .join("")
      : `<p class="text-slate-400">${promotedFilter ? "No promoted memories yet — promote a proven fix to share it with the team." : "No memories yet — diagnose something and mark it resolved."}</p>`;
    document.querySelectorAll("#memoryList .promote-btn").forEach((b) => {
      b.addEventListener("click", () => promoteMemory(b.dataset.id, b));
    });
  } catch (e) {
    $("memoryList").innerHTML = `<p class="text-red-300">Failed to load memories: ${esc(e.message)}</p>`;
  }
}
$("memFilterAll").addEventListener("click", () => {
  promotedFilter = false;
  $("memFilterAll").className = "px-3 py-1.5 rounded-full bg-amber-400 text-slate-900 font-bold";
  $("memFilterPromoted").className = "px-3 py-1.5 rounded-full bg-slate-800 border border-slate-700";
  loadMemories();
});
$("memFilterPromoted").addEventListener("click", () => {
  promotedFilter = true;
  $("memFilterPromoted").className = "px-3 py-1.5 rounded-full bg-amber-400 text-slate-900 font-bold";
  $("memFilterAll").className = "px-3 py-1.5 rounded-full bg-slate-800 border border-slate-700";
  loadMemories();
});
$("memRefresh").addEventListener("click", loadMemories);

// --- dashboard -----------------------------------------------------------------
async function loadDashboard() {
  try {
    const data = await api("/api/stats");
    const s = data.stats;
    const cards = [
      ["Diagnoses", s.diagnoses],
      ["Recall hit rate", `${s.hitRate}%`],
      ["Recall hits", s.recallHits],
      ["Tokens saved by Meko", (s.tokensSavedByMeko || 0).toLocaleString()],
      ["LLM tokens spent", (s.tokensSpentLlm || 0).toLocaleString()],
      ["LLM diagnoses avoided", s.llmDiagnosesAvoided],
      ["Fixes recorded", s.memoriesAdded],
      ["Promotions to shared memory", s.promotions],
      ["Meko searches", s.searches],
    ];
    $("statCards").innerHTML = cards
      .map(
        ([label, value]) => `
      <div class="card p-4 text-center">
        <div class="text-2xl font-extrabold text-white">${esc(value)}</div>
        <div class="text-xs text-slate-400 mt-1">${esc(label)}</div>
      </div>`,
      )
      .join("");
    const d = data.datapack || {};
    $("datapackLine").innerHTML = `Datapack <b class="text-amber-300">${esc(d.name || "?")}</b> — ${d.memories ?? "?"} private memories · ${d.collective ?? "?"} promoted to collective memory · ${d.knowledgeChunks ?? "?"} knowledge chunks · ${d.learnings ?? "?"} learnings awaiting review.`;
  } catch (e) {
    $("statCards").innerHTML = `<div class="card p-4 text-red-300 text-sm">Stats failed: ${esc(e.message)}</div>`;
  }
  try {
    const sl = await api("/api/self-learning");
    $("selfLearning").innerHTML = sl.unavailable
      ? "Self-learning tools are not enabled on this Meko deployment — the local server does not register them. On Meko Cloud they appear here with weak-search to-dos and before/after replay."
      : `<pre class="text-xs bg-slate-900 rounded-lg p-3 overflow-auto">${esc(JSON.stringify(sl, null, 2).slice(0, 2000))}</pre>`;
  } catch (e) {
    $("selfLearning").textContent = `Could not load: ${e.message}`;
  }
  try {
    const convs = await api("/api/conversations");
    const list = convs.conversations || [];
    $("convList").innerHTML = list.length
      ? list
          .map(
            (c) => `<div class="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 flex justify-between"><span>${esc(c.title || "Untitled")}</span><span class="text-slate-500 text-xs">${c.message_count || 0} messages · ${esc((c.created_at || "").slice(0, 10))}</span></div>`,
          )
          .join("")
      : "No saved conversations yet.";
  } catch (e) {
    $("convList").textContent = `Could not load: ${e.message}`;
  }
}

// --- settings ------------------------------------------------------------------
$("saveKeyBtn").addEventListener("click", () => {
  const key = $("llmKey").value.trim();
  if (key) {
    localStorage.setItem("recall-llm-key", key);
    $("keyMsg").textContent = "✓ Saved in this browser.";
  } else {
    localStorage.removeItem("recall-llm-key");
    $("keyMsg").textContent = "Cleared — demo mode.";
  }
  refreshConfig();
});
$("seedBtn").addEventListener("click", async () => {
  $("seedMsg").textContent = "Seeding…";
  try {
    await api("/api/seed", { method: "POST", body: JSON.stringify({}) });
    $("seedMsg").textContent = "✓ Seed started — refresh Memory in a few seconds.";
  } catch (e) {
    $("seedMsg").textContent = `Failed: ${e.message}`;
  }
});

async function refreshConfig() {
  try {
    const health = await api("/api/health");
    $("mekoPill").textContent = health.ok
      ? `Meko: connected · ${health.datapack?.name || "?"} (${health.counts?.memories ?? "?"} memories)`
      : "Meko: unreachable";
    $("mekoPill").classList.add(health.ok ? "text-emerald-300" : "text-red-300");
    const hasKey = Boolean(localStorage.getItem("recall-llm-key"));
    $("llmPill").textContent = health.llmConfigured
      ? `LLM: server key · ${health.model}`
      : hasKey
        ? "LLM: browser key set"
        : "LLM: demo mode (no key)";
  } catch (e) {
    $("mekoPill").textContent = "Meko: unreachable";
  }
}

// --- boot ------------------------------------------------------------------------
(async () => {
  await refreshConfig();
  if (sessionId) {
    try {
      const data = await api("/api/health");
      renderSessionLine(data.datapack);
    } catch {
      /* ignore */
    }
  }
})();
