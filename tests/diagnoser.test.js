// Unit tests for the demo diagnoser + token estimator (no Meko, no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { demoDiagnose, estimateTokens } from "../server/llm.js";

test("demo diagnoser recognises a CORS error", () => {
  const d = demoDiagnose({
    error: "Access to fetch blocked by CORS policy: No Access-Control-Allow-Origin header",
    code: "",
  });
  assert.equal(d.ruleId, "cors");
  assert.ok(d.fixSteps.length >= 2);
  assert.ok(d.confidence > 0.8);
});

test("demo diagnoser recognises Prisma P1001", () => {
  const d = demoDiagnose({ error: "P1001: Can't reach database server at db.supabase.co:5432", code: "" });
  assert.equal(d.ruleId, "prisma-p1001");
  assert.match(d.fixSteps.join(" "), /pgbouncer/i);
});

test("demo diagnoser recognises JWT invalid signature", () => {
  const d = demoDiagnose({ error: "JsonWebTokenError: invalid signature", code: "" });
  assert.equal(d.ruleId, "jwt");
});

test("demo diagnoser recognises Supabase RLS violation", () => {
  const d = demoDiagnose({ error: 'new row violates row-level security policy for table "enrollments"', code: "" });
  assert.equal(d.ruleId, "rls");
});

test("demo diagnoser recognises hydration mismatch", () => {
  const d = demoDiagnose({ error: "Text content does not match server-rendered HTML", code: "" });
  assert.equal(d.ruleId, "hydration");
});

test("demo diagnoser recognises npm ERESOLVE", () => {
  const d = demoDiagnose({ error: "ERESOLVE unable to resolve dependency tree peer react@^18.0.0", code: "" });
  assert.equal(d.ruleId, "eresolve");
});

test("demo diagnoser recognises a 429 rate limit", () => {
  const d = demoDiagnose({ error: "429 Too Many Requests from Resend", code: "" });
  assert.equal(d.ruleId, "rate-limit");
});

test("demo diagnoser triages unknown errors honestly", () => {
  const d = demoDiagnose({ error: "TypeError: Cannot read properties of undefined (reading 'map')", code: "" });
  assert.equal(d.ruleId, null);
  assert.ok(d.confidence < 0.5);
  assert.match(d.summary, /does not match any known/i);
});

test("estimateTokens is roughly 4 chars per token", () => {
  assert.equal(estimateTokens("abcd"), 1);
  assert.equal(estimateTokens("a".repeat(400)), 100);
  assert.equal(estimateTokens(""), 0);
});
