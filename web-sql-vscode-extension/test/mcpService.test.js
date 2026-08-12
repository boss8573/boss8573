"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { HuiceMcpService, NOT_LOGGED_IN_MESSAGE, PROVIDER_ID } = require("../src/mcpService");

class FakeEventEmitter {
  constructor() {
    this.listeners = new Set();
    this.event = (listener) => {
      this.listeners.add(listener);
      return { dispose: () => this.listeners.delete(listener) };
    };
  }

  fire() {
    for (const listener of this.listeners) listener();
  }

  dispose() {
    this.listeners.clear();
  }
}

class FakeMcpStdioServerDefinition {
  constructor(label, command, args, env, version) {
    Object.assign(this, { label, command, args, env, version });
  }
}

function createFakeVscode() {
  const registrations = [];
  const vscode = {
    EventEmitter: FakeEventEmitter,
    McpStdioServerDefinition: FakeMcpStdioServerDefinition,
    lm: {
      registerMcpServerDefinitionProvider(id, provider) {
        registrations.push({ id, provider });
        return { dispose: () => {} };
      }
    }
  };
  return { vscode, registrations };
}

test("MCP service gates resolution and bridge calls on login state", async (t) => {
  let loggedIn = false;
  const calls = [];
  const { vscode, registrations } = createFakeVscode();
  const service = new HuiceMcpService({
    vscode,
    extensionPath: "C:\\extension",
    isAuthenticated: () => loggedIn,
    handleRequest: async (name, args) => {
      calls.push({ name, args });
      return { content: [{ type: "text", text: "ok" }], structuredContent: { ok: true } };
    }
  });
  t.after(async () => {
    service.dispose();
    await service.bridge.stop();
  });

  const definition = await service.start();
  const context = { subscriptions: [] };
  assert.equal(service.register(context), true);
  assert.equal(registrations[0].id, PROVIDER_ID);
  assert.deepEqual(await registrations[0].provider.provideMcpServerDefinitions(), [definition]);
  assert.equal(definition.env.HUICE_MCP_BRIDGE_ENDPOINT, service.bridge.endpoint);
  assert.equal(definition.env.HUICE_MCP_BRIDGE_TOKEN, service.bridge.token);

  await assert.rejects(
    () => registrations[0].provider.resolveMcpServerDefinition(definition),
    (error) => error.message === NOT_LOGGED_IN_MESSAGE
  );
  const notLoggedIn = await service.handleBridgeRequest("callTool", {
    name: "huice_query_sql",
    arguments: { sql: "SELECT 1" }
  });
  assert.equal(notLoggedIn.isError, true);
  assert.equal(notLoggedIn.structuredContent.error, "NOT_LOGGED_IN");

  loggedIn = true;
  const result = await service.handleBridgeRequest("callTool", {
    name: "huice_query_sql",
    arguments: { sql: "SELECT 1" }
  });
  assert.equal(result.structuredContent.ok, true);
  assert.deepEqual(calls, [{ name: "huice_query_sql", args: { sql: "SELECT 1" } }]);

  await assert.rejects(
    () => service.handleBridgeRequest("otherMethod", {}),
    (error) => error.code === "BRIDGE_METHOD_NOT_FOUND"
  );
});

test("MCP auth state notification fires provider change events", async (t) => {
  const { vscode, registrations } = createFakeVscode();
  const service = new HuiceMcpService({
    vscode,
    extensionPath: "C:\\extension",
    isAuthenticated: () => true,
    handleRequest: async () => ({})
  });
  t.after(async () => {
    service.dispose();
    await service.bridge.stop();
  });
  await service.start();
  service.register({ subscriptions: [] });

  let fired = 0;
  registrations[0].provider.onDidChangeMcpServerDefinitions(() => { fired += 1; });
  service.notifyAuthStateChanged();
  assert.equal(fired, 1);
});


test("MCP service exposes copyable client connection configs", async (t) => {
  const { vscode } = createFakeVscode();
  const service = new HuiceMcpService({
    vscode,
    extensionPath: "C:\\extension",
    version: "9.9.9",
    authToken: "persistent-test-token",
    isAuthenticated: () => false,
    handleRequest: async () => ({})
  });
  t.after(async () => {
    service.dispose();
    await service.bridge.stop();
  });
  await service.start();

  const generic = service.getClientConfig();
  assert.match(generic.mcpServers["huice-sql-runner"].url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  assert.equal(generic.mcpServers["huice-sql-runner"].headers.Authorization, `Bearer ${service.httpServer.token}`);
  assert.equal(service.httpServer.token, "persistent-test-token");
  assert.equal(generic.mcpServers["huice-sql-runner"].headers.Authorization, "Bearer persistent-test-token");

  const vscodeConfig = service.getClientConfig("vscode");
  assert.equal(vscodeConfig.servers["huice-sql-runner"].type, "http");
  assert.equal(vscodeConfig.servers["huice-sql-runner"].url, generic.mcpServers["huice-sql-runner"].url);
  assert.equal(vscodeConfig.servers["huice-sql-runner"].headers.Authorization, generic.mcpServers["huice-sql-runner"].headers.Authorization);

  const stdioConfig = service.getClientConfig("stdio");
  assert.equal(stdioConfig.mcpServers["huice-sql-runner"].command, process.execPath);
  assert.deepEqual(stdioConfig.mcpServers["huice-sql-runner"].args, ["C:\\extension\\src\\mcpServer.js"]);
  assert.equal(stdioConfig.mcpServers["huice-sql-runner"].env.HUICE_MCP_SERVER_VERSION, "9.9.9");
  assert.match(service.getConnectionHelp(), /Streamable HTTP/);
  assert.match(service.getConnectionHelp(), /huice_query_sql/);
  assert.match(service.getConnectionHelp(), /does not add an outer LIMIT/);
  assert.match(service.getConnectionHelp(), /no client-side row-limit parameter/);
  assert.doesNotMatch(service.getConnectionHelp(), /huice_set_connection\.limit/);
  assert.doesNotMatch(service.getConnectionHelp(), /huice_query_sql\.limit/);
});
