package com.huice.sql.core

import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class ResponseParserTest {
    private fun json(text: String) = JsonParser.parseString(text)

    @Test
    fun `accepts envelopes without success ok or succeed flags`() {
        val result = ResponseParser.parseQueryResponse(
            json("""{"data": {"columns": ["a", "b"], "rows": [["1", "2"]]}}""")
        )
        assertEquals(listOf("a", "b"), result.columns)
        assertEquals(1, result.rowCount)
        assertEquals(listOf(listOf<Any?>("1", "2")), result.rows)
    }

    @Test
    fun `rejects explicit failure flags and codes`() {
        assertThrows(QueryResponseError::class.java) {
            ResponseParser.parseQueryResponse(json("""{"success": false, "message": "boom"}"""))
        }
        assertThrows(QueryResponseError::class.java) {
            ResponseParser.parseQueryResponse(json("""{"succeed": false}"""))
        }
        assertThrows(QueryResponseError::class.java) {
            ResponseParser.parseQueryResponse(json("""{"ok": false}"""))
        }
        assertThrows(QueryResponseError::class.java) {
            ResponseParser.parseQueryResponse(json("""{"code": "FAILURE"}"""))
        }
    }

    @Test
    fun `failure message is surfaced`() {
        val error = assertThrows(QueryResponseError::class.java) {
            ResponseParser.parseQueryResponse(json("""{"success": false, "message": "boom"}"""))
        }
        assertEquals("boom", error.message)
    }

    @Test
    fun `accepts explicit true flags`() {
        val result = ResponseParser.parseQueryResponse(
            json("""{"success": true, "ok": true, "data": {"rows": [["x"]], "columns": ["c"]}}""")
        )
        assertEquals(listOf("c"), result.columns)
        assertEquals(listOf(listOf<Any?>("x")), result.rows)
    }

    @Test
    fun `normalizes nested result envelope`() {
        val result = ResponseParser.parseQueryResponse(
            json("""{"data": [{"results": [["h"], ["1"], ["2"]]}]}""")
        )
        assertEquals(listOf("h"), result.columns)
        assertEquals(2, result.rowCount)
    }

    @Test
    fun `normalizes array with header row`() {
        val result = ResponseParser.parseQueryResponse(
            json("""[["h1", "h2"], [1, 2], [3, 4]]""")
        )
        assertEquals(listOf("h1", "h2"), result.columns)
        assertEquals(2, result.rowCount)
        assertEquals(listOf(listOf<Any?>(1, 2), listOf<Any?>(3, 4)), result.rows)
    }

    @Test
    fun `normalizes object rows`() {
        val result = ResponseParser.parseQueryResponse(
            json("""[{"a": 1, "b": "x"}, {"a": 2, "b": "y"}]""")
        )
        assertEquals(setOf("a", "b"), result.columns.toSet())
        assertEquals(2, result.rowCount)
    }

    @Test
    fun `normalizes empty array`() {
        val result = ResponseParser.parseQueryResponse(json("""[]"""))
        assertEquals(0, result.columns.size)
        assertEquals(0, result.rowCount)
    }

    @Test
    fun `rejects empty or unsupported responses`() {
        assertThrows(QueryResponseError::class.java) { ResponseParser.parseQueryResponse(null) }
        assertThrows(QueryResponseError::class.java) { ResponseParser.parseQueryResponse(json("""null""")) }
    }

    @Test
    fun `parses nested stringified json`() {
        val result = ResponseParser.parseQueryResponse(
            json("""{"success": true, "data": "{\"rows\": [[\"v\"]], \"columns\": [\"k\"]}"}""")
        )
        assertEquals(listOf("k"), result.columns)
        assertEquals(listOf(listOf<Any?>("v")), result.rows)
    }
}
