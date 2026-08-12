package com.huice.sql.core

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonPrimitive
import com.huice.sql.core.JsonUtils.asJsonArray
import com.huice.sql.core.JsonUtils.asJsonObject
import com.huice.sql.core.JsonUtils.primitiveText

object McpProtocol {
    const val MCP_PROTOCOL_VERSION = "2025-06-18"
    const val MCP_SERVER_NAME = "huice-sql-runner"
    const val MCP_SERVER_VERSION = "1.2.0"

    val supportedProtocolVersions = setOf("2025-06-18", "2025-03-26", "2024-11-05")

    private val toolDefinitions: List<JsonObject> = listOf(
        JsonUtils.gson.fromJson(
            """
            {
              "name": "huice_resolve_tenant",
              "title": "根据租户解析数据源和数据库",
              "description": "传入租户名称、租户 ID，或网页端租户文本，返回租户 ID、所属数据源和数据库。需要先在慧查 SQL 插件中完成邮箱登录。",
              "inputSchema": {
                "type": "object",
                "properties": {
                  "tenant": {
                    "description": "租户名称、租户 ID，或类似 1785485703672-sidNo-租户名称 的网页端文本。",
                    "anyOf": [{"type": "string"}, {"type": "integer"}]
                  }
                },
                "required": ["tenant"],
                "additionalProperties": false
              },
              "annotations": {
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
              }
            }
            """.trimIndent(),
            JsonObject::class.java
        ),
        JsonUtils.gson.fromJson(
            """
            {
              "name": "huice_set_connection",
              "title": "选择慧查 SQL 连接",
              "description": "Select the data source, database, SQL timeout, and sqlCheck. The extension does not add a client-side outer LIMIT; any backend-side limits still apply.",
              "inputSchema": {
                "type": "object",
                "properties": {
                  "dataSource": {"type": "string", "description": "后端真实数据源 ID，例如 doris7_read。"},
                  "database": {"type": "string", "description": "数据库名称；Doris 通常为 hjy_dw，MySQL 通常为 hjy。"},
                  "runTimeOut": {"type": "integer", "minimum": 1, "maximum": 3600, "description": "后端 SQL 超时时间，单位为秒。"},
                  "sqlCheck": {"type": "boolean", "description": "是否向后端发送 sqlCheck=true。"}
                },
                "required": ["dataSource", "database"],
                "additionalProperties": false
              },
              "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
              }
            }
            """.trimIndent(),
            JsonObject::class.java
        ),
        JsonUtils.gson.fromJson(
            """
            {
              "name": "huice_query_sql",
              "title": "执行只读 SQL",
              "description": "Execute one read-only SELECT/WITH query. The actual SQL sent without an added outer LIMIT is returned.",
              "inputSchema": {
                "type": "object",
                "properties": {
                  "sql": {"type": "string", "description": "待执行的单条 SELECT 或 WITH 查询。"},
                  "dataSource": {"type": "string", "description": "可选；提供时先切换到该数据源。"},
                  "database": {"type": "string", "description": "可选；提供时先切换到该数据库。"},
                  "runTimeOut": {"type": "integer", "minimum": 1, "maximum": 3600, "description": "可选；覆盖当前 SQL 超时时间，单位为秒。"},
                  "sqlCheck": {"type": "boolean", "description": "可选；覆盖当前 sqlCheck。"}
                },
                "required": ["sql"],
                "additionalProperties": false
              },
              "annotations": {
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": false,
                "openWorldHint": false
              }
            }
            """.trimIndent(),
            JsonObject::class.java
        )
    )

    fun chooseProtocolVersion(requested: JsonElement?): String {
        val value = primitiveText(requested)
        return if (value in supportedProtocolVersions) value else MCP_PROTOCOL_VERSION
    }

    fun jsonRpcError(id: JsonElement?, code: Int, message: String, data: JsonElement? = null): JsonObject {
        val response = JsonUtils.jsonObject(
            "jsonrpc" to "2.0",
            "id" to (id ?: JsonPrimitive(0)),
            "error" to JsonUtils.jsonObject("code" to code, "message" to message)
        )
        if (data != null) response.getAsJsonObject("error").add("data", data)
        return response
    }

    fun stringifyToolValue(value: JsonElement?): String {
        if (value != null && value.isJsonPrimitive && value.asJsonPrimitive.isString) return value.asString
        return try {
            JsonUtils.gson.newBuilder().setPrettyPrinting().create().toJson(value ?: JsonObject())
        } catch (e: Exception) {
            value?.toString() ?: ""
        }
    }

    fun createToolResult(structuredContent: JsonElement, isError: Boolean = false, text: String? = null): JsonObject {
        val content = JsonArray()
        val item = JsonObject()
        item.addProperty("type", "text")
        item.addProperty("text", text ?: stringifyToolValue(structuredContent))
        content.add(item)
        val result = JsonUtils.jsonObject("content" to content, "structuredContent" to structuredContent)
        if (isError) result.addProperty("isError", true)
        return result
    }

    fun createToolError(code: String, message: String, details: JsonObject? = null): JsonObject {
        val structured = JsonUtils.jsonObject(
            "error" to code.ifEmpty { "MCP_TOOL_ERROR" },
            "message" to message.ifEmpty { "MCP tool call failed." }
        )
        details?.let { detailsObject ->
            detailsObject.entrySet().forEach { (key, value) ->
                if (!structured.has(key)) structured.add(key, value)
            }
        }
        return createToolResult(structured, isError = true, text = message.ifEmpty { "MCP tool call failed." })
    }

    class McpProtocolServer(
        private val callTool: (String, JsonObject) -> JsonElement,
        val name: String = MCP_SERVER_NAME,
        val version: String = MCP_SERVER_VERSION,
        private val instructions: String = "慧查 SQL MCP：提供租户连接解析、连接选择和只读 SQL 查询；不提供登录工具。"
    ) {
        var protocolVersion: String = MCP_PROTOCOL_VERSION
            private set

        fun handleMessage(message: JsonElement?): JsonObject? {
            val messageObject = asJsonObject(message)
            if (messageObject == null) return jsonRpcError(null, -32600, "Invalid Request")
            val id = if (messageObject.has("id")) messageObject.get("id") else null
            val isNotification = id == null || id.isJsonNull
            val respond: (JsonObject) -> JsonObject? = { result ->
                if (isNotification) null else JsonUtils.jsonObject("jsonrpc" to "2.0", "id" to id, "result" to result)
            }
            val fail: (Int, String, JsonElement?) -> JsonObject? = { code, text, data ->
                if (isNotification) null else jsonRpcError(id, code, text, data)
            }
            if (primitiveText(messageObject.get("jsonrpc")) != "2.0") return fail(-32600, "Invalid Request", null)
            val method = primitiveText(messageObject.get("method"))
            if (method == "notifications/initialized" || method == "notifications/cancelled") return null
            if (method == "ping") return respond(JsonObject())
            if (method == "initialize") {
                val params = asJsonObject(messageObject.get("params"))
                protocolVersion = chooseProtocolVersion(params?.get("protocolVersion"))
                return respond(JsonUtils.jsonObject(
                    "protocolVersion" to protocolVersion,
                    "capabilities" to JsonUtils.jsonObject("tools" to JsonUtils.jsonObject("listChanged" to false)),
                    "serverInfo" to JsonUtils.jsonObject("name" to name, "version" to version),
                    "instructions" to instructions
                ))
            }
            if (method == "tools/list") {
                val tools = JsonArray()
                toolDefinitions.forEach { tools.add(it.deepCopy()) }
                return respond(JsonUtils.jsonObject("tools" to tools))
            }
            if (method == "tools/call") {
                val params = asJsonObject(messageObject.get("params")) ?: JsonObject()
                val toolName = primitiveText(params.get("name"))
                if (toolName.isEmpty()) return fail(-32602, "tools/call requires a tool name", null)
                val argsElement = params.get("arguments") ?: JsonObject()
                val args = asJsonObject(argsElement)
                if (args == null) return fail(-32602, "tools/call arguments must be an object", null)
                return try {
                    val result = callTool(toolName, args)
                    respond(if (result.isJsonObject && result.asJsonObject.has("content")) result.asJsonObject else createToolResult(result))
                } catch (error: Exception) {
                    respond(createToolError("MCP_TOOL_ERROR", error.message ?: error.toString()))
                }
            }
            if (isNotification) return null
            return fail(-32601, "Method not found: $method", null)
        }
    }
}
