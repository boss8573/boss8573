"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { McpHttpServer } = require("../src/mcpHttpServer");

async function postJson(url, headers, value) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(value)
  });
  return { response, body: await response.json().catch(() => undefined) };
}

test("HTTP MCP server serves Streamable HTTP JSON-RPC with bearer auth", async (t) => {
  const calls = [];
  const server = new McpHttpServer({
    callTool: async (name, args) => {
      calls.push({ name, args });
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: { ok: true }
      };
    }
  });
  await server.start();
  t.after(() => server.stop());

  const info = server.connectionInfo();
  const unauthenticated = await postJson(info.url, {}, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26" }
  });
  assert.equal(unauthenticated.response.status, 401);
  assert.equal(unauthenticated.body.error, "UNAUTHORIZED");

  const headers = { Authorization: info.authorization };
  const initialized = await postJson(info.url, headers, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26" }
  });
  assert.equal(initialized.response.status, 200);
  assert.equal(initialized.body.result.protocolVersion, "2025-03-26");
  assert.equal(initialized.response.headers.get("mcp-protocol-version"), "2025-03-26");

  const listed = await postJson(info.url, headers, {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
    params: {}
  });
  assert.equal(listed.response.status, 200);
  assert.ok(listed.body.result.tools.some((tool) => tool.name === "huice_query_sql"));

  const called = await postJson(info.url, headers, {
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "huice_query_sql", arguments: { sql: "SELECT 1" } }
  });
  assert.equal(called.response.status, 200);
  assert.equal(called.body.result.structuredContent.ok, true);
  assert.deepEqual(calls, [{ name: "huice_query_sql", args: { sql: "SELECT 1" } }]);
});

test("HTTP MCP server accepts non-loopback origins when the bearer token is valid", async (t) => {
  const server = new McpHttpServer({ callTool: async () => ({ ok: true }) });
  await server.start();
  t.after(() => server.stop());

  const info = server.connectionInfo();
  const response = await postJson(info.url, {
    Authorization: info.authorization,
    Origin: "https://trae.ai"
  }, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18" }
  });
  assert.equal(response.response.status, 200);
  assert.equal(response.body.result.serverInfo.name, "huice-sql-runner");
});

test("HTTP MCP server supports legacy SSE endpoint handoff", async (t) => {
  const server = new McpHttpServer({ callTool: async () => ({ ok: true }) });
  await server.start();
  t.after(() => server.stop());
  const info = server.connectionInfo();

  const controller = new AbortController();
  const response = await fetch(info.sseUrl, {
    headers: { Authorization: info.authorization, Accept: "text/event-stream" },
    signal: controller.signal
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/event-stream/);
  const reader = response.body.getReader();
  const first = await reader.read();
  const text = Buffer.from(first.value || []).toString("utf8");
  assert.match(text, /event: endpoint/);
  assert.match(text, /sessionId=/);
  controller.abort();
});

test("HTTP MCP server uses an explicit persistent bearer token", async (t) => {
  const server = new McpHttpServer({
    callTool: async () => ({ ok: true }),
    token: "persistent-test-token"
  });
  await server.start();
  t.after(() => server.stop());

  const info = server.connectionInfo();
  assert.equal(info.token, "persistent-test-token");
  assert.equal(info.authorization, "Bearer persistent-test-token");

  const wrong = await postJson(info.url, { Authorization: "Bearer wrong-token" }, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {}
  });
  assert.equal(wrong.response.status, 401);

  const ok = await postJson(info.url, { Authorization: info.authorization }, {
    jsonrpc: "2.0",
    id: 2,
    method: "initialize",
    params: {}
  });
  assert.equal(ok.response.status, 200);
});
