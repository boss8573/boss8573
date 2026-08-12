package com.huice.sql.core

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.huice.sql.core.JsonUtils.asJsonArray
import com.huice.sql.core.JsonUtils.asJsonObject
import com.huice.sql.core.JsonUtils.parseDeep
import com.huice.sql.core.JsonUtils.primitiveText

data class DataSourceOption(val value: String, val label: String)

object Metadata {
    val defaultFallbackDataSources = listOf(
        "doris_read",
        "doris2_read",
        "doris3_read",
        "doris4_read",
        "doris5_read",
        "doris6_read",
        "doris7_read",
        "doris8_read"
    )

    fun normalizeStringArray(value: JsonElement?): List<String> {
        val result = mutableListOf<String>()
        val seen = mutableSetOf<String>()
        val items = when {
            value == null || value.isJsonNull -> emptyList()
            value.isJsonArray -> value.asJsonArray.toList()
            else -> listOf(value)
        }
        for (item in items) {
            val text = primitiveText(item)
            if (text.isNotEmpty() && seen.add(text)) result.add(text)
        }
        return result
    }

    fun normalizeStringArray(values: List<String>): List<String> = normalizeStringArray(JsonUtils.gson.toJsonTree(values))

    fun firstNonEmpty(objectValue: JsonObject, keys: List<String>): String {
        for (key in keys) {
            if (objectValue.has(key)) {
                val value = primitiveText(objectValue.get(key))
                if (value.isNotEmpty()) return value
            }
        }
        return ""
    }

    fun payloadData(body: JsonElement?): JsonElement? {
        val objectValue = asJsonObject(body)
        return if (objectValue != null && objectValue.has("data")) objectValue.get("data") else body
    }

    private fun normalizeDataSourceItem(item: JsonElement?, fallbackLabel: String = ""): DataSourceOption? {
        val parsed = parseDeep(item)
        if (parsed != null && parsed.isJsonPrimitive) {
            val value = primitiveText(parsed)
            return if (value.isNotEmpty()) DataSourceOption(value, fallbackLabel.ifEmpty { value }) else null
        }
        val objectValue = asJsonObject(parsed) ?: return null
        val value = firstNonEmpty(objectValue, listOf("value", "dataSource", "data_source", "source", "id", "name", "label"))
        if (value.isEmpty()) return null
        val label = firstNonEmpty(objectValue, listOf("label", "displayName", "display_name", "name", "dataSource", "source", "value"))
            .ifEmpty { fallbackLabel }.ifEmpty { value }
        return DataSourceOption(value, label)
    }

    fun normalizeDataSourceOptions(body: JsonElement?): List<DataSourceOption> {
        val data = parseDeep(payloadData(body))
        val options = mutableListOf<DataSourceOption>()
        val seen = mutableSetOf<String>()
        fun add(option: DataSourceOption?) {
            if (option == null || option.value.isEmpty() || !seen.add(option.value)) return
            options.add(option)
        }
        val array = asJsonArray(data)
        if (array != null) {
            for (item in array) add(normalizeDataSourceItem(item))
            return options
        }
        val objectValue = asJsonObject(data)
        if (objectValue != null) {
            for ((key, item) in objectValue.entrySet()) {
                add(normalizeDataSourceItem(item, key))
            }
            return options
        }
        add(normalizeDataSourceItem(data))
        return options
    }

    fun normalizeDataSourceResponse(body: JsonElement?): List<String> =
        normalizeDataSourceOptions(body).map { it.value }

    private fun extractOptionValue(item: JsonElement?): String {
        val parsed = parseDeep(item)
        if (parsed != null && parsed.isJsonPrimitive) return primitiveText(parsed)
        val objectValue = asJsonObject(parsed) ?: return ""
        return firstNonEmpty(objectValue, listOf("value", "dataSource", "database", "name", "label", "id"))
    }

    fun normalizeDatabaseResponse(body: JsonElement?): List<String> {
        val data = parseDeep(payloadData(body))
        val array = asJsonArray(data)
        if (array != null) {
            val jsonArray = JsonArray()
            array.forEach { jsonArray.add(JsonUtils.gson.toJsonTree(extractOptionValue(it))) }
            return normalizeStringArray(jsonArray)
        }
        val objectValue = asJsonObject(data)
        if (objectValue != null) {
            val jsonArray = JsonArray()
            objectValue.entrySet().forEach { jsonArray.add(JsonUtils.gson.toJsonTree(extractOptionValue(it.value))) }
            return normalizeStringArray(jsonArray)
        }
        return normalizeStringArray(data)
    }

    fun isMysqlDataSource(dataSource: String): Boolean = dataSource.lowercase().contains("mysql")

    fun isDorisDataSource(dataSource: String): Boolean = dataSource.lowercase().contains("doris")

    fun fallbackDatabasesForDataSource(dataSource: String): List<String> {
        return when {
            isMysqlDataSource(dataSource) -> listOf("hjy")
            isDorisDataSource(dataSource) || dataSource in defaultFallbackDataSources -> listOf("hjy_dw", "hjy")
            else -> listOf("hjy")
        }
    }
}
