package com.huice.sql.core

import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class McpProtocolTest {
    private val server = McpProtocol.McpProtocolServer(
        callTool = { name, args ->
            if (name == "boom") throw IllegalArgumentException("tool exploded")
            JsonUtils.jsonObject("tool" to name, "argCount" to args.size())
        }
    )

    private fun json(text: String) = JsonParser.parseString(text)

    @Test
    fun `chooses supported protocol version`() {
        assertEquals("2024-11-05", McpProtocol.chooseProtocolVersion(json(""""2024-11-05"""")))
        assertEquals("2025-03-26", McpProtocol.chooseProtocolVersion(json(""""2025-03-26"""")))
        assertEquals(McpProtocol.MCP_PROTOCOL_VERSION, McpProtocol.chooseProtocolVersion(json(""""2019-01-01"""")))
        assertEquals(McpProtocol.MCP_PROTOCOL_VERSION, McpProtocol.chooseProtocolVersion(null))
    }

    @Test
    fun `handles initialize`() {
        val response = server.handleMessage(
            json("""{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test"}}}""")
        )
        val result = response!!.getAsJsonObject("result")
        assertEquals("2024-11-05", result.get("protocolVersion").asString)
        assertEquals("huice-sql-runner", result.getAsJsonObject("serverInfo").get("name").asString)
        assertEquals("1.2.0", result.getAsJsonObject("serverInfo").get("version").asString)
        assertTrue(result.getAsJsonObject("capabilities").has("tools"))
    }

    @Test
    fun `handles ping`() {
        val response = server.handleMessage(json("""{"jsonrpc":"2.0","id":2,"method":"ping"}"""))
        assertEquals(0, response!!.getAsJsonObject("result").size())
    }

    @Test
    fun `lists tools`() {
        val response = server.handleMessage(json("""{"jsonrpc":"2.0","id":3,"method":"tools/list"}"""))
        val tools = response!!.getAsJsonObject("result").getAsJsonArray("tools")
        assertEquals(3, tools.size())
        assertEquals(
            setOf("huice_resolve_tenant", "huice_set_connection", "huice_query_sql"),
            tools.map { it.asJsonObject.get("name").asString }.toSet()
        )
    }

    @Test
    fun `calls tools`() {
        val response = server.handleMessage(
            json("""{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"huice_query_sql","arguments":{"sql":"SELECT 1"}}}""")
        )
        val result = response!!.getAsJsonObject("result")
        val content = result.getAsJsonArray("content")
        assertEquals("text", content[0].asJsonObject.get("type").asString)
        assertTrue(content[0].asJsonObject.get("text").asString.contains("argCount"))
        assertEquals("huice_query_sql", result.getAsJsonObject("structuredContent").get("tool").asString)
    }

    @Test
    fun `wraps tool exceptions as error results`() {
        val response = server.handleMessage(
            json("""{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"boom","arguments":{}}}""")
        )
        val result = response!!.getAsJsonObject("result")
        assertEquals("MCP_TOOL_ERROR", result.getAsJsonObject("structuredContent").get("error").asString)
        assertTrue(result.get("isError").asBoolean)
    }

    @Test
    fun `returns json rpc errors`() {
        val invalidJsonRpc = server.handleMessage(json("""{"jsonrpc":"1.0","id":6,"method":"ping"}"""))
        assertEquals(-32600, invalidJsonRpc!!.getAsJsonObject("error").get("code").asInt)

        val unknownMethod = server.handleMessage(json("""{"jsonrpc":"2.0","id":7,"method":"unknown/method"}"""))
        assertEquals(-32601, unknownMethod!!.getAsJsonObject("error").get("code").asInt)

        val badArgs = server.handleMessage(
            json("""{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"huice_query_sql","arguments":"nope"}}""")
        )
        assertEquals(-32602, badArgs!!.getAsJsonObject("error").get("code").asInt)
    }

    @Test
    fun `notifications do not produce responses`() {
        assertNull(server.handleMessage(json("""{"jsonrpc":"2.0","method":"notifications/initialized"}""")))
        assertNull(server.handleMessage(json("""{"jsonrpc":"2.0","method":"ping"}""")))
    }

    @Test
    fun `builds tool error payloads`() {
        val error = McpProtocol.createToolError("NOT_LOGGED_IN", "please log in", JsonUtils.jsonObject("loggedIn" to false))
        assertTrue(error.get("isError").asBoolean)
        assertEquals("NOT_LOGGED_IN", error.getAsJsonObject("structuredContent").get("error").asString)
        assertEquals(false, error.getAsJsonObject("structuredContent").get("loggedIn").asBoolean)
    }
}
