"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { extractToken, mergeCookies, HuiceApiClient } = require("../src/httpClient");

test("extracts nested access tokens", () => {
  assert.equal(extractToken({ data: { accessToken: "abc" } }), "abc");
});

test("merges and removes response cookies", () => {
  assert.equal(mergeCookies("sid=old; theme=dark", ["sid=new; Path=/", "theme=; Max-Age=0"]), "sid=new");
});

function createMemorySecrets() {
  const values = new Map();
  return {
    values,
    async get(key) { return values.get(key); },
    async store(key, value) { values.set(key, value); },
    async delete(key) { values.delete(key); }
  };
}

function startFixtureServer() {
  const requests = [];
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
      requests.push({ path: request.url, headers: request.headers, body });
      response.setHeader("Content-Type", "application/json");
      if (request.url === "/send") {
        response.setHeader("Set-Cookie", "JSESSIONID=fixture; Path=/; HttpOnly");
        response.end(JSON.stringify({ code: "SUCCESS", success: true, data: true }));
      } else if (request.url === "/send-false") {
        response.end(JSON.stringify({ code: "SUCCESS", success: true, data: false, message: "not sent" }));
      } else if (request.url === "/login") {
        response.end(JSON.stringify({ code: "SUCCESS", success: true, data: { accessToken: "fixture-token" } }));
      } else if (request.url === "/query") {
        response.end(JSON.stringify({ code: "SUCCESS", success: true, data: [["id"], [1]] }));
      } else if (request.url === "/sources") {
        response.end(JSON.stringify({ code: "SUCCESS", success: true, data: { "Doris 7": "doris7_read", "Custom MySQL": "prod_order_mysql" } }));
      } else if (request.url === "/databases") {
        response.end(JSON.stringify({ code: "SUCCESS", success: true, data: body.dataSource === "prod_order_mysql" ? ["hjy"] : ["hjy_dw", "hjy"] }));
      } else if (request.url.startsWith("/tenants")) {
        response.end(JSON.stringify({ code: "SUCCESS", success: true, data: [{ id: 3234, sidNo: "sid-3234", name: "订单租户" }] }));
      } else if (request.url === "/tenant-source") {
        response.end(JSON.stringify({ code: "SUCCESS", success: true, data: { cluster: "Order MySQL" } }));
      } else if (request.url === "/logout") {
        response.end(JSON.stringify({ code: "SUCCESS", success: true, data: true }));
      } else {
        response.statusCode = 404;
        response.end(JSON.stringify({ code: "FAILURE", message: "not found" }));
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, requests, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

test("sends login and query requests with persisted auth", async (t) => {
  const fixture = await startFixtureServer();
  t.after(() => fixture.server.close());
  const secretStorage = createMemorySecrets();
  const client = new HuiceApiClient({
    secretStorage,
    getOptions: () => ({
      baseUrl: fixture.baseUrl,
      sendEmailPath: "/send",
      loginPath: "/login",
      logoutPath: "/logout",
      queryPath: "/query",
      getDataSourcePath: "/sources",
      getDatabasePath: "/databases",
      getTenantPath: "/tenants",
      getTenantSourcePath: "/tenant-source",
      requestTimeoutMs: 5000,
      requestHeaders: {}
    })
  });
  await client.initialize();
  await client.sendVerificationCode("tester@huice.com");
  await client.login("tester@huice.com", "123456");
  assert.equal(client.isAuthenticated(), true);
  const response = await client.executeSql({ sql: "SELECT *" });
  assert.equal(response.data[1][0], 1);
  const sources = await client.getDataSources();
  assert.equal(sources.data["Custom MySQL"], "prod_order_mysql");
  const databases = await client.getDatabases("prod_order_mysql");
  assert.deepEqual(databases.data, ["hjy"]);
  const tenants = await client.getTenants({ tenantName: "订单租户", pageNo: 1 });
  assert.equal(tenants.data[0].id, 3234);
  const tenantSource = await client.getTenantSource(3234);
  assert.equal(tenantSource.data.cluster, "Order MySQL");
  const tenantRequest = fixture.requests.find((request) => request.path.startsWith("/tenants?"));
  assert.ok(tenantRequest);
  assert.match(tenantRequest.path, /tenantName=/);
  assert.match(tenantRequest.path, /pageNo=1/);
  const tenantSourceRequest = fixture.requests.find((request) => request.path === "/tenant-source");
  assert.deepEqual(tenantSourceRequest.body, { tenantId: 3234 });
  assert.equal(fixture.requests[0].body.userName, "tester@huice.com");
  assert.equal(fixture.requests[0].headers.origin, fixture.baseUrl);
  assert.equal(fixture.requests[1].body.code, "123456");
  assert.match(fixture.requests[2].headers.authorization, /Bearer fixture-token/);
  assert.match(fixture.requests[2].headers.cookie, /JSESSIONID=fixture/);
  await client.logout();
  assert.equal(client.isAuthenticated(), false);
});


test("sendVerificationCode rejects backend responses without sent confirmation", async (t) => {
  const fixture = await startFixtureServer();
  t.after(() => fixture.server.close());
  const client = new HuiceApiClient({
    secretStorage: createMemorySecrets(),
    getOptions: () => ({
      baseUrl: fixture.baseUrl,
      sendEmailPath: "/send-false",
      loginPath: "/login",
      logoutPath: "/logout",
      queryPath: "/query",
      getDataSourcePath: "/sources",
      getDatabasePath: "/databases",
      getTenantPath: "/tenants",
      getTenantSourcePath: "/tenant-source",
      requestTimeoutMs: 5000,
      requestHeaders: {}
    })
  });
  await client.initialize();
  await assert.rejects(() => client.sendVerificationCode("tester@huice.com"), /not sent/);
});

