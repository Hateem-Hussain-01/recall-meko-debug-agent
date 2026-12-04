// Integration tests for the Meko client (needs a running Meko + MEKO_TOKEN).
// Skipped gracefully when MEKO_TOKEN is not set, so `npm test` passes anywhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MekoClient } from "../server/meko.js";

const token = process.env.MEKO_TOKEN;
const mcpUrl = process.env.MEKO_MCP_URL || "http://127.0.0.1:7777/mcp";
const live = Boolean(token);

test("meko: connect + list tools", { skip: !live }, async () => {
  const client = new MekoClient({ mcpUrl, token });
  await client.connect();
  assert.ok(client.hasTool("context_search"), "context_search must exist");
  assert.ok(client.hasTool("memory_add"), "memory_add must exist");
  assert.ok(client.hasTool("memory_promote"), "memory_promote must exist");
  assert.ok(client.hasTool("conversation_create"), "conversation_create must exist");
  await client.close();
});

test("meko: memory round-trip (add -> search -> get_all)", { skip: !live }, async (t) => {
  const client = new MekoClient({ mcpUrl, token });
  await client.connect();
  const conv = await client.createConversation({ title: "recall test", sessionId: `test-${Date.now()}` });
  assert.ok(conv, "conversation id returned");
  const marker = `RECALL-TEST-${Date.now()}`;
  const added = await client.memoryAdd(conv, { text: `BUG/FIX [test] ${marker}: synthetic memory for the Recall test suite.` });
  const id = added?.results?.[0]?.id;
  assert.ok(id, "memory_add returned an id");
  const search = await client.memorySearch(conv, { query: marker, limit: 3 });
  const found = (search?.results || []).some((m) => (m.memory || "").includes(marker));
  assert.ok(found, "memory_search finds the added memory");
  const all = await client.memoryGetAll(conv, { page: 1, pageSize: 50 });
  assert.ok((all?.total ?? 0) >= 1, "memory_get_all lists memories");
  await client.close();
});

test("meko: context_search returns buckets + token savings", { skip: !live }, async () => {
  const client = new MekoClient({ mcpUrl, token });
  await client.connect();
  const conv = await client.createConversation({ title: "recall test search", sessionId: `test-${Date.now()}` });
  const res = await client.contextSearch(conv, { query: "CORS error blocked by CORS policy", limit: 5 });
  assert.ok(res?.results, "results present");
  assert.ok("memory" in res.results, "memory bucket present");
  assert.ok("knowledge_base" in res.results, "knowledge_base bucket present");
  assert.ok(res.token_savings, "token_savings present");
  assert.equal(typeof res.token_savings.tokens_saved, "number");
  await client.close();
});
