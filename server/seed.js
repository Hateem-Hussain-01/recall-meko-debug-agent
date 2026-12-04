// Seed the Recall datapack: creates (or reuses) the `recall-debug` datapack,
// clears Recall-agent memories in it, adds the 8 incidents + 2 preferences,
// and uploads the 3 knowledge-base docs.
// Usage: MEKO_MCP_URL=... MEKO_TOKEN=... node server/seed.js [--datapack recall-debug]
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { MekoClient } from "./meko.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");

const mcpUrl = process.env.MEKO_MCP_URL || "http://127.0.0.1:7777/mcp";
const token = process.env.MEKO_TOKEN;
if (!token) {
  console.error("MEKO_TOKEN is required (get it with: meko token)");
  process.exit(1);
}
const wantedName = process.argv.includes("--datapack")
  ? process.argv[process.argv.indexOf("--datapack") + 1]
  : "recall-debug";

const seed = JSON.parse(readFileSync(join(root, "seed-data", "incidents.json"), "utf8"));
const client = new MekoClient({ mcpUrl, token });
await client.connect();
console.log(`Connected to Meko at ${mcpUrl}`);
console.log(`Tools available: ${[...client.tools].sort().join(", ")}`);

const conversationId = await client.createConversation({
  title: "Recall seeding",
  sessionId: `seed-${Date.now()}`,
});
console.log(`Conversation: ${conversationId}`);

// Find or create the datapack (REST create is simplest; MCP create needs a
// conversation too — both work. Use MCP so the whole flow is MCP-native.)
const packs = await client.listDatapacks(conversationId);
let pack = packs.find((p) => p.datapack_name === wantedName);
if (pack) {
  console.log(`Datapack '${wantedName}' exists: ${pack.datapack_id}`);
} else {
  const created = await client.createDatapack(conversationId, {
    name: wantedName,
    description: seed.datapackDescription,
  });
  const id = created?.datapack_id || created?.data?.datapack_id;
  pack = { datapack_id: id, datapack_name: wantedName };
  console.log(`Datapack '${wantedName}' created: ${id}`);
}
const datapackId = pack.datapack_id;

// Clean slate for Recall-agent memories in this datapack (idempotent reseed).
try {
  const del = await client.memoryDeleteAll(conversationId, { datapackId });
  console.log(`Cleared previous Recall memories: ${JSON.stringify(del).slice(0, 200)}`);
} catch (e) {
  console.log(`memory_delete_all skipped: ${e.message}`);
}

let added = 0;
for (const inc of seed.incidents) {
  const res = await client.memoryAdd(conversationId, { text: inc.text, datapackId });
  const id = res?.results?.[0]?.id || res?.id || "?";
  added++;
  console.log(`  + incident [${inc.tags.join(", ")}] -> ${id}`);
}
for (const pref of seed.preferences) {
  await client.memoryAdd(conversationId, { text: pref.text, datapackId });
  added++;
  console.log(`  + preference -> stored`);
}

const kbDir = join(root, "seed-data", "kb");
for (const file of readdirSync(kbDir).sort()) {
  const absPath = join(kbDir, file);
  try {
    const res = await client.knowledgeUpload(conversationId, {
      filename: file,
      bytes: readFileSync(absPath),
      path: absPath,
      datapackId,
    });
    console.log(`  + KB ${file}: ${res.already_uploaded ? "already uploaded" : "uploaded, state " + (res.state || res.document?.status || "?")}`);
  } catch (e) {
    console.log(`  ! KB ${file} failed: ${e.message}`);
  }
}

const desc = await client.describeDatapack(conversationId, datapackId);
console.log("\nDatapack now:", JSON.stringify(desc).slice(0, 500));
console.log(`\nSEEDED: ${added} memories into datapack '${wantedName}' (${datapackId})`);
console.log(`Run the app with MEKO_DATAPACK_ID=${datapackId}`);
await client.close();
