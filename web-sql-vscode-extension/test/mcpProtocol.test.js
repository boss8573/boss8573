"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MCP_TOOLS,
  McpProtocolServer,
  createToolError
} = require("../src/mcpProtocol");

test("MCP advertises only tenant, connection and query tools", async () => {
  const calls = [];
  const server = new McpProtocolServer({
    callTool: async (name, args) => {
      calls.push({ name, args });
      return { ok: true, name, args };
    }
  });

  const initialize = await server.handleMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26" }
  });
  assert.equal(initialize.result.protocolVersion, "2025-03-26");
  assert.equal(initialize.result.serverInfo.name, "huice-sql-runner");

  const list = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const names = list.result.tools.map((tool) => tool.name);
  assert.deepEqual(names, [
    "huice_resolve_tenant",
    "huice_set_connection",
    "huice_query_sql"
  ]);
  assert.equal(names.includes("login"), false);
  assert.equal(names.includes("huice_login"), false);
  assert.deepEqual(names, MCP_TOOLS.map((tool) => tool.name));
  const setConnection = list.result.tools.find((tool) => tool.name === "huice_set_connection");
  const query = list.result.tools.find((tool) => tool.name === "huice_query_sql");
  assert.equal(Object.prototype.hasOwnProperty.call(setConnection.inputSchema.properties, "limit"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(query.inputSchema.properties, "limit"), false);
  assert.match(setConnection.description, /does not add a client-side outer LIMIT/);
  assert.match(query.description, /without an added outer LIMIT/);
});

test("MCP routes tools/call and returns structured tool errors", async () => {
  const server = new McpProtocolServer({
    callTool: async (name, args) => {
      if (name === "huice_query_sql") return { rows: [{ id: 1 }], args };
      return createToolError("NOT_LOGGED_IN", "Please log in first.", { loggedIn: false });
    }
  });

  const success = await server.handleMessage({
    jsonrpc: "2.0",
    id: "query-1",
    method: "tools/call",
    params: { name: "huice_query_sql", arguments: { sql: "SELECT 1" } }
  });
  assert.equal(success.result.isError, undefined);
  assert.deepEqual(success.result.structuredContent.rows, [{ id: 1 }]);
  assert.match(success.result.content[0].text, /SELECT 1/);

  const error = await server.handleMessage({
    jsonrpc: "2.0",
    id: "login-guard",
    method: "tools/call",
    params: { name: "huice_set_connection", arguments: {} }
  });
  assert.equal(error.result.isError, true);
  assert.equal(error.result.structuredContent.error, "NOT_LOGGED_IN");
  assert.equal(error.result.structuredContent.loggedIn, false);
});

test("MCP ignores notifications and rejects malformed requests", async () => {
  const server = new McpProtocolServer({ callTool: async () => ({ ok: true }) });
  assert.equal(await server.handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" }), null);

  const invalid = await server.handleMessage({ id: 1, method: "ping" });
  assert.equal(invalid.error.code, -32600);

  const unknown = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "unknown/method" });
  assert.equal(unknown.error.code, -32601);
});
