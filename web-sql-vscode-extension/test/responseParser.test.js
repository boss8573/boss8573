"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { QueryResponseError, parseQueryResponse } = require("../src/responseParser");

test("parses the Huice array-with-header response", () => {
  const parsed = parseQueryResponse({ message: null, code: "SUCCESS", data: [["id", "name"], [1, "Alice"], [2, "Bob"]], success: true });
  assert.deepEqual(parsed.columns, ["id", "name"]);
  assert.deepEqual(parsed.rows, [[1, "Alice"], [2, "Bob"]]);
  assert.equal(parsed.rowCount, 2);
});

test("parses object rows and preserves columns", () => {
  const parsed = parseQueryResponse({ success: true, data: { columns: ["id", "name"], rows: [{ id: 1, name: "Alice" }] } });
  assert.deepEqual(parsed.columns, ["id", "name"]);
  assert.deepEqual(parsed.rows, [[1, "Alice"]]);
});

test("parses an array of objects with the union of keys", () => {
  const parsed = parseQueryResponse({ code: "SUCCESS", data: [{ id: 1, name: "Alice" }, { id: 2, city: "Shanghai" }] });
  assert.deepEqual(parsed.columns, ["id", "name", "city"]);
  assert.deepEqual(parsed.rows, [[1, "Alice", undefined], [2, undefined, "Shanghai"]]);
});

test("handles an explicitly empty response data field", () => {
  const parsed = parseQueryResponse({ code: "SUCCESS", success: true, data: null });
  assert.deepEqual(parsed.columns, []);
  assert.deepEqual(parsed.rows, []);
});

test("raises a useful error for a failed response", () => {
  assert.throws(() => parseQueryResponse({ code: "FAILURE", message: "SQL syntax error", success: false }), (error) => error instanceof QueryResponseError && error.message.includes("SQL syntax error"));
});


test("parses nested Huice table data with object column descriptors", () => {
  const parsed = parseQueryResponse({
    code: "SUCCESS",
    success: true,
    data: {
      result: {
        columns: [
          { columnName: "tenant_id", label: "租户ID" },
          { field: "plat_order_no", title: "平台订单号" }
        ],
        rows: [
          { tenant_id: 3234, plat_order_no: "6954634724837627362" }
        ]
      }
    }
  });
  assert.deepEqual(parsed.columns, ["租户ID", "平台订单号"]);
  assert.deepEqual(parsed.rows, [[3234, "6954634724837627362"]]);
});

test("parses rowList/dataList and columnList aliases", () => {
  const parsed = parseQueryResponse({
    code: "SUCCESS",
    data: {
      columnList: [{ name: "id" }, { name: "name" }],
      rowList: [[1, "Alice"], [2, "Bob"]]
    }
  });
  assert.deepEqual(parsed.columns, ["id", "name"]);
  assert.deepEqual(parsed.rows, [[1, "Alice"], [2, "Bob"]]);
});

test("parses stringified nested JSON table payloads", () => {
  const parsed = parseQueryResponse({
    success: true,
    data: JSON.stringify({
      fields: [{ field: "id", title: "ID" }, { field: "amount", title: "金额" }],
      dataList: [{ id: 1, amount: 12.3 }]
    })
  });
  assert.deepEqual(parsed.columns, ["ID", "金额"]);
  assert.deepEqual(parsed.rows, [[1, 12.3]]);
});

test("parses row objects that carry array cells", () => {
  const parsed = parseQueryResponse({
    success: true,
    data: {
      headers: [{ title: "ID", field: "id" }, { title: "Name", field: "name" }],
      records: [{ cells: [{ value: 1 }, { value: "Alice" }] }]
    }
  });
  assert.deepEqual(parsed.columns, ["ID", "Name"]);
  assert.deepEqual(parsed.rows, [[1, "Alice"]]);
});

test("parses column object maps as display labels with key accessors", () => {
  const parsed = parseQueryResponse({
    success: true,
    data: {
      columns: { tenant_id: "租户ID", name: "金额" },
      rows: [{ tenant_id: 3234, name: "金额" }]
    }
  });
  assert.deepEqual(parsed.columns, ["租户ID", "金额"]);
  assert.deepEqual(parsed.rows, [[3234, "金额"]]);
});

test("parses the new backend result-set envelope data[0].results", () => {
  const parsed = parseQueryResponse({
    message: null,
    code: "SUCCESS",
    data: [
      {
        results: [
          ["id", "report_name", "es_index"],
          ["1", "发货对账明细", "app_recon_delivery_detail"],
          ["2", "发货对账汇总", "app_reco_delivery_recon_summary"]
        ],
        queryDuration: 4,
        sql: "select * from dim_reco_report_basic"
      }
    ],
    success: true
  });
  assert.deepEqual(parsed.columns, ["id", "report_name", "es_index"]);
  assert.deepEqual(parsed.rows, [
    ["1", "发货对账明细", "app_recon_delivery_detail"],
    ["2", "发货对账汇总", "app_reco_delivery_recon_summary"]
  ]);
  assert.equal(parsed.rowCount, 2);
});

test("returns an empty table for an empty results envelope", () => {
  const parsed = parseQueryResponse({
    code: "SUCCESS",
    success: true,
    data: [{ results: [], queryDuration: 0, sql: "select 1" }]
  });
  assert.deepEqual(parsed.columns, []);
  assert.deepEqual(parsed.rows, []);
  assert.equal(parsed.rowCount, 0);
});

test("keeps plain object rows when results is not an array", () => {
  const parsed = parseQueryResponse({
    code: "SUCCESS",
    success: true,
    data: [{ id: 1, results: "ok" }]
  });
  assert.deepEqual(parsed.columns, ["id", "results"]);
  assert.deepEqual(parsed.rows, [[1, "ok"]]);
});
