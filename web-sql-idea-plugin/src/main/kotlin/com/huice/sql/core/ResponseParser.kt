package com.huice.sql.core

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonPrimitive
import com.huice.sql.core.JsonUtils.asJsonArray
import com.huice.sql.core.JsonUtils.asJsonObject
import com.huice.sql.core.JsonUtils.parseDeep
import com.huice.sql.core.JsonUtils.primitiveText

class QueryResponseError(message: String, val raw: JsonElement?) : Exception(message)

data class NormalizedTable(val columns: List<String>, val rows: List<List<Any?>>, val value: JsonElement?)
data class QueryResult(val columns: List<String>, val rows: List<List<Any?>>, val rowCount: Int, val value: JsonElement?, val raw: JsonElement?)

object ResponseParser {
    private fun JsonArray.elementOrNull(index: Int): JsonElement? =
        if (index >= 0 && index < size()) get(index) else null

    private val columnKeys = listOf(
        "columns", "column", "cols", "headers", "header", "heads", "fields", "field", "fieldList",
        "columnNames", "columnNameList", "tableHeaders", "tableHeader", "columnList", "columnMeta",
        "columnMetas", "schema", "meta", "metadata", "titles", "titleList"
    )
    private val rowKeys = listOf(
        "rows", "row", "records", "record", "items", "item", "list", "content", "values", "valueList",
        "data", "result", "results", "rowList", "dataList", "resultList", "tableData", "tableRows",
        "datas", "recordsList"
    )
    private val envelopeKeys = listOf(
        "data", "result", "results", "payload", "body", "content", "list", "items", "records", "recordList",
        "page", "table", "dataset", "sqlResult", "queryResult", "executeResult", "dataResult", "rows",
        "rowList", "dataList", "resultList", "tableData"
    )
    private val columnNameKeys = listOf("title", "label", "displayName", "caption", "name", "field", "key", "columnName", "dataIndex", "prop", "value", "id")
    private val columnAccessorKeys = listOf("field", "key", "name", "columnName", "dataIndex", "prop", "id", "value", "title", "label", "displayName", "caption")
    private val rowArrayKeys = listOf("values", "cells", "cellList", "row", "data", "valueList", "columns")
    private val cellValueKeys = listOf("value", "v", "text", "label", "displayValue", "formattedValue", "data")

    private fun getMessage(value: JsonElement?): String {
        val objectValue = asJsonObject(value) ?: return ""
        return primitiveText(
            listOf("message", "msg", "error", "errMsg", "errorMessage")
                .firstNotNullOfOrNull { if (objectValue.has(it)) objectValue.get(it) else null }
        )
    }

    private fun isFailureEnvelope(value: JsonElement?): Boolean {
        val objectValue = asJsonObject(value) ?: return false
        val code = primitiveText(
            listOf("code", "status")
                .firstNotNullOfOrNull { if (objectValue.has(it)) objectValue.get(it) else null }
        ).uppercase()
        return explicitlyFalse(objectValue, "success") ||
            explicitlyFalse(objectValue, "succeed") ||
            explicitlyFalse(objectValue, "ok") ||
            code in setOf("FAILURE", "ERROR", "FAILED", "INTERNAL_SERVER_ERROR", "FAIL")
    }

    private fun explicitlyFalse(objectValue: JsonObject, key: String): Boolean {
        if (!objectValue.has(key)) return false
        val value = objectValue.get(key)
        if (value == null || value.isJsonNull) return false
        return JsonUtils.booleanOr(value, false) == false
    }

    private fun firstOwnValue(objectValue: JsonObject, keys: List<String>): JsonElement? {
        for (key in keys) {
            if (objectValue.has(key)) {
                val value = objectValue.get(key)
                if (!value.isJsonNull) return parseDeep(value)
            }
        }
        return null
    }

    private fun unique(values: List<JsonElement?>): List<String> {
        val output = mutableListOf<String>()
        for (value in values) {
            val text = primitiveText(value)
            if (text.isNotEmpty() && text !in output) output.add(text)
        }
        return output
    }

    private data class ColumnDescriptor(val name: String, val accessor: String, val aliases: List<String>)

    private fun descriptorFromColumn(column: JsonElement?, index: Int, fallbackKey: String? = null): ColumnDescriptor {
        val value = parseDeep(column)
        val objectValue = asJsonObject(value)
        if (objectValue != null) {
            val aliasesRaw = mutableListOf<JsonElement?>()
            for (key in columnAccessorKeys) {
                if (objectValue.has(key)) aliasesRaw.add(objectValue.get(key))
            }
            if (fallbackKey != null) aliasesRaw.add(JsonUtils.gson.toJsonTree(fallbackKey))
            val aliases = unique(aliasesRaw)
            val display = primitiveText(firstOwnValue(objectValue, columnNameKeys)).ifEmpty {
                aliases.firstOrNull() ?: "column_${index + 1}"
            }
            val accessor = aliases.firstOrNull() ?: display
            return ColumnDescriptor(display, accessor, unique(listOf(JsonUtils.gson.toJsonTree(display)) + aliasesRaw))
        }
        val text = primitiveText(value).ifEmpty { primitiveText(fallbackKey?.let { JsonUtils.gson.toJsonTree(it) }) }.ifEmpty { "column_${index + 1}" }
        return ColumnDescriptor(text, text, listOf(text))
    }

    private fun columnSourceToArray(columns: JsonElement?): List<JsonElement> {
        val value = parseDeep(columns)
        val array = asJsonArray(value)
        if (array != null) return array.toList()
        val objectValue = asJsonObject(value)
        if (objectValue != null) {
            return objectValue.entrySet().map { (key, entry) ->
                val parsed = parseDeep(entry)
                if (parsed != null && parsed.isJsonObject) {
                    val copy = parsed.deepCopy().asJsonObject
                    if (!copy.has("key")) copy.addProperty("key", key)
                    copy
                } else {
                    val objectItem = JsonObject()
                    objectItem.addProperty("key", key)
                    objectItem.add("title", entry)
                    objectItem
                }
            }
        }
        return emptyList()
    }

    fun normalizeColumns(columns: JsonElement?, width: Int = 0): List<String> {
        val source = columnSourceToArray(columns)
        val count = maxOf(source.size, width)
        return (0 until count).map { index -> descriptorFromColumn(source.getOrNull(index), index).name }
    }

    private fun nativeValue(primitive: JsonPrimitive): Any {
        return when {
            primitive.isBoolean -> primitive.asBoolean
            primitive.isNumber -> {
                val raw = primitive.asString
                if (raw.matches(Regex("-?\\d+"))) {
                    raw.toLongOrNull()?.let { if (it in Int.MIN_VALUE..Int.MAX_VALUE) it.toInt() else it } ?: primitive.asNumber
                } else {
                    primitive.asNumber
                }
            }
            primitive.isString -> primitive.asString
            else -> primitive
        }
    }

    private fun unwrapCell(value: JsonElement?): Any? {
        val parsed = parseDeep(value)
        if (parsed == null || parsed.isJsonNull) return null
        if (parsed.isJsonPrimitive) return nativeValue(parsed.asJsonPrimitive)
        if (parsed.isJsonObject) {
            val objectValue = parsed.asJsonObject
            for (key in cellValueKeys) {
                if (objectValue.has(key)) {
                    val cellValue = parseDeep(objectValue.get(key))
                    return if (cellValue != null && cellValue.isJsonPrimitive) nativeValue(cellValue.asJsonPrimitive) else cellValue
                }
            }
        }
        return parsed
    }

    private fun valueAtPath(objectValue: JsonObject, path: String): JsonElement? {
        if (path.isBlank() || !path.contains(".")) return null
        var current: JsonElement? = objectValue
        for (part in path.split(".")) {
            val objectPart = asJsonObject(current) ?: return null
            if (!objectPart.has(part)) return null
            current = objectPart.get(part)
        }
        return current
    }

    private fun rowArrayPayload(row: JsonElement?): JsonArray? {
        val objectValue = asJsonObject(parseDeep(row)) ?: return null
        for (key in rowArrayKeys) {
            if (objectValue.has(key)) {
                val value = parseDeep(objectValue.get(key))
                val array = asJsonArray(value)
                if (array != null) return array
            }
        }
        return null
    }

    private fun objectValueForColumn(objectValue: JsonObject, descriptor: ColumnDescriptor, index: Int): Any? {
        for (alias in descriptor.aliases) {
            if (objectValue.has(alias)) return unwrapCell(objectValue.get(alias))
        }
        for (alias in descriptor.aliases) {
            val nested = valueAtPath(objectValue, alias)
            if (nested != null) return unwrapCell(nested)
        }
        val arrayPayload = rowArrayPayload(objectValue)
        if (arrayPayload != null) return unwrapCell(arrayPayload.elementOrNull(index))
        return null
    }

    private fun unionObjectKeys(objects: List<JsonElement?>): List<String> {
        val keys = mutableListOf<String>()
        for (objectValue in objects) {
            val parsed = parseDeep(objectValue)
            val objectPart = asJsonObject(parsed) ?: continue
            for (key in objectPart.keySet()) {
                if (key !in keys) keys.add(key)
            }
        }
        return keys
    }

    private fun rowsFromObjects(objects: List<JsonElement?>, columns: JsonElement?): NormalizedTable {
        val parsedObjects = objects.map(::parseDeep)
        val keys = unionObjectKeys(parsedObjects)
        val sourceColumns = columnSourceToArray(columns)
        val descriptors = if (sourceColumns.isNotEmpty()) {
            sourceColumns.mapIndexed { index, column -> descriptorFromColumn(column, index) }
        } else {
            keys.mapIndexed { index, key -> descriptorFromColumn(JsonUtils.gson.toJsonTree(key), index) }
        }
        return NormalizedTable(
            columns = descriptors.map { it.name },
            rows = parsedObjects.map { objectValue ->
                val objectPart = asJsonObject(objectValue)
                if (objectPart != null) descriptors.mapIndexed { index, descriptor -> objectValueForColumn(objectPart, descriptor, index) }
                else List(descriptors.size) { null }
            },
            value = null
        )
    }

    private fun rowsFromArrays(arrays: List<JsonArray>, columns: JsonElement?): NormalizedTable {
        val sourceColumns = columnSourceToArray(columns)
        val hasColumnsHint = sourceColumns.isNotEmpty()
        val header: List<JsonElement> = if (hasColumnsHint) sourceColumns else arrays.firstOrNull()?.toList() ?: emptyList()
        val rows: List<JsonArray> = if (hasColumnsHint) arrays else arrays.drop(1)
        val width = maxOf(header.size, rows.maxOfOrNull { it.size() } ?: 0)
        return NormalizedTable(
            columns = (0 until width).map { index -> descriptorFromColumn(header.getOrNull(index), index).name },
            rows = rows.map { row -> (0 until width).map { index -> unwrapCell(row.elementOrNull(index)) } },
            value = null
        )
    }

    private fun isUsefulTable(normalized: NormalizedTable): Boolean =
        normalized.columns.isNotEmpty() || normalized.rows.isNotEmpty()

    fun normalizeTabularData(data: JsonElement?, columnsHint: JsonElement?): NormalizedTable {
        val parsed = parseDeep(data)
        val parsedColumnsHint = parseDeep(columnsHint)
        if (parsed == null || parsed.isJsonNull) return NormalizedTable(emptyList(), emptyList(), parsed)
        val array = asJsonArray(parsed)
        if (array != null) {
            if (array.size() == 0) return NormalizedTable(normalizeColumns(parsedColumnsHint, 0), emptyList(), parsed)
            val parsedItems = array.toList().map(::parseDeep)
            if (parsedItems.all { asJsonArray(it) != null }) {
                val arrays = parsedItems.mapNotNull(::asJsonArray)
                return rowsFromArrays(arrays, parsedColumnsHint).copy(value = parsed)
            }
            val resultSet = parsedItems.firstOrNull {
                val objectValue = asJsonObject(it)
                objectValue != null && objectValue.has("results") && objectValue.get("results").isJsonArray
            }
            if (resultSet != null) {
                val nested = normalizeTabularData(asJsonObject(resultSet)?.get("results"), parsedColumnsHint)
                return nested.copy(value = parsed)
            }
            if (parsedItems.all { asJsonObject(it) != null }) {
                return rowsFromObjects(parsedItems, parsedColumnsHint).copy(value = parsed)
            }
            return NormalizedTable(
                columns = normalizeColumns(parsedColumnsHint, 1),
                rows = parsedItems.map { listOf(unwrapCell(it)) },
                value = parsed
            )
        }
        val objectValue = asJsonObject(parsed)
        if (objectValue != null) {
            val nestedColumns = firstOwnValue(objectValue, columnKeys)
            val nestedRows = firstOwnValue(objectValue, rowKeys)
            if (nestedRows != null && nestedRows !== objectValue) {
                val normalized = normalizeTabularData(nestedRows, nestedColumns ?: parsedColumnsHint)
                return normalized.copy(value = parsed)
            }
            for (key in envelopeKeys) {
                if (!objectValue.has(key)) continue
                val nestedValue = parseDeep(objectValue.get(key))
                if (nestedValue === objectValue) continue
                val nested = normalizeTabularData(nestedValue, nestedColumns ?: parsedColumnsHint)
                if (isUsefulTable(nested)) return nested.copy(value = parsed)
            }
            val objectKeys = objectValue.keySet().toList()
            val descriptors = if (columnSourceToArray(parsedColumnsHint).isNotEmpty()) {
                columnSourceToArray(parsedColumnsHint).mapIndexed { index, column -> descriptorFromColumn(column, index) }
            } else {
                objectKeys.mapIndexed { index, key -> descriptorFromColumn(JsonUtils.gson.toJsonTree(key), index) }
            }
            return NormalizedTable(
                columns = descriptors.map { it.name },
                rows = listOf(descriptors.mapIndexed { index, descriptor -> objectValueForColumn(objectValue, descriptor, index) }),
                value = parsed
            )
        }
        return NormalizedTable(normalizeColumns(parsedColumnsHint, 1), listOf(listOf(parsed)), parsed)
    }

    fun parseQueryResponse(response: JsonElement?): QueryResult {
        val raw = parseDeep(response)
        if (raw == null || raw.isJsonNull || !raw.isJsonObject && !raw.isJsonArray) {
            throw QueryResponseError("Backend returned an empty or unsupported response.", raw)
        }
        if (isFailureEnvelope(raw)) {
            throw QueryResponseError(getMessage(raw).ifEmpty { "Backend SQL execution failed." }, raw)
        }
        val topColumns = if (raw.isJsonObject) firstOwnValue(raw.asJsonObject, columnKeys) else null
        val topRows = if (raw.isJsonObject) firstOwnValue(raw.asJsonObject, rowKeys) else null
        val normalized = if (topRows != null && topRows !== raw) {
            normalizeTabularData(topRows, topColumns)
        } else {
            normalizeTabularData(raw, topColumns)
        }
        return QueryResult(
            columns = normalized.columns,
            rows = normalized.rows,
            rowCount = normalized.rows.size,
            value = normalized.value,
            raw = raw
        )
    }
}
