package com.huice.sql.core

import com.google.gson.JsonObject
import com.huice.sql.core.JsonUtils.jsonObject

object McpConfigBuilder {
    const val SERVER_NAME = "huice-sql-runner"

    fun buildClientConfig(connection: McpConnectionInfo, format: String = "mcpServers"): JsonObject {
        val httpServer = jsonObject(
            "url" to connection.url,
            "headers" to jsonObject("Authorization" to connection.authorization)
        )
        return when (format) {
            "vscode" -> {
                val server = jsonObject("type" to "http")
                server.add("url", httpServer.get("url"))
                server.add("headers", httpServer.get("headers"))
                jsonObject("servers" to jsonObject(SERVER_NAME to server))
            }
            "sse" -> jsonObject(
                "mcpServers" to jsonObject(
                    SERVER_NAME to jsonObject(
                        "url" to connection.sseUrl,
                        "headers" to jsonObject("Authorization" to connection.authorization)
                    )
                )
            )
            else -> jsonObject(
                "mcpServers" to jsonObject(SERVER_NAME to httpServer)
            )
        }
    }

    fun buildConnectionHelp(connection: McpConnectionInfo): String = buildString {
        appendLine("Huice SQL MCP server connection guide")
        appendLine("")
        appendLine("Transport: Streamable HTTP (local server)")
        appendLine("URL: ${connection.url}")
        appendLine("Authorization: ${connection.authorization}")
        appendLine("")
        appendLine("Notes:")
        appendLine("- Keep IntelliJ IDEA and the Huice SQL plugin running while using MCP.")
        appendLine("- This is a local loopback server. It listens on 127.0.0.1 and is not a public internet service.")
        appendLine("- The bearer token is persistent. Set huiceSql.mcpAuthToken to a fixed token or let the plugin generate and persist one in the plugin state file huiceSql.xml. The token is stored as plaintext; keep the file access-protected.")
        appendLine("- Set huiceSql.mcpHttpPort to a fixed port to keep the URL stable across restarts; port 0 may choose a new port each start.")
        appendLine("- MCP does not provide login. Before email login in the tool window, tool calls return NOT_LOGGED_IN.")
        appendLine("- The plugin does not add an outer LIMIT; MCP has no client-side row-limit parameter, and backend-side limits still apply.")
        appendLine("")
        appendLine("Generic HTTP MCP clients (Trae / Cursor / other mcpServers clients):")
        appendLine(JsonUtils.prettyJson(buildClientConfig(connection, "mcpServers")))
        appendLine("")
        appendLine("Tools: huice_resolve_tenant, huice_set_connection, huice_query_sql")
    }
}
