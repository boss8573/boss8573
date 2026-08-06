"use strict";

const { McpBridgeClient } = require("./mcpBridge");
const { createToolError, startMcpStdioServer } = require("./mcpProtocol");

function getRequiredEnv(name) {
  const value = String(process.env[name] || "").trim();
  return value || undefined;
}

function createChildToolCaller({ endpoint = getRequiredEnv("HUICE_MCP_BRIDGE_ENDPOINT"), token = getRequiredEnv("HUICE_MCP_BRIDGE_TOKEN") } = {}) {
  const bridge = new McpBridgeClient({ endpoint, token });
  return async (name, args) => {
    try {
      return await bridge.request("callTool", { name, arguments: args || {} });
    } catch (error) {
      return createToolError(error?.code || "MCP_BRIDGE_UNAVAILABLE", error?.message || String(error));
    }
  };
}

function startChildMcpServer(options = {}) {
  return startMcpStdioServer({
    ...options,
    callTool: options.callTool || createChildToolCaller(options),
    name: options.name || "huice-sql-runner",
    version: options.version || process.env.HUICE_MCP_SERVER_VERSION || "0.5.0",
    instructions: options.instructions || "慧查 SQL MCP：提供租户连接解析、连接选择和只读 SQL 查询；不提供登录工具。"
  });
}

if (require.main === module) {
  startChildMcpServer();
}

module.exports = { createChildToolCaller, startChildMcpServer };


