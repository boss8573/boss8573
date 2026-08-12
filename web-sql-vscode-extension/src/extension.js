"use strict";

const vscode = require("vscode");
const { HuiceApiClient, requestNode } = require("./httpClient");
const { URL } = require("node:url");
const {
  buildQueryPayload,
  validateReadOnlySql,
  stripSqlComments
} = require("./sqlGuard");
const { parseQueryResponse } = require("./responseParser");
const {
  DEFAULT_FALLBACK_DATA_SOURCES,
  normalizeStringArray,
  normalizeDataSourceOptions,
  normalizeDataSourceResponse,
  normalizeDatabaseResponse,
  isMysqlDataSource,
  isDorisDataSource,
  fallbackDatabasesForDataSource
} = require("./metadata");
const {
  normalizeTenantOptions,
  resolveTenantInput,
  normalizeTenantSource,
  resolveDataSourceCandidate
} = require("./tenantResolver");
const { HuiceMcpService, NOT_LOGGED_IN_MESSAGE } = require("./mcpService");
const { createToolError } = require("./mcpProtocol");
const { resolveMcpAuthToken } = require("./mcpAuth");

const SIDEBAR_VIEW_ID = "huiceSql.sidebarView";
const RESULTS_VIEW_ID = "huiceSql.resultsView";
const CONNECTION_STATE_KEY = "huiceSql.connection";
const TENANT_STATE_KEY = "huiceSql.tenant";
const DATA_SOURCE_OPTIONS = DEFAULT_FALLBACK_DATA_SOURCES;

let apiClient;
let sidebarProvider;
let resultsProvider;
let statusBarItem;
let outputChannel;
let extensionContext;
let mcpService;
let dataSourceOptions = [...DEFAULT_FALLBACK_DATA_SOURCES];
let dataSourceLabels = new Map(DEFAULT_FALLBACK_DATA_SOURCES.map((value) => [value, value]));
let databaseOptionsCache = new Map();
let lastAuthDebug;
let currentConnection = { dataSource: "doris7_read", database: "hjy_dw", runTimeOut: 60, sqlCheck: false };
let currentTenant = { input: "", tenantId: "", label: "", source: "", dataSource: "", database: "" };
let lastQueryRequest;

function getSettings() {
  const config = vscode.workspace.getConfiguration("huiceSql");
  return {
    baseUrl: config.get("baseUrl", "https://hjy-admin.huice.com"),
    emailDomain: config.get("emailDomain", "@huice.com"),
    sendEmailPath: config.get("sendEmailPath", "/api/rest/sendEmil"),
    loginPath: config.get("loginPath", "/api/rest/loginNew"),
    logoutPath: config.get("logoutPath", "/api/rest/loginout"),
    queryPath: config.get("queryPath", "/api/huicha/executeSql"),
    getDataSourcePath: config.get("getDataSourcePath", "/api/huicha/getDataSource"),
    getDatabasePath: config.get("getDatabasePath", "/api/huicha/getDatabase"),
    getTenantPath: config.get("getTenantPath", "/api/tenant/getTenantNameAndId"),
    getTenantSourcePath: config.get("getTenantSourcePath", "/api/huicha/getTenantSource"),
    fallbackDataSources: normalizeStringArray(config.get("fallbackDataSources", DEFAULT_FALLBACK_DATA_SOURCES)),
    defaultDataSource: config.get("defaultDataSource", "doris7_read"),
    defaultDatabase: config.get("defaultDatabase", "hjy_dw"),
    runTimeOut: config.get("runTimeOut", 60),
    sqlCheck: config.get("sqlCheck", false),
    extraPayload: config.get("extraPayload", {}),
    requestHeaders: config.get("requestHeaders", {}),
    requestTimeoutMs: config.get("requestTimeoutMs", 180000),
    enableCodeLens: config.get("enableCodeLens", true),
    mcpHttpHost: config.get("mcpHttpHost", "127.0.0.1"),
    mcpHttpPort: config.get("mcpHttpPort", 0),
    mcpHttpPath: config.get("mcpHttpPath", "/mcp"),
    mcpAuthToken: config.get("mcpAuthToken", ""),
    aiModels: config.get("aiModels", []),
    aiRequestTimeoutMs: config.get("aiRequestTimeoutMs", 120000)
  };
}

function normalizeAiModels(value) {
  const items = Array.isArray(value) ? value : [];
  return items.map((item, index) => {
    const model = item && typeof item === "object" ? item : {};
    const id = String(model.id || model.label || model.model || `model_${index + 1}`).trim();
    const label = String(model.label || id).trim();
    const baseUrl = String(model.baseUrl || "").trim();
    const modelName = String(model.model || "").trim();
    const apiKey = String(model.apiKey || "").trim();
    const headers = model.headers && typeof model.headers === "object" && !Array.isArray(model.headers) ? model.headers : {};
    return { id, label, baseUrl, model: modelName, apiKey, headers };
  }).filter((model) => model.id && model.label && model.baseUrl && model.model);
}

function getAiModels() {
  return normalizeAiModels(getSettings().aiModels);
}

function getWebviewAiModels() {
  return getAiModels().map(({ id, label, model }) => ({ id, label, model }));
}

function normalizeEmail(input) {
  const email = String(input || "").trim();
  if (!email) return "";
  if (email.includes("@")) return email;
  const domain = String(getSettings().emailDomain || "").trim();
  return domain ? `${email}${domain.startsWith("@") ? domain : `@${domain}`}` : email;
}

function maskEmail(email) {
  const value = String(email || "");
  const at = value.indexOf("@");
  if (at <= 1) return value;
  return `${value[0]}${"*".repeat(Math.min(5, Math.max(1, at - 1)))}${value.slice(at - 1)}`;
}

function getFallbackDataSources() {
  const fallback = normalizeStringArray(getSettings().fallbackDataSources);
  return fallback.length ? fallback : DEFAULT_FALLBACK_DATA_SOURCES;
}

function getAvailableDataSources() {
  return dataSourceOptions.length ? dataSourceOptions : getFallbackDataSources();
}

function databasesForDataSource(dataSource) {
  const key = String(dataSource || "").trim();
  const cached = databaseOptionsCache.get(key);
  if (cached && cached.length) return cached;
  return fallbackDatabasesForDataSource(key);
}

function normalizeConnection(input = {}) {
  const settings = getSettings();
  const availableDataSources = getAvailableDataSources();
  const defaultDataSource = String(settings.defaultDataSource || "").trim();
  const fallbackDataSource = availableDataSources.includes(defaultDataSource)
    ? defaultDataSource
    : availableDataSources.includes("doris7_read") ? "doris7_read" : availableDataSources[0] || "doris7_read";
  const requestedDataSource = String(input.dataSource || "").trim();
  const dataSource = availableDataSources.includes(requestedDataSource) ? requestedDataSource : fallbackDataSource;
  const databaseCandidates = databasesForDataSource(dataSource);
  const defaultDatabase = String(settings.defaultDatabase || "").trim();
  const requestedDatabase = String(input.database || "").trim();
  const fallbackDatabase = databaseCandidates.includes(defaultDatabase) ? defaultDatabase : databaseCandidates[0] || "hjy";
  const database = databaseCandidates.includes(requestedDatabase) ? requestedDatabase : fallbackDatabase;
  return {
    dataSource,
    database,
    runTimeOut: Number(input.runTimeOut ?? settings.runTimeOut ?? 60),
    sqlCheck: Boolean(input.sqlCheck ?? settings.sqlCheck)
  };
}

async function persistCurrentConnection() {
  if (extensionContext) await extensionContext.globalState.update(CONNECTION_STATE_KEY, currentConnection);
}

async function refreshDataSources({ silent = true } = {}) {
  const fallback = getFallbackDataSources();
  if (!apiClient?.isAuthenticated()) {
    dataSourceOptions = fallback;
    dataSourceLabels = new Map(fallback.map((value) => [value, value]));
    currentConnection = normalizeConnection(currentConnection);
    await persistCurrentConnection();
    return dataSourceOptions;
  }
  try {
    const body = await apiClient.getDataSources();
    const options = normalizeDataSourceOptions(body);
    if (!options.length) throw new Error("Backend returned an empty data source list.");
    dataSourceOptions = options.map((item) => item.value);
    dataSourceLabels = new Map(options.map((item) => [item.value, item.label]));
  } catch (error) {
    dataSourceOptions = fallback;
    dataSourceLabels = new Map(fallback.map((value) => [value, value]));
    outputChannel?.appendLine(`[metadata] Failed to load data sources; using Doris fallback list: ${error.stack || error.message || error}`);
    if (!silent) vscode.window.showWarningMessage(`Failed to load data sources; using Doris fallback list: ${error.message || error}`);
  }
  currentConnection = normalizeConnection(currentConnection);
  await persistCurrentConnection();
  sidebarProvider?.post(getSidebarState());
  return dataSourceOptions;
}

async function refreshDatabases(dataSource, { silent = true } = {}) {
  const target = String(dataSource || currentConnection.dataSource || "").trim();
  if (!target) return [];
  if (!apiClient?.isAuthenticated()) return databasesForDataSource(target);
  try {
    const body = await apiClient.getDatabases(target);
    const options = normalizeDatabaseResponse(body);
    if (!options.length) throw new Error("Backend returned an empty database list.");
    databaseOptionsCache.set(target, options);
  } catch (error) {
    const fallback = fallbackDatabasesForDataSource(target);
    databaseOptionsCache.set(target, fallback);
    outputChannel?.appendLine(`[metadata] Failed to load databases; using fallback list: ${error.stack || error.message || error}`);
    if (!silent) vscode.window.showWarningMessage(`Failed to load databases; using fallback list: ${error.message || error}`);
  }
  if (target === currentConnection.dataSource) {
    currentConnection = normalizeConnection(currentConnection);
    await persistCurrentConnection();
    sidebarProvider?.post(getSidebarState());
  }
  return databasesForDataSource(target);
}

function loadConnection() {
  const saved = extensionContext?.globalState.get(CONNECTION_STATE_KEY, {});
  currentConnection = normalizeConnection({ ...getSettings(), ...saved });
}

function loadTenant() {
  const saved = extensionContext?.globalState.get(TENANT_STATE_KEY, {});
  currentTenant = {
    input: String(saved?.input || ""),
    tenantId: String(saved?.tenantId || ""),
    label: String(saved?.label || ""),
    source: String(saved?.source || ""),
    dataSource: String(saved?.dataSource || ""),
    database: String(saved?.database || "")
  };
}

async function persistCurrentTenant() {
  if (extensionContext) await extensionContext.globalState.update(TENANT_STATE_KEY, currentTenant);
}

async function saveConnection(connection) {
  currentConnection = normalizeConnection({ ...currentConnection, ...connection });
  if (extensionContext) await extensionContext.globalState.update(CONNECTION_STATE_KEY, currentConnection);
  sidebarProvider?.post(getSidebarState());
}

function getSidebarState(extra = {}) {
  return {
    type: "state",
    authenticated: apiClient?.isAuthenticated() || false,
    email: apiClient?.getEmail() || "",
    connection: currentConnection,
    dataSources: getAvailableDataSources(),
    databases: databasesForDataSource(currentConnection.dataSource),
    authDebug: lastAuthDebug,
    tenant: currentTenant,
    mcp: {
      available: Boolean(mcpService),
      serverName: "huice-sql-runner",
      providerId: "local.huice-sql-runner.mcp",
      transport: "streamable-http",
      httpUrl: mcpService?.getHttpConnectionInfo()?.url || "",
      httpPort: mcpService?.getHttpConnectionInfo()?.port || 0
    },
    ...extra
  };
}

async function resolveTenantConnection(input) {
  if (!apiClient?.isAuthenticated()) throw new Error("请先登录后再根据租户切换连接。");
  const tenantInput = String(input || "").trim();
  if (!tenantInput) throw new Error("请输入租户名称或租户 ID。");

  currentTenant = { ...currentTenant, input: tenantInput };
  await persistCurrentTenant();
  sidebarProvider?.post(getSidebarState());

  await refreshDataSources({ silent: true });
  let resolution = resolveTenantInput(tenantInput, []);
  let tenantId = resolution.tenantId;
  if (!/^\d+$/.test(String(tenantId))) {
    const tenantBody = await apiClient.getTenants({});
    const tenantOptions = normalizeTenantOptions(tenantBody);
    resolution = resolveTenantInput(tenantInput, tenantOptions);
    tenantId = resolution.tenantId;
  }
  if (!/^\d+$/.test(String(tenantId))) {
    throw new Error(`未找到租户“${tenantInput}”。请输入准确的租户名称或租户 ID。`);
  }

  const numericTenantId = Number(tenantId);
  const tenantSourceBody = await apiClient.getTenantSource(Number.isSafeInteger(numericTenantId) ? numericTenantId : String(tenantId));
  const sourceInfo = normalizeTenantSource(tenantSourceBody);
  if (!sourceInfo.dataSourceCandidate) {
    throw new Error(`租户 ${tenantId} 未返回所属数据源或集群信息。`);
  }

  const source = resolveDataSourceCandidate(
    sourceInfo.dataSourceCandidate,
    dataSourceOptions.map((value) => ({ value, label: dataSourceLabels.get(value) || value }))
  );
  if (!source) {
    throw new Error(`无法将租户 ${tenantId} 的所属集群“${sourceInfo.dataSourceCandidate}”匹配到后端数据源。`);
  }

  const databases = await refreshDatabases(source, { silent: false });
  const requestedDatabase = String(sourceInfo.databaseCandidate || "").trim();
  const database = databases.includes(requestedDatabase)
    ? requestedDatabase
    : isMysqlDataSource(source)
      ? "hjy"
      : isDorisDataSource(source) && databases.includes("hjy_dw")
        ? "hjy_dw"
        : databases[0] || "";
  if (!database) throw new Error(`数据源 ${source} 没有可用数据库。`);

  await saveConnection({ dataSource: source, database });
  currentTenant = {
    input: tenantInput,
    tenantId: String(tenantId),
    label: resolution.label || tenantInput,
    source: sourceInfo.dataSourceCandidate,
    dataSource: source,
    database
  };
  await persistCurrentTenant();
  const notice = `已根据租户 ${tenantId} 切换到 ${source}/${database}`;
  sidebarProvider?.post(getSidebarState({ notice }));
  return currentTenant;
}


function parseMcpBoolean(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (value.toLowerCase() === "true") return true;
    if (value.toLowerCase() === "false") return false;
  }
  throw new Error("sqlCheck must be a boolean.");
}

function parseMcpTimeout(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const timeout = Number(value);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 3600) {
    throw new Error("runTimeOut must be an integer between 1 and 3600 seconds.");
  }
  return timeout;
}

function chooseDefaultDatabase(dataSource, databases) {
  const values = Array.isArray(databases) ? databases : [];
  if (isMysqlDataSource(dataSource) && values.includes("hjy")) return "hjy";
  if (isDorisDataSource(dataSource) && values.includes("hjy_dw")) return "hjy_dw";
  return values[0] || "";
}

async function setConnectionForMcp(input = {}) {
  const dataSource = String(input.dataSource || "").trim();
  const requestedDatabase = String(input.database || "").trim();
  if (!dataSource) throw new Error("dataSource is required.");
  if (!requestedDatabase) throw new Error("database is required.");

  await refreshDataSources({ silent: true });
  if (!getAvailableDataSources().includes(dataSource)) {
    throw new Error(`Data source "${dataSource}" is not available in the backend data source list.`);
  }
  const databases = await refreshDatabases(dataSource, { silent: true });
  if (!databases.includes(requestedDatabase)) {
    throw new Error(`Database "${requestedDatabase}" is not available for data source "${dataSource}".`);
  }
  const runTimeOut = parseMcpTimeout(input.runTimeOut, currentConnection.runTimeOut || getSettings().runTimeOut || 60);
  const sqlCheck = parseMcpBoolean(input.sqlCheck, currentConnection.sqlCheck ?? getSettings().sqlCheck ?? false);
  await saveConnection({ dataSource, database: requestedDatabase, runTimeOut, sqlCheck });
  return { ...currentConnection };
}

async function querySqlForMcp(input = {}) {
  const sql = String(input.sql || "");
  if (!sql.trim()) throw new Error("sql is required.");

  const hasConnectionOverride = ["dataSource", "database", "runTimeOut", "sqlCheck"].some((key) => input[key] !== undefined);
  let connection = { ...currentConnection };
  if (hasConnectionOverride) {
    await refreshDataSources({ silent: true });
    const dataSource = String((input.dataSource ?? currentConnection.dataSource) || "").trim();
    if (!dataSource) throw new Error("No data source is selected. Call huice_set_connection first.");
    const databases = await refreshDatabases(dataSource, { silent: true });
    const database = String(input.database ?? (databases.includes(currentConnection.database)
      ? currentConnection.database
      : chooseDefaultDatabase(dataSource, databases))).trim();
    if (!database) throw new Error(`No database is available for data source "${dataSource}".`);
    connection = await setConnectionForMcp({
      dataSource,
      database,
      runTimeOut: input.runTimeOut,
      sqlCheck: input.sqlCheck
    });
  } else {
    connection = normalizeConnection(currentConnection);
  }

  const settings = getSettings();
  const payload = buildQueryPayload(sql, {
    dataSource: connection.dataSource,
    database: connection.database,
    runTimeOut: connection.runTimeOut,
    sqlCheck: connection.sqlCheck,
    extraPayload: settings.extraPayload
  });
  await saveConnection(connection);
  lastQueryRequest = { sql, connection: { ...connection } };
  const startedMessage = { type: "queryStarted", executedSql: payload.sql, connection, source: "mcp" };
  resultsProvider?.post(startedMessage);
  sidebarProvider?.post(startedMessage);
  const startedAt = Date.now();
  try {
    const response = await apiClient.executeSql(payload);
    const parsed = parseQueryResponse(response);
    const typeInfo = isSelectLikeSql(payload.sql) ? await loadColumnTypesForSelect(payload.sql, connection, settings) : { columnTypes: {}, columnTypeSource: "" };
    const durationMs = Date.now() - startedAt;
    const result = {
      originalSql: sql,
      executedSql: payload.sql,
      dataSource: connection.dataSource,
      database: connection.database,
      runTimeOut: connection.runTimeOut,
      sqlCheck: connection.sqlCheck,
      columns: parsed.columns,
      rows: parsed.rows,
      rowCount: parsed.rowCount,
      durationMs,
      raw: parsed.raw,
      columnTypes: typeInfo.columnTypes || {},
      columnTypeSource: typeInfo.columnTypeSource || "",
      columnTypeError: typeInfo.columnTypeError || ""
    };
    resultsProvider?.post({
      type: "queryResult",
      executedSql: payload.sql,
      columns: parsed.columns,
      rows: parsed.rows,
      rowCount: parsed.rowCount,
      durationMs,
      raw: parsed.raw,
      connection,
      source: "mcp",
      columnTypes: typeInfo.columnTypes || {},
      columnTypeSource: typeInfo.columnTypeSource || "",
      columnTypeError: typeInfo.columnTypeError || ""
    });
    sidebarProvider?.post({ type: "queryResult", rowCount: parsed.rowCount, durationMs, connection, source: "mcp" });
    return result;
  } catch (error) {
    const message = error.message || "SQL query failed.";
    resultsProvider?.post({ type: "queryError", message, executedSql: payload.sql, connection, source: "mcp" });
    sidebarProvider?.post({ type: "error", message });
    throw error;
  }
}

async function handleMcpToolRequest(name, args = {}) {
  if (name === "__not_logged_in__") {
    return createToolError("NOT_LOGGED_IN", args.message || NOT_LOGGED_IN_MESSAGE, { loggedIn: false });
  }
  if (!apiClient?.isAuthenticated()) {
    return createToolError("NOT_LOGGED_IN", NOT_LOGGED_IN_MESSAGE, { loggedIn: false });
  }
  try {
    switch (name) {
      case "huice_resolve_tenant": {
        const tenant = args.tenant;
        if (tenant === undefined || tenant === null || String(tenant).trim() === "") throw new Error("tenant is required.");
        return await resolveTenantConnection(String(tenant));
      }
      case "huice_set_connection":
        return await setConnectionForMcp(args);
      case "huice_query_sql":
        return await querySqlForMcp(args);
      default:
        return createToolError("UNKNOWN_TOOL", `Unknown MCP tool: ${String(name || "")}`);
    }
  } catch (error) {
    if (!apiClient?.isAuthenticated()) {
      mcpService?.notifyAuthStateChanged();
      return createToolError("NOT_LOGGED_IN", NOT_LOGGED_IN_MESSAGE, { loggedIn: false });
    }
    const details = {};
    if (error?.status) details.status = error.status;
    if (error?.raw !== undefined) details.raw = error.raw;
    return createToolError(error?.code || "MCP_TOOL_ERROR", error?.message || String(error), details);
  }
}

async function sendVerificationCodeForEmail(emailInput) {
  const email = normalizeEmail(emailInput);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("请输入有效的邮箱地址。");
  const response = await apiClient.sendVerificationCode(email);
  lastAuthDebug = buildHttpDebug("sendEmail", response, { userName: email });
  sidebarProvider?.post(getSidebarState());
  return email;
}

async function loginWithCode(emailInput, codeInput) {
  const email = normalizeEmail(emailInput);
  const code = String(codeInput || "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Please enter a valid email address.");
  if (!code) throw new Error("Verification code is required.");
  const response = await apiClient.login(email, code);
  lastAuthDebug = buildHttpDebug("login", response, { userName: email, code: "******" });
  await refreshDataSources({ silent: false });
  await refreshDatabases(currentConnection.dataSource, { silent: false });
  await updateStatusBar();
  mcpService?.notifyAuthStateChanged();
  sidebarProvider?.post(getSidebarState({ notice: `Login succeeded: ${maskEmail(email)}` }));
  return email;
}

async function loginCommand() {
  const input = await vscode.window.showInputBox({
    prompt: "请输入公司邮箱（可只输入 @ 前的账号）",
    placeHolder: "qiaobaoshi@huice.com",
    value: apiClient?.getEmail() || "",
    ignoreFocusOut: true,
    validateInput: (value) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalizeEmail(value)) ? undefined : "请输入有效的邮箱地址。"
  });
  if (input === undefined) return false;
  try {
    const email = await sendVerificationCodeForEmail(input);
    vscode.window.showInformationMessage(`验证码已发送到 ${maskEmail(email)}。`);
    const code = await vscode.window.showInputBox({ prompt: `请输入 ${maskEmail(email)} 收到的验证码`, password: true, ignoreFocusOut: true });
    if (code === undefined) return false;
    await loginWithCode(email, code);
    vscode.window.showInformationMessage(`登录成功：${maskEmail(email)}`);
    return true;
  } catch (error) {
    showError("邮箱登录失败", error);
    return false;
  }
}

async function logoutCommand() {
  try {
    await apiClient.logout();
    vscode.window.showInformationMessage("已退出登录。");
  } catch (error) {
    showError("退出登录失败", error);
  } finally {
    await updateStatusBar();
    mcpService?.notifyAuthStateChanged();
    sidebarProvider?.post(getSidebarState({ notice: "已退出登录。" }));
  }
}

async function focusSidebar() {
  try { await vscode.commands.executeCommand(`${SIDEBAR_VIEW_ID}.focus`); } catch { /* ignore */ }
}

async function focusResultsPanel() {
  try { await vscode.commands.executeCommand(`${RESULTS_VIEW_ID}.focus`); } catch { /* ignore */ }
}

async function ensureLoggedIn() {
  if (apiClient?.isAuthenticated()) return true;
  await focusSidebar();
  sidebarProvider?.post(getSidebarState({ error: "请先在边栏完成邮箱验证码登录。" }));
  const choice = await vscode.window.showWarningMessage("请先在左侧“慧查 SQL”边栏完成邮箱验证码登录。", "打开边栏", "命令式登录");
  if (choice === "打开边栏") await focusSidebar();
  if (choice === "命令式登录") return loginCommand();
  return false;
}

async function runSelectionCommand() {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.selection.isEmpty) {
    vscode.window.showWarningMessage("请先在 SQL 编辑器中选中要执行的查询语句。");
    return;
  }
  await runSqlText(editor.document.getText(editor.selection), currentConnection, { source: "selection" });
}

async function resolveTenantFromSelectionCommand() {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.selection.isEmpty) {
    vscode.window.showWarningMessage("请先在编辑器中选中租户名称、租户 ID 或网页端租户文本。");
    return false;
  }
  const selectedText = editor.document.getText(editor.selection).replace(/\s+/g, " ").trim();
  if (!selectedText) {
    vscode.window.showWarningMessage("选中内容为空，无法查找租户。");
    return false;
  }
  const sql = getSqlStatementAtLine(editor.document, editor.selection.active.line);
  if (!sql.trim()) {
    vscode.window.showWarningMessage("没有找到可执行的当前 SQL 语句。请把光标或选中内容放在要执行的语句内。");
    return false;
  }
  if (!(await ensureLoggedIn())) return false;

  try {
    let tenant;
    await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification,
      title: "慧查 SQL: 正在根据选中内容查找租户、切换连接并执行当前语句...",
      cancellable: false
    }, async () => {
      tenant = await resolveTenantConnection(selectedText);
    });
    const tenantLabel = tenant.label && tenant.label !== tenant.tenantId ? `${tenant.label}(${tenant.tenantId})` : tenant.tenantId;
    const notice = `已根据选中内容找到租户 ${tenantLabel}，并切换到 ${tenant.dataSource}/${tenant.database}，开始执行当前语句。`;
    sidebarProvider?.post(getSidebarState({ notice }));
    await runSqlText(sql, currentConnection, { source: "tenant-selection" });
    return true;
  } catch (error) {
    showError("根据选中内容查找租户并执行当前语句失败", error);
    sidebarProvider?.post(getSidebarState({ error: error.message || String(error) }));
    return false;
  }
}

async function rerunLastQueryCommand() {
  if (!lastQueryRequest || !String(lastQueryRequest.sql || "").trim()) {
    vscode.window.showWarningMessage("没有可重新执行的 SQL 查询。");
    return;
  }
  await runSqlText(lastQueryRequest.sql, lastQueryRequest.connection, { source: "rerun" });
}

async function runActiveEditorSql() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage("当前没有打开 SQL 编辑器。");
    return;
  }
  const sql = editor.selection && !editor.selection.isEmpty
    ? editor.document.getText(editor.selection)
    : getSqlStatementAtLine(editor.document, editor.selection.active.line);
  if (!sql.trim()) {
    vscode.window.showWarningMessage("没有找到可执行的 SQL。可先选中 SQL，或把光标放在语句内。");
    return;
  }
  await runSqlText(sql, currentConnection, { source: "editor" });
}

async function runStatementAtLine(uri, line) {
  const document = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(document, { preserveFocus: true, preview: false });
  const sql = getSqlStatementAtLine(document, line);
  if (!sql.trim()) {
    vscode.window.showWarningMessage("没有找到可执行的 SQL 语句。");
    return;
  }
  await runSqlText(sql, currentConnection, { source: "codelens" });
}

async function selectConnectionCommand() {
  await refreshDataSources({ silent: true });
  const dataSource = await vscode.window.showQuickPick(getAvailableDataSources().map((value) => ({
    label: value,
    description: `${dataSourceLabels.get(value) || value} · ${isMysqlDataSource(value) ? "MySQL" : "数据库由后端返回"}`
  })), { title: "Select Huice SQL data source", placeHolder: currentConnection.dataSource });
  if (!dataSource) return;
  const databases = await refreshDatabases(dataSource.label, { silent: true });
  const database = databases.length === 1 ? { label: databases[0] } : await vscode.window.showQuickPick(databases.map((label) => ({ label })), {
    title: "Select database",
    placeHolder: currentConnection.database
  });
  if (!database) return;
  await saveConnection({ dataSource: dataSource.label, database: database.label });
  vscode.window.showInformationMessage(`Connection selected: ${dataSource.label} / ${database.label}`);
}


function getTopLevelFirstWord(sql) {
  try {
    const cleaned = stripSqlComments(String(sql || "")).trim();
    const match = cleaned.match(/^([A-Za-z]+)/);
    return match ? match[1].toUpperCase() : "";
  } catch {
    const match = String(sql || "").trim().match(/^([A-Za-z]+)/);
    return match ? match[1].toUpperCase() : "";
  }
}

function isSelectLikeSql(sql) {
  const first = getTopLevelFirstWord(sql);
  return first === "SELECT";
}

function cleanSqlIdentifier(identifier) {
  return String(identifier || "").trim().replace(/^[`"']|[`"']$/g, "");
}

function normalizeColumnKey(value) {
  return cleanSqlIdentifier(value).toLowerCase();
}

function extractDescTableName(sql) {
  let cleaned;
  try { cleaned = stripSqlComments(String(sql || "")); } catch { cleaned = String(sql || ""); }
  cleaned = cleaned.trim().replace(/;\s*$/, "");
  if (!/^SELECT\b/i.test(cleaned)) return "";
  const fromMatch = cleaned.match(/\bFROM\s+((?:`[^`]+`|"[^"]+"|[A-Za-z_][\w$]*)(?:\s*\.\s*(?:`[^`]+`|"[^"]+"|[A-Za-z_][\w$]*))?)/i);
  if (!fromMatch) return "";
  const afterFrom = cleaned.slice(fromMatch.index + fromMatch[0].length);
  const beforeWhere = afterFrom.split(/\bWHERE\b|\bGROUP\s+BY\b|\bORDER\s+BY\b|\bLIMIT\b|\bHAVING\b|\bUNION\b/i)[0];
  if (/\bJOIN\b|,|\(|\)/i.test(beforeWhere)) return "";
  return fromMatch[1].replace(/\s*\.\s*/g, ".").trim();
}

function normalizeDescTypes(parsed) {
  const columns = Array.isArray(parsed?.columns) ? parsed.columns.map((value) => String(value || "")) : [];
  const fieldIndex = Math.max(0, columns.findIndex((name) => /^(field|column|name|column_name)$/i.test(name)));
  let typeIndex = columns.findIndex((name) => /^(type|data_type|column_type)$/i.test(name));
  if (typeIndex < 0) typeIndex = 1;
  const types = {};
  (Array.isArray(parsed?.rows) ? parsed.rows : []).forEach((row) => {
    const values = Array.isArray(row) ? row : columns.map((column) => row && row[column]);
    const field = normalizeColumnKey(values[fieldIndex]);
    const type = String(values[typeIndex] || "").trim();
    if (field && type) types[field] = type;
  });
  return types;
}

async function loadColumnTypesForSelect(sql, connection, settings) {
  const table = extractDescTableName(sql);
  if (!table) return { columnTypes: {}, columnTypeSource: "" };
  try {
    const descSql = `DESC ${table}`;
    const descPayload = buildQueryPayload(descSql, {
      dataSource: connection.dataSource,
      database: connection.database,
      runTimeOut: connection.runTimeOut,
      sqlCheck: connection.sqlCheck,
      extraPayload: settings.extraPayload
    });
    const response = await apiClient.executeSql(descPayload);
    const parsed = parseQueryResponse(response);
    return { columnTypes: normalizeDescTypes(parsed), columnTypeSource: descPayload.sql };
  } catch (error) {
    outputChannel?.appendLine(`[desc] Failed to load column types: ${error.stack || error.message || error}`);
    return { columnTypes: {}, columnTypeSource: "", columnTypeError: error.message || String(error) };
  }
}

async function runSqlText(sql, connection, { source = "manual" } = {}) {
  if (!(await ensureLoggedIn())) return;
  const settings = getSettings();
  const normalizedConnection = normalizeConnection(connection);
  let payload;
  try {
    payload = buildQueryPayload(sql, {
      dataSource: normalizedConnection.dataSource,
      database: normalizedConnection.database,
      runTimeOut: normalizedConnection.runTimeOut,
      sqlCheck: normalizedConnection.sqlCheck,
      extraPayload: settings.extraPayload
    });
  } catch (error) {
    const message = error.message || "SQL 校验失败。";
    resultsProvider?.post({ type: "queryError", message });
    sidebarProvider?.post({ type: "error", message });
    await focusResultsPanel();
    vscode.window.showErrorMessage(message);
    return;
  }
  await saveConnection(normalizedConnection);
  lastQueryRequest = { sql: String(sql || ""), connection: { ...normalizedConnection } };
  await focusResultsPanel();
  const startedMessage = { type: "queryStarted", executedSql: payload.sql, connection: normalizedConnection, source };
  resultsProvider?.post(startedMessage);
  sidebarProvider?.post(startedMessage);
  const startedAt = Date.now();
  try {
    const response = await apiClient.executeSql(payload);
    const parsed = parseQueryResponse(response);
    const typeInfo = isSelectLikeSql(payload.sql) ? await loadColumnTypesForSelect(payload.sql, normalizedConnection, settings) : { columnTypes: {}, columnTypeSource: "" };
    const durationMs = Date.now() - startedAt;
    const resultMessage = {
      type: "queryResult",
      executedSql: payload.sql,
      columns: parsed.columns,
      rows: parsed.rows,
      rowCount: parsed.rowCount,
      durationMs,
      raw: parsed.raw,
      connection: normalizedConnection,
      source,
      columnTypes: typeInfo.columnTypes || {},
      columnTypeSource: typeInfo.columnTypeSource || "",
      columnTypeError: typeInfo.columnTypeError || ""
    };
    resultsProvider?.post(resultMessage);
    sidebarProvider?.post({ type: "queryResult", rowCount: parsed.rowCount, durationMs, connection: normalizedConnection, source });
    vscode.window.showInformationMessage(`慧查 SQL 查询成功：${parsed.rowCount} 行（${durationMs} ms）`);
  } catch (error) {
    outputChannel?.appendLine(`[query] ${error.stack || error.message || error}`);
    if (error.status === 401 || error.status === 403) sidebarProvider?.post(getSidebarState());
    const message = error.message || "SQL 查询失败。";
    resultsProvider?.post({ type: "queryError", message, connection: normalizedConnection, source });
    sidebarProvider?.post({ type: "error", message });
    vscode.window.showErrorMessage(message);
  }
}

function getSqlStatementAtLine(document, line) {
  const text = document.getText();
  const offset = document.offsetAt(new vscode.Position(line, 0));
  const ranges = splitSqlStatements(text);
  const range = ranges.find((candidate) => candidate.start <= offset && offset <= candidate.end) || ranges.find((candidate) => candidate.start >= offset);
  return range ? text.slice(range.start, range.end).trim() : "";
}

function splitSqlStatements(text) {
  const ranges = [];
  let start = 0;
  let state = "normal";
  for (let index = 0; index < text.length; index += 1) {
    const current = text[index];
    const next = text[index + 1];
    if (state === "lineComment") {
      if (current === "\n" || current === "\r") state = "normal";
      continue;
    }
    if (state === "blockComment") {
      if (current === "*" && next === "/") { index += 1; state = "normal"; }
      continue;
    }
    if (state === "singleQuote" || state === "doubleQuote" || state === "backtick") {
      const quote = state === "singleQuote" ? "'" : state === "doubleQuote" ? '"' : "`";
      if (current === "\\") { index += 1; continue; }
      if (current === quote) {
        if (next === quote) index += 1;
        else state = "normal";
      }
      continue;
    }
    if (current === "-" && next === "-") { index += 1; state = "lineComment"; continue; }
    if (current === "/" && next === "*") { index += 1; state = "blockComment"; continue; }
    if (current === "'") { state = "singleQuote"; continue; }
    if (current === '"') { state = "doubleQuote"; continue; }
    if (current === "`") { state = "backtick"; continue; }
    if (current === ";") {
      addStatementRange(text, ranges, start, index + 1);
      start = index + 1;
    }
  }
  addStatementRange(text, ranges, start, text.length);
  return ranges;
}

function addStatementRange(text, ranges, start, end) {
  const raw = text.slice(start, end);
  const leading = raw.match(/^\s*/)?.[0].length || 0;
  const trailing = raw.match(/\s*$/)?.[0].length || 0;
  const realStart = start + leading;
  const realEnd = Math.max(realStart, end - trailing);
  if (realEnd > realStart) ranges.push({ start: realStart, end: realEnd });
}

function showError(prefix, error) {
  const message = error?.message || String(error);
  outputChannel?.appendLine(`[error] ${prefix}: ${error?.stack || message}`);
  vscode.window.showErrorMessage(`${prefix}：${message}`);
}


function buildPendingAuthDebug(action, requestBody, path) {
  let url = String(path || "");
  try { url = new URL(path, getSettings().baseUrl).toString(); } catch { /* keep the configured path */ }
  return {
    action,
    time: new Date().toLocaleString(),
    url,
    status: "pending",
    requestBody: {
      ...(requestBody || {}),
      ...(requestBody?.userName ? { userName: maskEmail(requestBody.userName) } : {}),
      ...(requestBody?.code ? { code: "******" } : {})
    },
    responseBody: null
  };
}

function buildHttpDebug(action, response, requestBody) {
  const safeRequestBody = { ...(requestBody || {}) };
  if (safeRequestBody.userName) safeRequestBody.userName = maskEmail(safeRequestBody.userName);
  if (safeRequestBody.code) safeRequestBody.code = "******";
  const body = response?.body ?? response;
  return {
    action,
    time: new Date().toLocaleString(),
    url: response?.url || "",
    status: response?.status || "",
    requestBody: safeRequestBody,
    responseBody: body
  };
}

function buildErrorDebug(action, error, requestBody = {}) {
  return buildHttpDebug(action, error?.response || {
    status: error?.status || "",
    body: error?.body || { message: error?.message || String(error) }
  }, requestBody);
}

function updateStatusBar() {
  if (!statusBarItem || !apiClient) return;
  const authenticated = apiClient.isAuthenticated();
  statusBarItem.text = authenticated ? `$(database) 慧查 SQL · ${maskEmail(apiClient.getEmail())}` : "$(database) 慧查 SQL · 未登录";
  statusBarItem.tooltip = authenticated ? `已登录 ${apiClient.getEmail()}，点击打开边栏` : "点击打开慧查 SQL 边栏并登录";
  statusBarItem.command = `${SIDEBAR_VIEW_ID}.focus`;
  statusBarItem.show();
}

function openSettingsCommand() {
  return vscode.commands.executeCommand("workbench.action.openSettings", "@ext:local.huice-sql-runner");
}
async function copyMcpConfigCommand(format = "mcpServers") {
  if (!mcpService) {
    vscode.window.showWarningMessage("Huice SQL MCP service is not running. Reload the window and try again.");
    return false;
  }
  const normalizedFormat = ["vscode", "sse", "stdio"].includes(format) ? format : "mcpServers";
  const config = mcpService.getClientConfig(normalizedFormat);
  await vscode.env.clipboard.writeText(JSON.stringify(config, null, 2));
  const label = normalizedFormat === "vscode"
    ? "VS Code HTTP mcp.json"
    : normalizedFormat === "sse"
      ? "legacy SSE mcpServers"
      : normalizedFormat === "stdio"
        ? "legacy stdio mcpServers"
        : "HTTP mcpServers";
  const notice = `Copied ${label} MCP connection config. The bearer token is persistent; re-copy only if the URL port changes (set huiceSql.mcpHttpPort to a fixed port to keep it stable). Tools return NOT_LOGGED_IN before login.`;
  vscode.window.showInformationMessage(notice);
  sidebarProvider?.post(getSidebarState({ notice }));
  return true;
}

async function showMcpConnectionCommand() {
  if (!mcpService) {
    vscode.window.showWarningMessage("Huice SQL MCP service is not running. Reload the window and try again.");
    return false;
  }
  const document = await vscode.workspace.openTextDocument({
    language: "jsonc",
    content: mcpService.getConnectionHelp()
  });
  await vscode.window.showTextDocument(document, { preview: false });
  return true;
}
function exportValue(value) {
  if (value === null) return "NULL";
  if (value === undefined) return "";
  if (typeof value === "object") {
    try { return JSON.stringify(value); } catch { return String(value); }
  }
  return String(value);
}

function escapeCsvValue(value) {
  return `"${exportValue(value).replace(/"/g, '""')}"`;
}

function buildCsvContent(columns, rows) {
  const safeColumns = Array.isArray(columns) ? columns : [];
  const safeRows = Array.isArray(rows) ? rows : [];
  const lines = [safeColumns.map(escapeCsvValue).join(",")];
  for (const row of safeRows) {
    const values = Array.isArray(row) ? row : [row];
    lines.push(safeColumns.map((_, index) => escapeCsvValue(values[index])).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

async function exportResultAsCsv(message = {}) {
  const columns = Array.isArray(message.columns) ? message.columns.map((value, index) => String(value ?? `column_${index + 1}`)) : [];
  const rows = Array.isArray(message.rows) ? message.rows : [];
  if (!columns.length) {
    vscode.window.showWarningMessage("There is no tabular result to export.");
    return false;
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  const defaultUri = workspaceFolder && vscode.Uri?.joinPath
    ? vscode.Uri.joinPath(workspaceFolder.uri, `huice-query-${timestamp}.csv`)
    : undefined;
  const target = await vscode.window.showSaveDialog({
    title: "Export Huice SQL result as CSV",
    saveLabel: "Export CSV",
    defaultUri,
    filters: { "CSV files": ["csv"] }
  });
  if (!target) return false;
  const content = buildCsvContent(columns, rows);
  await vscode.workspace.fs.writeFile(target, Buffer.from(content, "utf8"));
  const label = target.fsPath || target.path || "CSV file";
  const notice = `Exported ${rows.length} rows to ${label}.`;
  vscode.window.showInformationMessage(notice);
  resultsProvider?.notify({ type: "exported", notice });
  return true;
}

function resolveAiChatCompletionsUrl(baseUrl) {
  const value = String(baseUrl || "").trim();
  if (!value) throw new Error("AI model baseUrl is required.");
  const url = new URL(value);
  const cleanPath = url.pathname.replace(/\/+$/, "");
  if (!/\/chat\/completions$/i.test(cleanPath)) {
    url.pathname = `${cleanPath || ""}/chat/completions`.replace(/\/+/g, "/");
  }
  return url;
}

function truncateForAi(value, maxLength = 1200) {
  const text = typeof value === "string" ? value : exportValue(value);
  return text.length > maxLength ? `${text.slice(0, maxLength)}?` : text;
}

function compactRowsForAi(columns, rows, maxRows = 200) {
  const safeColumns = Array.isArray(columns) ? columns.map((value, index) => String(value ?? `column_${index + 1}`)) : [];
  const safeRows = Array.isArray(rows) ? rows : [];
  return safeRows.slice(0, maxRows).map((row) => {
    const values = Array.isArray(row) ? row : [row];
    const entry = {};
    safeColumns.forEach((column, index) => { entry[column] = truncateForAi(values[index], 800); });
    return entry;
  });
}

function buildAiPrompt(question, context = {}) {
  const columns = Array.isArray(context.columns) ? context.columns : [];
  const rows = Array.isArray(context.rows) ? context.rows : [];
  const payload = {
    question,
    dialect: context.connection?.dataSource && String(context.connection.dataSource).toLowerCase().includes("mysql") ? "mysql" : "doris/mysql-like sql",
    connection: context.connection || {},
    executedSql: truncateForAi(context.executedSql || context.sql || "", 8000),
    rowCount: Number.isFinite(Number(context.rowCount)) ? Number(context.rowCount) : rows.length,
    visibleRowCount: rows.length,
    gridOperations: context.gridOperations || {},
    columns: columns.map((name, index) => ({ name: String(name ?? `column_${index + 1}`), index })),
    tableSample: compactRowsForAi(columns, rows, 200)
  };
  return [
    "你是慧查 SQL 查询结果分析助手。",
    "请根据用户问题、执行 SQL、连接信息、列信息和样例数据，给出简洁准确的分析；必要时说明 SQL/数据限制和不确定性。",
    JSON.stringify(payload, null, 2)
  ].join("\n\n");
}

function extractAiAnswer(body) {
  if (typeof body === "string") return body;
  if (!body || typeof body !== "object") return "";
  const choice = Array.isArray(body.choices) ? body.choices[0] : undefined;
  const content = choice?.message?.content ?? choice?.delta?.content ?? choice?.text;
  if (Array.isArray(content)) {
    return content.map((part) => typeof part === "string" ? part : part?.text || part?.content || "").filter(Boolean).join("\n");
  }
  if (typeof content === "string") return content;
  if (typeof body.output_text === "string") return body.output_text;
  if (typeof body.answer === "string") return body.answer;
  if (typeof body.data?.answer === "string") return body.data.answer;
  return JSON.stringify(body, null, 2);
}

async function analyzeResultWithAi(message = {}) {
  const modelId = String(message.modelId || "").trim();
  const question = String(message.question || "").trim();
  if (!question) throw new Error("请输入要分析的问题。");
  const models = getAiModels();
  if (!models.length) throw new Error("未配置 AI 模型。请在 huiceSql.aiModels 中配置 OpenAI-compatible Chat Completions 模型。");
  const model = models.find((item) => item.id === modelId) || models[0];
  if (!model) throw new Error("未找到可用 AI 模型。");
  const url = resolveAiChatCompletionsUrl(model.baseUrl);
  const headers = {
    Accept: "application/json, text/plain, */*",
    "Content-Type": "application/json",
    ...(model.apiKey ? { Authorization: `Bearer ${model.apiKey}` } : {}),
    ...(model.headers || {})
  };
  const body = {
    model: model.model,
    temperature: 0.2,
    messages: [
      { role: "system", content: "你是慧查 SQL 查询结果分析助手，请基于用户提供的查询上下文回答。" },
      { role: "user", content: buildAiPrompt(question, message.context || {}) }
    ]
  };
  const response = await requestNode(url, {
    method: "POST",
    headers: { ...headers, "Content-Length": Buffer.byteLength(JSON.stringify(body)) },
    body: JSON.stringify(body),
    timeoutMs: Number(getSettings().aiRequestTimeoutMs) || 120000
  });
  if (response.status < 200 || response.status >= 300) {
    const detail = typeof response.body === "string" ? response.body : JSON.stringify(response.body || response.text || {}, null, 2);
    throw new Error(`AI request failed: HTTP ${response.status}${detail ? `, ${detail.slice(0, 1200)}` : ""}`);
  }
  const answer = extractAiAnswer(response.body).trim();
  return {
    type: "aiResult",
    modelId: model.id,
    modelLabel: model.label,
    answer: answer || "AI 未返回有效内容。"
  };
}

class HuiceSidebarProvider {
  resolveWebviewView(webviewView) {
    this.view = webviewView;
    webviewView.webview.options = { enableScripts: true, localResourceRoots: [] };
    webviewView.webview.html = getSidebarHtml();
    webviewView.webview.onDidReceiveMessage((message) => this.handleMessage(message));
    webviewView.onDidDispose(() => { if (this.view === webviewView) this.view = undefined; });
  }
  post(message) { this.view?.webview.postMessage(message); }
  async handleMessage(message) {
    if (!message || typeof message.type !== "string") return;
    try {
      switch (message.type) {
        case "ready":
          if (apiClient?.isAuthenticated()) {
            await refreshDataSources({ silent: true });
            await refreshDatabases(currentConnection.dataSource, { silent: true });
          }
          this.post(getSidebarState());
          break;
        case "sendCode": {
          const requestedEmail = normalizeEmail(message.email);
          lastAuthDebug = buildPendingAuthDebug("sendEmail", { userName: requestedEmail }, getSettings().sendEmailPath);
          this.post(getSidebarState({ pendingEmail: requestedEmail }));
          const email = await sendVerificationCodeForEmail(message.email);
          this.post(getSidebarState({ pendingEmail: email, notice: "\u9a8c\u8bc1\u7801\u5df2\u53d1\u9001\u5230 " + maskEmail(email) + "\u3002" }));
          break;
        }
        case "login": {
          const requestedEmail = normalizeEmail(message.email);
          lastAuthDebug = buildPendingAuthDebug("login", { userName: requestedEmail, code: "******" }, getSettings().loginPath);
          this.post(getSidebarState({ pendingEmail: requestedEmail }));
          const email = await loginWithCode(message.email, message.code);
          this.post(getSidebarState({ pendingEmail: email, notice: "\u767b\u5f55\u6210\u529f\uff1a" + maskEmail(email) }));
          break;
        }
        case "logout":
          await logoutCommand();
          break;
        case "connectionChanged":
          await saveConnection(message.connection || {});
          break;
        case "resolveTenant":
          await resolveTenantConnection(message.input);
          break;
        case "dataSourceChanged":
          await saveConnection({ dataSource: message.dataSource, database: "" });
          await refreshDatabases(currentConnection.dataSource, { silent: false });
          this.post(getSidebarState());
          break;
        case "runEditor":
          await runActiveEditorSql();
          break;
        case "copyAuthDebug":
          await vscode.env.clipboard.writeText(JSON.stringify(lastAuthDebug || {}, null, 2));
          this.post(getSidebarState({ notice: "\u767b\u5f55\u8c03\u8bd5\u4fe1\u606f\u5df2\u590d\u5236\u3002" }));
          break;
        case "copyMcpConfig":
          await copyMcpConfigCommand(["vscode", "sse", "stdio"].includes(message.format) ? message.format : "mcpServers");
          break;
        case "showMcpConnection":
          await showMcpConnectionCommand();
          break;
        case "webviewError":
          outputChannel?.appendLine(`[sidebar-webview] ${String(message.message || "unknown webview error")}`);
          break;
        case "openSettings":
          await openSettingsCommand();
          break;
        default:
          break;
      }
    } catch (error) {
      outputChannel?.appendLine(`[sidebar] ${error.stack || error.message || error}`);
      if (message.type === "sendCode") {
        lastAuthDebug = buildErrorDebug(message.type, error, { userName: normalizeEmail(message.email) });
      } else if (message.type === "login") {
        lastAuthDebug = buildErrorDebug(message.type, error, { userName: normalizeEmail(message.email), code: "******" });
      }
      this.post({ type: "error", message: error.message || String(error), authDebug: lastAuthDebug });
      this.post(getSidebarState());
    }
  }
}

class HuiceSqlCodeLensProvider {
  constructor() {
    this.onDidChangeCodeLensesEmitter = new vscode.EventEmitter();
    this.onDidChangeCodeLenses = this.onDidChangeCodeLensesEmitter.event;
  }
  refresh() { this.onDidChangeCodeLensesEmitter.fire(); }
  provideCodeLenses(document) {
    if (!getSettings().enableCodeLens) return [];
    if (document.languageId !== "sql" && !document.fileName.toLowerCase().endsWith(".sql")) return [];
    const lenses = [];
    for (const statement of splitSqlStatements(document.getText())) {
      const sql = document.getText(new vscode.Range(document.positionAt(statement.start), document.positionAt(statement.end)));
      try { validateReadOnlySql(sql); } catch { continue; }
      const start = document.positionAt(statement.start);
      const range = new vscode.Range(start, start);
      lenses.push(new vscode.CodeLens(range, {
        title: "▶ 执行",
        tooltip: "Run read-only SELECT/WITH query without an added outer LIMIT",
        command: "huiceSql.runCodeLens",
        arguments: [document.uri, start.line]
      }));
      lenses.push(new vscode.CodeLens(range, {
        title: `选择连接: ${currentConnection.dataSource}/${currentConnection.database}`,
        tooltip: "切换慧查 SQL 数据源和数据库",
        command: "huiceSql.selectConnection"
      }));
    }
    return lenses;
  }
}

class HuiceResultsProvider {
  constructor() {
    this.view = undefined;
    this.lastMessage = { type: "resultsReady" };
  }

  resolveWebviewView(webviewView) {
    this.view = webviewView;
    webviewView.webview.options = { enableScripts: true, localResourceRoots: [] };
    webviewView.webview.html = getResultsHtml(this.lastMessage);
    webviewView.webview.onDidReceiveMessage(async (message) => {
      try {
        if (message?.type === "ready") this.post(this.lastMessage);
        if (message?.type === "rerun") await rerunLastQueryCommand();
        if (message?.type === "exportCsv") await exportResultAsCsv(message);
        if (message?.type === "openSettings") await openSettingsCommand();
        if (message?.type === "analyzeWithAi") {
          try {
            const result = await analyzeResultWithAi(message);
            this.notify(result);
          } catch (error) {
            this.notify({ type: "aiError", message: error.message || String(error) });
          }
        }
        if (message?.type === "webviewError") outputChannel?.appendLine(`[results-webview] ${String(message.message || "unknown webview error")}`);
      } catch (error) {
        outputChannel?.appendLine(`[results-webview] ${error.stack || error.message || error}`);
        this.post({ type: "queryError", message: error.message || String(error) });
      }
    });
    webviewView.onDidDispose(() => { if (this.view === webviewView) this.view = undefined; });
  }

  withAiModels(message) {
    return { ...message, aiModels: getWebviewAiModels() };
  }

  post(message) {
    if (!message || typeof message !== "object") return;
    const next = this.withAiModels(message);
    this.lastMessage = next;
    this.view?.webview.postMessage(next);
  }

  notify(message) {
    if (!message || typeof message !== "object") return;
    this.view?.webview.postMessage(this.withAiModels(message));
  }
}

function getSidebarHtml() {
  const nonce = createNonce();
  const initial = JSON.stringify(getSidebarState()).replace(/</g, "\\u003c");
  const csp = `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';`;
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 12px; color: var(--vscode-foreground); background: var(--vscode-sideBar-background); font-family: var(--vscode-font-family); font-size: 13px; }
    h2 { font-size: 14px; margin: 14px 0 8px; }
    h2:first-child { margin-top: 0; }
    label { display: block; margin: 8px 0; color: var(--vscode-descriptionForeground); }
    input, select { width: 100%; margin-top: 4px; padding: 6px 7px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border); border-radius: 2px; }
    button { width: 100%; margin: 4px 0; padding: 7px 9px; border: 0; border-radius: 2px; cursor: pointer; color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
    button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
    button:hover { background: var(--vscode-button-hoverBackground); }
    button:disabled { opacity: .65; cursor: wait; }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    .status { padding: 7px; border-radius: 3px; background: var(--vscode-editor-background); border: 1px solid var(--vscode-panel-border); word-break: break-all; }
    .ok { color: var(--vscode-testing-iconPassed); }
    .err { color: var(--vscode-errorForeground); }
    .notice { margin: 8px 0; min-height: 18px; }
    .small { color: var(--vscode-descriptionForeground); font-size: 12px; line-height: 1.45; }
    pre { white-space: pre-wrap; word-break: break-word; font-size: 11px; max-height: 180px; overflow: auto; background: var(--vscode-textCodeBlock-background); padding: 6px; }
  </style>
</head>
<body>
  <h2>邮箱登录</h2>
  <div id="auth" class="status">读取登录状态…</div>
  <label>公司邮箱<input id="email" type="text" placeholder="qiaobaoshi 或 qiaobaoshi@huice.com"></label>
  <button type="button" id="sendCode">发送验证邮件</button>
  <label>邮件验证码<input id="code" type="password" placeholder="输入邮箱验证码"></label>
  <button type="button" id="login">登录</button>
  <button type="button" id="logout" class="secondary">退出登录</button>
  <div id="message" class="notice small"></div>

  <h2>登录接口调试</h2>
  <p class="small">点击“发送验证邮件”或“登录”后，这里会显示实际请求 URL、状态码和后端原始响应，用于排查邮件未收到的问题。</p>
  <button type="button" id="copyAuthDebug" class="secondary">复制登录调试信息</button>
  <pre id="authRaw">尚未调用登录接口。</pre>

  <h2>MCP Connection</h2>
  <div id="mcpStatus" class="status small">Reading MCP status...</div>
  <button type="button" id="copyMcpConfig" class="secondary">Copy HTTP MCP config</button>
  <button type="button" id="copyVscodeMcpConfig" class="secondary">Copy VS Code HTTP mcp.json</button>
  <button type="button" id="copyStdioMcpConfig" class="secondary">Copy legacy stdio config</button>
  <button type="button" id="showMcpConnection" class="secondary">Show MCP connection guide</button>
  <p class="small">The MCP server uses local Streamable HTTP. Keep this extension running and re-copy the config after VS Code or the extension restarts. Before login, MCP tools return NOT_LOGGED_IN.</p>

  <h2>连接</h2>
  <label>数据源<select id="dataSource"></select></label>
  <label>数据库<select id="database"></select></label>
  <div class="row">
    <label>超时秒<input id="runTimeOut" type="number" min="1" max="3600"></label>
    <label>sqlCheck<select id="sqlCheck"><option value="false">false</option><option value="true">true</option></select></label>
  </div>
  <p class="small">Doris 默认优先使用 hjy_dw；MySQL 使用 hjy。数据源和数据库列表优先来自后端。</p>

  <h2>租户自动连接</h2>
  <label>租户名 / 租户 ID<input id="tenantInput" type="text" placeholder="输入租户 ID 或租户名称"></label>
  <button type="button" id="resolveTenant">根据租户切换数据源和数据库</button>
  <div id="tenantStatus" class="status small">尚未根据租户切换连接。</div>
  <p class="small">支持直接输入数字租户 ID，也支持输入网页端租户名称。按回车或点击按钮执行匹配。</p>

  <h2>执行</h2>
  <button type="button" id="runEditor">执行当前编辑器 SQL</button>
  <button type="button" id="openSettings" class="secondary">插件设置</button>
  <div id="running" class="small"></div>
  <p class="small">可在 VS Code SQL 编辑器中选中 SQL / 当前语句执行；SQL 仅允许 SELECT/WITH，插件不会额外添加 LIMIT。</p>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const initialState = ${initial};
    const $ = (id) => document.getElementById(id);
    let state = initialState;
    let busy = false;
    function setMessage(text, isError) { const el = $('message'); el.textContent = text || ''; el.className = 'notice small ' + (isError ? 'err' : 'ok'); }
    function updateAvailability() {
      $('sendCode').disabled = false;
      $('login').disabled = busy;
      $('logout').disabled = busy || !state.authenticated;
      $('runEditor').disabled = busy || !state.authenticated;
      $('resolveTenant').disabled = busy || !state.authenticated;
      $('copyAuthDebug').disabled = busy || !state.authDebug;
      $('copyMcpConfig').disabled = busy || !(state.mcp && state.mcp.available);
      $('copyVscodeMcpConfig').disabled = busy || !(state.mcp && state.mcp.available);
      $('copyStdioMcpConfig').disabled = busy || !(state.mcp && state.mcp.available);
      $('showMcpConnection').disabled = busy || !(state.mcp && state.mcp.available);
    }
    function setBusy(nextBusy) { busy = nextBusy; updateAvailability(); if (busy) $('running').textContent = '请求处理中…'; }
    function addOption(select, value) { const node = document.createElement('option'); node.value = value; node.textContent = value; select.appendChild(node); }
    function renderSelects() {
      const current = state.connection || {}; const ds = $('dataSource'); const db = $('database');
      const dataSources = state.dataSources && state.dataSources.length ? state.dataSources : ['doris7_read'];
      ds.replaceChildren(); dataSources.forEach((value) => addOption(ds, value)); ds.value = dataSources.includes(current.dataSource) ? current.dataSource : dataSources[0];
      const databases = state.databases && state.databases.length ? state.databases : ['hjy'];
      db.replaceChildren(); databases.forEach((value) => addOption(db, value)); db.value = databases.includes(current.database) ? current.database : databases[0];
      $('runTimeOut').value = current.runTimeOut || 60; $('sqlCheck').value = String(Boolean(current.sqlCheck));
    }
    function renderTenant() {
      const tenant = state.tenant || {};
      if (tenant.input && document.activeElement !== $('tenantInput')) $('tenantInput').value = tenant.input;
      const parts = [];
      if (tenant.tenantId) parts.push('租户 ID: ' + tenant.tenantId);
      if (tenant.label && tenant.label !== tenant.input) parts.push(tenant.label);
      if (tenant.dataSource) parts.push('数据源: ' + tenant.dataSource);
      if (tenant.database) parts.push('数据库: ' + tenant.database);
      $('tenantStatus').textContent = parts.length ? parts.join(' · ') : '尚未根据租户切换连接。';
    }
    function renderAuthDebug() {
      const debug = state.authDebug;
      $('authRaw').textContent = debug ? JSON.stringify(debug, null, 2) : '尚未调用登录接口。';
    }
    function renderMcp() {
      const mcp = state.mcp || {};
      $('mcpStatus').textContent = mcp.available
        ? 'MCP HTTP server: ' + (mcp.httpUrl || 'ready') + (state.authenticated ? ' (logged in)' : ' (not logged in; tools return NOT_LOGGED_IN)')
        : 'MCP service is not running. Reload the window and try again.';
      $('mcpStatus').className = 'status small ' + (mcp.available ? 'ok' : 'err');
    }
    function connectionFromForm() { return { dataSource: $('dataSource').value, database: $('database').value, runTimeOut: Number($('runTimeOut').value || 60), sqlCheck: $('sqlCheck').value === 'true' }; }
    function postConnection() { vscode.postMessage({ type: 'connectionChanged', connection: connectionFromForm() }); }
    function renderState(next) {
      state = Object.assign({}, state, next || {});
      $('auth').textContent = state.authenticated ? '已登录：' + (state.email || '公司邮箱') : '未登录';
      $('auth').className = 'status ' + (state.authenticated ? 'ok' : 'err');
      if (state.pendingEmail) $('email').value = state.pendingEmail;
      renderSelects(); renderTenant(); renderMcp(); updateAvailability(); renderAuthDebug();
      if (state.notice) setMessage(state.notice, false);
      if (state.error) setMessage(state.error, true);
    }
    function resolveTenant() {
      const input = $('tenantInput').value.trim();
      if (!input) { setMessage('请输入租户名称或租户 ID。', true); return; }
      if (!state.authenticated) { setMessage('请先登录后再根据租户切换连接。', true); return; }
      setBusy(true); setMessage('正在根据租户匹配数据源和数据库…', false); vscode.postMessage({ type: 'resolveTenant', input });
    }
    $('sendCode').addEventListener('click', () => { const email = $('email').value.trim(); if (!email) { setMessage('请输入公司邮箱。', true); return; } setBusy(true); setMessage('正在发送验证邮件…'); vscode.postMessage({ type: 'sendCode', email }); });
    $('login').addEventListener('click', () => { setBusy(true); setMessage('正在登录…'); vscode.postMessage({ type: 'login', email: $('email').value, code: $('code').value }); });
    $('logout').addEventListener('click', () => { setBusy(true); setMessage('正在退出登录…'); vscode.postMessage({ type: 'logout' }); });
    $('runEditor').addEventListener('click', () => { if (!state.authenticated) { setMessage('请先登录后再查询。', true); return; } postConnection(); setBusy(true); setMessage('正在执行编辑器 SQL…'); vscode.postMessage({ type: 'runEditor' }); });
    $('resolveTenant').addEventListener('click', resolveTenant);
    $('tenantInput').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); resolveTenant(); } });
    $('copyAuthDebug').addEventListener('click', () => vscode.postMessage({ type: 'copyAuthDebug' }));
    $('copyMcpConfig').addEventListener('click', () => vscode.postMessage({ type: 'copyMcpConfig', format: 'mcpServers' }));
    $('copyVscodeMcpConfig').addEventListener('click', () => vscode.postMessage({ type: 'copyMcpConfig', format: 'vscode' }));
    $('copyStdioMcpConfig').addEventListener('click', () => vscode.postMessage({ type: 'copyMcpConfig', format: 'stdio' }));
    $('showMcpConnection').addEventListener('click', () => vscode.postMessage({ type: 'showMcpConnection' }));
    $('openSettings').addEventListener('click', () => vscode.postMessage({ type: 'openSettings' }));
    $('dataSource').addEventListener('change', () => { setBusy(true); setMessage('正在加载数据库列表…', false); vscode.postMessage({ type: 'dataSourceChanged', dataSource: $('dataSource').value }); });
    ['database','runTimeOut','sqlCheck'].forEach((id) => $(id).addEventListener('change', postConnection));
    window.addEventListener('message', (event) => {
      const message = event.data || {};
      if (message.type === 'state') { setBusy(false); renderState(message); }
      else if (message.type === 'queryStarted') { setBusy(true); $('running').textContent = 'SQL 执行中…'; setMessage('查询正在执行，结果会显示在下方面板。', false); }
      else if (message.type === 'queryResult') { setBusy(false); $('running').textContent = ''; setMessage('查询成功，结果已显示在下方面板（' + (message.rowCount || 0) + ' 行）。', false); }
      else if (message.type === 'error' || message.type === 'queryError') { setBusy(false); $('running').textContent = ''; setMessage(message.message || '发生未知错误。', true); }
    });
    window.addEventListener('error', (event) => vscode.postMessage({ type: 'webviewError', message: String(event.message || 'webview script error') }));
    renderState(initialState); vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
}

function getResultsHtml(initialMessage = { type: "resultsReady" }) {
  const nonce = createNonce();
  const initial = JSON.stringify(initialMessage).replace(/</g, "\\u003c");
  const csp = `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 10px; color: var(--vscode-foreground); background: var(--vscode-panel-background); font-family: var(--vscode-font-family); font-size: 13px; }
    button, input { font: inherit; }
    button { border: 1px solid var(--vscode-button-border, transparent); color: var(--vscode-button-foreground); background: var(--vscode-button-background); border-radius: 3px; padding: 4px 9px; cursor: pointer; }
    button:hover { background: var(--vscode-button-hoverBackground); }
    button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
    button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
    button.ghost { color: var(--vscode-descriptionForeground); background: transparent; border-color: var(--vscode-panel-border); }
    button:disabled { opacity: .55; cursor: default; }
    .topbar { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 8px; }
    .title-line { display: flex; align-items: baseline; gap: 8px; }
    h2 { margin: 0; font-size: 16px; }
    .subtitle, .connection, .muted, .table-meta { color: var(--vscode-descriptionForeground); }
    .metrics, .toolbar, .summary-row { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
    .metric { display: inline-flex; align-items: center; border: 1px solid var(--vscode-panel-border); border-radius: 999px; padding: 2px 8px; color: var(--vscode-descriptionForeground); background: var(--vscode-editor-background); }
    .toolbar input { color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border); border-radius: 3px; padding: 4px 7px; }
    #sqlFilter { width: 320px; max-width: 30vw; }
    #filter { width: 240px; max-width: 24vw; }
    .status { margin: 6px 0; padding: 6px 8px; border-left: 3px solid var(--vscode-panel-border); background: var(--vscode-editor-background); }
    .status.ok { border-left-color: var(--vscode-testing-iconPassed); }
    .status.err { border-left-color: var(--vscode-testing-iconFailed); }
    .status.running { border-left-color: var(--vscode-progressBar-background); }
    .summary-row { justify-content: space-between; margin: 8px 0; }
    .summary { font-weight: 600; }
    .table-meta { margin: 4px 0 8px; }
    .table-wrap { height: calc(100vh - 190px); min-height: 280px; overflow: auto; border: 1px solid var(--vscode-panel-border); background: var(--vscode-editor-background); }
    .empty { padding: 35px 12px; color: var(--vscode-descriptionForeground); text-align: center; }
    table { border-collapse: separate; border-spacing: 0; table-layout: fixed; width: max-content; min-width: 100%; user-select: none; }
    th, td { border-right: 1px solid var(--vscode-panel-border); border-bottom: 1px solid var(--vscode-panel-border); min-width: 70px; max-width: 640px; height: 25px; padding: 0; background: var(--vscode-editor-background); }
    th { position: sticky; top: 0; z-index: 3; color: var(--vscode-editor-foreground); background: var(--vscode-editorGroupHeader-tabsBackground, var(--vscode-sideBar-background)); font-weight: 600; }
    th.row-header, td.row-header { position: sticky; left: 0; z-index: 2; width: 52px; min-width: 52px; max-width: 52px; text-align: right; color: var(--vscode-descriptionForeground); background: var(--vscode-sideBar-background); }
    th.row-header { z-index: 4; }
    .header-button { position: relative; width: 100%; height: 100%; padding: 3px 18px 3px 6px; border: 0; border-radius: 0; color: inherit; background: transparent; text-align: left; display: grid; grid-template-rows: 1fr auto; align-content: center; gap: 0; }
    .header-main { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .header-name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .sort-indicator { color: var(--vscode-descriptionForeground); font-size: 10px; }
    .column-type { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--vscode-descriptionForeground); font-size: 10px; line-height: 1.1; font-weight: 400; }
    .cell-value { height: 100%; padding: 4px 7px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .null-value { color: var(--vscode-descriptionForeground); font-style: italic; }
    .undefined-value { color: var(--vscode-descriptionForeground); opacity: .7; }
    td.active-cell { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
    td.selected-cell { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
    tr:hover td:not(.selected-cell) { background: var(--vscode-list-hoverBackground); }
    .column-resizer { position: absolute; right: 0; top: 0; width: 6px; height: 100%; cursor: col-resize; }
    details { margin-top: 10px; }
    summary { cursor: pointer; color: var(--vscode-textLink-foreground); }
    details pre { max-height: 220px; overflow: auto; white-space: pre-wrap; word-break: break-word; background: var(--vscode-textCodeBlock-background); padding: 8px; }
    @media (max-width: 760px) { .topbar { display: block; } #sqlFilter, #filter { max-width: 100%; width: 180px; } .table-wrap { height: calc(100vh - 230px); } }
  </style>
</head>
<body>
  <div class="topbar">
    <div>
      <div class="title-line"><h2>Huice SQL</h2><span class="subtitle">Query Results</span></div>
      <div id="connection" class="connection"></div>
      <div class="metrics">
        <span id="rowMetric" class="metric">0 rows</span>
        <span id="durationMetric" class="metric">N/A</span>
        <span id="sourceMetric" class="metric">N/A</span>
      </div>
    </div>
    <div class="toolbar">
      <button type="button" id="rerun" title="Re-run the last query">Run again</button>
      <button type="button" id="exportCsv" class="secondary" title="Export the current filtered and sorted rows">Export CSV</button>
      <button type="button" id="copySelected" class="secondary" title="Copy selected cells as TSV">Copy selected</button>
      <button type="button" id="copyTable" class="secondary" title="Copy the current filtered and sorted rows">Copy table</button>
      <button type="button" id="copySql" class="secondary" title="Copy the executed SQL">Copy SQL</button>
      <span class="muted">WHERE</span>
      <input id="sqlFilter" type="search" placeholder="column = value">
      <button type="button" id="applySqlFilter" class="secondary">Apply</button>
      <button type="button" id="clearFilter" class="ghost">Clear filter</button>
    </div>
  </div>
  <div id="status" class="status muted">Waiting for SQL...</div>
  <div class="summary-row">
    <div id="summary" class="summary"></div>
    <label class="muted">Filter results <input id="filter" type="search" placeholder="Search all cells"></label>
  </div>
  <div id="tableMeta" class="table-meta"></div>
  <div id="result" class="table-wrap"><div class="empty">Run SQL from the editor CodeLens, the SQL editor play button, or the sidebar.</div></div>
  <details>
    <summary>Executed SQL</summary>
    <pre id="executedSql"></pre>
  </details>
  <details>
    <summary>Raw JSON</summary>
    <pre id="raw"></pre>
  </details>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const initialMessage = ${initial};
    const $ = (id) => document.getElementById(id);
    const state = { message: null, columns: [], rows: [], displayRows: [], columnTypes: {}, filter: '', sqlFilter: '', sortIndex: -1, sortDirection: 1, selected: null, selecting: false, anchor: null, columnWidths: [], selectionFrame: 0, pendingSelection: null, paintedSelection: null };

    function safeJson(value, fallback) { try { const result = JSON.stringify(value, null, 2); return result === undefined ? (fallback || '') : result; } catch { return fallback || String(value); } }
    function htmlEscape(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }
    function valueAt(row, index, column) { if (Array.isArray(row)) return row[index]; if (row && typeof row === 'object') { if (Object.prototype.hasOwnProperty.call(row, column)) return row[column]; return row[Object.keys(row)[index]]; } return index === 0 ? row : undefined; }
    function columnKey(value) { return String(value == null ? '' : value).replace(/^[\`"']|[\`"']$/g, '').toLowerCase(); }

    function normalizeTable(message) {
      const rawRows = Array.isArray(message && message.rows) ? message.rows : [];
      let columns = Array.isArray(message && message.columns) ? message.columns.map((value, index) => String(value == null ? ('column_' + (index + 1)) : value)) : [];
      if (!columns.length && rawRows.length && rawRows[0] && typeof rawRows[0] === 'object' && !Array.isArray(rawRows[0])) columns = Object.keys(rawRows[0]);
      if (!columns.length) { let width = 0; rawRows.forEach((row) => { width = Math.max(width, Array.isArray(row) ? row.length : 1); }); columns = Array.from({ length: width }, (_, index) => 'column_' + (index + 1)); }
      const rows = rawRows.map((row) => columns.map((column, index) => valueAt(row, index, column)));
      const columnTypes = message && message.columnTypes && typeof message.columnTypes === 'object' ? message.columnTypes : {};
      return { columns, rows, columnTypes };
    }

    function formatValue(value) {
      if (value === null) return { text: 'NULL', className: 'null-value', title: 'NULL' };
      if (value === undefined) return { text: '', className: 'undefined-value', title: 'undefined' };
      if (typeof value === 'object') { const text = safeJson(value, String(value)).replace(/\s+/g, ' '); return { text, className: '', title: safeJson(value, String(value)) }; }
      const text = String(value); return { text: text.length ? text : '', className: text.length ? '' : 'undefined-value', title: text.length ? text : 'empty string' };
    }
    function copyValue(value) { if (value === null) return 'NULL'; if (value === undefined) return ''; return typeof value === 'object' ? safeJson(value, String(value)) : String(value); }
    async function copyText(text) { try { if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(text); else { const area = document.createElement('textarea'); area.value = text; area.style.position = 'fixed'; area.style.opacity = '0'; document.body.appendChild(area); area.select(); document.execCommand('copy'); area.remove(); } return true; } catch (error) { vscode.postMessage({ type: 'webviewError', message: 'copy failed: ' + String(error && error.message || error) }); return false; } }

    function matchesTextFilter(row) { const term = state.filter.trim().toLowerCase(); if (!term) return true; return row.some((value) => copyValue(value).toLowerCase().includes(term)); }
    function parseWhereFilter() {
      const raw = state.sqlFilter.trim(); if (!raw) return null;
      const match = raw.match(/^([\`"']?[\w$]+[\`"']?)\s*(=|!=|<>|>=|<=|>|<|like)\s*(.+)$/i);
      if (!match) return { raw };
      let value = match[3].trim(); value = value.replace(/^['"]|['"]$/g, '');
      return { column: match[1].replace(/^[\`"']|[\`"']$/g, ''), op: match[2].toLowerCase(), value };
    }
    function matchesWhere(row) {
      const filter = parseWhereFilter(); if (!filter) return true;
      if (filter.raw) return row.join('\\t').toLowerCase().includes(filter.raw.toLowerCase());
      const index = state.columns.findIndex((column) => columnKey(column) === columnKey(filter.column)); if (index < 0) return true;
      const leftText = copyValue(row[index]); const leftNum = Number(leftText); const rightNum = Number(filter.value);
      if (filter.op === 'like') return leftText.toLowerCase().includes(String(filter.value).toLowerCase().replace(/%/g, ''));
      if (!Number.isNaN(leftNum) && !Number.isNaN(rightNum) && filter.op !== '=' && filter.op !== '!=' && filter.op !== '<>') {
        if (filter.op === '>') return leftNum > rightNum; if (filter.op === '<') return leftNum < rightNum; if (filter.op === '>=') return leftNum >= rightNum; if (filter.op === '<=') return leftNum <= rightNum;
      }
      if (filter.op === '=') return leftText == filter.value;
      if (filter.op === '!=' || filter.op === '<>') return leftText != filter.value;
      return true;
    }
    function sortedRows() {
      const rows = state.rows.filter((row) => matchesTextFilter(row) && matchesWhere(row));
      if (state.sortIndex < 0) return rows;
      const direction = state.sortDirection;
      return rows.slice().sort((a, b) => { const av = a[state.sortIndex], bv = b[state.sortIndex]; if (av === bv) return 0; if (av == null) return 1; if (bv == null) return -1; const an = Number(av), bn = Number(bv); if (!Number.isNaN(an) && !Number.isNaN(bn)) return (an - bn) * direction; return String(av).localeCompare(String(bv), undefined, { numeric: true }) * direction; });
    }
    function getColumnWidth(index, fallback) { return state.columnWidths[index] || fallback || 180; }
    function setColumnWidth(index, width) { state.columnWidths[index] = Math.max(70, Math.min(640, Math.round(width))); }
    function typeForColumn(column) { return state.columnTypes[columnKey(column)] || state.columnTypes[String(column)] || ''; }
    function cloneSelection(selection) { return selection ? { r1: selection.r1, c1: selection.c1, r2: selection.r2, c2: selection.c2 } : null; }
    function selectionBoundsFor(selection) { if (!selection) return null; return { r1: Math.min(selection.r1, selection.r2), r2: Math.max(selection.r1, selection.r2), c1: Math.min(selection.c1, selection.c2), c2: Math.max(selection.c1, selection.c2) }; }
    function selectionBounds() { return selectionBoundsFor(state.selected); }
    function isSelectedCell(row, column) { const s = selectionBounds(); return s && row >= s.r1 && row <= s.r2 && column >= s.c1 && column <= s.c2; }
    function sameSelection(left, right) { return left === right || Boolean(left && right && left.r1 === right.r1 && left.c1 === right.c1 && left.r2 === right.r2 && left.c2 === right.c2); }
    function cancelSelectionUpdate() {
      if (!state.selectionFrame) return;
      if (typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(state.selectionFrame);
      else window.clearTimeout(state.selectionFrame);
      state.selectionFrame = 0; state.pendingSelection = null;
    }
    function updateSelectionCells(table, bounds, selected) {
      const body = table && table.tBodies && table.tBodies[0]; if (!body || !bounds) return;
      for (let rowIndex = bounds.r1; rowIndex <= bounds.r2; rowIndex += 1) {
        const row = body.rows[rowIndex]; if (!row) continue;
        for (let columnIndex = bounds.c1; columnIndex <= bounds.c2; columnIndex += 1) {
          const cell = row.cells[columnIndex + 1]; if (cell) cell.classList.toggle('selected-cell', selected);
        }
      }
    }
    function updateRectangleDifference(table, source, target, selected) {
      if (!source) return;
      if (!target) { updateSelectionCells(table, source, selected); return; }
      const overlap = { r1: Math.max(source.r1, target.r1), r2: Math.min(source.r2, target.r2), c1: Math.max(source.c1, target.c1), c2: Math.min(source.c2, target.c2) };
      if (overlap.r1 > overlap.r2 || overlap.c1 > overlap.c2) { updateSelectionCells(table, source, selected); return; }
      updateSelectionCells(table, { r1: source.r1, r2: overlap.r1 - 1, c1: source.c1, c2: source.c2 }, selected);
      updateSelectionCells(table, { r1: overlap.r2 + 1, r2: source.r2, c1: source.c1, c2: source.c2 }, selected);
      updateSelectionCells(table, { r1: overlap.r1, r2: overlap.r2, c1: source.c1, c2: overlap.c1 - 1 }, selected);
      updateSelectionCells(table, { r1: overlap.r1, r2: overlap.r2, c1: overlap.c2 + 1, c2: source.c2 }, selected);
    }
    function updateSelectionStyles(table, previousSelection, nextSelection) {
      const previous = selectionBoundsFor(previousSelection); const next = selectionBoundsFor(nextSelection);
      updateRectangleDifference(table, previous, next, false); updateRectangleDifference(table, next, previous, true);
      const body = table && table.tBodies && table.tBodies[0]; if (!body) return;
      if (previousSelection) { const previousRow = body.rows[previousSelection.r2]; const previousCell = previousRow && previousRow.cells[previousSelection.c2 + 1]; if (previousCell) previousCell.classList.remove('active-cell'); }
      if (nextSelection) { const nextRow = body.rows[nextSelection.r2]; const nextCell = nextRow && nextRow.cells[nextSelection.c2 + 1]; if (nextCell) nextCell.classList.add('active-cell'); }
    }
    function scheduleSelectionUpdate(table, nextSelection) {
      const next = cloneSelection(nextSelection); if (sameSelection(state.selected, next)) return;
      state.selected = next; state.pendingSelection = next; $('copySelected').disabled = !state.selected;
      if (state.selectionFrame) return;
      const paint = () => {
        state.selectionFrame = 0;
        const previous = state.paintedSelection; const pending = state.pendingSelection;
        state.paintedSelection = cloneSelection(pending); updateSelectionStyles(table, previous, pending);
      };
      state.selectionFrame = typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame(paint) : window.setTimeout(paint, 0);
    }
    function cellFromPointerEvent(event) {
      const target = event && event.target; return target && typeof target.closest === 'function' ? target.closest('td[data-row-index][data-column-index]') : null;
    }

    function selectedTsv() {
      const s = selectionBounds(); if (!s) return '';
      const rows = [];
      for (let r = s.r1; r <= s.r2; r += 1) { const cells = []; for (let c = s.c1; c <= s.c2; c += 1) cells.push(copyValue((state.displayRows[r] || [])[c])); rows.push(cells.join('\\t')); }
      return rows.join('\\n');
    }
    async function copySelected() { const text = selectedTsv(); if (!text) return; if (await copyText(text)) setStatus('Selected cells copied.', 'ok'); }
    async function copyTable() { const header = state.columns.join('\\t'); const rows = state.displayRows.map((row) => row.map(copyValue).join('\\t')).join('\\n'); if (await copyText(header + (rows ? '\\n' + rows : ''))) setStatus('Table copied.', 'ok'); }

    function setStatus(message, kind) { const el = $('status'); el.textContent = message || ''; el.className = 'status ' + (kind || 'muted'); }
    function updateMeta(message) {
      const connection = message && message.connection || {};
      $('connection').textContent = connection.dataSource ? (connection.dataSource + ' / ' + (connection.database || '')) : '';
      $('rowMetric').textContent = (message && (message.rowCount ?? state.rows.length) || 0) + ' rows';
      $('durationMetric').textContent = message && message.durationMs != null ? message.durationMs + ' ms' : 'N/A';
      $('sourceMetric').textContent = message && message.source ? message.source : 'N/A';
      const typeSource = message && message.columnTypeSource ? ' Column types: ' + message.columnTypeSource : (message && message.columnTypeError ? ' Column types unavailable: ' + message.columnTypeError : '');
      $('tableMeta').textContent = typeSource;
    }
    function resetTableState() { state.message = null; state.columns = []; state.rows = []; state.displayRows = []; state.columnTypes = {}; state.selected = null; }

    function startResize(event, header, columnIndex) {
      event.preventDefault(); event.stopPropagation();
      const startX = event.clientX; const startWidth = header.getBoundingClientRect().width || getColumnWidth(columnIndex, 180);
      const onMove = (moveEvent) => { setColumnWidth(columnIndex, startWidth + moveEvent.clientX - startX); renderTable(); };
      const onUp = () => { document.removeEventListener('pointermove', onMove); document.removeEventListener('pointerup', onUp); };
      document.addEventListener('pointermove', onMove); document.addEventListener('pointerup', onUp);
    }

    function renderTable() {
      cancelSelectionUpdate();
      const container = $('result'); state.displayRows = sortedRows(); state.paintedSelection = cloneSelection(state.selected);
      $('summary').textContent = state.columns.length ? (state.displayRows.length + ' displayed / ' + state.rows.length + ' returned') : '';
      $('copySelected').disabled = !state.selected; $('exportCsv').disabled = !state.columns.length; $('copyTable').disabled = !state.columns.length;
      if (!state.columns.length) { container.innerHTML = '<div class="empty">No tabular result.</div>'; return; }
      const table = document.createElement('table'); const thead = document.createElement('thead'); const headRow = document.createElement('tr');
      const rowHead = document.createElement('th'); rowHead.className = 'row-header'; rowHead.textContent = '#'; headRow.appendChild(rowHead);
      table.addEventListener('pointerdown', (event) => {
        const cell = cellFromPointerEvent(event); if (!cell) return;
        event.preventDefault(); state.selecting = true;
        const rowIndex = Number(cell.dataset.rowIndex); const columnIndex = Number(cell.dataset.columnIndex);
        state.anchor = { row: rowIndex, column: columnIndex };
        scheduleSelectionUpdate(table, { r1: rowIndex, c1: columnIndex, r2: rowIndex, c2: columnIndex });
      });
      table.addEventListener('pointerover', (event) => {
        if (!state.selecting || !state.anchor) return;
        const cell = cellFromPointerEvent(event); if (!cell) return;
        const rowIndex = Number(cell.dataset.rowIndex); const columnIndex = Number(cell.dataset.columnIndex);
        if (state.selected && state.selected.r2 === rowIndex && state.selected.c2 === columnIndex) return;
        scheduleSelectionUpdate(table, { r1: state.anchor.row, c1: state.anchor.column, r2: rowIndex, c2: columnIndex });
      });
      state.columns.forEach((column, index) => {
        const th = document.createElement('th'); th.style.width = getColumnWidth(index, 180) + 'px'; th.dataset.columnIndex = String(index); th.setAttribute('data-column-index', String(index));
        const button = document.createElement('button'); button.type = 'button'; button.className = 'header-button'; button.title = 'Sort by ' + column;
        const main = document.createElement('span'); main.className = 'header-main';
        const name = document.createElement('span'); name.className = 'header-name'; name.textContent = column;
        const indicator = document.createElement('span'); indicator.className = 'sort-indicator'; indicator.textContent = state.sortIndex === index ? (state.sortDirection === 1 ? 'ASC' : 'DESC') : '';
        main.append(name, indicator);
        const type = document.createElement('span'); type.className = 'column-type'; type.textContent = typeForColumn(column);
        const resizer = document.createElement('span'); resizer.className = 'column-resizer'; resizer.dataset.columnIndex = String(index); resizer.setAttribute('data-column-index', String(index)); resizer.addEventListener('pointerdown', (event) => startResize(event, th, index));
        button.append(main, type, resizer); button.addEventListener('click', () => { if (state.sortIndex === index) state.sortDirection *= -1; else { state.sortIndex = index; state.sortDirection = 1; } state.selected = null; renderTable(); });
        th.appendChild(button); headRow.appendChild(th);
      });
      thead.appendChild(headRow); table.appendChild(thead);
      const tbody = document.createElement('tbody');
      state.displayRows.forEach((row, rowIndex) => {
        const tr = document.createElement('tr'); const rn = document.createElement('td'); rn.className = 'row-header'; rn.textContent = String(rowIndex + 1); tr.appendChild(rn);
        state.columns.forEach((column, columnIndex) => {
          const td = document.createElement('td'); td.dataset.rowIndex = String(rowIndex); td.dataset.columnIndex = String(columnIndex); td.setAttribute('data-row-index', String(rowIndex)); td.setAttribute('data-column-index', String(columnIndex)); if (isSelectedCell(rowIndex, columnIndex)) td.classList.add('selected-cell'); if (state.selected && state.selected.r2 === rowIndex && state.selected.c2 === columnIndex) td.classList.add('active-cell');
          const value = row[columnIndex]; const formatted = formatValue(value); const div = document.createElement('div'); div.className = 'cell-value ' + formatted.className; div.textContent = formatted.text; div.title = formatted.title;
          td.appendChild(div); tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody); container.replaceChildren(table);
    }

    function renderMessage(message) {
      if (!message || !message.type) return;
      state.message = message;
      updateMeta(message);
      if (message.type === 'resultsReady') { resetTableState(); setStatus('Waiting for SQL...', 'muted'); $('executedSql').textContent = ''; $('raw').textContent = ''; renderTable(); return; }
      if (message.type === 'queryStarted') { state.selected = null; setStatus('Query is running...', 'running'); $('executedSql').textContent = 'SQL:\\n' + (message.executedSql || ''); $('raw').textContent = ''; renderTable(); return; }
      if (message.type === 'queryResult') { const normalized = normalizeTable(message); state.columns = normalized.columns; state.rows = normalized.rows; state.columnTypes = normalized.columnTypes; state.filter = ''; state.sqlFilter = ''; state.sortIndex = -1; state.sortDirection = 1; state.selected = null; $('filter').value = ''; $('sqlFilter').value = ''; $('executedSql').textContent = 'SQL:\\n' + (message.executedSql || ''); $('raw').textContent = safeJson(message.raw, '{}'); setStatus('Query succeeded', 'ok'); updateMeta(message); renderTable(); return; }
      if (message.type === 'queryError' || message.type === 'error') { resetTableState(); $('executedSql').textContent = message.executedSql || ''; $('raw').textContent = safeJson(message.raw || { message: message.message || 'SQL query failed.' }, '{}'); setStatus('Query failed: ' + (message.message || 'SQL query failed.'), 'err'); $('summary').textContent = ''; $('tableMeta').textContent = ''; renderTable(); }
    }

    $('filter').addEventListener('input', () => { state.filter = $('filter').value; state.selected = null; renderTable(); });
    $('sqlFilter').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); $('applySqlFilter').click(); } });
    $('applySqlFilter').addEventListener('click', () => { state.sqlFilter = $('sqlFilter').value; state.selected = null; renderTable(); });
    $('clearFilter').addEventListener('click', () => { state.filter = ''; state.sqlFilter = ''; $('filter').value = ''; $('sqlFilter').value = ''; state.selected = null; renderTable(); });
    $('rerun').addEventListener('click', () => { setStatus('Re-running the last query...', 'running'); vscode.postMessage({ type: 'rerun' }); });
    $('exportCsv').addEventListener('click', () => { vscode.postMessage({ type: 'exportCsv', columns: state.columns, rows: state.displayRows }); setStatus('Preparing CSV export...', 'running'); });
    $('copySql').addEventListener('click', async () => { if (state.message && await copyText(state.message.executedSql || '')) setStatus('Executed SQL copied.', 'ok'); });
    $('copyTable').addEventListener('click', copyTable);
    $('copySelected').addEventListener('click', copySelected);
    document.addEventListener('pointerup', () => { state.selecting = false; state.anchor = null; });
    document.addEventListener('keydown', (event) => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c' && state.selected) { event.preventDefault(); copySelected(); } });
    window.addEventListener('message', (event) => renderMessage(event.data || {}));
    window.addEventListener('error', (event) => vscode.postMessage({ type: 'webviewError', message: String(event.message || 'results webview script error') }));
    renderMessage(initialMessage); vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
}

function createNonce() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let value = "";
  for (let index = 0; index < 32; index += 1) value += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
  return value;
}

async function activate(context) {
  extensionContext = context;
  outputChannel = vscode.window.createOutputChannel("慧查 SQL Runner");
  apiClient = new HuiceApiClient({ secretStorage: context.secrets, getOptions: getSettings });
  await apiClient.initialize();
  loadConnection();
  loadTenant();

  statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  sidebarProvider = new HuiceSidebarProvider();
  resultsProvider = new HuiceResultsProvider();
  const codeLensProvider = new HuiceSqlCodeLensProvider();

  let mcpAuthToken;
  try {
    mcpAuthToken = await resolveMcpAuthToken({
      secretStorage: context.secrets,
      configuredToken: getSettings().mcpAuthToken
    });
  } catch (error) {
    outputChannel?.appendLine(`[mcp] Failed to resolve persistent auth token; using a random token for this session: ${error.stack || error.message || error}`);
  }

  mcpService = new HuiceMcpService({
    vscode,
    extensionPath: context.extensionPath,
    version: require("../package.json").version,
    isAuthenticated: () => apiClient?.isAuthenticated() || false,
    handleRequest: handleMcpToolRequest,
    httpHost: getSettings().mcpHttpHost,
    httpPort: getSettings().mcpHttpPort,
    httpPath: getSettings().mcpHttpPath,
    authToken: mcpAuthToken,
    logger: (message) => outputChannel?.appendLine(`[mcp] ${message}`)
  });
  try {
    await mcpService.start();
    mcpService.register(context);
    context.subscriptions.push(mcpService);
  } catch (error) {
    outputChannel?.appendLine(`[mcp] Failed to start MCP service: ${error.stack || error.message || error}`);
    try { mcpService.dispose(); } catch { /* ignore cleanup errors */ }
    mcpService = undefined;
  }

  context.subscriptions.push(statusBarItem, outputChannel);
  context.subscriptions.push(vscode.window.registerWebviewViewProvider(SIDEBAR_VIEW_ID, sidebarProvider, { webviewOptions: { retainContextWhenHidden: true } }));
  context.subscriptions.push(vscode.window.registerWebviewViewProvider(RESULTS_VIEW_ID, resultsProvider, { webviewOptions: { retainContextWhenHidden: true } }));
  context.subscriptions.push(vscode.languages.registerCodeLensProvider([{ language: "sql" }, { pattern: "**/*.sql" }], codeLensProvider));
  context.subscriptions.push(
    vscode.commands.registerCommand("huiceSql.login", loginCommand),
    vscode.commands.registerCommand("huiceSql.logout", logoutCommand),
    vscode.commands.registerCommand("huiceSql.openQueryPanel", focusSidebar),
    vscode.commands.registerCommand("huiceSql.runSelection", runSelectionCommand),
    vscode.commands.registerCommand("huiceSql.runActiveEditor", runActiveEditorSql),
    vscode.commands.registerCommand("huiceSql.rerunLastQuery", rerunLastQueryCommand),
    vscode.commands.registerCommand("huiceSql.runCodeLens", runStatementAtLine),
    vscode.commands.registerCommand("huiceSql.selectConnection", selectConnectionCommand),
    vscode.commands.registerCommand("huiceSql.resolveTenantFromSelection", resolveTenantFromSelectionCommand),
    vscode.commands.registerCommand("huiceSql.openSettings", openSettingsCommand),
    vscode.commands.registerCommand("huiceSql.copyMcpConfig", copyMcpConfigCommand),
    vscode.commands.registerCommand("huiceSql.showMcpConnection", showMcpConnectionCommand)
  );
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration("huiceSql")) {
      databaseOptionsCache = new Map();
      dataSourceOptions = getFallbackDataSources();
      dataSourceLabels = new Map(dataSourceOptions.map((value) => [value, value]));
      loadConnection();
      void updateStatusBar();
      sidebarProvider?.post(getSidebarState());
      resultsProvider?.notify({ type: "aiModels", aiModels: getWebviewAiModels() });
      codeLensProvider.refresh();
    }
  }));
  context.subscriptions.push(vscode.workspace.onDidOpenTextDocument(() => codeLensProvider.refresh()));
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(() => codeLensProvider.refresh()));
  await updateStatusBar();
}

function deactivate() {
  try { mcpService?.dispose(); } catch { /* ignore cleanup errors */ }
  mcpService = undefined;
  sidebarProvider = undefined;
  resultsProvider = undefined;
  apiClient = undefined;
}

module.exports = { activate, deactivate, normalizeEmail, maskEmail, splitSqlStatements, getSqlStatementAtLine, DATA_SOURCE_OPTIONS };

