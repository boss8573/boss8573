package com.huice.sql.core

import com.google.gson.Gson
import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.google.gson.JsonPrimitive

object JsonUtils {
    val gson: Gson = Gson()

    fun parseMaybeJson(value: String?): JsonElement? {
        if (value.isNullOrBlank()) return null
        val text = value.trim()
        if (!text.startsWith("{") && !text.startsWith("[")) return null
        return try {
            JsonParser.parseString(text)
        } catch (e: Exception) {
            null
        }
    }

    fun parseDeep(value: JsonElement?, depth: Int = 4): JsonElement? {
        var current = value
        var remaining = depth
        while (remaining > 0 && current is JsonPrimitive && current.isString) {
            val text = current.asString.trim()
            if (text.isEmpty() || (!text.startsWith("{") && !text.startsWith("["))) return current
            val parsed = parseMaybeJson(text) ?: return current
            current = parsed
            remaining -= 1
        }
        return current
    }

    fun asJsonObject(value: JsonElement?): JsonObject? = value?.takeIf { it.isJsonObject }?.asJsonObject

    fun asJsonArray(value: JsonElement?): JsonArray? = value?.takeIf { it.isJsonArray }?.asJsonArray

    fun primitiveText(value: JsonElement?): String {
        if (value == null || value.isJsonNull) return ""
        if (value.isJsonPrimitive) {
            val primitive = value.asJsonPrimitive
            return if (primitive.isString) primitive.asString.trim() else primitive.asString
        }
        return ""
    }

    fun stringOrEmpty(value: JsonElement?): String = primitiveText(value)

    fun booleanOr(value: JsonElement?, fallback: Boolean): Boolean {
        if (value == null || value.isJsonNull) return fallback
        if (value.isJsonPrimitive) {
            val primitive = value.asJsonPrimitive
            if (primitive.isBoolean) return primitive.asBoolean
            if (primitive.isString) {
                return when (primitive.asString.lowercase()) {
                    "true" -> true
                    "false" -> false
                    else -> fallback
                }
            }
        }
        return fallback
    }

    fun numberOr(value: JsonElement?, fallback: Int): Int {
        if (value == null || value.isJsonNull) return fallback
        if (value.isJsonPrimitive) {
            val primitive = value.asJsonPrimitive
            return try {
                if (primitive.isNumber) primitive.asInt else primitive.asString.trim().toInt()
            } catch (e: Exception) {
                fallback
            }
        }
        return fallback
    }

    fun jsonObject(vararg pairs: Pair<String, Any?>): JsonObject {
        val objectValue = JsonObject()
        for ((key, value) in pairs) {
            when (value) {
                null -> objectValue.add(key, JsonNull.INSTANCE)
                is JsonElement -> objectValue.add(key, value)
                is String -> objectValue.addProperty(key, value)
                is Number -> objectValue.addProperty(key, value)
                is Boolean -> objectValue.addProperty(key, value)
                is Char -> objectValue.addProperty(key, value.toString())
                else -> objectValue.add(key, gson.toJsonTree(value))
            }
        }
        return objectValue
    }

    fun toJson(value: Any?): String = gson.toJson(value)

    fun prettyJson(value: Any?): String {
        val json = if (value is JsonElement) value else gson.toJsonTree(value)
        return try {
            gson.newBuilder().setPrettyPrinting().create().toJson(json)
        } catch (e: Exception) {
            json.toString()
        }
    }
}
