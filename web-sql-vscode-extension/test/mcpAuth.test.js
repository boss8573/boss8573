"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { MCP_AUTH_SECRET_KEY, resolveMcpAuthToken } = require("../src/mcpAuth");

function createSecretStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    async get(key) {
      return values.get(key) ?? undefined;
    },
    async store(key, value) {
      values.set(key, value);
    },
    async delete(key) {
      values.delete(key);
    }
  };
}

test("configured MCP auth token wins and is not persisted", async () => {
  const storage = createSecretStorage();
  const token = await resolveMcpAuthToken({
    secretStorage: storage,
    configuredToken: "  fixed-token  "
  });
  assert.equal(token, "fixed-token");
  assert.equal(storage.values.has(MCP_AUTH_SECRET_KEY), false);
});

test("auto token is generated once and reused across activations", async () => {
  const storage = createSecretStorage();
  const first = await resolveMcpAuthToken({ secretStorage: storage, generate: () => "generated-token" });
  const second = await resolveMcpAuthToken({ secretStorage: storage, generate: () => "other-token" });
  assert.equal(first, "generated-token");
  assert.equal(second, "generated-token");
  assert.equal(storage.values.get(MCP_AUTH_SECRET_KEY), "generated-token");
});

test("blank configured token falls back to persisted token", async () => {
  const storage = createSecretStorage({ [MCP_AUTH_SECRET_KEY]: "stored-token" });
  const token = await resolveMcpAuthToken({ secretStorage: storage, configuredToken: "   " });
  assert.equal(token, "stored-token");
});
