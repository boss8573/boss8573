"use strict";

const { makeToken } = require("./mcpHttpServer");

const MCP_AUTH_SECRET_KEY = "huiceSql.mcpAuthToken";

async function resolveMcpAuthToken({ secretStorage, configuredToken = "", generate = makeToken } = {}) {
  if (!secretStorage || typeof secretStorage.get !== "function" || typeof secretStorage.store !== "function") {
    throw new TypeError("secretStorage with get/store methods is required");
  }
  const fixed = String(configuredToken || "").trim();
  if (fixed) return fixed;
  const stored = await secretStorage.get(MCP_AUTH_SECRET_KEY);
  if (stored) return String(stored);
  const token = String(generate() || "");
  if (!token) throw new Error("Failed to generate an MCP authorization token.");
  await secretStorage.store(MCP_AUTH_SECRET_KEY, token);
  return token;
}

module.exports = { MCP_AUTH_SECRET_KEY, resolveMcpAuthToken };
