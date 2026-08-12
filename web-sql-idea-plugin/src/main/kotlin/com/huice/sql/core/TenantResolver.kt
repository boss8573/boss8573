package com.huice.sql.core

import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.huice.sql.core.JsonUtils.asJsonArray
import com.huice.sql.core.JsonUtils.asJsonObject
import com.huice.sql.core.JsonUtils.parseDeep
import com.huice.sql.core.JsonUtils.primitiveText

data class TenantOption(val value: String, val label: String)
data class TenantResolution(
    val tenantId: String,
    val label: String,
    val matches: List<TenantOption>,
    val input: String = "",
    val source: String = "",
    val dataSource: String = "",
    val database: String = ""
)
data class TenantSourceInfo(val dataSourceCandidate: String, val databaseCandidate: String, val raw: JsonElement?)

object TenantResolver {
    fun unwrapData(body: JsonElement?): JsonElement? {
        val objectValue = asJsonObject(body)
        return if (objectValue != null && objectValue.has("data")) objectValue.get("data") else body
    }

    fun firstValue(objectValue: JsonObject, keys: List<String>): String {
        for (key in keys) {
            if (objectValue.has(key)) {
                val value = primitiveText(objectValue.get(key))
                if (value.isNotEmpty()) return value
            }
        }
        return ""
    }

    fun normalizeTenantOptions(body: JsonElement?): List<TenantOption> {
        val data = parseDeep(unwrapData(body))
        val options = mutableListOf<TenantOption>()
        val array = asJsonArray(data)
        if (array != null) {
            for (item in array) {
                val parsed = parseDeep(item)
                if (parsed != null && parsed.isJsonPrimitive) {
                    val value = primitiveText(parsed)
                    if (value.isNotEmpty()) options.add(TenantOption(value, value))
                    continue
                }
                val objectValue = asJsonObject(parsed) ?: continue
                val value = firstValue(objectValue, listOf("value", "id", "tenantId", "tenant_id"))
                if (value.isEmpty()) continue
                val name = firstValue(objectValue, listOf("name", "tenantName", "tenant_name"))
                val sidNo = firstValue(objectValue, listOf("sidNo", "sidno", "sid"))
                val label = firstValue(objectValue, listOf("label", "displayName", "display_name"))
                    .ifEmpty { listOf(value, sidNo, name).filter { it.isNotEmpty() }.joinToString("-") }
                    .ifEmpty { value }
                options.add(TenantOption(value, label))
            }
            return options
        }
        val objectValue = asJsonObject(data)
        if (objectValue != null) {
            for ((key, item) in objectValue.entrySet()) {
                val parsed = parseDeep(item)
                if (parsed != null && parsed.isJsonObject) {
                    val entry = parsed.asJsonObject
                    val value = firstValue(entry, listOf("value", "id", "tenantId", "tenant_id")).ifEmpty { key }
                    val label = firstValue(entry, listOf("label", "displayName", "display_name", "name")).ifEmpty { key }
                    if (value.isNotEmpty()) options.add(TenantOption(value, label))
                } else {
                    val value = primitiveText(parsed).ifEmpty { key }
                    if (value.isNotEmpty()) options.add(TenantOption(value, key.ifEmpty { value }))
                }
            }
        }
        return options
    }

    fun directTenantId(input: String): String {
        val text = input.trim()
        if (text.isEmpty()) return ""
        Regex("^(\\d+)$").find(text)?.let { return it.groupValues[1] }
        return Regex("^(\\d+)(?:\\s*-|\\s+)").find(text)?.groupValues?.get(1) ?: ""
    }

    fun normalizeLookupText(value: String): String =
        value.trim().lowercase().replace(Regex("""[\s_\-:/\\()\[\]{}]+"""), "")

    fun resolveTenantInput(input: String, options: List<TenantOption>): TenantResolution {
        val text = input.trim()
        if (text.isEmpty()) return TenantResolution("", "", emptyList())
        val directId = directTenantId(text)
        val normalizedInput = normalizeLookupText(text)
        val exact = options.firstOrNull {
            normalizeLookupText(it.value) == normalizedInput || normalizeLookupText(it.label) == normalizedInput
        }
        val idMatch = if (directId.isNotEmpty()) options.firstOrNull { it.value == directId } else null
        val contains = options.filter {
            val value = normalizeLookupText(it.value)
            val label = normalizeLookupText(it.label)
            value == normalizedInput || label.contains(normalizedInput) || normalizedInput.contains(label)
        }
        val selected = exact ?: idMatch ?: contains.firstOrNull()
        return TenantResolution(
            tenantId = selected?.value ?: directId,
            label = selected?.label ?: text,
            matches = contains
        )
    }

    fun normalizeTenantSource(body: JsonElement?): TenantSourceInfo {
        var data = parseDeep(unwrapData(body))
        val array = asJsonArray(data)
        if (array != null && array.size() > 0) data = array.get(0)
        val objectValue = asJsonObject(data)
        if (objectValue != null) {
            return TenantSourceInfo(
                dataSourceCandidate = firstValue(objectValue, listOf(
                    "dataSource", "data_source", "source", "sourceName", "source_name", "sourceId", "source_id",
                    "cluster", "clusterName", "cluster_name", "clusterId", "cluster_id", "type", "name"
                )),
                databaseCandidate = firstValue(objectValue, listOf(
                    "database", "db", "databaseName", "database_name", "dbName", "db_name"
                )),
                raw = objectValue
            )
        }
        val candidate = if (data == null || data.isJsonNull) "" else primitiveText(data)
        return TenantSourceInfo(candidate, "", data)
    }

    fun sourceSearchValues(candidate: String): List<String> {
        val text = candidate.trim()
        if (text.isEmpty()) return emptyList()
        val values = mutableListOf(text, text.replace(Regex("\\s+read(?:only)?$", RegexOption.IGNORE_CASE), ""), text.replace(Regex("\\s+cluster$", RegexOption.IGNORE_CASE), ""))
        Regex("(?:doris|cluster)?\\s*(\\d+)", RegexOption.IGNORE_CASE).find(text)?.let { match ->
            values.add("doris${match.groupValues[1]}")
            values.add("doris${match.groupValues[1]}_read")
            values.add("doris ${match.groupValues[1]}")
        }
        return values.map { it.trim() }.filter { it.isNotEmpty() }.distinct()
    }

    fun resolveDataSourceCandidate(candidate: String, sourceOptions: List<DataSourceOption>): String {
        val options = sourceOptions.map {
            DataSourceOption(it.value.trim(), it.label.trim().ifEmpty { it.value.trim() })
        }.filter { it.value.isNotEmpty() }
        val candidates = sourceSearchValues(candidate)
        val normalizedCandidates = candidates.map(::normalizeLookupText).toSet()
        val exact = options.firstOrNull {
            normalizeLookupText(it.value) in normalizedCandidates || normalizeLookupText(it.label) in normalizedCandidates
        }
        if (exact != null) return exact.value

        val candidateText = candidate.lowercase()
        Regex("(?:doris|cluster)?\\s*(\\d+)").find(candidateText)?.let { match ->
            val number = match.groupValues[1]
            val numbered = options.firstOrNull {
                Regex("doris\\s*${number}(?:_|\\s|$)", RegexOption.IGNORE_CASE).containsMatchIn(it.value) ||
                    Regex("doris\\s*${number}", RegexOption.IGNORE_CASE).containsMatchIn(it.label)
            }
            if (numbered != null) return numbered.value
        }
        if (candidateText.contains("mysql")) {
            options.firstOrNull { Regex("mysql", RegexOption.IGNORE_CASE).containsMatchIn(it.value) || Regex("mysql", RegexOption.IGNORE_CASE).containsMatchIn(it.label) }?.let { return it.value }
        }
        if (candidateText.contains("doris")) {
            options.firstOrNull { Regex("doris", RegexOption.IGNORE_CASE).containsMatchIn(it.value) || Regex("doris", RegexOption.IGNORE_CASE).containsMatchIn(it.label) }?.let { return it.value }
        }
        return ""
    }
}
