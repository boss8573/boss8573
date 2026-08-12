package com.huice.sql.core

import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class TenantResolverTest {
    private fun json(text: String) = JsonParser.parseString(text)

    @Test
    fun `normalizes tenant options from object arrays`() {
        val options = TenantResolver.normalizeTenantOptions(
            json("""[{"tenantId": "1", "tenantName": "Alpha", "sidNo": "S1"}, {"id": "2", "name": "Beta"}]""")
        )
        assertEquals(listOf("1", "2"), options.map { it.value })
        assertEquals("1-S1-Alpha", options[0].label)
        assertEquals("2-Beta", options[1].label)
    }

    @Test
    fun `normalizes tenant options from primitives and maps`() {
        assertEquals(
            listOf("1", "2"),
            TenantResolver.normalizeTenantOptions(json("""["1", "2"]""")).map { it.value }
        )
        val fromMap = TenantResolver.normalizeTenantOptions(
            json("""{"1": {"tenantName": "Alpha"}, "2": "Beta"}""")
        )
        assertEquals(setOf("1", "Beta"), fromMap.map { it.value }.toSet())
        assertEquals(setOf("1", "2"), fromMap.map { it.label }.toSet())
    }

    @Test
    fun `extracts direct tenant id`() {
        assertEquals("123", TenantResolver.directTenantId("123"))
        assertEquals("123", TenantResolver.directTenantId("123 - Alpha"))
        assertEquals("", TenantResolver.directTenantId("Alpha"))
    }

    @Test
    fun `resolves tenant by id name or substring`() {
        val options = listOf(TenantOption("123", "Alpha"), TenantOption("456", "Beta"))
        assertEquals("123", TenantResolver.resolveTenantInput("123", options).tenantId)
        assertEquals("456", TenantResolver.resolveTenantInput("Beta", options).tenantId)
        assertEquals("123", TenantResolver.resolveTenantInput("pha", options).tenantId)
        assertEquals("123", TenantResolver.resolveTenantInput("123-Alpha", options).tenantId)
        assertEquals("", TenantResolver.resolveTenantInput("", options).tenantId)
    }

    @Test
    fun `normalizes tenant source info`() {
        val objectInfo = TenantResolver.normalizeTenantSource(
            json("""{"dataSource": "doris7_read", "database": "hjy_dw"}""")
        )
        assertEquals("doris7_read", objectInfo.dataSourceCandidate)
        assertEquals("hjy_dw", objectInfo.databaseCandidate)

        val arrayInfo = TenantResolver.normalizeTenantSource(
            json("""[{"data_source": "doris7", "db": "hjy"}]""")
        )
        assertEquals("doris7", arrayInfo.dataSourceCandidate)
        assertEquals("hjy", arrayInfo.databaseCandidate)

        assertEquals("doris7_read", TenantResolver.normalizeTenantSource(json(""""doris7_read"""")).dataSourceCandidate)
    }

    @Test
    fun `resolves data source candidate`() {
        val options = listOf(
            DataSourceOption("doris7_read", "Doris 7 read"),
            DataSourceOption("mysql_hjy", "MySQL Hjy")
        )
        assertEquals("doris7_read", TenantResolver.resolveDataSourceCandidate("doris7", options))
        assertEquals("doris7_read", TenantResolver.resolveDataSourceCandidate("doris 7 cluster", options))
        assertEquals("mysql_hjy", TenantResolver.resolveDataSourceCandidate("mysql", options))
        assertEquals("", TenantResolver.resolveDataSourceCandidate("clickhouse", options))
    }

    @Test
    fun `builds source search values`() {
        val values = TenantResolver.sourceSearchValues("doris7 cluster")
        assertTrue(values.contains("doris7"))
        assertTrue(values.contains("doris7_read"))
        assertTrue(values.contains("doris 7"))
    }

    @Test
    fun `tenant resolution carries connection detail fields`() {
        val resolution = TenantResolution(
            tenantId = "123",
            label = "Alpha",
            matches = emptyList(),
            input = "Alpha",
            source = "doris7 cluster",
            dataSource = "doris7_read",
            database = "hjy_dw"
        )
        assertEquals("Alpha", resolution.input)
        assertEquals("doris7 cluster", resolution.source)
        assertEquals("doris7_read", resolution.dataSource)
        assertEquals("hjy_dw", resolution.database)
    }
}
