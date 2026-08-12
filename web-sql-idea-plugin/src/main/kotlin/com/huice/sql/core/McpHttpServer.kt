package com.huice.sql.core

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.huice.sql.core.JsonUtils.asJsonArray
import com.huice.sql.core.JsonUtils.asJsonObject
import com.huice.sql.core.JsonUtils.primitiveText
import com.huice.sql.core.McpProtocol.McpProtocolServer
import com.huice.sql.core.McpProtocol.jsonRpcError
import com.sun.net.httpserver.Headers
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.Executors

data class McpConnectionInfo(
    val host: String,
    val port: Int,
    val path: String,
    val sseUrl: String,
    val messageUrl: String,
    val url: String,
    val token: String,
    val authorization: String
)

class McpHttpServer(
    private val callTool: (String, JsonObject) -> JsonElement,
    name: String = McpProtocol.MCP_SERVER_NAME,
    version: String = McpProtocol.MCP_SERVER_VERSION,
    instructions: String = "慧查 SQL MCP：提供租户连接解析、连接选择和只读 SQL 查询；不提供登录工具。",
    private val host: String = "127.0.0.1",
    private val requestedPort: Int = 0,
    private val path: String = "/mcp",
    private val token: String = makeToken(),
    private val maxBodyBytes: Int = 8 * 1024 * 1024,
    private val keepAliveMs: Long = 25000,
    private val logger: (String) -> Unit = {}
) {
    private val mcpPath = normalizePath(path)
    private val ssePath = "/sse"
    private val messagePath = "/message"
    private val tokenValue = token.ifEmpty { makeToken() }
    private val protocol = McpProtocolServer(callTool, name, version, instructions)
    private var server: HttpServer? = null
    private var executor: java.util.concurrent.ExecutorService? = null
    private var boundPort = 0
    private val sseResponses = java.util.concurrent.ConcurrentHashMap<String, HttpExchange>()
    private val responded = ThreadLocal.withInitial { false }

    @Synchronized
    fun start(): McpConnectionInfo {
        if (server != null) return connectionInfo()
        val httpServer = HttpServer.create(InetSocketAddress(host, requestedPort), 0)
        httpServer.createContext("/", this::handleExchange)
        val threadCount = 8
        val pool = Executors.newFixedThreadPool(threadCount)
        httpServer.executor = pool
        httpServer.start()
        server = httpServer
        executor = pool
        boundPort = httpServer.address.port
        logger("HTTP MCP server listening at ${connectionInfo().url}")
        return connectionInfo()
    }

    fun connectionInfo(): McpConnectionInfo {
        val effectivePort = boundPort.takeIf { it != 0 } ?: requestedPort
        val baseUrl = "http://$host:$effectivePort"
        return McpConnectionInfo(
            host = host,
            port = effectivePort,
            path = mcpPath,
            sseUrl = "$baseUrl$ssePath",
            messageUrl = "$baseUrl$messagePath",
            url = "$baseUrl$mcpPath",
            token = tokenValue,
            authorization = "Bearer $tokenValue"
        )
    }

    @Synchronized
    fun stop() {
        for ((_, exchange) in sseResponses.entries) {
            try {
                exchange.close()
            } catch (_: Exception) {
            }
        }
        sseResponses.clear()
        try {
            server?.stop(0)
        } catch (_: Exception) {
        }
        executor?.shutdownNow()
        server = null
        executor = null
        boundPort = 0
    }

    private fun handleExchange(exchange: HttpExchange) {
        try {
            responded.set(false)
            setCorsHeaders(exchange)
            if (exchange.requestMethod.equals("OPTIONS", ignoreCase = true)) {
                exchange.responseHeaders.set("Allow", "GET, POST, OPTIONS")
                exchange.sendResponseHeaders(204, -1)
                responded.set(true)
                exchange.close()
                return
            }
            val pathname = exchange.requestURI.path ?: "/"
            val isStreamable = pathname == mcpPath || pathname == "$mcpPath/"
            val isSse = pathname == ssePath
            val isMessage = pathname == messagePath
            if (!isStreamable && !isSse && !isMessage) {
                writeJson(exchange, 404, JsonUtils.jsonObject("error" to "NOT_FOUND", "message" to "MCP endpoint not found."))
                return
            }
            if (!isAuthorized(exchange)) {
                val extra = Headers()
                extra.set("WWW-Authenticate", "Bearer")
                writeJson(exchange, 401, JsonUtils.jsonObject("error" to "UNAUTHORIZED", "message" to "MCP Authorization header is missing or invalid."), extra)
                return
            }
            when {
                isSse && exchange.requestMethod.equals("GET", ignoreCase = true) -> handleLegacySse(exchange)
                isMessage && exchange.requestMethod.equals("POST", ignoreCase = true) -> handleLegacyMessage(exchange)
                isStreamable && exchange.requestMethod.equals("GET", ignoreCase = true) -> handleStreamableGet(exchange)
                isStreamable && exchange.requestMethod.equals("POST", ignoreCase = true) -> handleStreamablePost(exchange)
                else -> {
                    val headers = Headers()
                    headers.set("Allow", "GET, POST, OPTIONS")
                    writeJson(exchange, 405, JsonUtils.jsonObject("error" to "METHOD_NOT_ALLOWED", "message" to "Use POST for MCP JSON-RPC requests."), headers)
                }
            }
        } catch (error: Exception) {
            logger("HTTP MCP request failed: ${error.message}")
            try {
                if (!responded.get()) {
                    writeJson(exchange, 500, JsonUtils.jsonObject("error" to "INTERNAL_ERROR", "message" to (error.message ?: error.toString())))
                } else {
                    exchange.close()
                }
            } catch (_: Exception) {
                exchange.close()
            }
        }
    }

    private fun setCorsHeaders(exchange: HttpExchange) {
        val origin = exchange.requestHeaders.getFirst("Origin")?.trim()
        if (!origin.isNullOrEmpty() && origin != "null") {
            exchange.responseHeaders.set("Access-Control-Allow-Origin", origin)
        }
        exchange.responseHeaders.set("Vary", "Origin")
        exchange.responseHeaders.set("Access-Control-Allow-Headers", "Authorization, Content-Type, MCP-Protocol-Version, Mcp-Session-Id")
        exchange.responseHeaders.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        exchange.responseHeaders.set("Access-Control-Expose-Headers", "MCP-Protocol-Version, Mcp-Session-Id")
    }

    private fun isAuthorized(exchange: HttpExchange): Boolean {
        val value = exchange.requestHeaders.getFirst("Authorization")?.trim() ?: ""
        val match = Regex("^Bearer\\s+(.+)$", RegexOption.IGNORE_CASE).find(value)
        return match != null && timingSafeEqualText(match.groupValues[1].trim(), tokenValue)
    }

    private fun handleStreamableGet(exchange: HttpExchange) {
        val headers = exchange.responseHeaders
        headers.set("Content-Type", "text/event-stream; charset=utf-8")
        headers.set("Cache-Control", "no-cache, no-transform")
        headers.set("Connection", "keep-alive")
        headers.set("MCP-Protocol-Version", protocol.protocolVersion)
        exchange.sendResponseHeaders(200, 0)
        responded.set(true)
        val output = exchange.responseBody
        output.write(": Huice SQL MCP stream ready\n\n".toByteArray(StandardCharsets.UTF_8))
        output.flush()
        val id = java.util.UUID.randomUUID().toString()
        sseResponses[id] = exchange
        val timer = java.util.Timer("mcp-sse-keepalive", true)
        timer.schedule(object : java.util.TimerTask() {
            override fun run() {
                try {
                    output.write(": keep-alive\n\n".toByteArray(StandardCharsets.UTF_8))
                    output.flush()
                } catch (_: Exception) {
                    timer.cancel()
                    sseResponses.remove(id)
                }
            }
        }, keepAliveMs, keepAliveMs)
    }

    private fun handleLegacySse(exchange: HttpExchange) {
        val sessionId = randomHex(16)
        exchange.responseHeaders.set("Content-Type", "text/event-stream; charset=utf-8")
        exchange.responseHeaders.set("Cache-Control", "no-cache, no-transform")
        exchange.responseHeaders.set("Connection", "keep-alive")
        exchange.sendResponseHeaders(200, 0)
        responded.set(true)
        sseResponses[sessionId] = exchange
        val baseUrl = "http://$host:${connectionInfo().port}"
        writeSse(exchange, "endpoint", "$baseUrl$messagePath?sessionId=${java.net.URLEncoder.encode(sessionId, StandardCharsets.UTF_8.name())}")
    }

    private fun handleLegacyMessage(exchange: HttpExchange) {
        val query = exchange.requestURI.rawQuery ?: ""
        val sessionId = query.split("&")
            .map { it.split("=", limit = 2) }
            .firstOrNull { it.size == 2 && it[0] == "sessionId" }
            ?.get(1)?.let { java.net.URLDecoder.decode(it, StandardCharsets.UTF_8.name()) }
            ?: ""
        val client = sseResponses[sessionId]
        if (client == null) {
            writeJson(exchange, 404, JsonUtils.jsonObject("error" to "SESSION_NOT_FOUND", "message" to "MCP SSE session was not found."))
            return
        }
        val messages = parseMessages(exchange)
        val results = processMessages(messages)
        for (result in results) {
            if (result != null) writeSse(client, "message", result)
        }
        exchange.sendResponseHeaders(202, -1)
        responded.set(true)
        exchange.close()
    }

    private fun handleStreamablePost(exchange: HttpExchange) {
        val messages = parseMessages(exchange)
        val results = processMessages(messages)
        sendRpcResponses(exchange, results)
    }

    private fun parseMessages(exchange: HttpExchange): List<JsonElement> {
        val body = readBody(exchange)
        if (body.isBlank()) {
            throw HttpRequestBodyError("MCP request body is empty.", 400)
        }
        return try {
            val value = JsonParser.parseString(body)
            if (value.isJsonArray) {
                val array = value.asJsonArray
                if (array.size() == 0) throw HttpRequestBodyError("MCP JSON-RPC batch cannot be empty.", 400)
                array.toList()
            } else {
                listOf(value)
            }
        } catch (error: HttpRequestBodyError) {
            throw error
        } catch (error: Exception) {
            val rpcError = jsonRpcError(null, -32700, "Parse error", JsonUtils.jsonObject("message" to (error.message ?: "")))
            throw HttpRequestBodyError("Invalid JSON: ${error.message}", 400, rpcError)
        }
    }

    private fun processMessages(messages: List<JsonElement>): List<JsonObject?> =
        messages.map { protocol.handleMessage(it) }

    private fun sendRpcResponses(exchange: HttpExchange, results: List<JsonObject?>) {
        val nonNull = results.filterNotNull()
        if (nonNull.isEmpty()) {
            exchange.responseHeaders.set("Cache-Control", "no-store")
            exchange.sendResponseHeaders(202, -1)
            responded.set(true)
            exchange.close()
            return
        }
        exchange.responseHeaders.set("MCP-Protocol-Version", protocol.protocolVersion)
        val acceptsSse = (exchange.requestHeaders.getFirst("Accept") ?: "").contains("text/event-stream") &&
            !(exchange.requestHeaders.getFirst("Accept") ?: "").contains("application/json")
        if (acceptsSse) {
            exchange.responseHeaders.set("Content-Type", "text/event-stream; charset=utf-8")
            exchange.responseHeaders.set("Cache-Control", "no-cache")
            exchange.responseHeaders.set("Connection", "keep-alive")
            exchange.sendResponseHeaders(200, 0)
            responded.set(true)
            for (result in nonNull) writeSse(exchange, "message", result)
            exchange.close()
            return
        }
        exchange.responseHeaders.set("Content-Type", "application/json; charset=utf-8")
        exchange.responseHeaders.set("Cache-Control", "no-store")
        val payload = if (nonNull.size == 1) nonNull[0] else {
            val array = JsonArray()
            nonNull.forEach { array.add(it) }
            array
        }
        val bytes = payload.toString().toByteArray(StandardCharsets.UTF_8)
        exchange.sendResponseHeaders(200, bytes.size.toLong())
        responded.set(true)
        exchange.responseBody.use { it.write(bytes) }
    }

    private fun readBody(exchange: HttpExchange): String {
        val input = exchange.requestBody
        val output = ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        var total = 0
        while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            total += count
            if (total > maxBodyBytes) throw HttpRequestBodyError("MCP request body exceeds $maxBodyBytes bytes.", 413)
            output.write(buffer, 0, count)
        }
        return output.toString(StandardCharsets.UTF_8.name())
    }

    private fun writeSse(exchange: HttpExchange, event: String, value: Any?) {
        try {
            val data = when (value) {
                is String -> value
                else -> value?.toString() ?: ""
            }
            exchange.responseBody.write("event: $event\ndata: $data\n\n".toByteArray(StandardCharsets.UTF_8))
            exchange.responseBody.flush()
        } catch (_: Exception) {
        }
    }

    private fun writeJson(exchange: HttpExchange, status: Int, value: JsonObject, extraHeaders: Headers? = null) {
        extraHeaders?.forEach { (key, values) -> values.forEach { exchange.responseHeaders.add(key, it) } }
        exchange.responseHeaders.set("Content-Type", "application/json; charset=utf-8")
        exchange.responseHeaders.set("Cache-Control", "no-store")
        val bytes = value.toString().toByteArray(StandardCharsets.UTF_8)
        exchange.sendResponseHeaders(status, bytes.size.toLong())
        responded.set(true)
        exchange.responseBody.use { it.write(bytes) }
    }

    private class HttpRequestBodyError(message: String, val statusCode: Int, val rpcResponse: JsonObject? = null) : Exception(message)

    companion object {
        fun normalizePath(value: String, fallback: String = "/mcp"): String {
            val raw = value.trim()
            if (raw.isEmpty() || raw == "/") return fallback
            return "/" + raw.trim('/')
        }

        fun makeToken(): String = randomHex(32)

        fun randomHex(bytes: Int): String {
            val value = ByteArray(bytes)
            SecureRandom().nextBytes(value)
            return value.joinToString("") { "%02x".format(it) }
        }

        fun timingSafeEqualText(left: String, right: String): Boolean {
            if (left.isEmpty() || right.isEmpty() || left.length != right.length) return false
            return MessageDigest.isEqual(left.toByteArray(StandardCharsets.UTF_8), right.toByteArray(StandardCharsets.UTF_8))
        }
    }
}
