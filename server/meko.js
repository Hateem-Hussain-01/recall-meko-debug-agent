// Meko MCP client for Recall.
// Speaks MCP (Streamable HTTP) to Meko — local binary or Meko Cloud — using
// the official @modelcontextprotocol/sdk. Meko is Recall's ONLY persistence
// layer: memories, knowledge, conversations and traces all live in the datapack.
//
// Verified against local Meko 1.20261126.1 (2026-12-04):
//  - every tool call must carry a conversation_id (create one first)
//  - datapack_id is optional and defaults to the default datapack
//  - context_search returns { results: { memory, knowledge_base, conversation },
//    token_savings: { total_tokens, memory: { tokens_sent, tokens_saved } } }
//  - the `scope` argument is retired — never send it
//  - selflearning_* and track_token_usage are NOT registered on the local
//    build; feature-detect them and degrade gracefully.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export const AGENT_ID = "recall";

function textOf(result) {
  if (!result || !Array.isArray(result.content)) return "";
  return result.content
    .filter((c) => c.type === "text")
    .map((c) => c.text)
    .join("\n");
}

function parseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { _raw: text };
  }
}

export class MekoClient {
  constructor({ mcpUrl, token }) {
    this.mcpUrl = mcpUrl;
    this.token = token;
    this.client = null;
    this.tools = new Set();
    this.connecting = null;
  }

  async connect() {
    if (this.client) return this.client;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const client = new Client(
        { name: "recall", version: "1.0.0" },
        { capabilities: {} },
      );
      const transport = new StreamableHTTPClientTransport(new URL(this.mcpUrl), {
        requestInit: {
          headers: {
            Authorization: `Bearer ${this.token}`,
            "User-Agent": "recall/1.0.0",
          },
        },
      });
      await client.connect(transport);
      const listed = await client.listTools();
      for (const t of listed.tools || []) this.tools.add(t.name);
      this.client = client;
      return client;
    })();
    return this.connecting;
  }

  hasTool(name) {
    return this.tools.has(name);
  }

  async call(name, args) {
    await this.connect();
    if (!this.tools.has(name)) {
      const err = new Error(`Meko tool not available on this deployment: ${name}`);
      err.code = "TOOL_UNAVAILABLE";
      throw err;
    }
    const result = await this.client.callTool({ name, arguments: args || {} });
    if (result.isError) {
      const err = new Error(`Meko tool ${name} failed: ${textOf(result).slice(0, 300)}`);
      err.code = "TOOL_ERROR";
      throw err;
    }
    return parseJson(textOf(result));
  }

  // --- conversations -------------------------------------------------------
  async createConversation({ title, sessionId, datapackId } = {}) {
    const args = { agent_id: AGENT_ID, title: title || "Recall session" };
    if (sessionId) args.session_id = sessionId;
    if (datapackId) args.datapack_id = datapackId;
    const res = await this.call("conversation_create", args);
    return res?.id || res?.conversation_id || res?.data?.conversation_id || null;
  }

  async addMessage(conversationId, { input, output, datapackId, plan } = {}) {
    const args = { conversation_id: conversationId, agent_id: AGENT_ID };
    if (input) args.input = input;
    if (output) args.output = output;
    if (plan) args.plan = plan;
    if (datapackId) args.datapack_id = datapackId;
    return this.call("conversation_add_message", args);
  }

  async listConversations(conversationId, { datapackId, limit = 10 } = {}) {
    const args = { conversation_id: conversationId, agent_id: AGENT_ID, limit };
    if (datapackId) args.datapack_id = datapackId;
    return this.call("conversation_list", args);
  }

  // --- datapacks -----------------------------------------------------------
  async listDatapacks(conversationId) {
    const res = await this.call("datapack_list", { conversation_id: conversationId });
    if (Array.isArray(res)) return res;
    return res?.data?.items || res?.items || [];
  }

  async describeDatapack(conversationId, datapackId) {
    const args = { conversation_id: conversationId };
    if (datapackId) args.datapack_id = datapackId;
    return this.call("datapack_describe", args);
  }

  async createDatapack(conversationId, { name, description }) {
    return this.call("datapack_create", {
      conversation_id: conversationId,
      name,
      description: description || "",
    });
  }

  // --- memory --------------------------------------------------------------
  async contextSearch(conversationId, { query, datapackId, limit = 5 }) {
    const args = { conversation_id: conversationId, query, limit, agent_id: AGENT_ID };
    if (datapackId) args.datapack_id = datapackId;
    return this.call("context_search", args);
  }

  async memorySearch(conversationId, { query, datapackId, limit = 5 }) {
    const args = { conversation_id: conversationId, query, limit, agent_id: AGENT_ID };
    if (datapackId) args.datapack_id = datapackId;
    return this.call("memory_search", args);
  }

  async memoryAdd(conversationId, { text, datapackId, metadata } = {}) {
    const args = { conversation_id: conversationId, agent_id: AGENT_ID, text };
    if (datapackId) args.datapack_id = datapackId;
    if (metadata) args.metadata = metadata;
    return this.call("memory_add", args);
  }

  async memoryGetAll(conversationId, { datapackId, promoted = false, page = 1, pageSize = 20 } = {}) {
    const args = {
      conversation_id: conversationId,
      agent_id: AGENT_ID,
      promoted,
      page,
      page_size: pageSize,
    };
    if (datapackId) args.datapack_id = datapackId;
    return this.call("memory_get_all", args);
  }

  async memoryPromote(conversationId, { memoryIds, datapackId }) {
    const args = {
      conversation_id: conversationId,
      agent_id: AGENT_ID,
      memory_ids: memoryIds,
    };
    if (datapackId) args.datapack_id = datapackId;
    return this.call("memory_promote", args);
  }

  async memoryDeleteAll(conversationId, { datapackId } = {}) {
    const args = { conversation_id: conversationId, agent_id: AGENT_ID };
    if (datapackId) args.datapack_id = datapackId;
    return this.call("memory_delete_all", args);
  }

  // --- knowledge base ------------------------------------------------------
  async knowledgeSearch(conversationId, { query, datapackId, limit = 5 }) {
    const args = { conversation_id: conversationId, query, limit, agent_id: AGENT_ID };
    if (datapackId) args.datapack_id = datapackId;
    return this.call("knowledgebase_search", args);
  }

  // Presigned-URL upload flow: ask Meko for a URL, POST the bytes, poll status.
  // When a local file path is given and the deployment offers it, use
  // knowledgebase_upload_file instead (the server reads the file directly).
  async knowledgeUpload(conversationId, { filename, bytes, path, datapackId }) {
    if (path && this.hasTool("knowledgebase_upload_file")) {
      const args = { conversation_id: conversationId, path };
      if (datapackId) args.datapack_id = datapackId;
      return this.call("knowledgebase_upload_file", args);
    }
    const crypto = await import("node:crypto");
    const contentHash = crypto.createHash("sha256").update(bytes).digest("hex");
    const head = Buffer.from(bytes.subarray(0, 3072)).toString("base64");
    const args = {
      conversation_id: conversationId,
      filename,
      size: bytes.length,
      content_hash: contentHash,
      content_head_base64: head,
    };
    if (datapackId) args.datapack_id = datapackId;
    const res = await this.call("knowledgebase_upload_document", args);
    if (res?.already_uploaded) return { already_uploaded: true, ...res };
    const uploadUrl = res?.upload_url || res?.data?.upload_url || res?.url;
    if (!uploadUrl) throw new Error(`No upload URL returned: ${JSON.stringify(res).slice(0, 300)}`);
    // S3-style presigned POST: fields + file in one multipart form.
    const form = new FormData();
    for (const [k, v] of Object.entries(res.fields || {})) form.append(k, v);
    form.append("file", new Blob([bytes]), filename);
    const post = await fetch(uploadUrl, { method: "POST", body: form });
    if (!post.ok) throw new Error(`Knowledge upload POST failed: ${post.status}`);
    const key = res?.key || res?.document_key || res?.data?.key;
    return { uploaded: true, key, response: res };
  }

  async knowledgeDocumentStatus(conversationId, { documentKey, datapackId }) {
    const args = { conversation_id: conversationId, document_key: documentKey };
    if (datapackId) args.datapack_id = datapackId;
    return this.call("knowledgebase_document_status", args);
  }

  // --- self-learning (only where the deployment enables it) ---------------
  async selfLearningStatus(conversationId, { datapackId } = {}) {
    if (!this.hasTool("selflearning_status")) return { unavailable: true };
    const args = { conversation_id: conversationId };
    if (datapackId) args.datapack_id = datapackId;
    return this.call("selflearning_status", args);
  }

  async selfLearningVerify(conversationId, { logId, datapackId } = {}) {
    if (!this.hasTool("selflearning_verify")) return { unavailable: true };
    const args = { conversation_id: conversationId };
    if (logId) args.log_id = logId;
    if (datapackId) args.datapack_id = datapackId;
    return this.call("selflearning_verify", args);
  }

  async trackTokenUsage(conversationId, { inputTokens, outputTokens, model, datapackId } = {}) {
    if (!this.hasTool("track_token_usage")) return { unavailable: true };
    const args = {
      conversation_id: conversationId,
      name: "llm-diagnosis",
      input_tokens: inputTokens || 0,
      output_tokens: outputTokens || 0,
      total_tokens: (inputTokens || 0) + (outputTokens || 0),
      model: model || "unknown",
    };
    if (datapackId) args.datapack_id = datapackId;
    return this.call("track_token_usage", args);
  }

  async close() {
    if (this.client) {
      try {
        await this.client.close();
      } catch {
        /* ignore */
      }
      this.client = null;
      this.connecting = null;
      this.tools = new Set();
    }
  }
}
