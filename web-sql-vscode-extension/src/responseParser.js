"use strict";

class QueryResponseError extends Error {
  constructor(message, raw) {
    super(message);
    this.name = "QueryResponseError";
    this.raw = raw;
  }
}

const COLUMN_KEYS = [
  "columns", "column", "cols", "headers", "header", "heads", "fields", "field", "fieldList",
  "columnNames", "columnNameList", "tableHeaders", "tableHeader", "columnList", "columnMeta",
  "columnMetas", "schema", "meta", "metadata", "titles", "titleList"
];

const ROW_KEYS = [
  "rows", "row", "records", "record", "items", "item", "list", "content", "values", "valueList",
  "data", "result", "results", "rowList", "dataList", "resultList", "tableData", "tableRows",
  "datas", "recordsList"
];

const ENVELOPE_KEYS = [
  "data", "result", "results", "payload", "body", "content", "list", "items", "records", "recordList",
  "page", "table", "dataset", "sqlResult", "queryResult", "executeResult", "dataResult", "rows",
  "rowList", "dataList", "resultList", "tableData"
];

const COLUMN_NAME_KEYS = ["title", "label", "displayName", "caption", "name", "field", "key", "columnName", "dataIndex", "prop", "value", "id"];
const COLUMN_ACCESSOR_KEYS = ["field", "key", "name", "columnName", "dataIndex", "prop", "id", "value", "title", "label", "displayName", "caption"];
const ROW_ARRAY_KEYS = ["values", "cells", "cellList", "row", "data", "valueList", "columns"];
const CELL_VALUE_KEYS = ["value", "v", "text", "label", "displayValue", "formattedValue", "data"];

function parseMaybeJson(value) {
  return parseMaybeJsonDeep(value);
}

function parseMaybeJsonDeep(value, depth = 4) {
  let current = value;
  for (let index = 0; index < depth; index += 1) {
    if (typeof current !== "string") return current;
    const text = current.trim();
    if (!text) return current;
    if (!text.startsWith("{") && !text.startsWith("[")) return current;
    try { current = JSON.parse(text); } catch { return current; }
  }
  return current;
}

function getMessage(value) {
  if (!value || typeof value !== "object") return "";
  return String(value.message ?? value.msg ?? value.error ?? value.errMsg ?? value.errorMessage ?? "").trim();
}

function isFailureEnvelope(value) {
  if (!value || typeof value !== "object") return false;
  const code = String(value.code ?? value.status ?? "").toUpperCase();
  return value.success === false || value.succeed === false || value.ok === false || ["FAILURE", "ERROR", "FAILED", "INTERNAL_SERVER_ERROR", "FAIL"].includes(code);
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function firstOwnValue(object, keys) {
  if (!object || typeof object !== "object" || Array.isArray(object)) return undefined;
  for (const key of keys) {
    if (hasOwn(object, key) && object[key] !== undefined) return parseMaybeJsonDeep(object[key]);
  }
  return undefined;
}

function primitiveText(value) {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "bigint" || typeof value === "boolean") return String(value);
  return "";
}

function unique(values) {
  const output = [];
  for (const value of values) {
    const text = primitiveText(value);
    if (text && !output.includes(text)) output.push(text);
  }
  return output;
}

function descriptorFromColumn(column, index, fallbackKey) {
  const value = parseMaybeJsonDeep(column);
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const aliases = unique(COLUMN_ACCESSOR_KEYS.map((key) => value[key]).concat(fallbackKey));
    const display = primitiveText(firstOwnValue(value, COLUMN_NAME_KEYS)) || aliases[0] || `column_${index + 1}`;
    return { name: display, accessor: aliases[0] || display, aliases: unique([display, ...aliases]) };
  }
  const text = primitiveText(value) || primitiveText(fallbackKey) || `column_${index + 1}`;
  return { name: text, accessor: text, aliases: [text] };
}

function columnSourceToArray(columns) {
  const value = parseMaybeJsonDeep(columns);
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    return Object.entries(value).map(([key, entry]) => {
      if (entry && typeof entry === "object" && !Array.isArray(entry)) return { ...entry, key: entry.key ?? key };
      return { key, title: primitiveText(entry) || key };
    });
  }
  return [];
}

function columnDescriptors(columns, width = 0) {
  const source = columnSourceToArray(columns);
  const count = Math.max(source.length, width);
  return Array.from({ length: count }, (_, index) => descriptorFromColumn(source[index], index));
}

function normalizeColumns(columns, width) {
  return columnDescriptors(columns, width).map((column) => column.name);
}

function unwrapCell(value) {
  const parsed = parseMaybeJsonDeep(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return parsed;
  for (const key of CELL_VALUE_KEYS) {
    if (hasOwn(parsed, key)) return parseMaybeJsonDeep(parsed[key]);
  }
  return parsed;
}

function valueAtPath(object, path) {
  if (!path || !path.includes(".")) return undefined;
  let current = object;
  for (const part of path.split(".")) {
    if (!current || typeof current !== "object" || !hasOwn(current, part)) return undefined;
    current = current[part];
  }
  return current;
}

function rowArrayPayload(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return undefined;
  for (const key of ROW_ARRAY_KEYS) {
    const value = parseMaybeJsonDeep(row[key]);
    if (Array.isArray(value)) return value;
  }
  return undefined;
}

function objectValueForColumn(object, descriptor, index) {
  for (const alias of descriptor.aliases || []) {
    if (hasOwn(object, alias)) return unwrapCell(object[alias]);
  }
  for (const alias of descriptor.aliases || []) {
    const nested = valueAtPath(object, alias);
    if (nested !== undefined) return unwrapCell(nested);
  }
  const arrayPayload = rowArrayPayload(object);
  if (arrayPayload) return unwrapCell(arrayPayload[index]);
  return undefined;
}

function unionObjectKeys(objects) {
  const keys = [];
  for (const object of objects) {
    const parsed = parseMaybeJsonDeep(object);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    for (const key of Object.keys(parsed)) if (!keys.includes(key)) keys.push(key);
  }
  return keys;
}

function rowsFromObjects(objects, columns) {
  const parsedObjects = objects.map((object) => parseMaybeJsonDeep(object));
  const keys = unionObjectKeys(parsedObjects);
  const sourceColumns = columnSourceToArray(columns);
  const descriptors = sourceColumns.length
    ? sourceColumns.map((column, index) => descriptorFromColumn(column, index))
    : keys.map((key, index) => descriptorFromColumn(key, index));
  return {
    columns: descriptors.map((column) => column.name),
    rows: parsedObjects.map((object) => descriptors.map((column, index) => objectValueForColumn(object, column, index)))
  };
}

function rowsFromArrays(arrays, columns) {
  const sourceColumns = columnSourceToArray(columns);
  const hasColumnsHint = sourceColumns.length > 0;
  const header = hasColumnsHint ? sourceColumns : arrays[0];
  const rows = hasColumnsHint ? arrays : arrays.slice(1);
  const width = Math.max(header?.length || 0, ...rows.map((row) => row.length));
  return {
    columns: columnDescriptors(header, width).map((column) => column.name),
    rows: rows.map((row) => Array.from({ length: width }, (_, index) => unwrapCell(row[index])))
  };
}

function isUsefulTable(normalized) {
  return Boolean(normalized && (normalized.columns?.length || normalized.rows?.length));
}

function normalizeRowsValue(rowsValue, columnsHint, originalValue) {
  const parsedRows = parseMaybeJsonDeep(rowsValue);
  const normalized = normalizeTabularData(parsedRows, columnsHint);
  return { ...normalized, value: originalValue };
}

function normalizeTabularData(data, columnsHint) {
  const parsed = parseMaybeJsonDeep(data);
  const parsedColumnsHint = parseMaybeJsonDeep(columnsHint);

  if (parsed === null || parsed === undefined) return { columns: [], rows: [], value: parsed };

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return { columns: normalizeColumns(parsedColumnsHint, 0), rows: [], value: parsed };

    const parsedItems = parsed.map((item) => parseMaybeJsonDeep(item));
    if (parsedItems.every((item) => Array.isArray(item))) {
      return { ...rowsFromArrays(parsedItems, parsedColumnsHint), value: parsed };
    }
    // Backend result-set envelope: data: [{ results: [[header], [row], ...], queryDuration, sql }].
    // The first object that carries an array-valued "results" field is treated as the table payload;
    // the first inner array is the header row and the rest are data rows.
    const resultSet = parsedItems.find((item) => item && typeof item === "object" && !Array.isArray(item) && hasOwn(item, "results") && Array.isArray(item.results));
    if (resultSet) {
      const nested = normalizeTabularData(resultSet.results, parsedColumnsHint);
      return { ...nested, value: parsed };
    }
    if (parsedItems.every((item) => item && typeof item === "object" && !Array.isArray(item))) {
      return { ...rowsFromObjects(parsedItems, parsedColumnsHint), value: parsed };
    }
    return { columns: normalizeColumns(parsedColumnsHint, 1), rows: parsedItems.map((item) => [unwrapCell(item)]), value: parsed };
  }

  if (typeof parsed === "object") {
    const nestedColumns = firstOwnValue(parsed, COLUMN_KEYS);
    const nestedRows = firstOwnValue(parsed, ROW_KEYS);
    if (nestedRows !== undefined && nestedRows !== parsed) {
      return normalizeRowsValue(nestedRows, nestedColumns ?? parsedColumnsHint, parsed);
    }

    for (const key of ENVELOPE_KEYS) {
      if (!hasOwn(parsed, key)) continue;
      const nestedValue = parseMaybeJsonDeep(parsed[key]);
      if (nestedValue === parsed || nestedValue === undefined) continue;
      const nested = normalizeTabularData(nestedValue, nestedColumns ?? parsedColumnsHint);
      if (isUsefulTable(nested)) return { ...nested, value: parsed };
    }

    const objectKeys = Object.keys(parsed);
    const descriptors = columnSourceToArray(parsedColumnsHint).length
      ? columnDescriptors(parsedColumnsHint)
      : objectKeys.map((key, index) => descriptorFromColumn(key, index));
    return {
      columns: descriptors.map((column) => column.name),
      rows: [descriptors.map((column, index) => objectValueForColumn(parsed, column, index))],
      value: parsed
    };
  }

  return { columns: normalizeColumns(parsedColumnsHint, 1), rows: [[parsed]], value: parsed };
}

function parseQueryResponse(response) {
  const raw = parseMaybeJson(response);
  if (typeof raw === "string") throw new QueryResponseError(raw || "Backend returned text that cannot be parsed as JSON.", raw);
  if (!raw || typeof raw !== "object") throw new QueryResponseError("Backend returned an empty or unsupported response.", raw);
  if (isFailureEnvelope(raw)) throw new QueryResponseError(getMessage(raw) || "Backend SQL execution failed.", raw);

  const topColumns = firstOwnValue(raw, COLUMN_KEYS);
  let normalized;
  const topRows = firstOwnValue(raw, ROW_KEYS);
  if (topRows !== undefined && topRows !== raw) {
    normalized = normalizeTabularData(topRows, topColumns);
  } else {
    normalized = normalizeTabularData(raw, topColumns);
  }
  return { columns: normalized.columns, rows: normalized.rows, rowCount: normalized.rows.length, value: normalized.value, raw };
}

module.exports = { QueryResponseError, parseQueryResponse, normalizeTabularData, normalizeColumns };
