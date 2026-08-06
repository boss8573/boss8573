"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { SqlValidationError, buildQuery, buildQueryPayload, validateReadOnlySql } = require("../src/sqlGuard");

function assertValidationError(fn, messagePart) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof SqlValidationError);
    assert.match(error.message, new RegExp(messagePart));
    return true;
  });
}

test("does not add an outer LIMIT to a read-only query", () => {
  const query = buildQuery("SELECT * FROM orders WHERE tenant_id = 3234;");
  assert.equal(query, "SELECT * FROM orders WHERE tenant_id = 3234;");
  assert.doesNotMatch(query, /\bLIMIT\s+1000\b/i);
});

test("builds the backend payload with the sample defaults", () => {
  const payload = buildQueryPayload("SELECT 1", { extraPayload: { tenantId: 3234 }, dataSource: "doris7_read", database: "hjy_dw", runTimeOut: 60, sqlCheck: false });
  assert.deepEqual(payload, { tenantId: 3234, dataSource: "doris7_read", database: "hjy_dw", sql: "SELECT 1;", runTimeOut: "60", sqlCheck: false });
});

test("does not add a client-side limit even when legacy limit arguments are supplied", () => {
  const query = buildQuery("SELECT id FROM orders", 25);
  assert.equal(query, "SELECT id FROM orders;");

  const payload = buildQueryPayload("SELECT id FROM orders", {
    dataSource: "doris7_read",
    database: "hjy_dw",
    runTimeOut: 60,
    sqlCheck: false,
    limit: 25,
    queryLimit: 1
  });
  assert.equal(payload.sql, "SELECT id FROM orders;");
  assert.doesNotMatch(payload.sql, /\bLIMIT\s+\d+\b/i);
});

test("accepts WITH SELECT queries", () => {
  const cleaned = validateReadOnlySql("-- comment\nWITH cte AS (SELECT 1 AS id) SELECT * FROM cte;");
  assert.equal(cleaned, "WITH cte AS (SELECT 1 AS id) SELECT * FROM cte");
});

test("rejects write, DDL, and multiple statements", () => {
  assertValidationError(() => validateReadOnlySql("UPDATE orders SET status = 1"), "SELECT");
  assertValidationError(() => validateReadOnlySql("WITH x AS (SELECT 1) DELETE FROM orders"), "DELETE");
  assertValidationError(() => validateReadOnlySql("WITH x AS (UPDATE orders SET status = 1) SELECT * FROM x"), "UPDATE");
  assertValidationError(() => validateReadOnlySql("SELECT 1; SELECT 2;"), "多条");
});

test("does not treat semicolons inside strings or column names as unsafe statements", () => {
  const query = buildQuery("SELECT 'a; b' AS value, update FROM orders");
  assert.match(query, /SELECT 'a; b' AS value, update FROM orders/);
});


test("accepts DESC and SHOW CREATE TABLE read-only metadata statements", () => {
  assert.equal(buildQuery("DESC orders"), "DESC orders;");
  assert.equal(buildQuery("DESCRIBE `orders`"), "DESCRIBE `orders`;");
  assert.equal(buildQuery("SHOW CREATE TABLE orders"), "SHOW CREATE TABLE orders;");
});

test("rejects unsupported SHOW statements", () => {
  assertValidationError(() => validateReadOnlySql("SHOW TABLES"), "SHOW CREATE TABLE");
  assertValidationError(() => validateReadOnlySql("SHOW DATABASES"), "SHOW CREATE TABLE");
});
