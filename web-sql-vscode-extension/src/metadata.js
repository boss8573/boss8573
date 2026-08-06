"use strict";

const DEFAULT_FALLBACK_DATA_SOURCES = [
  "doris_read",
  "doris2_read",
  "doris3_read",
  "doris4_read",
  "doris5_read",
  "doris6_read",
  "doris7_read",
  "doris8_read"
];

function normalizeStringArray(value) {
  const result = [];
  const seen = new Set();
  const items = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  for (const item of items) {
    const text = String(item ?? "").trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
  }
  return result;
}

function firstNonEmpty(object, keys) {
  if (!object || typeof object !== "object") return "";
  for (const key of keys) {
    const value = object[key];
    if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
  }
  return "";
}

function payloadData(body) {
  return body && typeof body === "object" && Object.prototype.hasOwnProperty.call(body, "data") ? body.data : body;
}

function normalizeDataSourceItem(item, fallbackLabel = "") {
  if (typeof item === "string" || typeof item === "number") {
    const value = String(item).trim();
    return value ? { value, label: fallbackLabel || value } : null;
  }
  if (!item || typeof item !== "object") return null;
  const value = firstNonEmpty(item, ["value", "dataSource", "data_source", "source", "id", "name", "label"]);
  if (!value) return null;
  const label = firstNonEmpty(item, ["label", "displayName", "display_name", "name", "dataSource", "source", "value"]) || fallbackLabel || value;
  return { value, label };
}

function normalizeDataSourceOptions(body) {
  const data = payloadData(body);
  const options = [];
  const seen = new Set();
  const add = (option) => {
    if (!option || !option.value || seen.has(option.value)) return;
    seen.add(option.value);
    options.push(option);
  };
  if (Array.isArray(data)) {
    data.forEach((item) => add(normalizeDataSourceItem(item)));
    return options;
  }
  if (data && typeof data === "object") {
    for (const [key, item] of Object.entries(data)) {
      if (item && typeof item === "object") add(normalizeDataSourceItem(item, key));
      else add(normalizeDataSourceItem(item, key));
    }
    return options;
  }
  add(normalizeDataSourceItem(data));
  return options;
}

function extractOptionValue(item) {
  if (typeof item === "string" || typeof item === "number") return String(item);
  if (!item || typeof item !== "object") return "";
  for (const key of ["value", "dataSource", "database", "name", "label", "id"]) {
    if (item[key] !== undefined && item[key] !== null && String(item[key]).trim()) return String(item[key]);
  }
  return "";
}

function normalizeDataSourceResponse(body) {
  return normalizeDataSourceOptions(body).map((option) => option.value);
}

function normalizeDatabaseResponse(body) {
  const data = payloadData(body);
  if (Array.isArray(data)) return normalizeStringArray(data.map(extractOptionValue));
  if (data && typeof data === "object") return normalizeStringArray(Object.values(data).map(extractOptionValue));
  return normalizeStringArray(data);
}

function isMysqlDataSource(dataSource) {
  return String(dataSource || "").toLowerCase().includes("mysql");
}

function isDorisDataSource(dataSource) {
  return String(dataSource || "").toLowerCase().includes("doris");
}

function fallbackDatabasesForDataSource(dataSource) {
  if (isMysqlDataSource(dataSource)) return ["hjy"];
  if (isDorisDataSource(dataSource) || DEFAULT_FALLBACK_DATA_SOURCES.includes(String(dataSource || ""))) return ["hjy_dw", "hjy"];
  return ["hjy"];
}

module.exports = {
  DEFAULT_FALLBACK_DATA_SOURCES,
  normalizeStringArray,
  normalizeDataSourceOptions,
  normalizeDataSourceResponse,
  normalizeDatabaseResponse,
  isMysqlDataSource,
  isDorisDataSource,
  fallbackDatabasesForDataSource
};
