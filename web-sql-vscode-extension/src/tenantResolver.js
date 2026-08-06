"use strict";

function unwrapData(body) {
  if (body && typeof body === "object" && Object.prototype.hasOwnProperty.call(body, "data")) return body.data;
  return body;
}

function firstValue(object, keys) {
  if (!object || typeof object !== "object") return "";
  for (const key of keys) {
    const value = object[key];
    if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
  }
  return "";
}

function normalizeTenantOptions(body) {
  const data = unwrapData(body);
  if (Array.isArray(data)) {
    return data.map((item) => {
      if (item === undefined || item === null) return null;
      if (typeof item !== "object") {
        const value = String(item).trim();
        return value ? { value, label: value } : null;
      }
      const value = firstValue(item, ["value", "id", "tenantId", "tenant_id"]);
      if (!value) return null;
      const name = firstValue(item, ["name", "tenantName", "tenant_name"]);
      const sidNo = firstValue(item, ["sidNo", "sidno", "sid"]);
      const label = firstValue(item, ["label", "displayName", "display_name"]) || [value, sidNo, name].filter(Boolean).join("-") || value;
      return { value, label };
    }).filter(Boolean);
  }
  if (data && typeof data === "object") {
    return Object.entries(data).map(([key, item]) => {
      if (item && typeof item === "object") {
        const value = firstValue(item, ["value", "id", "tenantId", "tenant_id"]) || key;
        const label = firstValue(item, ["label", "displayName", "display_name", "name"]) || key;
        return value ? { value, label } : null;
      }
      const value = item === undefined || item === null ? key : String(item).trim();
      return value ? { value, label: key || value } : null;
    }).filter(Boolean);
  }
  return [];
}

function directTenantId(input) {
  const text = String(input || "").trim();
  if (!text) return "";
  const direct = text.match(/^(\d+)$/);
  if (direct) return direct[1];
  const combined = text.match(/^(\d+)(?:\s*-|\s+)/);
  return combined ? combined[1] : "";
}

function normalizeLookupText(value) {
  return String(value || "").trim().toLowerCase().replace(/[\s_\-:/\\()[\]{}]+/g, "");
}

function resolveTenantInput(input, options = []) {
  const text = String(input || "").trim();
  if (!text) return { tenantId: "", label: "", matches: [] };
  const directId = directTenantId(text);
  const normalizedInput = normalizeLookupText(text);
  const list = Array.isArray(options) ? options : [];
  const exact = list.find((item) => normalizeLookupText(item.value) === normalizedInput || normalizeLookupText(item.label) === normalizedInput);
  const idMatch = directId ? list.find((item) => String(item.value) === directId) : undefined;
  const contains = list.filter((item) => {
    const value = normalizeLookupText(item.value);
    const label = normalizeLookupText(item.label);
    return value === normalizedInput || label.includes(normalizedInput) || normalizedInput.includes(label);
  });
  const selected = exact || idMatch || contains[0];
  return {
    tenantId: selected?.value || directId || "",
    label: selected?.label || text,
    matches: contains
  };
}

function normalizeTenantSource(body) {
  let data = unwrapData(body);
  if (Array.isArray(data)) data = data[0];
  if (data && typeof data === "object") {
    const dataSourceCandidate = firstValue(data, [
      "dataSource", "data_source", "source", "sourceName", "source_name", "sourceId", "source_id",
      "cluster", "clusterName", "cluster_name", "clusterId", "cluster_id", "type", "name"
    ]);
    const databaseCandidate = firstValue(data, ["database", "db", "databaseName", "database_name", "dbName", "db_name"]);
    return { dataSourceCandidate, databaseCandidate, raw: data };
  }
  const candidate = data === undefined || data === null ? "" : String(data).trim();
  return { dataSourceCandidate: candidate, databaseCandidate: "", raw: data };
}

function sourceSearchValues(candidate) {
  const text = String(candidate || "").trim();
  if (!text) return [];
  const values = [text, text.replace(/\s+read(?:only)?$/i, ""), text.replace(/\s+cluster$/i, "")];
  const number = text.match(/(?:doris|cluster)?\s*(\d+)/i);
  if (number) {
    values.push(`doris${number[1]}`, `doris${number[1]}_read`, `doris ${number[1]}`);
  }
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function resolveDataSourceCandidate(candidate, sourceOptions = []) {
  const options = (Array.isArray(sourceOptions) ? sourceOptions : []).map((item) => ({
    value: String(item?.value ?? item ?? "").trim(),
    label: String(item?.label ?? item?.value ?? item ?? "").trim()
  })).filter((item) => item.value);
  const candidates = sourceSearchValues(candidate);
  const normalizedCandidates = candidates.map(normalizeLookupText);
  const exact = options.find((option) => normalizedCandidates.includes(normalizeLookupText(option.value)) || normalizedCandidates.includes(normalizeLookupText(option.label)));
  if (exact) return exact.value;

  const candidateText = String(candidate || "").toLowerCase();
  const number = candidateText.match(/(?:doris|cluster)?\s*(\d+)/i)?.[1];
  if (number) {
    const numbered = options.find((option) => new RegExp(`doris\\s*${number}(?:_|\\s|$)`, "i").test(option.value) || new RegExp(`doris\\s*${number}`, "i").test(option.label));
    if (numbered) return numbered.value;
  }
  if (candidateText.includes("mysql")) {
    const mysql = options.find((option) => /mysql/i.test(option.value) || /mysql/i.test(option.label));
    if (mysql) return mysql.value;
  }
  if (candidateText.includes("doris")) {
    const doris = options.find((option) => /doris/i.test(option.value) || /doris/i.test(option.label));
    if (doris) return doris.value;
  }
  return "";
}

module.exports = {
  normalizeTenantOptions,
  directTenantId,
  resolveTenantInput,
  normalizeTenantSource,
  resolveDataSourceCandidate,
  normalizeLookupText
};
