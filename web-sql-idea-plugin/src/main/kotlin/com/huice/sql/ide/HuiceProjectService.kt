package com.huice.sql.ide

import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.huice.sql.core.ApiOptions
import com.huice.sql.core.ConnectionPolicy
import com.huice.sql.core.HttpRequestError
import com.huice.sql.core.HuiceApiClient
import com.huice.sql.core.JsonUtils
import com.huice.sql.core.McpConfigBuilder
import com.huice.sql.core.McpConnectionInfo
import com.huice.sql.core.McpHttpServer
import com.huice.sql.core.McpProtocol
import com.huice.sql.core.Metadata
import com.huice.sql.core.NormalizedTable
import com.huice.sql.core.QueryResponseError
import com.huice.sql.core.ResponseParser
import com.huice.sql.core.SqlGuard
import com.huice.sql.core.SqlValidationError
import com.huice.sql.core.TenantResolution
import com.huice.sql.core.TenantResolver
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.ide.util.PropertiesComponent
import javax.swing.SwingUtilities

data class ConnectionSettings(
    var dataSource: String = "doris7_read",
    var database: String = "hjy_dw",
    var runTimeOut: Int = 60,
    var sqlCheck: Boolean = false
)

data class QueryRunResult(
    val originalSql: String,
    val executedSql: String,
    val columns: List<String>,
    val rows: List<List<Any?>>,
    val rowCount: Int,
    val durationMs: Long,
    val connection: ConnectionSettings,
    val rawBody: JsonElement?
)

@Service
class HuiceProjectService(private val project: Project) {
    private val lock = Any()
    private val properties = PropertiesComponent.getInstance(project)
    private var apiClient: HuiceApiClient? = null
    private var mcpServer: McpHttpServer? = null
    private var mcpToken: String = ""
    private var currentConnection = ConnectionSettings()
    private var currentTenant = TenantResolution("", "", emptyList())
    private var dataSourceOptions: List<com.huice.sql.core.DataSourceOption> =
        Metadata.defaultFallbackDataSources.map { com.huice.sql.core.DataSourceOption(it, it) }
    private val databaseOptionsCache = mutableMapOf<String, List<String>>()
    private var panel: HuiceToolWindowPanel? = null
    private var resultsPanel: HuiceResultsWindowPanel? = null
    private var pendingError: Pair<String, String?>? = null
    private var started = false
    private var lastQuery: QueryRunResult? = null

    fun start() {
        synchronized(lock) {
            if (started) return
            started = true
            loadPersisted()
            apiClient = HuiceApiClient(
                optionsProvider = { ApiOptions() },
                persistAuth = { auth -> persistAuthJson(auth) }
            )
            if (apiClient?.isAuthenticated() == true) {
                refreshDataSourcesSilently()
            }
            try {
                mcpToken = HuiceSqlState.getInstance().resolveMcpAuthToken()
                val state = HuiceSqlState.getInstance().state
                mcpServer = McpHttpServer(
                    callTool = { name, args -> handleMcpToolRequest(name, args) },
                    name = McpConfigBuilder.SERVER_NAME,
                    version = McpProtocol.MCP_SERVER_VERSION,
                    instructions = "Huice SQL MCP server. Complete email login in the Huice SQL tool window before calling tools. Only read-only SELECT/WITH SQL is accepted; the plugin sends the validated query without adding a client-side outer LIMIT, while backend-side limits still apply.",
                    host = "127.0.0.1",
                    requestedPort = state.mcpHttpPort,
                    path = state.mcpHttpPath,
                    token = mcpToken,
                    logger = { message -> log("[mcp] $message") }
                )
                mcpServer?.start()
            } catch (error: Exception) {
                log("[mcp] Failed to start MCP service: ${error.message}")
                mcpServer = null
            }
            updatePanelState()
        }
    }

    fun stop() {
        synchronized(lock) {
            if (!started) return
            persistConnection()
            mcpServer?.stop()
            mcpServer = null
            apiClient = null
            started = false
        }
    }

    fun setPanel(panel: HuiceToolWindowPanel) {
        synchronized(lock) {
            this.panel = panel
            updatePanelState()
        }
    }

    fun setResultsPanel(panel: HuiceResultsWindowPanel) {
        synchronized(lock) {
            this.resultsPanel = panel
        }
        val last = synchronized(lock) { lastQuery }
        val error = synchronized(lock) { pendingError }
        if (last != null) {
            panel.setResult(last)
        } else if (error != null) {
            panel.setError(error.first, error.second)
        }
    }

    fun showResultsToolWindow() {
        ApplicationManager.getApplication().invokeLater {
            ToolWindowManager.getInstance(project).getToolWindow(HuiceResultsWindowFactory.ID)?.show()
        }
    }

    private fun updatePanelState() {
        val target = panel ?: return
        val client = apiClient
        SwingUtilities.invokeLater {
            target.setConnectionOptions(
                dataSourceOptions.map { it.value },
                databasesForDataSource(currentConnection.dataSource),
                currentConnection.dataSource,
                currentConnection.database
            )
            target.setConnection(currentConnection.dataSource, currentConnection.database, currentConnection.runTimeOut)
            target.setLoginState(client?.isAuthenticated() == true, client?.getEmail() ?: "")
            target.setTenant(currentTenant)
            mcpServer?.connectionInfo()?.let { target.setMcpInfo(it.url, it.authorization) }
        }
    }

    fun getMcpConnectionInfo(): McpConnectionInfo? = synchronized(lock) { mcpServer?.connectionInfo() }

    fun isAuthenticated(): Boolean = synchronized(lock) { apiClient?.isAuthenticated() == true }

    fun getClientConfig(format: String = "mcpServers"): JsonObject? {
        val connection = synchronized(lock) { mcpServer?.connectionInfo() } ?: return null
        return McpConfigBuilder.buildClientConfig(connection, format)
    }

    fun getConnectionHelp(): String {
        val connection = synchronized(lock) { mcpServer?.connectionInfo() } ?: return "MCP server is not running."
        return McpConfigBuilder.buildConnectionHelp(connection)
    }

    fun sendVerificationCode(emailInput: String): String {
        val email = normalizeEmail(emailInput)
        if (!EMAIL_REGEX.matches(email)) throw IllegalArgumentException("请输入有效的邮箱地址。")
        val client = requireClient()
        client.sendVerificationCode(email)
        return email
    }

    fun login(emailInput: String, codeInput: String): String {
        val email = normalizeEmail(emailInput)
        val code = codeInput.trim()
        if (!EMAIL_REGEX.matches(email)) throw IllegalArgumentException("Please enter a valid email address.")
        if (code.isEmpty()) throw IllegalArgumentException("Verification code is required.")
        val client = requireClient()
        client.login(email, code)
        refreshDataSourcesSilently()
        refreshDatabasesSilently(currentConnection.dataSource)
        persistConnection()
        updatePanelState()
        return email
    }

    fun logout() {
        val client = apiClient
        if (client != null) client.logout()
        persistAuthJson(JsonObject())
        updatePanelState()
    }

    fun refreshDataSourcesSilently() {
        val client = apiClient
        if (client == null || !client.isAuthenticated()) return
        try {
            val options = Metadata.normalizeDataSourceOptions(client.getDataSources())
            if (options.isNotEmpty()) dataSourceOptions = options
        } catch (error: Exception) {
            log("[metadata] Failed to load data sources; using Doris fallback list: ${error.message}")
        }
        currentConnection = normalizeConnection(currentConnection)
    }

    fun refreshDatabasesSilently(dataSource: String) {
        val client = apiClient ?: return
        val target = dataSource.ifBlank { currentConnection.dataSource }
        if (target.isEmpty()) return
        if (!client.isAuthenticated()) return
        try {
            val options = Metadata.normalizeDatabaseResponse(client.getDatabases(target))
            if (options.isNotEmpty()) databaseOptionsCache[target] = options
        } catch (error: Exception) {
            log("[metadata] Failed to load databases; using fallback list: ${error.message}")
            databaseOptionsCache[target] = Metadata.fallbackDatabasesForDataSource(target)
        }
        if (target == currentConnection.dataSource) {
            currentConnection = normalizeConnection(currentConnection)
            persistConnection()
        }
    }

    fun databasesForDataSource(dataSource: String): List<String> =
        databaseOptionsCache[dataSource]?.takeIf { it.isNotEmpty() }
            ?: Metadata.fallbackDatabasesForDataSource(dataSource)

    fun normalizeConnection(input: ConnectionSettings): ConnectionSettings {
        val available = if (dataSourceOptions.isNotEmpty()) dataSourceOptions.map { it.value } else Metadata.defaultFallbackDataSources
        val defaultDataSource = "doris7_read".takeIf { it in available } ?: available.firstOrNull() ?: "doris7_read"
        val dataSource = ConnectionPolicy.resolveDataSource(input.dataSource, defaultDataSource)
        val databases = databasesForDataSource(dataSource)
        val defaultDatabase = "hjy_dw".takeIf { it in databases } ?: databases.firstOrNull() ?: "hjy"
        val database = ConnectionPolicy.resolveDatabase(input.database, databases, defaultDatabase)
        return ConnectionSettings(
            dataSource = dataSource,
            database = database,
            runTimeOut = input.runTimeOut.takeIf { it in 1..3600 } ?: 60,
            sqlCheck = input.sqlCheck
        )
    }

    fun saveConnection(connection: ConnectionSettings) {
        currentConnection = normalizeConnection(connection)
        persistConnection()
        updatePanelState()
    }

    fun getCurrentConnection(): ConnectionSettings = synchronized(lock) { currentConnection.copy() }

    fun getCurrentTenant(): TenantResolution = synchronized(lock) { currentTenant.copy() }

    fun resolveTenantConnection(inputText: String): TenantResolution {
        val client = requireAuthenticated()
        val tenantInput = inputText.trim()
        if (tenantInput.isEmpty()) throw IllegalArgumentException("请输入租户名称或租户 ID。")
        refreshDataSourcesSilently()
        var resolution = TenantResolver.resolveTenantInput(tenantInput, emptyList())
        var tenantId = resolution.tenantId
        if (!Regex("^\\d+$").matches(tenantId)) {
            val tenantBody = client.getTenants(emptyMap())
            val tenantOptions = TenantResolver.normalizeTenantOptions(tenantBody)
            resolution = TenantResolver.resolveTenantInput(tenantInput, tenantOptions)
            tenantId = resolution.tenantId
        }
        if (!Regex("^\\d+$").matches(tenantId)) {
            throw IllegalArgumentException("未找到租户“$tenantInput”。请输入准确的租户名称或租户 ID。")
        }
        val tenantSourceBody = client.getTenantSource(tenantId)
        val sourceInfo = TenantResolver.normalizeTenantSource(tenantSourceBody)
        if (sourceInfo.dataSourceCandidate.isEmpty()) {
            throw IllegalArgumentException("租户 $tenantId 未返回所属数据源或集群信息。")
        }
        val source = TenantResolver.resolveDataSourceCandidate(
            sourceInfo.dataSourceCandidate,
            dataSourceOptions
        )
        if (source.isEmpty()) {
            throw IllegalArgumentException("无法将租户 $tenantId 的所属集群“${sourceInfo.dataSourceCandidate}”匹配到后端数据源。")
        }
        refreshDatabasesSilently(source)
        val requestedDatabase = sourceInfo.databaseCandidate.trim()
        val databases = databasesForDataSource(source)
        val database = when {
            requestedDatabase in databases -> requestedDatabase
            Metadata.isMysqlDataSource(source) -> "hjy"
            Metadata.isDorisDataSource(source) && "hjy_dw" in databases -> "hjy_dw"
            else -> databases.firstOrNull() ?: ""
        }
        if (database.isEmpty()) throw IllegalArgumentException("数据源 $source 没有可用数据库。")
        currentTenant = resolution.copy(
            input = tenantInput,
            tenantId = tenantId,
            source = sourceInfo.dataSourceCandidate,
            dataSource = source,
            database = database
        )
        persistTenant()
        saveConnection(ConnectionSettings(dataSource = source, database = database, runTimeOut = currentConnection.runTimeOut, sqlCheck = currentConnection.sqlCheck))
        return currentTenant
    }

    fun setConnectionForMcp(input: JsonObject): ConnectionSettings {
        val dataSource = JsonUtils.primitiveText(input.get("dataSource"))
        val requestedDatabase = JsonUtils.primitiveText(input.get("database"))
        if (dataSource.isEmpty()) throw IllegalArgumentException("dataSource is required.")
        if (requestedDatabase.isEmpty()) throw IllegalArgumentException("database is required.")
        refreshDataSourcesSilently()
        if (dataSourceOptions.none { it.value == dataSource }) {
            throw IllegalArgumentException("Data source \"$dataSource\" is not available in the backend data source list.")
        }
        refreshDatabasesSilently(dataSource)
        if (requestedDatabase !in databasesForDataSource(dataSource)) {
            throw IllegalArgumentException("Database \"$requestedDatabase\" is not available for data source \"$dataSource\".")
        }
        val runTimeOut = parseMcpTimeout(input.get("runTimeOut"), currentConnection.runTimeOut)
        val sqlCheck = parseMcpBoolean(input.get("sqlCheck"), currentConnection.sqlCheck)
        val connection = normalizeConnection(ConnectionSettings(dataSource, requestedDatabase, runTimeOut, sqlCheck))
        saveConnection(connection)
        return connection
    }

    fun querySqlForMcp(input: JsonObject): JsonObject {
        val sql = JsonUtils.primitiveText(input.get("sql"))
        if (sql.isBlank()) throw IllegalArgumentException("sql is required.")
        requireAuthenticated()
        val hasConnectionOverride = listOf("dataSource", "database", "runTimeOut", "sqlCheck").any { input.has(it) }
        val connection = if (hasConnectionOverride) {
            val dataSource = JsonUtils.primitiveText(input.get("dataSource")).ifEmpty { currentConnection.dataSource }
            if (dataSource.isEmpty()) throw IllegalArgumentException("No data source is selected. Call huice_set_connection first.")
            val databases = databasesForDataSource(dataSource)
            val database = JsonUtils.primitiveText(input.get("database"))
                .ifEmpty {
                    if (currentConnection.database in databases) currentConnection.database
                    else if (Metadata.isMysqlDataSource(dataSource) && "hjy" in databases) "hjy"
                    else if (Metadata.isDorisDataSource(dataSource) && "hjy_dw" in databases) "hjy_dw"
                    else databases.firstOrNull() ?: ""
                }
            if (database.isEmpty()) throw IllegalArgumentException("No database is available for data source \"$dataSource\".")
            setConnectionForMcp(JsonUtils.jsonObject(
                "dataSource" to dataSource,
                "database" to database,
                "runTimeOut" to input.get("runTimeOut"),
                "sqlCheck" to input.get("sqlCheck")
            ))
        } else {
            normalizeConnection(currentConnection)
        }
        val result = executeSqlText(sql, connection)
        val payload = JsonUtils.jsonObject(
            "originalSql" to result.originalSql,
            "executedSql" to result.executedSql,
            "dataSource" to result.connection.dataSource,
            "database" to result.connection.database,
            "runTimeOut" to result.connection.runTimeOut,
            "sqlCheck" to result.connection.sqlCheck,
            "columns" to result.columns,
            "rows" to result.rows,
            "rowCount" to result.rowCount,
            "durationMs" to result.durationMs
        )
        result.rawBody?.let { payload.add("raw", it) }
        return payload
    }

    fun executeSqlText(sql: String, connection: ConnectionSettings = currentConnection): QueryRunResult {
        val client = requireAuthenticated()
        val normalized = normalizeConnection(connection)
        val payload = try {
            SqlGuard.buildQueryPayload(
                sql = sql,
                dataSource = normalized.dataSource,
                database = normalized.database,
                runTimeOut = normalized.runTimeOut,
                sqlCheck = normalized.sqlCheck,
                extraPayload = null
            )
        } catch (error: SqlValidationError) {
            notifyResultError(error.message ?: "SQL validation failed.", sql)
            throw IllegalArgumentException(error.message)
        }
        saveConnection(normalized)
        val startedAt = System.currentTimeMillis()
        try {
            val response = client.executeSql(payload)
            val parsed = ResponseParser.parseQueryResponse(response)
            val durationMs = System.currentTimeMillis() - startedAt
            val result = QueryRunResult(
                originalSql = sql,
                executedSql = payload.get("sql").asString,
                columns = parsed.columns,
                rows = parsed.rows,
                rowCount = parsed.rowCount,
                durationMs = durationMs,
                connection = normalized,
                rawBody = parsed.raw
            )
            storeResult(result)
            return result
        } catch (error: QueryResponseError) {
            notifyResultError(error.message ?: "Query failed.", sql)
            throw IllegalArgumentException(error.message)
        } catch (error: Exception) {
            notifyResultError(error.message ?: error.toString(), sql)
            throw error
        }
    }

    private fun storeResult(result: QueryRunResult) {
        synchronized(lock) {
            lastQuery = result
            pendingError = null
        }
        panel?.setResult(result)
        resultsPanel?.setResult(result)
        showResultsToolWindow()
    }

    private fun notifyResultError(message: String, sql: String?) {
        synchronized(lock) {
            pendingError = message to sql
        }
        showResultsToolWindow()
        resultsPanel?.setError(message, sql)
    }

    fun rerunLastQuery(): QueryRunResult? {
        val last = lastQuery ?: return null
        return executeSqlText(last.originalSql, last.connection)
    }

    fun handleMcpToolRequest(name: String, args: JsonObject): JsonElement {
        val client = apiClient
        if (client == null || !client.isAuthenticated()) {
            return McpProtocol.createToolError("NOT_LOGGED_IN", NOT_LOGGED_IN_MESSAGE, JsonUtils.jsonObject("loggedIn" to false))
        }
        return try {
            when (name) {
                "huice_resolve_tenant" -> {
                    val tenant = args.get("tenant")
                    val text = when {
                        tenant == null || tenant.isJsonNull -> ""
                        tenant.isJsonPrimitive -> tenant.asString
                        else -> tenant.toString()
                    }
                    if (text.isBlank()) throw IllegalArgumentException("tenant is required.")
                    val resolution = resolveTenantConnection(text)
                    JsonUtils.gson.toJsonTree(mapOf(
                        "tenantId" to resolution.tenantId,
                        "label" to resolution.label,
                        "source" to resolution.source,
                        "dataSource" to currentConnection.dataSource,
                        "database" to currentConnection.database
                    ))
                }
                "huice_set_connection" -> JsonUtils.gson.toJsonTree(setConnectionForMcp(args))
                "huice_query_sql" -> querySqlForMcp(args)
                else -> McpProtocol.createToolError("UNKNOWN_TOOL", "Unknown MCP tool: $name")
            }
        } catch (error: Exception) {
            val details = JsonObject()
            if (error is HttpRequestError) {
                error.status?.let { details.addProperty("status", it) }
                error.body?.let { details.add("raw", it) }
            }
            McpProtocol.createToolError("MCP_TOOL_ERROR", error.message ?: error.toString(), details)
        }
    }

    private fun parseMcpTimeout(value: JsonElement?, fallback: Int): Int {
        if (value == null || value.isJsonNull || (value.isJsonPrimitive && value.asString.isEmpty())) return fallback
        val timeout = try {
            if (value.isJsonPrimitive && value.asJsonPrimitive.isNumber) value.asInt else value.asString.toInt()
        } catch (e: Exception) {
            throw IllegalArgumentException("runTimeOut must be an integer between 1 and 3600 seconds.")
        }
        if (timeout !in 1..3600) throw IllegalArgumentException("runTimeOut must be an integer between 1 and 3600 seconds.")
        return timeout
    }

    private fun parseMcpBoolean(value: JsonElement?, fallback: Boolean): Boolean {
        if (value == null || value.isJsonNull || (value.isJsonPrimitive && value.asString.isEmpty())) return fallback
        return if (value.isJsonPrimitive && value.asJsonPrimitive.isBoolean) {
            value.asBoolean
        } else {
            val text = value.asString.lowercase()
            if (text == "true") true else if (text == "false") false else throw IllegalArgumentException("sqlCheck must be a boolean.")
        }
    }

    private fun normalizeEmail(input: String): String {
        val email = input.trim()
        if (email.isEmpty()) return ""
        if (email.contains("@")) return email
        val domain = "@huice.com"
        return if (domain.isEmpty()) email else "$email${if (domain.startsWith("@")) domain else "@$domain"}"
    }

    private fun requireClient(): HuiceApiClient =
        apiClient ?: throw IllegalStateException("Huice SQL plugin is not started.")

    private fun requireAuthenticated(): HuiceApiClient {
        val client = requireClient()
        if (!client.isAuthenticated()) throw IllegalStateException("请先在慧查 SQL 工具窗口完成邮箱登录。")
        return client
    }

    private fun persistAuthJson(auth: JsonObject?) {
        if (auth == null || auth.size() == 0) {
            properties.unsetValue("huiceSql.auth")
        } else {
            properties.setValue("huiceSql.auth", auth.toString())
        }
    }

    private fun loadPersisted() {
        val stored = properties.getValue("huiceSql.auth", "")
        val parsed = JsonUtils.parseMaybeJson(stored)
        val client = HuiceApiClient(optionsProvider = { ApiOptions() }, persistAuth = { persistAuthJson(it) })
        if (parsed != null && parsed.isJsonObject) client.auth = parsed.asJsonObject
        apiClient = client
        currentConnection = normalizeConnection(ConnectionSettings(
            dataSource = properties.getValue("huiceSql.connection.dataSource", "doris7_read"),
            database = properties.getValue("huiceSql.connection.database", "hjy_dw"),
            runTimeOut = properties.getInt("huiceSql.connection.runTimeOut", 60),
            sqlCheck = properties.getBoolean("huiceSql.connection.sqlCheck", false)
        ))
        val tenantStored = properties.getValue("huiceSql.tenant", "")
        if (tenantStored.isNotBlank()) {
            JsonUtils.parseMaybeJson(tenantStored)?.let { element ->
                if (element.isJsonObject) {
                    val objectValue = element.asJsonObject
                    currentTenant = TenantResolution(
                        tenantId = JsonUtils.primitiveText(objectValue.get("tenantId")),
                        label = JsonUtils.primitiveText(objectValue.get("label")),
                        matches = emptyList(),
                        input = JsonUtils.primitiveText(objectValue.get("input")),
                        source = JsonUtils.primitiveText(objectValue.get("source")),
                        dataSource = JsonUtils.primitiveText(objectValue.get("dataSource")),
                        database = JsonUtils.primitiveText(objectValue.get("database"))
                    )
                }
            }
        }
    }

    private fun persistConnection() {
        properties.setValue("huiceSql.connection.dataSource", currentConnection.dataSource)
        properties.setValue("huiceSql.connection.database", currentConnection.database)
        properties.setValue("huiceSql.connection.runTimeOut", currentConnection.runTimeOut.toString())
        properties.setValue("huiceSql.connection.sqlCheck", currentConnection.sqlCheck)
    }

    private fun persistTenant() {
        properties.setValue("huiceSql.tenant", JsonUtils.jsonObject(
            "input" to currentTenant.input,
            "tenantId" to currentTenant.tenantId,
            "label" to currentTenant.label,
            "source" to currentTenant.source,
            "dataSource" to currentTenant.dataSource,
            "database" to currentTenant.database
        ).toString())
    }

    private fun log(message: String) {
        com.intellij.openapi.diagnostic.Logger.getInstance(HuiceProjectService::class.java).info(message)
    }

    companion object {
        private val EMAIL_REGEX = Regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$")
        const val NOT_LOGGED_IN_MESSAGE = "Not logged in: complete email verification login in the Huice SQL tool window first. MCP does not provide a login tool."

        fun getInstance(project: Project): HuiceProjectService = project.service()
    }
}
