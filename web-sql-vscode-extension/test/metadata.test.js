"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DEFAULT_FALLBACK_DATA_SOURCES,
  normalizeDataSourceOptions,
  normalizeDataSourceResponse,
  normalizeDatabaseResponse,
  fallbackDatabasesForDataSource
} = require("../src/metadata");

test("preserves backend data source labels and values", () => {
  assert.deepEqual(normalizeDataSourceOptions({
    data: { "Doris 7": "doris7_read", "Order MySQL": "prod_order_mysql" }
  }), [
    { label: "Doris 7", value: "doris7_read" },
    { label: "Order MySQL", value: "prod_order_mysql" }
  ]);
});

test("normalizes backend data source object values without generated mysql names", () => {
  const sources = normalizeDataSourceResponse({
    code: "SUCCESS",
    data: {
      "Doris 7": "doris7_read",
      "Order MySQL": "prod_order_mysql_rw_readonly"
    }
  });
  assert.deepEqual(sources, ["doris7_read", "prod_order_mysql_rw_readonly"]);
  assert.equal(sources.includes("mysql10_read"), false);
});

test("normalizes database list and Doris fallback", () => {
  assert.deepEqual(normalizeDatabaseResponse({ data: ["hjy", { value: "hjy_dw" }] }), ["hjy", "hjy_dw"]);
  assert.deepEqual(fallbackDatabasesForDataSource(DEFAULT_FALLBACK_DATA_SOURCES[0]), ["hjy_dw", "hjy"]);
  assert.deepEqual(fallbackDatabasesForDataSource("prod_mysql_readonly"), ["hjy"]);
});
