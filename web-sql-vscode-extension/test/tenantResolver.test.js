"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeTenantOptions,
  directTenantId,
  resolveTenantInput,
  normalizeTenantSource,
  resolveDataSourceCandidate
} = require("../src/tenantResolver");

test("normalizes webpage tenant options and labels", () => {
  const options = normalizeTenantOptions({
    code: "SUCCESS",
    data: [
      { id: 1785485703672, sidNo: "sid-001", name: "慧查示例租户" },
      { tenantId: "3234", tenantName: "订单租户", label: "订单租户" }
    ]
  });
  assert.deepEqual(options, [
    { value: "1785485703672", label: "1785485703672-sid-001-慧查示例租户" },
    { value: "3234", label: "订单租户" }
  ]);
});

test("resolves numeric and webpage combined tenant input", () => {
  assert.equal(directTenantId("3234"), "3234");
  assert.equal(directTenantId("1785485703672-sid-001-慧查示例租户"), "1785485703672");
  const options = normalizeTenantOptions({ data: [{ id: 1785485703672, sidNo: "sid-001", name: "慧查示例租户" }] });
  assert.deepEqual(resolveTenantInput("慧查示例租户", options), {
    tenantId: "1785485703672",
    label: "1785485703672-sid-001-慧查示例租户",
    matches: options
  });
});

test("matches tenant cluster names to real backend data source IDs", () => {
  const sources = [
    { label: "Doris 7", value: "doris7_read" },
    { label: "Order MySQL", value: "prod_order_mysql" }
  ];
  assert.equal(resolveDataSourceCandidate("Doris 7", sources), "doris7_read");
  assert.equal(resolveDataSourceCandidate("doris7_read", sources), "doris7_read");
  assert.equal(resolveDataSourceCandidate("mysql", sources), "prod_order_mysql");
});

test("normalizes tenant source response objects", () => {
  assert.deepEqual(normalizeTenantSource({ data: { cluster: "Doris 7", database: "hjy_dw" } }), {
    dataSourceCandidate: "Doris 7",
    databaseCandidate: "hjy_dw",
    raw: { cluster: "Doris 7", database: "hjy_dw" }
  });
  assert.deepEqual(normalizeTenantSource({ data: "mysql" }), {
    dataSourceCandidate: "mysql",
    databaseCandidate: "",
    raw: "mysql"
  });
});
