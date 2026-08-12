package com.huice.sql.core

import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.huice.sql.core.JsonUtils.asJsonObject
import com.huice.sql.core.JsonUtils.parseDeep
import com.huice.sql.core.JsonUtils.primitiveText
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets

class HttpRequestError(
    message: String,
    val status: Int? = null,
    val body: JsonElement? = null,
    val code: String? = null
) : Exception(message)

data class HttpResponse(
    val status: Int,
    val headers: Map<String, List<String>>,
    val text: String,
    val body: JsonElement?,
    val url: String
)

data class ApiOptions(
    val baseUrl: String = "https://hjy-admin.huice.com",
    val emailDomain: String = "@huice.com",
    val sendEmailPath: String = "/api/rest/sendEmil",
    val loginPath: String = "/api/rest/loginNew",
    val logoutPath: String = "/api/rest/loginout",
    val queryPath: String = "/api/huicha/executeSql",
    val getDataSourcePath: String = "/api/huicha/getDataSource",
    val getDatabasePath: String = "/api/huicha/getDatabase",
    val getTenantPath: String = "/api/tenant/getTenantNameAndId",
    val getTenantSourcePath: String = "/api/huicha/getTenantSource",
    val requestHeaders: Map<String, String> = emptyMap(),
    val requestTimeoutMs: Int = 180000
)

class HuiceApiClient(
    private val optionsProvider: () -> ApiOptions,
    private val persistAuth: (JsonObject?) -> Unit = {}
) {
    var auth: JsonObject = JsonObject()

    fun isAuthenticated(): Boolean = JsonUtils.booleanOr(auth.get("loggedIn"), false)

    fun getEmail(): String = primitiveText(auth.get("email"))

    fun clearAuth() {
        auth = JsonObject()
        persistAuth(auth)
    }

    private fun request(
        path: String,
        body: JsonElement? = null,
        params: Map<String, String> = emptyMap(),
        requireAuth: Boolean = true,
        method: String = "POST"
    ): HttpResponse {
        val options = optionsProvider()
        val baseUrl = options.baseUrl.trim()
        if (baseUrl.isEmpty()) throw HttpRequestError("Huice backend base URL is not configured.")
        val url = buildUrl(baseUrl, path, params)
        val payload = body?.toString()
        val origin = baseUrl.trimEnd('/')
        val headers = linkedMapOf<String, String>(
            "Accept" to "application/json, text/plain, */*",
            "Accept-Language" to "zh-CN,zh;q=0.9",
            "Content-Type" to "application/json;charset=UTF-8",
            "X-Requested-With" to "XMLHttpRequest",
            "Origin" to origin,
            "Referer" to "$origin/",
            "User-Agent" to "Mozilla/5.0 IntelliJ HuiceSqlRunner/1.2"
        )
        headers.putAll(options.requestHeaders)
        if (payload != null) headers["Content-Length"] = payload.toByteArray(StandardCharsets.UTF_8).size.toString()
        if (requireAuth) {
            val token = primitiveText(auth.get("token"))
            if (token.isNotEmpty()) headers["Authorization"] = "Bearer $token"
        }
        val cookies = primitiveText(auth.get("cookies"))
        if (cookies.isNotEmpty()) headers["Cookie"] = cookies

        val connection = URL(url).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = method
            connection.connectTimeout = options.requestTimeoutMs
            connection.readTimeout = options.requestTimeoutMs
            connection.instanceFollowRedirects = true
            for ((name, value) in headers) connection.setRequestProperty(name, value)
            if (payload != null) {
                connection.doOutput = true
                connection.outputStream.use { it.write(payload.toByteArray(StandardCharsets.UTF_8)) }
            }
            val status = connection.responseCode
            val responseHeaders = connection.headerFields
            val input = if (status >= 200 && status < 300) connection.inputStream else connection.errorStream
            val text = input?.let(::readAllText) ?: ""
            val response = HttpResponse(status, responseHeaders, text, JsonUtils.parseMaybeJson(text), url)
            updateCookies(responseHeaders)
            if (status == 401 || status == 403) {
                auth.addProperty("loggedIn", false)
                persistAuth(auth)
            }
            return response
        } catch (error: IOException) {
            throw HttpRequestError("network request failed: ${error.message}", code = "NETWORK_ERROR")
        } finally {
            connection.disconnect()
        }
    }

    private fun updateCookies(responseHeaders: Map<String, List<String>>) {
        val setCookie = responseHeaders["Set-Cookie"] ?: responseHeaders["set-cookie"] ?: return
        val existing = parseCookieHeader(primitiveText(auth.get("cookies")))
        for (header in setCookie) {
            val firstPair = header.split(";", limit = 2)[0]
            val separator = firstPair.indexOf('=')
            if (separator <= 0) continue
            val name = firstPair.substring(0, separator).trim()
            val value = firstPair.substring(separator + 1).trim()
            if (value.isEmpty()) existing.remove(name) else existing[name] = value
        }
        val merged = existing.entries.joinToString("; ") { "${it.key}=${it.value}" }
        if (merged != primitiveText(auth.get("cookies"))) {
            auth.addProperty("cookies", merged)
            persistAuth(auth)
        }
    }

    fun sendVerificationCode(email: String): HttpResponse {
        val response = request(optionsProvider().sendEmailPath, body = JsonUtils.jsonObject("userName" to email), requireAuth = false)
        assertApiSuccess(response, "send verification code")
        val objectValue = asJsonObject(response.body)
        if (objectValue != null && !objectValue.has("data")) {
            val message = extractMessage(response.body)
            throw HttpRequestError(
                "send verification code failed: backend did not confirm the email was sent${if (message.isNotEmpty()) ", $message" else ""}",
                status = response.status,
                body = response.body
            )
        }
        return response
    }

    fun login(email: String, code: String): HttpResponse {
        val response = request(optionsProvider().loginPath, body = JsonUtils.jsonObject("userName" to email, "code" to code), requireAuth = false)
        assertApiSuccess(response, "email login")
        val token = extractToken(response.body)
        val updated = auth.deepCopy()
        updated.addProperty("email", email)
        updated.addProperty("loggedIn", true)
        if (token.isNotEmpty()) updated.addProperty("token", token) else updated.remove("token")
        auth = updated
        persistAuth(auth)
        return response
    }

    fun logout() {
        if (isAuthenticated()) {
            try {
                request(optionsProvider().logoutPath, body = null, requireAuth = true)
            } finally {
                clearAuth()
            }
        } else {
            clearAuth()
        }
    }

    fun getDataSources(): JsonElement? {
        val response = request(optionsProvider().getDataSourcePath, body = JsonObject())
        assertApiSuccess(response, "get data sources")
        return response.body
    }

    fun getDatabases(dataSource: String): JsonElement? {
        val response = request(optionsProvider().getDatabasePath, body = JsonUtils.jsonObject("dataSource" to dataSource))
        assertApiSuccess(response, "get databases")
        return response.body
    }

    fun getTenants(params: Map<String, String> = emptyMap()): JsonElement? {
        val response = request(optionsProvider().getTenantPath, params = params)
        assertApiSuccess(response, "get tenants")
        return response.body
    }

    fun getTenantSource(tenantId: String): JsonElement? {
        val response = request(optionsProvider().getTenantSourcePath, body = JsonUtils.jsonObject("tenantId" to tenantId))
        assertApiSuccess(response, "get tenant data source")
        return response.body
    }

    fun executeSql(payload: JsonObject): JsonElement? {
        val response = request(optionsProvider().queryPath, body = payload)
        assertApiSuccess(response, "SQL query")
        return response.body
    }

    companion object {
        fun buildUrl(baseUrl: String, path: String, params: Map<String, String> = emptyMap()): String {
            val urlText = if (path.startsWith("/")) baseUrl.trimEnd('/') + path else path
            val builder = StringBuilder(urlText)
            val query = params.filterValues { it.isNotEmpty() }
            if (query.isNotEmpty()) {
                builder.append(if (urlText.contains("?")) "&" else "?")
                builder.append(query.entries.joinToString("&") { (key, value) ->
                    "${java.net.URLEncoder.encode(key, StandardCharsets.UTF_8.name())}=${java.net.URLEncoder.encode(value, StandardCharsets.UTF_8.name())}"
                })
            }
            return builder.toString()
        }

        fun parseCookieHeader(cookieHeader: String): LinkedHashMap<String, String> {
            val jar = linkedMapOf<String, String>()
            for (pair in cookieHeader.split(";")) {
                val separator = pair.indexOf('=')
                if (separator > 0) jar[pair.substring(0, separator).trim()] = pair.substring(separator + 1).trim()
            }
            return jar
        }

        fun extractToken(value: JsonElement?, depth: Int = 0): String {
            if (value == null || depth > 4) return ""
            val objectValue = asJsonObject(value) ?: return ""
            for (key in listOf("accessToken", "access_token", "token", "jwt")) {
                if (objectValue.has(key)) {
                    val text = primitiveText(objectValue.get(key))
                    if (text.isNotEmpty()) return text
                }
            }
            for ((_, child) in objectValue.entrySet()) {
                val token = extractToken(child, depth + 1)
                if (token.isNotEmpty()) return token
            }
            return ""
        }

        fun extractMessage(body: JsonElement?): String {
            if (body == null) return ""
            if (body.isJsonPrimitive) return body.asString.take(2000)
            val objectValue = asJsonObject(body) ?: return ""
            val candidate = listOf("message", "msg", "error")
                .firstNotNullOfOrNull { if (objectValue.has(it)) objectValue.get(it) else null }
                ?: objectValue.get("data")?.let { asJsonObject(it)?.get("message") }
            return primitiveText(candidate).take(2000)
        }

        fun assertApiSuccess(response: HttpResponse, action: String) {
            val backendMessage = extractMessage(response.body)
            if (response.status < 200 || response.status >= 300) {
                throw HttpRequestError(
                    "$action failed: HTTP ${response.status}${if (backendMessage.isNotEmpty()) ", $backendMessage" else ""}",
                    status = response.status,
                    body = response.body
                )
            }
            val objectValue = asJsonObject(response.body)
            if (objectValue != null) {
                val code = primitiveText(objectValue.get("code")).uppercase()
                if (JsonUtils.booleanOr(objectValue.get("success"), true) == false || code in setOf("FAILURE", "ERROR", "FAILED")) {
                    throw HttpRequestError(
                        "$action failed: ${backendMessage.ifEmpty { "backend returned failure" }}",
                        status = response.status,
                        body = response.body
                    )
                }
            }
        }

        private fun readAllText(input: InputStream): String {
            val output = ByteArrayOutputStream()
            input.use { source ->
                val buffer = ByteArray(8192)
                while (true) {
                    val count = source.read(buffer)
                    if (count < 0) break
                    output.write(buffer, 0, count)
                }
            }
            return output.toString(StandardCharsets.UTF_8.name())
        }
    }
}
