package com.huice.sql.core

import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class MetadataTest {
    private fun json(text: String) = JsonParser.parseString(text)

    @Test
    fun `normalizes string arrays with dedupe`() {
        assertEquals(listOf("a", "b"), Metadata.normalizeStringArray(json("""["a", "a", "b"]""")))
        assertEquals(listOf("a"), Metadata.normalizeStringArray(json(""""a"""")))
        assertEquals(emptyList<String>(), Metadata.normalizeStringArray(json("""null""")))
        assertEquals(listOf("a", "b"), Metadata.normalizeStringArray(listOf("a", "a", "b")))
    }

    @Test
    fun `normalizes data source options from multiple shapes`() {
        val fromStrings = Metadata.normalizeDataSourceOptions(json("""["doris7_read", "mysql_hjy"]"""))
        assertEquals(listOf("doris7_read", "mysql_hjy"), fromStrings.map { it.value })

        val fromObjects = Metadata.normalizeDataSourceOptions(
            json("""[{"value": "doris7_read", "label": "Doris 7"}, {"dataSource": "mysql_hjy", "displayName": "MySQL"}]""")
        )
        assertEquals(listOf("doris7_read", "mysql_hjy"), fromObjects.map { it.value })
        assertEquals(listOf("Doris 7", "MySQL"), fromObjects.map { it.label })

        val fromMap = Metadata.normalizeDataSourceOptions(
            json("""{"d1": {"value": "doris7_read", "label": "Doris 7"}, "d2": "mysql_hjy"}""")
        )
        assertEquals(setOf("doris7_read", "mysql_hjy"), fromMap.map { it.value }.toSet())
    }

    @Test
    fun `deduplicates data source options`() {
        val options = Metadata.normalizeDataSourceOptions(json("""["doris7_read", "doris7_read"]"""))
        assertEquals(listOf("doris7_read"), options.map { it.value })
    }

    @Test
    fun `normalizes database responses`() {
        assertEquals(listOf("hjy_dw", "hjy"), Metadata.normalizeDatabaseResponse(json("""["hjy_dw", "hjy"]""")))
        assertEquals(
            listOf("hjy_dw", "hjy"),
            Metadata.normalizeDatabaseResponse(json("""{"data": ["hjy_dw", "hjy"]}"""))
        )
        val fromMap = Metadata.normalizeDatabaseResponse(
            json("""{"hjy_dw": {"name": "hjy_dw"}, "hjy": "hjy"}""")
        )
        assertTrue(fromMap.containsAll(listOf("hjy_dw", "hjy")))
    }

    @Test
    fun `provides fallback databases by source type`() {
        assertEquals(listOf("hjy"), Metadata.fallbackDatabasesForDataSource("mysql_hjy"))
        assertEquals(listOf("hjy_dw", "hjy"), Metadata.fallbackDatabasesForDataSource("doris7_read"))
        assertEquals(listOf("hjy"), Metadata.fallbackDatabasesForDataSource("clickhouse"))
    }

    @Test
    fun `detects source types`() {
        assertTrue(Metadata.isMysqlDataSource("mysql_hjy"))
        assertTrue(Metadata.isDorisDataSource("doris7_read"))
    }
}
