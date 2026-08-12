"use strict";

const path = require("node:path");
const { McpBridgeServer } = require("./mcpBridge");
const { McpHttpServer } = require("./mcpHttpServer");
const { createToolError } = require("./mcpProtocol");

const PROVIDER_ID = "local.huice-sql-runner.mcp";
const SERVER_NAME = "huice-sql-runner";
const NOT_LOGGED_IN_MESSAGE = "Not logged in: complete email verification login in the Huice SQL sidebar first. MCP does not provide a login tool.";

class HuiceMcpService {
  constructor({
    vscode,
    extensionPath,
    version = "0.9.0",
    isAuthenticated,
    handleRequest,
    httpHost = "127.0.0.1",
    httpPort = 0,
    httpPath = "/mcp",
    authToken,
    logger
  } = {}) {
    if (!vscode) throw new TypeError("vscode is required");
    if (typeof isAuthenticated !== "function") throw new TypeError("isAuthenticated must be a function");
    if (typeof handleRequest !== "function") throw new TypeError("handleRequest must be a function");
    this.vscode = vscode;
    this.extensionPath = extensionPath;
    this.version = version;
    this.isAuthenticated = isAuthenticated;
    this.handleRequest = handleRequest;
    this.logger = typeof logger === "function" ? logger : () => {};
    this.bridge = new McpBridgeServer({ handler: (method, params) => this.handleBridgeRequest(method, params) });
    this.httpServer = new McpHttpServer({
      callTool: (name, args) => this.handleToolRequest(name, args),
      name: SERVER_NAME,
      version: this.version,
      instructions: "Huice SQL MCP server. Complete email login in the Huice SQL sidebar before calling tools. Only read-only SELECT/WITH SQL is accepted; the extension sends the validated query without adding a client-side outer LIMIT, while backend-side limits still apply.",
      host: httpHost,
      port: httpPort,
      path: httpPath,
      token: authToken,
      logger: (message) => this.logger(message)
    });
    this.definition = undefined;
    this.serverScript = undefined;
    this.serverCommand = process.execPath;
    this.serverEnv = undefined;
    this.emitter = undefined;
    this.registration = undefined;
  }

  async start() {
    await this.bridge.start();
    try {
      await this.httpServer.start();
      this.definition = this.createDefinition();
      return this.definition;
    } catch (error) {
      await this.bridge.stop();
      throw error;
    }
  }

  createDefinition() {
    const serverScript = path.join(this.extensionPath, "src", "mcpServer.js");
    const env = {
      HUICE_MCP_BRIDGE_ENDPOINT: this.bridge.endpoint,
      HUICE_MCP_BRIDGE_TOKEN: this.bridge.token,
      HUICE_MCP_SERVER_VERSION: this.version,
      ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE || "1"
    };
    this.serverScript = serverScript;
    this.serverCommand = process.execPath;
    this.serverEnv = env;
    if (typeof this.vscode.McpStdioServerDefinition !== "function") {
      return { label: "Huice SQL MCP", command: this.serverCommand, args: [serverScript], env, version: this.version };
    }
    return new this.vscode.McpStdioServerDefinition("Huice SQL MCP", this.serverCommand, [serverScript], env, this.version);
  }

  getServerLaunch() {
    if (!this.serverScript || !this.serverEnv) this.createDefinition();
    return {
      command: this.serverCommand || process.execPath,
      args: [this.serverScript || path.join(this.extensionPath, "src", "mcpServer.js")],
      env: { ...(this.serverEnv || {}) }
    };
  }

  getHttpConnectionInfo() {
    return this.httpServer.connectionInfo();
  }

  getClientConfig(format = "mcpServers") {
    const serverName = SERVER_NAME;
    if (format === "stdio") {
      return { mcpServers: { [serverName]: this.getServerLaunch() } };
    }

    const connection = this.getHttpConnectionInfo();
    const httpServer = {
      url: connection.url,
      headers: { Authorization: connection.authorization }
    };
    if (format === "vscode") {
      return {
        servers: {
          [serverName]: {
            type: "http",
            ...httpServer
          }
        }
      };
    }
    if (format === "sse") {
      return {
        mcpServers: {
          [serverName]: {
            url: connection.sseUrl,
            headers: { Authorization: connection.authorization }
          }
        }
      };
    }
    return { mcpServers: { [serverName]: httpServer } };
  }

  getConnectionHelp() {
    const generic = this.getClientConfig("mcpServers");
    const vscode = this.getClientConfig("vscode");
    const sse = this.getClientConfig("sse");
    const stdio = this.getClientConfig("stdio");
    const connection = this.getHttpConnectionInfo();
    return [
      "Huice SQL MCP server connection guide",
      "",
      "Transport: Streamable HTTP (local server)",
      `URL: ${connection.url}`,
      `Authorization: ${connection.authorization}`,
      "",
      "Notes:",
      "- Keep VS Code and the Huice SQL extension running while using MCP.",
      "- This is a local loopback server. It listens on 127.0.0.1 and is not a public internet service.",
      "- The bearer token is persistent. Set huiceSql.mcpAuthToken to a fixed token or let the extension generate and store one in VS Code SecretStorage.",
      "- Set huiceSql.mcpHttpPort to a fixed port to keep the URL stable across restarts; port 0 may choose a new port each start.",
      "- MCP does not provide login. Before email login in the sidebar, tool calls return NOT_LOGGED_IN.",
      "- Do not use the Trae/VS Code executable as the command. HTTP clients do not start a local JavaScript process, so paths containing spaces are no longer a problem.",
      "- The extension does not add an outer LIMIT; MCP has no client-side row-limit parameter, and backend-side limits still apply.",
      "",
      "Generic HTTP MCP clients (Trae / Cursor / other mcpServers clients):",
      JSON.stringify(generic, null, 2),
      "",
      "VS Code .vscode/mcp.json HTTP config:",
      JSON.stringify(vscode, null, 2),
      "",
      "Legacy SSE config (for clients that only support SSE):",
      JSON.stringify(sse, null, 2),
      "",
      "Legacy stdio fallback:",
      JSON.stringify(stdio, null, 2),
      "",
      "Tools: huice_resolve_tenant, huice_set_connection, huice_query_sql"
    ].join("\n");
  }

  register(context) {
    const register = this.vscode?.lm?.registerMcpServerDefinitionProvider;
    if (typeof register !== "function") {
      this.logger("This VS Code version does not support MCP Server Definition Provider. The local HTTP MCP server and manual connection configs are still available.");
      return false;
    }
    this.emitter = new this.vscode.EventEmitter();
    const provider = {
      onDidChangeMcpServerDefinitions: this.emitter.event,
      provideMcpServerDefinitions: async () => this.definition ? [this.definition] : [],
      resolveMcpServerDefinition: async (server) => {
        if (!this.isAuthenticated()) throw new Error(NOT_LOGGED_IN_MESSAGE);
        return server;
      }
    };
    this.registration = register.call(this.vscode.lm, PROVIDER_ID, provider);
    context?.subscriptions?.push(this.registration, this.emitter);
    return true;
  }

  async handleToolRequest(name, args) {
    if (!this.isAuthenticated()) {
      return createToolError("NOT_LOGGED_IN", NOT_LOGGED_IN_MESSAGE, { loggedIn: false });
    }
    return this.handleRequest(name, args || {});
  }

  async handleBridgeRequest(method, params) {
    if (method !== "callTool") {
      const error = new Error(`MCP bridge method not found: ${String(method || "")}`);
      error.code = "BRIDGE_METHOD_NOT_FOUND";
      throw error;
    }
    return this.handleToolRequest(params?.name, params?.arguments || {});
  }

  notifyAuthStateChanged() {
    try { this.emitter?.fire(); } catch (error) { this.logger(`Failed to refresh MCP server definitions: ${error.message || error}`); }
  }

  dispose() {
    try { this.registration?.dispose(); } catch { /* ignore */ }
    try { this.emitter?.dispose(); } catch { /* ignore */ }
    this.registration = undefined;
    this.emitter = undefined;
    void Promise.allSettled([this.bridge.stop(), this.httpServer.stop()]);
  }
}

module.exports = { HuiceMcpService, NOT_LOGGED_IN_MESSAGE, PROVIDER_ID, SERVER_NAME };
