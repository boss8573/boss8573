"use strict";

const http = require("node:http");
const https = require("node:https");
const { URL } = require("node:url");
const AUTH_SECRET_KEY = "huiceSql.auth";

class HttpRequestError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "HttpRequestError";
    Object.assign(this, details);
  }
}

function parseJson(text) {
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}
function extractMessage(body) {
  if (!body || typeof body !== "object") return typeof body === "string" ? body.slice(0, 2000) : "";
  return String(body.message ?? body.msg ?? body.error ?? body.data?.message ?? "").trim().slice(0, 2000);
}
function extractToken(value, depth = 0) {
  if (!value || depth > 4 || typeof value !== "object") return "";
  for (const key of ["accessToken", "access_token", "token", "jwt"]) {
    if (typeof value[key] === "string" && value[key].trim()) return value[key].trim();
  }
  for (const child of Object.values(value)) {
    const token = extractToken(child, depth + 1);
    if (token) return token;
  }
  return "";
}
function parseCookieHeader(cookieHeader) {
  const jar = new Map();
  for (const pair of String(cookieHeader || "").split(";")) {
    const separator = pair.indexOf("=");
    if (separator > 0) jar.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim());
  }
  return jar;
}
function mergeCookies(existing, setCookieHeaders) {
  const jar = parseCookieHeader(existing);
  const headers = Array.isArray(setCookieHeaders) ? setCookieHeaders : setCookieHeaders ? [setCookieHeaders] : [];
  for (const header of headers) {
    const firstPair = String(header).split(";", 1)[0];
    const separator = firstPair.indexOf("=");
    if (separator <= 0) continue;
    const name = firstPair.slice(0, separator).trim();
    const value = firstPair.slice(separator + 1).trim();
    if (value === "") jar.delete(name); else jar.set(name, value);
  }
  return Array.from(jar.entries()).map(([name, value]) => `${name}=${value}`).join("; ");
}
function assertApiSuccess(response, action) {
  const backendMessage = extractMessage(response.body);
  if (response.status < 200 || response.status >= 300) {
    throw new HttpRequestError(`${action} failed: HTTP ${response.status}${backendMessage ? `, ${backendMessage}` : ""}`, { status: response.status, body: response.body, response });
  }
  if (response.body && typeof response.body === "object") {
    const code = String(response.body.code ?? "").toUpperCase();
    if (response.body.success === false || ["FAILURE", "ERROR", "FAILED"].includes(code)) {
      throw new HttpRequestError(`${action} failed: ${backendMessage || "backend returned failure"}`, { status: response.status, body: response.body, response });
    }
  }
  return response;
}

class HuiceApiClient {
  constructor({ secretStorage, getOptions }) {
    this.secretStorage = secretStorage;
    this.getOptions = getOptions;
    this.auth = {};
  }
  async initialize() {
    const stored = await this.secretStorage.get(AUTH_SECRET_KEY);
    if (!stored) { this.auth = {}; return; }
    try { this.auth = JSON.parse(stored) || {}; } catch { this.auth = {}; }
  }
  async persistAuth() {
    if (!this.auth || Object.keys(this.auth).length === 0) await this.secretStorage.delete(AUTH_SECRET_KEY);
    else await this.secretStorage.store(AUTH_SECRET_KEY, JSON.stringify(this.auth));
  }
  isAuthenticated() { return this.auth.loggedIn === true; }
  getEmail() { return this.auth.email || ""; }
  async clearAuth() { this.auth = {}; await this.persistAuth(); }
  async request(path, { body, params, requireAuth = true, method = "POST" } = {}) {
    const options = this.getOptions();
    const baseUrl = String(options.baseUrl || "").trim();
    if (!baseUrl) throw new HttpRequestError("Huice backend base URL is not configured.");
    const url = new URL(path, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
    appendQueryParams(url, params);
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const origin = baseUrl.replace(/\/+$/, "");
    const headers = {
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "zh-CN,zh;q=0.9",
      "Content-Type": "application/json;charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      Origin: origin,
      Referer: `${origin}/`,
      "User-Agent": "Mozilla/5.0 VSCode HuiceSqlRunner/0.1",
      ...(options.requestHeaders || {})
    };
    if (payload !== undefined) headers["Content-Length"] = Buffer.byteLength(payload);
    if (requireAuth && this.auth.token) headers.Authorization = `Bearer ${this.auth.token}`;
    if (this.auth.cookies) headers.Cookie = this.auth.cookies;
    const response = await requestNode(url, { method, headers, body: payload, timeoutMs: Number(options.requestTimeoutMs) || 180000 });
    const updatedCookies = mergeCookies(this.auth.cookies, response.headers["set-cookie"]);
    if (updatedCookies !== this.auth.cookies) { this.auth.cookies = updatedCookies; await this.persistAuth(); }
    if (response.status === 401 || response.status === 403) { this.auth.loggedIn = false; await this.persistAuth(); }
    return response;
  }
  async sendVerificationCode(email) {
    const response = await this.request(this.getOptions().sendEmailPath, { body: { userName: email }, requireAuth: false });
    assertApiSuccess(response, "send verification code");
    if (response.body && typeof response.body === "object" && !response.body.data) {
      throw new HttpRequestError(`send verification code failed: backend did not confirm the email was sent${extractMessage(response.body) ? `, ${extractMessage(response.body)}` : ""}`, { status: response.status, body: response.body, response });
    }
    return response;
  }
  async login(email, code) {
    const response = await this.request(this.getOptions().loginPath, { body: { userName: email, code }, requireAuth: false });
    assertApiSuccess(response, "邮箱登录");
    const token = extractToken(response.body);
    this.auth = { ...this.auth, email, loggedIn: true, ...(token ? { token } : {}) };
    await this.persistAuth();
    return response;
  }
  async logout() {
    if (this.isAuthenticated()) {
      try { await this.request(this.getOptions().logoutPath, { body: undefined, requireAuth: true }); }
      finally { await this.clearAuth(); }
    } else await this.clearAuth();
  }
  async getDataSources() {
    const response = await this.request(this.getOptions().getDataSourcePath, { body: {}, requireAuth: true });
    assertApiSuccess(response, "get data sources");
    return response.body;
  }
  async getDatabases(dataSource) {
    const response = await this.request(this.getOptions().getDatabasePath, { body: { dataSource }, requireAuth: true });
    assertApiSuccess(response, "get databases");
    return response.body;
  }
  async getTenants(params = {}) {
    const response = await this.request(this.getOptions().getTenantPath, { params, requireAuth: true });
    assertApiSuccess(response, "get tenants");
    return response.body;
  }
  async getTenantSource(tenantId) {
    const response = await this.request(this.getOptions().getTenantSourcePath, { body: { tenantId }, requireAuth: true });
    assertApiSuccess(response, "get tenant data source");
    return response.body;
  }
  async executeSql(payload) {
    const response = await this.request(this.getOptions().queryPath, { body: payload, requireAuth: true });
    assertApiSuccess(response, "SQL query");
    return response.body;
  }
}

function appendQueryParams(url, params) {
  if (!params || typeof params !== "object") return;
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) value.forEach((item) => url.searchParams.append(key, String(item)));
    else url.searchParams.set(key, String(value));
  }
}

function requestNode(url, { method, headers, body, timeoutMs }) {
  const transport = url.protocol === "http:" ? http : https;
  return new Promise((resolve, reject) => {
    const request = transport.request(url, { method, headers, timeout: timeoutMs }, (response) => {
      const chunks = [];
      response.setEncoding("utf8");
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const text = chunks.join("");
        resolve({ status: response.statusCode || 0, headers: response.headers, text, body: parseJson(text), url: url.toString() });
      });
    });
    request.on("timeout", () => request.destroy(new HttpRequestError(`request timed out: ${timeoutMs} ms`, { code: "ETIMEDOUT" })));
    request.on("error", (error) => reject(error instanceof HttpRequestError ? error : new HttpRequestError(`network request failed: ${error.message}`, { cause: error, code: error.code })));
    if (body !== undefined) request.write(body);
    request.end();
  });
}

module.exports = { AUTH_SECRET_KEY, HttpRequestError, HuiceApiClient, extractToken, mergeCookies, appendQueryParams, requestNode };
