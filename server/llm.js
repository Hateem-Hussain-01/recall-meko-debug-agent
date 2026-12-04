// LLM diagnosis for Recall: OpenAI-compatible chat completions (BYOK) with a
// built-in offline demo diagnoser so the app is fully playable with no key.
//
// The LLM is deliberately the *second* opinion. Recall always searches Meko
// first; the model only diagnoses when memory has no answer, and when memory
// DOES answer, the model (or demo diagnoser) grounds its reply in the
// recalled fix and cites the source memory ids.

export function estimateTokens(text) {
  if (!text) return 0;
  return Math.max(1, Math.ceil(String(text).length / 4));
}

// --- Offline demo diagnoser -------------------------------------------------
// Deterministic, rule-based. Matches the error text against the incident
// patterns seeded in Meko, so a demo with no API key still shows the real
// memory loop: recall hit -> grounded fix; recall miss -> structured triage.
const RULES = [
  {
    id: "cors",
    test: /cors|access-control-allow-origin|blocked by cors|has been blocked by cors/i,
    title: "Cross-Origin Request Blocked (CORS)",
    cause:
      "The browser blocked the request because the API response has no Access-Control-Allow-Origin header for the frontend origin.",
    fix: [
      "Add an OPTIONS handler and Access-Control-Allow-Origin (plus Allow-Headers / Allow-Methods) to the API route.",
      "Or avoid CORS entirely: proxy the call through next.config.js rewrites so frontend and API share one origin.",
      "In development, confirm the frontend and API ports match the allowed origin exactly (http vs https, port included).",
    ],
    confidence: 0.9,
  },
  {
    id: "prisma-p1001",
    test: /P1001|can.t reach database|prisma.*database.*server|connection.*timed out.*database/i,
    title: "Prisma cannot reach the database (P1001)",
    cause:
      "The app cannot open a TCP connection to Postgres — usually a wrong/unreachable DATABASE_URL, or a pooled connection string used for migrations.",
    fix: [
      "Check DATABASE_URL is set in this environment and points at a reachable host/port.",
      "On Vercel + Supabase/Neon: use the pooled URL (?pgbouncer=true) for the app and the direct URL as directUrl for migrations.",
      "Run `npx prisma db pull` locally with the same URL to prove connectivity outside the app.",
    ],
    confidence: 0.88,
  },
  {
    id: "jwt",
    test: /jwt|invalid signature|JsonWebTokenError|token.*expired|jwt expired|unauthorized.*token/i,
    title: "JWT verification failed",
    cause:
      "The token was signed with a different secret (or an old secret after rotation), or it has expired.",
    fix: [
      "Confirm the verifying service uses the exact same JWT_SECRET as the issuer — check for stray whitespace or a rotated secret.",
      "If the secret rotated, old tokens are invalid by design: force re-login and shorten token lifetime going forward.",
      "Decode the token at jwt.io to check exp / iat before changing code.",
    ],
    confidence: 0.88,
  },
  {
    id: "hydration",
    test: /hydration|text content does not match|server-rendered html|did not match/i,
    title: "React hydration mismatch",
    cause:
      "The server-rendered HTML differs from the first client render — most often a value that differs per render, like new Date(), Math.random(), or a browser-only API.",
    fix: [
      "Move non-deterministic values (Date.now, random ids) into useEffect so they render only on the client.",
      "Or wrap the component with next/dynamic ssr:false when it is inherently client-only.",
      "Keep server and client rendering the same markup for the first paint.",
    ],
    confidence: 0.9,
  },
  {
    id: "rls",
    test: /row-level security|violates row-level security|RLS|new row violates/i,
    title: "Supabase row-level security (RLS) violation",
    cause:
      "The table has RLS enabled but no policy allows this operation for this role — usually a missing INSERT/SELECT policy for the anon or authenticated role.",
    fix: [
      "In Supabase SQL editor, add the missing policy, e.g. CREATE POLICY \"...\" ON table FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id).",
      "Check you are using the right key: anon key is subject to RLS, service_role bypasses it (server-only, never in the browser).",
      "Test the exact query as the failing role in the SQL editor with the policy in place.",
    ],
    confidence: 0.9,
  },
  {
    id: "eresolve",
    test: /ERESOLVE|peer dep|peer dependency|unable to resolve dependency tree/i,
    title: "npm peer-dependency conflict (ERESOLVE)",
    cause:
      "Two packages demand incompatible versions of the same peer (typically React 18 vs 19), and npm refuses to guess.",
    fix: [
      "Upgrade the outdated library to a version whose peer range includes your React version.",
      "If no upgrade exists, use `npm install --legacy-peer-deps` as a deliberate workaround and record why.",
      "Pin the resolution in package.json overrides only as a last resort, with a comment.",
    ],
    confidence: 0.87,
  },
  {
    id: "vercel-env",
    test: /FUNCTION_INVOCATION_FAILED|environment variable|env var.*missing|is not defined.*vercel|500.*serverless/i,
    title: "Missing environment variable in production",
    cause:
      "The variable exists locally (.env.local) but was never added to the production environment on Vercel, so the serverless function crashes on first use.",
    fix: [
      "Add the variable in Vercel Dashboard > Project > Settings > Environment Variables for Production, then redeploy.",
      "Add a startup check that fails fast with the variable name when it is missing, instead of a cryptic 500.",
      "Keep a .env.example in the repo listing every required variable (no values).",
    ],
    confidence: 0.86,
  },
  {
    id: "rate-limit",
    test: /429|rate limit|too many requests|rate_limit/i,
    title: "Upstream rate limit (429)",
    cause:
      "The upstream API (email, AI, or data provider) throttled the burst of requests — the app sent them faster than the plan allows.",
    fix: [
      "Retry with exponential backoff and jitter, and respect the Retry-After header when present.",
      "Batch or queue outbound calls instead of firing them in a loop.",
      "Check the provider dashboard for the plan limit; a higher tier or a queue is the durable fix.",
    ],
    confidence: 0.87,
  },
];

export function demoDiagnose({ error, code, repo }) {
  const haystack = `${error || ""}\n${code || ""}`;
  const rule = RULES.find((r) => r.test.test(haystack));
  if (rule) {
    return {
      mode: "demo",
      title: rule.title,
      summary: rule.cause,
      likelyCause: rule.cause,
      fixSteps: rule.fix,
      confidence: rule.confidence,
      ruleId: rule.id,
      note: "Demo mode: no LLM key configured. This diagnosis is rule-based and grounded in the team's seeded incident patterns.",
    };
  }
  return {
    mode: "demo",
    title: "No matching pattern — structured triage",
    summary:
      "This error does not match any known incident pattern in the demo diagnoser. Treat it as a new incident: reproduce it, isolate the failing layer, and record the fix so Recall remembers it next time.",
    likelyCause: "Unknown — needs a first-principles diagnosis.",
    fixSteps: [
      "Reproduce with the smallest possible input and note the exact failing step.",
      "Isolate the layer: is the error from your code, a dependency, or an external service? Check the stack trace top frame.",
      "Search the codebase and Recall for the exact error string before changing anything.",
      "Fix, verify with a test, then mark resolved in Recall so the next person gets the answer instantly.",
    ],
    confidence: 0.35,
    ruleId: null,
    note: "Demo mode: no LLM key configured. Add an OpenAI-compatible key for full LLM diagnosis.",
  };
}

// --- OpenAI-compatible LLM --------------------------------------------------
export async function llmDiagnose({ error, code, repo, recalled, apiKey, baseUrl, model }) {
  const url = `${baseUrl.replace(/\/$/, "")}/chat/completions`;
  const memoryBlock =
    recalled && recalled.length
      ? recalled
          .map(
            (m, i) =>
              `[Memory ${i + 1}] (id ${m.id}, score ${m.score?.toFixed(2) ?? "?"}): ${m.memory || m.data || ""}`,
          )
          .join("\n")
      : "No relevant memories were recalled from Meko.";
  const system = [
    "You are Recall, a debugging agent. You answer from the team's shared memory first.",
    "If recalled memories contain the fix, base your answer on them and cite their ids.",
    "If they do not, diagnose from first principles and say so clearly.",
    "Reply as JSON only, with keys: title, summary, likelyCause, fixSteps (array of strings), confidence (0-1).",
  ].join(" ");
  const user = [
    `Repository: ${repo || "unknown"}`,
    `Error / stack trace:\n${error || "(none provided)"}`,
    code ? `Failing code:\n${code}` : "",
    `Recalled from Meko shared memory:\n${memoryBlock}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: 0.2,
      response_format: { type: "json_object" },
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const err = new Error(`LLM request failed (${res.status}): ${body.slice(0, 300)}`);
    err.code = "LLM_ERROR";
    throw err;
  }
  const json = await res.json();
  const content = json?.choices?.[0]?.message?.content || "{}";
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    parsed = { title: "Diagnosis", summary: content, likelyCause: content, fixSteps: [], confidence: 0.5 };
  }
  return {
    mode: "llm",
    model,
    title: parsed.title || "Diagnosis",
    summary: parsed.summary || "",
    likelyCause: parsed.likelyCause || parsed.summary || "",
    fixSteps: Array.isArray(parsed.fixSteps) ? parsed.fixSteps : [],
    confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0.6,
    usage: json?.usage
      ? {
          inputTokens: json.usage.prompt_tokens,
          outputTokens: json.usage.completion_tokens,
          totalTokens: json.usage.total_tokens,
        }
      : null,
    note: "LLM diagnosis, grounded in Meko shared memory where available.",
  };
}
