"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const MAX_LINE_LENGTH = 8 * 1024 * 1024;

function makeEndpoint() {
  const id = `huice-sql-runner-${process.pid}-${crypto.randomBytes(8).toString("hex")}`;
  return process.platform === "win32" ? `\\\\.\\pipe\\${id}` : path.join(os.tmpdir(), `${id}.sock`);
}

function writeLine(socket, value) {
  if (!socket.destroyed) socket.write(`${JSON.stringify(value)}\n`);
}

function parseLines(state, chunk, onMessage) {
  state.buffer += String(chunk);
  if (state.buffer.length > MAX_LINE_LENGTH * 2) throw new Error("MCP bridge message buffer exceeded its limit.");
  let newline;
  while ((newline = state.buffer.indexOf("\n")) >= 0) {
    const line = state.buffer.slice(0, newline).replace(/\r$/, "");
    state.buffer = state.buffer.slice(newline + 1);
    if (!line.trim()) continue;
    if (line.length > MAX_LINE_LENGTH) throw new Error("MCP bridge message exceeded its limit.");
    let message;
    try { message = JSON.parse(line); } catch { throw new Error("MCP bridge received invalid JSON."); }
    onMessage(message);
  }
}

class McpBridgeServer {
  constructor({ handler, endpoint = makeEndpoint(), token = crypto.randomBytes(32).toString("hex") } = {}) {
    if (typeof handler !== "function") throw new TypeError("handler must be a function");
    this.handler = handler;
    this.endpoint = endpoint;
    this.token = token;
    this.server = undefined;
    this.sockets = new Set();
    this.started = false;
  }

  async start() {
    if (this.started) return this.connectionInfo();
    if (process.platform !== "win32") {
      try { await fs.promises.rm(this.endpoint, { force: true }); } catch { /* ignore stale socket */ }
    }
    this.server = net.createServer((socket) => this.handleSocket(socket));
    await new Promise((resolve, reject) => {
      const onError = (error) => { this.server?.off("listening", onListening); reject(error); };
      const onListening = () => { this.server?.off("error", onError); resolve(); };
      this.server.once("error", onError);
      this.server.once("listening", onListening);
      this.server.listen(this.endpoint);
    });
    this.started = true;
    return this.connectionInfo();
  }

  connectionInfo() {
    return { endpoint: this.endpoint, token: this.token };
  }

  handleSocket(socket) {
    this.sockets.add(socket);
    socket.setEncoding("utf8");
    const state = { buffer: "" };
    const close = () => this.sockets.delete(socket);
    socket.on("close", close);
    socket.on("error", close);
    socket.on("data", (chunk) => {
      try {
        parseLines(state, chunk, (message) => { void this.handleMessage(socket, message); });
      } catch (error) {
        writeLine(socket, { id: null, ok: false, error: { code: "BRIDGE_PROTOCOL_ERROR", message: error.message } });
        socket.destroy();
      }
    });
  }

  async handleMessage(socket, message) {
    const id = message && message.id !== undefined ? message.id : null;
    if (!message || message.token !== this.token) {
      writeLine(socket, { id, ok: false, error: { code: "BRIDGE_UNAUTHORIZED", message: "MCP bridge authorization failed." } });
      return;
    }
    try {
      const result = await this.handler(message.method, message.params || {});
      writeLine(socket, { id, ok: true, result });
    } catch (error) {
      writeLine(socket, {
        id,
        ok: false,
        error: {
          code: String(error?.code || "BRIDGE_HANDLER_ERROR"),
          message: String(error?.message || error)
        }
      });
    }
  }

  stop() {
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    const server = this.server;
    this.server = undefined;
    this.started = false;
    if (!server) return Promise.resolve();
    return new Promise((resolve) => {
      server.close(() => {
        if (process.platform === "win32") return resolve();
        void fs.promises.rm(this.endpoint, { force: true }).finally(resolve);
      });
    });
  }
}

class McpBridgeClient {
  constructor({ endpoint, token, connectTimeoutMs = 5000 } = {}) {
    this.endpoint = endpoint;
    this.token = token;
    this.connectTimeoutMs = connectTimeoutMs;
    this.socket = undefined;
    this.connectPromise = undefined;
    this.pending = new Map();
    this.sequence = 0;
  }

  async connect() {
    if (this.socket && !this.socket.destroyed) return this.socket;
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = new Promise((resolve, reject) => {
      if (!this.endpoint || !this.token) {
        reject(new Error("MCP bridge endpoint is not configured."));
        return;
      }
      const socket = net.createConnection(this.endpoint);
      socket.setEncoding("utf8");
      const state = { buffer: "" };
      let connected = false;
      let timeout;
      const fail = (error) => {
        if (timeout) clearTimeout(timeout);
        if (!connected) reject(error);
        this.failPending(error);
        this.socket = undefined;
        this.connectPromise = undefined;
      };
      socket.on("connect", () => {
        connected = true;
        if (timeout) clearTimeout(timeout);
        this.socket = socket;
        this.connectPromise = undefined;
        resolve(socket);
      });
      socket.on("data", (chunk) => {
        try {
          parseLines(state, chunk, (message) => this.handleResponse(message));
        } catch (error) {
          fail(error);
          socket.destroy();
        }
      });
      socket.on("error", (error) => fail(error));
      socket.on("close", () => {
        const error = new Error("MCP bridge connection closed.");
        fail(error);
      });
      timeout = setTimeout(() => {
        const error = new Error(`MCP bridge connection timed out after ${this.connectTimeoutMs} ms.`);
        fail(error);
        socket.destroy();
      }, this.connectTimeoutMs);
    });
    try { return await this.connectPromise; }
    finally { if (this.connectPromise) this.connectPromise = undefined; }
  }

  handleResponse(message) {
    const pending = this.pending.get(message?.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if (message.ok === false) {
      const error = new Error(message.error?.message || "MCP bridge request failed.");
      error.code = message.error?.code || "BRIDGE_HANDLER_ERROR";
      pending.reject(error);
    } else pending.resolve(message.result);
  }

  failPending(error) {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  async request(method, params = {}) {
    const socket = await this.connect();
    if (!socket || socket.destroyed) throw new Error("MCP bridge is not connected.");
    const id = `${process.pid}-${++this.sequence}`;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        writeLine(socket, { id, token: this.token, method, params });
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  close() {
    this.failPending(new Error("MCP bridge client closed."));
    this.socket?.destroy();
    this.socket = undefined;
    this.connectPromise = undefined;
  }
}

module.exports = { McpBridgeClient, McpBridgeServer, makeEndpoint, parseLines };
