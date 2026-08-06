"use strict";

const MCP_PROTOCOL_VERSION = "2025-06-18";
const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-06-18",
  "2025-03-26",
  "2024-11-05"
]);
const MCP_SERVER_NAME = "huice-sql-runner";

const MCP_TOOLS = Object.freeze([
  {
    name: "huice_resolve_tenant",
    title: "根据租户解析数据源和数据库",
    description: "传入租户名称、租户 ID，或网页端租户文本，返回租户 ID、所属数据源和数据库。需要先在慧查 SQL 插件中完成邮箱登录。",
    inputSchema: {
      type: "object",
      properties: {
        tenant: {
          description: "租户名称、租户 ID，或类似 1785485703672-sidNo-租户名称 的网页端文本。",
          anyOf: [{ type: "string" }, { type: "integer" }]
        }
      },
      required: ["tenant"],
      additionalProperties: false
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    }
  },
  {
    name: "huice_set_connection",
    title: "选择慧查 SQL 连接",
    description: "Select the data source, database, SQL timeout, and sqlCheck. The extension does not add a client-side outer LIMIT; any backend-side limits still apply.",
    inputSchema: {
      type: "object",
      properties: {
        dataSource: { type: "string", description: "后端真实数据源 ID，例如 doris7_read。" },
        database: { type: "string", description: "数据库名称；Doris 通常为 hjy_dw，MySQL 通常为 hjy。" },
        runTimeOut: { type: "integer", minimum: 1, maximum: 3600, description: "后端 SQL 超时时间，单位为秒。" },
        sqlCheck: { type: "boolean", description: "是否向后端发送 sqlCheck=true。" },
      },
      required: ["dataSource", "database"],
      additionalProperties: false
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    }
  },
  {
    name: "huice_query_sql",
    title: "执行只读 SQL",
    description: "Execute one read-only SELECT/WITH query. The actual SQL sent without an added outer LIMIT is returned.",
    inputSchema: {
      type: "object",
      properties: {
        sql: { type: "string", description: "待执行的单条 SELECT 或 WITH 查询。" },
        dataSource: { type: "string", description: "可选；提供时先切换到该数据源。" },
        database: { type: "string", description: "可选；提供时先切换到该数据库。" },
        runTimeOut: { type: "integer", minimum: 1, maximum: 3600, description: "可选；覆盖当前 SQL 超时时间，单位为秒。" },
        sqlCheck: { type: "boolean", description: "可选；覆盖当前 sqlCheck。" },
      },
      required: ["sql"],
      additionalProperties: false
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false
    }
  }
]);

function chooseProtocolVersion(requested) {
  const value = String(requested || "");
  return SUPPORTED_PROTOCOL_VERSIONS.has(value) ? value : MCP_PROTOCOL_VERSION;
}

function jsonRpcError(id, code, message, data) {
  const response = { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
  if (data !== undefined) response.error.data = data;
  return response;
}

function stringifyToolValue(value) {
  if (typeof value === "string") return value;
  try { return JSON.stringify(value ?? {}, null, 2); } catch { return String(value); }
}

function createToolResult(structuredContent, { isError = false, text } = {}) {
  return {
    content: [{ type: "text", text: text === undefined ? stringifyToolValue(structuredContent) : String(text) }],
    structuredContent,
    ...(isError ? { isError: true } : {})
  };
}

function createToolError(code, message, details = {}) {
  return createToolResult({
    error: String(code || "MCP_TOOL_ERROR"),
    message: String(message || "MCP 工具调用失败。"),
    ...details
  }, { isError: true, text: String(message || "MCP 工具调用失败。") });
}

class McpProtocolServer {
  constructor({ callTool, name = MCP_SERVER_NAME, version = "0.7.0", instructions = "慧查 SQL MCP：提供租户连接解析、连接选择和只读 SQL 查询；不提供登录工具。" } = {}) {
    if (typeof callTool !== "function") throw new TypeError("callTool must be a function");
    this.callTool = callTool;
    this.name = name;
    this.version = version;
    this.instructions = instructions;
    this.protocolVersion = MCP_PROTOCOL_VERSION;
  }

  async handleMessage(message) {
    if (!message || typeof message !== "object") return jsonRpcError(null, -32600, "Invalid Request");
    const id = Object.prototype.hasOwnProperty.call(message, "id") ? message.id : undefined;
    const isNotification = id === undefined || id === null;
    const respond = (result) => isNotification ? null : { jsonrpc: "2.0", id, result };
    const fail = (code, text, data) => isNotification ? null : jsonRpcError(id, code, text, data);

    if (message.jsonrpc !== "2.0") return fail(-32600, "Invalid Request");
    const method = String(message.method || "");
    if (method === "notifications/initialized" || method === "notifications/cancelled") return null;
    if (method === "ping") return respond({});

    if (method === "initialize") {
      const requested = message.params && message.params.protocolVersion;
      this.protocolVersion = chooseProtocolVersion(requested);
      return respond({
        protocolVersion: this.protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: this.name, version: this.version },
        instructions: this.instructions
      });
    }

    if (method === "tools/list") {
      return respond({ tools: MCP_TOOLS });
    }

    if (method === "tools/call") {
      const params = message.params && typeof message.params === "object" ? message.params : {};
      const name = String(params.name || "").trim();
      if (!name) return fail(-32602, "tools/call requires a tool name");
      const args = params.arguments === undefined ? {} : params.arguments;
      if (!args || typeof args !== "object" || Array.isArray(args)) return fail(-32602, "tools/call arguments must be an object");
      try {
        const result = await this.callTool(name, args);
        return respond(result && Array.isArray(result.content) ? result : createToolResult(result));
      } catch (error) {
        return respond(createToolError(error?.code || "MCP_TOOL_ERROR", error?.message || String(error)));
      }
    }

    if (isNotification) return null;
    return fail(-32601, `Method not found: ${method}`);
  }
}

function startMcpStdioServer({ callTool, input = process.stdin, output = process.stdout, errorOutput = process.stderr, name, version, instructions } = {}) {
  const server = new McpProtocolServer({ callTool, name, version, instructions });
  let buffer = "";
  let chain = Promise.resolve();
  const write = (message) => {
    if (!message) return;
    output.write(`${JSON.stringify(message)}\n`);
  };
  const processLine = (line) => {
    const text = String(line || "").trim();
    if (!text) return;
    let message;
    try { message = JSON.parse(text); } catch (error) {
      write(jsonRpcError(null, -32700, "Parse error", { message: error.message }));
      return;
    }
    chain = chain.then(async () => {
      try { write(await server.handleMessage(message)); }
      catch (error) { write(jsonRpcError(message.id ?? null, -32603, "Internal error", { message: error.message || String(error) })); }
    }).catch((error) => errorOutput?.write(`[mcp] ${error.stack || error.message || error}\n`));
  };
  input.setEncoding?.("utf8");
  input.on("data", (chunk) => {
    buffer += String(chunk);
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      processLine(line.replace(/\r$/, ""));
    }
  });
  input.on("end", () => {
    if (buffer.trim()) processLine(buffer);
  });
  return server;
}

module.exports = {
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_NAME,
  MCP_TOOLS,
  SUPPORTED_PROTOCOL_VERSIONS,
  McpProtocolServer,
  chooseProtocolVersion,
  createToolError,
  createToolResult,
  jsonRpcError,
  startMcpStdioServer,
  stringifyToolValue
};


