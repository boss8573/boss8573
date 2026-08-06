"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  McpBridgeClient,
  McpBridgeServer,
  makeEndpoint
} = require("../src/mcpBridge");

test("bridge client and server exchange authenticated requests", async (t) => {
  const server = new McpBridgeServer({
    endpoint: makeEndpoint(),
    handler: async (method, params) => ({ method, params, authenticated: true })
  });
  await server.start();
  const client = new McpBridgeClient({ endpoint: server.endpoint, token: server.token });
  t.after(() => {
    client.close();
    return server.stop();
  });

  const result = await client.request("callTool", {
    name: "huice_query_sql",
    arguments: { sql: "SELECT 1" }
  });
  assert.deepEqual(result, {
    method: "callTool",
    params: { name: "huice_query_sql", arguments: { sql: "SELECT 1" } },
    authenticated: true
  });
});

test("bridge rejects an invalid token", async (t) => {
  const server = new McpBridgeServer({
    endpoint: makeEndpoint(),
    handler: async () => ({ ok: true })
  });
  await server.start();
  const client = new McpBridgeClient({ endpoint: server.endpoint, token: "wrong-token" });
  t.after(() => {
    client.close();
    return server.stop();
  });

  await assert.rejects(
    () => client.request("callTool", {}),
    (error) => error.code === "BRIDGE_UNAUTHORIZED"
  );
});

test("bridge stop closes the server and removes the unix socket when applicable", async () => {
  const server = new McpBridgeServer({ endpoint: makeEndpoint(), handler: async () => ({}) });
  await server.start();
  await server.stop();
  assert.equal(server.started, false);
  assert.equal(server.server, undefined);
});
