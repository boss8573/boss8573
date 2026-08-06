"use strict";

const crypto = require("node:crypto");
const http = require("node:http");
const { URL } = require("node:url");
const {
  McpProtocolServer,
  createToolError,
  jsonRpcError
} = require("./mcpProtocol");

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 0;
const DEFAULT_PATH = "/mcp";
const DEFAULT_MAX_BODY_BYTES = 8 * 1024 * 1024;
const DEFAULT_KEEP_ALIVE_MS = 25_000;

function normalizePath(value, fallback = DEFAULT_PATH) {
  const raw = String(value || fallback).trim();
  if (!raw || raw === "/") return fallback;
  return `/${raw.replace(/^\/+|\/+$/g, "")}`;
}

function makeToken() {
  return crypto.randomBytes(32).toString("hex");
}

function timingSafeEqualText(left, right) {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

function getBearerToken(request) {
  const value = String(request.headers.authorization || "").trim();
  const match = /^Bearer\s+(.+)$/i.exec(value);
  return match ? match[1].trim() : "";
}

function isLoopbackOrigin(origin) {
  const value = String(origin || "").trim();
  if (!value || value === "null") return true;
  try {
    const parsed = new URL(value);
    return parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]";
  } catch {
    return false;
  }
}

function writeJson(response, statusCode, value, extraHeaders = {}) {
  if (response.headersSent) return;
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders
  });
  response.end(JSON.stringify(value));
}

function writeSse(response, event, value) {
  if (response.destroyed) return;
  const data = typeof value === "string" ? value : JSON.stringify(value);
  response.write(`event: ${event}\ndata: ${data}\n\n`);
}

class McpHttpServer {
  constructor({
    callTool,
    name = "huice-sql-runner",
    version = "0.5.0",
    instructions,
    host = DEFAULT_HOST,
    port = DEFAULT_PORT,
    path = DEFAULT_PATH,
    token = makeToken(),
    maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
    keepAliveMs = DEFAULT_KEEP_ALIVE_MS,
    logger
  } = {}) {
    if (typeof callTool !== "function") throw new TypeError("callTool must be a function");
    this.host = String(host || DEFAULT_HOST).trim() || DEFAULT_HOST;
    this.requestedPort = Number.isInteger(Number(port)) ? Number(port) : DEFAULT_PORT;
    if (this.requestedPort < 0 || this.requestedPort > 65535) throw new RangeError("port must be between 0 and 65535");
    this.path = normalizePath(path);
    this.ssePath = "/sse";
    this.messagePath = "/message";
    this.token = String(token || makeToken());
    this.maxBodyBytes = Math.max(1024, Number(maxBodyBytes) || DEFAULT_MAX_BODY_BYTES);
    this.keepAliveMs = Math.max(1000, Number(keepAliveMs) || DEFAULT_KEEP_ALIVE_MS);
    this.logger = typeof logger === "function" ? logger : () => {};
    this.protocol = new McpProtocolServer({ callTool, name, version, instructions });
    this.server = http.createServer((request, response) => {
      void this.handleRequest(request, response);
    });
    this.started = false;
    this.port = undefined;
    this.sseClients = new Map();
  }

  async start() {
    if (this.started) return this.connectionInfo();
    await new Promise((resolve, reject) => {
      const onError = (error) => {
        this.server.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        this.server.off("error", onError);
        resolve();
      };
      this.server.once("error", onError);
      this.server.once("listening", onListening);
      this.server.listen({ host: this.host, port: this.requestedPort });
    });
    const address = this.server.address();
    this.port = address && typeof address === "object" ? address.port : this.requestedPort;
    this.started = true;
    this.logger(`HTTP MCP server listening at ${this.connectionInfo().url}`);
    return this.connectionInfo();
  }

  connectionInfo() {
    const port = this.port || this.requestedPort;
    const baseUrl = `http://${this.host}:${port}`;
    return {
      host: this.host,
      port,
      path: this.path,
      url: `${baseUrl}${this.path}`,
      sseUrl: `${baseUrl}${this.ssePath}`,
      messageUrl: `${baseUrl}${this.messagePath}`,
      token: this.token,
      authorization: `Bearer ${this.token}`
    };
  }

  isAuthorized(request) {
    return timingSafeEqualText(getBearerToken(request), this.token);
  }

  setCorsHeaders(request, response) {
    const origin = String(request.headers.origin || "").trim();
    if (origin && origin !== "null") response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
    response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, MCP-Protocol-Version, Mcp-Session-Id");
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    response.setHeader("Access-Control-Expose-Headers", "MCP-Protocol-Version, Mcp-Session-Id");
  }

  rejectOrigin(request, response) {
    const origin = String(request.headers.origin || "").trim();
    if (isLoopbackOrigin(origin)) return false;
    writeJson(response, 403, {
      error: "FORBIDDEN_ORIGIN",
      message: "Only localhost origins are allowed for the local Huice MCP server."
    });
    return true;
  }

  rejectAuthorization(request, response) {
    if (this.isAuthorized(request)) return false;
    writeJson(response, 401, {
      error: "UNAUTHORIZED",
      message: "MCP Authorization header is missing or invalid."
    }, { "WWW-Authenticate": "Bearer" });
    return true;
  }

  isMcpPath(pathname) {
    return pathname === this.path || pathname === `${this.path}/`;
  }

  async handleRequest(request, response) {
    this.setCorsHeaders(request, response);
    if (request.method === "OPTIONS") {
      response.writeHead(204);
      response.end();
      return;
    }
    if (this.rejectOrigin(request, response)) return;

    let parsed;
    try {
      parsed = new URL(request.url || "/", `http://${request.headers.host || this.host}`);
    } catch {
      writeJson(response, 400, { error: "INVALID_URL", message: "Invalid MCP request URL." });
      return;
    }

    const pathname = parsed.pathname;
    const isStreamablePath = this.isMcpPath(pathname);
    const isSsePath = pathname === this.ssePath;
    const isMessagePath = pathname === this.messagePath;
    if (!isStreamablePath && !isSsePath && !isMessagePath) {
      writeJson(response, 404, { error: "NOT_FOUND", message: "MCP endpoint not found." });
      return;
    }
    if (this.rejectAuthorization(request, response)) return;

    try {
      if (isSsePath && request.method === "GET") {
        this.handleLegacySse(request, response);
        return;
      }
      if (isMessagePath && request.method === "POST") {
        await this.handleLegacyMessage(parsed, request, response);
        return;
      }
      if (isStreamablePath && request.method === "GET") {
        this.handleStreamableGet(request, response);
        return;
      }
      if (isStreamablePath && request.method === "POST") {
        await this.handleStreamablePost(request, response);
        return;
      }
      writeJson(response, 405, {
        error: "METHOD_NOT_ALLOWED",
        message: "Use POST for MCP JSON-RPC requests."
      }, { Allow: "GET, POST, OPTIONS" });
    } catch (error) {
      this.logger(`HTTP MCP request failed: ${error.stack || error.message || error}`);
      if (!response.headersSent) {
        writeJson(response, 500, { error: "INTERNAL_ERROR", message: error.message || String(error) });
      } else {
        response.destroy();
      }
    }
  }

  readBody(request) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      let settled = false;
      const fail = (error) => {
        if (settled) return;
        settled = true;
        reject(error);
        request.destroy();
      };
      request.on("data", (chunk) => {
        size += chunk.length;
        if (size > this.maxBodyBytes) {
          const error = new Error(`MCP request body exceeds ${this.maxBodyBytes} bytes.`);
          error.code = "BODY_TOO_LARGE";
          fail(error);
          return;
        }
        chunks.push(chunk);
      });
      request.on("end", () => {
        if (settled) return;
        settled = true;
        resolve(Buffer.concat(chunks).toString("utf8"));
      });
      request.on("error", fail);
    });
  }

  async parseMessages(request) {
    let body;
    try {
      body = await this.readBody(request);
    } catch (error) {
      if (error.code === "BODY_TOO_LARGE") {
        const responseError = new Error(error.message);
        responseError.statusCode = 413;
        throw responseError;
      }
      throw error;
    }
    if (!body.trim()) {
      const error = new Error("MCP request body is empty.");
      error.statusCode = 400;
      throw error;
    }
    try {
      const value = JSON.parse(body);
      if (Array.isArray(value)) {
        if (!value.length) throw new Error("MCP JSON-RPC batch cannot be empty.");
        return value;
      }
      return [value];
    } catch (error) {
      const parseError = new Error(`Invalid JSON: ${error.message}`);
      parseError.statusCode = 400;
      parseError.rpcResponse = jsonRpcError(null, -32700, "Parse error", { message: error.message });
      throw parseError;
    }
  }

  async processMessages(messages) {
    const results = [];
    for (const message of messages) {
      const result = await this.protocol.handleMessage(message);
      if (result) results.push(result);
    }
    return results;
  }

  sendRpcResponses(request, response, results) {
    if (!results.length) {
      response.writeHead(202, { "Cache-Control": "no-store" });
      response.end();
      return;
    }
    response.setHeader("MCP-Protocol-Version", this.protocol.protocolVersion);
    const acceptsSse = String(request.headers.accept || "").includes("text/event-stream") && !String(request.headers.accept || "").includes("application/json");
    if (acceptsSse) {
      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive"
      });
      for (const result of results) writeSse(response, "message", result);
      response.end();
      return;
    }
    response.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    });
    response.end(JSON.stringify(results.length === 1 ? results[0] : results));
  }

  async handleStreamablePost(request, response) {
    let messages;
    try {
      messages = await this.parseMessages(request);
    } catch (error) {
      if (error.rpcResponse) {
        writeJson(response, 400, error.rpcResponse);
      } else {
        writeJson(response, error.statusCode || 500, { error: "BAD_REQUEST", message: error.message || String(error) });
      }
      return;
    }
    const results = await this.processMessages(messages);
    this.sendRpcResponses(request, response, results);
  }

  handleStreamableGet(request, response) {
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "MCP-Protocol-Version": this.protocol.protocolVersion
    });
    response.write(": Huice SQL MCP stream ready\n\n");
    const keepAlive = setInterval(() => {
      if (response.destroyed) return;
      response.write(": keep-alive\n\n");
    }, this.keepAliveMs);
    const close = () => {
      clearInterval(keepAlive);
      this.sseClients.delete(response);
    };
    response.on("close", close);
    this.sseClients.set(response, { request, response, keepAlive });
  }

  handleLegacySse(request, response) {
    const sessionId = crypto.randomBytes(16).toString("hex");
    const baseUrl = `http://${this.host}:${this.port || this.requestedPort}`;
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive"
    });
    this.sseClients.set(sessionId, { request, response });
    const cleanup = () => this.sseClients.delete(sessionId);
    response.on("close", cleanup);
    writeSse(response, "endpoint", `${baseUrl}${this.messagePath}?sessionId=${encodeURIComponent(sessionId)}`);
  }

  async handleLegacyMessage(parsed, request, response) {
    const sessionId = String(parsed.searchParams.get("sessionId") || "");
    const client = this.sseClients.get(sessionId);
    if (!client || !client.response || client.response.destroyed) {
      writeJson(response, 404, { error: "SESSION_NOT_FOUND", message: "MCP SSE session was not found." });
      return;
    }
    let messages;
    try {
      messages = await this.parseMessages(request);
    } catch (error) {
      writeJson(response, error.rpcResponse ? 400 : (error.statusCode || 500), error.rpcResponse || { error: "BAD_REQUEST", message: error.message || String(error) });
      return;
    }
    const results = await this.processMessages(messages);
    for (const result of results) writeSse(client.response, "message", result);
    response.writeHead(202, { "Cache-Control": "no-store" });
    response.end();
  }

  async stop() {
    for (const client of this.sseClients.values()) {
      if (client.keepAlive) clearInterval(client.keepAlive);
      try { client.response?.end(); } catch { /* ignore cleanup errors */ }
    }
    this.sseClients.clear();
    if (!this.server || !this.started) return;
    await new Promise((resolve) => {
      this.server.close(() => resolve());
    });
    this.started = false;
    this.port = undefined;
  }
}

module.exports = {
  DEFAULT_HOST,
  DEFAULT_PORT,
  DEFAULT_PATH,
  McpHttpServer,
  getBearerToken,
  isLoopbackOrigin,
  normalizePath
};