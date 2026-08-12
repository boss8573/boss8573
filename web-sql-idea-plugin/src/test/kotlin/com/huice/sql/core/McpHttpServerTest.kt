package com.huice.sql.core

import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets

class McpHttpServerTest {
    private fun startServer(token: String = McpHttpServer.makeToken()): Pair<McpHttpServer, McpConnectionInfo> {
        val server = McpHttpServer(
            callTool = { _, _ -> McpProtocol.createToolError("NOT_LOGGED_IN", "please log in first") },
            token = token
        )
        val info = server.start()
        return server to info
    }

    private fun post(url: String, token: String?, body: String): Pair<Int, String> {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.requestMethod = "POST"
        connection.connectTimeout = 5000
        connection.readTimeout = 5000
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json")
        if (token != null) connection.setRequestProperty("Authorization", "Bearer $token")
        connection.outputStream.use { it.write(body.toByteArray(StandardCharsets.UTF_8)) }
        val status = connection.responseCode
        val input = if (status in 200..299) connection.inputStream else connection.errorStream
        val text = input?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() } ?: ""
        connection.disconnect()
        return status to text
    }

    @Test
    fun `starts and reports connection info`() {
        val (server, info) = startServer()
        try {
            assertTrue(info.port > 0)
            assertTrue(info.url.startsWith("http://127.0.0.1:"))
            assertTrue(info.url.endsWith("/mcp"))
            assertTrue(info.token.isNotBlank())
            assertEquals("Bearer ${info.token}", info.authorization)
            assertEquals(64, info.token.length)
        } finally {
            server.stop()
        }
    }

    @Test
    fun `rejects missing or wrong bearer token`() {
        val (server, info) = startServer()
        try {
            val initialize = """{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test"}}}"""
            val (status, body) = post("${info.url}", null, initialize)
            assertEquals(401, status)
            assertTrue(body.contains("UNAUTHORIZED"))

            val (wrongStatus, _) = post("${info.url}", "wrong-token", initialize)
            assertEquals(401, wrongStatus)
        } finally {
            server.stop()
        }
    }

    @Test
    fun `serves authorized initialize and tools call`() {
        val (server, info) = startServer()
        try {
            val initialize = """{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test"}}}"""
            val (status, body) = post("${info.url}", info.token, initialize)
            assertEquals(200, status)
            val parsed = JsonParser.parseString(body).asJsonObject
            assertEquals("huice-sql-runner", parsed.getAsJsonObject("result").getAsJsonObject("serverInfo").get("name").asString)

            val call = """{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"huice_query_sql","arguments":{"sql":"SELECT 1"}}}"""
            val (callStatus, callBody) = post("${info.url}", info.token, call)
            assertEquals(200, callStatus)
            val callParsed = JsonParser.parseString(callBody).asJsonObject
            assertEquals("NOT_LOGGED_IN", callParsed.getAsJsonObject("result").getAsJsonObject("structuredContent").get("error").asString)
        } finally {
            server.stop()
        }
    }

    @Test
    fun `returns not found for unknown paths`() {
        val (server, info) = startServer()
        try {
            val (status, body) = post(info.url.replace("/mcp", "/nope"), info.token, "{}")
            assertEquals(404, status)
            assertTrue(body.contains("NOT_FOUND"))
        } finally {
            server.stop()
        }
    }

    @Test
    fun `builds client configs`() {
        val connection = McpConnectionInfo(
            host = "127.0.0.1",
            port = 12345,
            path = "/mcp",
            sseUrl = "http://127.0.0.1:12345/sse",
            messageUrl = "http://127.0.0.1:12345/message",
            url = "http://127.0.0.1:12345/mcp",
            token = "abc",
            authorization = "Bearer abc"
        )
        val defaultConfig = McpConfigBuilder.buildClientConfig(connection)
        assertEquals(
            "http://127.0.0.1:12345/mcp",
            defaultConfig.getAsJsonObject("mcpServers").getAsJsonObject("huice-sql-runner").get("url").asString
        )
        assertEquals(
            "Bearer abc",
            defaultConfig.getAsJsonObject("mcpServers")
                .getAsJsonObject("huice-sql-runner")
                .getAsJsonObject("headers")
                .get("Authorization").asString
        )
        val sseConfig = McpConfigBuilder.buildClientConfig(connection, "sse")
        assertTrue(
            sseConfig.getAsJsonObject("mcpServers")
                .getAsJsonObject("huice-sql-runner")
                .get("url").asString.endsWith("/sse")
        )
        val vscodeConfig = McpConfigBuilder.buildClientConfig(connection, "vscode")
        assertNotNull(vscodeConfig.getAsJsonObject("servers").getAsJsonObject("huice-sql-runner"))
        assertFalse(vscodeConfig.has("mcpServers"))
    }
}
