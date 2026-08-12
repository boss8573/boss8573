package com.huice.sql.core

import com.google.gson.JsonNull
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class JsonUtilsTest {
    @Test
    fun `parses only json shaped input`() {
        assertNull(JsonUtils.parseMaybeJson("hello"))
        assertNull(JsonUtils.parseMaybeJson(""))
        assertEquals(1, JsonUtils.parseMaybeJson("{\"a\":1}")!!.asJsonObject.get("a").asInt)
    }

    @Test
    fun `unwraps nested stringified json`() {
        val nested = JsonParser.parseString("\"{\\\"rows\\\": [1]}\"")
        val unwrapped = JsonUtils.parseDeep(nested)
        assertTrue(unwrapped!!.isJsonObject)
        assertEquals(1, unwrapped.asJsonObject.getAsJsonArray("rows")[0].asInt)
    }

    @Test
    fun `reads booleans with fallback`() {
        val objectValue = JsonParser.parseString("{\"t\": true, \"f\": false, \"s\": \"true\"}").asJsonObject
        assertEquals(true, JsonUtils.booleanOr(objectValue.get("t"), false))
        assertEquals(false, JsonUtils.booleanOr(objectValue.get("f"), true))
        assertEquals(true, JsonUtils.booleanOr(objectValue.get("s"), false))
        assertEquals(true, JsonUtils.booleanOr(objectValue.get("missing"), true))
        assertEquals(false, JsonUtils.booleanOr(objectValue.get("missing"), false))
    }

    @Test
    fun `reads numbers and text`() {
        val objectValue = JsonParser.parseString("{\"n\": 42, \"s\": \"12\"}").asJsonObject
        assertEquals(42, JsonUtils.numberOr(objectValue.get("n"), 0))
        assertEquals(12, JsonUtils.numberOr(objectValue.get("s"), 0))
        assertEquals(7, JsonUtils.numberOr(objectValue.get("missing"), 7))
        assertEquals("42", JsonUtils.primitiveText(objectValue.get("n")))
        assertEquals("", JsonUtils.primitiveText(JsonNull.INSTANCE))
    }

    @Test
    fun `builds json objects`() {
        val objectValue = JsonUtils.jsonObject(
            "text" to "x",
            "count" to 2,
            "flag" to true,
            "nothing" to null
        )
        assertEquals("x", objectValue.get("text").asString)
        assertEquals(2, objectValue.get("count").asInt)
        assertEquals(true, objectValue.get("flag").asBoolean)
        assertTrue(objectValue.get("nothing").isJsonNull)
        assertTrue(JsonUtils.prettyJson(objectValue).contains("\"text\""))
    }
}
