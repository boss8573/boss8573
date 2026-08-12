package com.huice.sql.core

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class ConnectionPolicyTest {
    @Test
    fun `keeps requested data source even when backend list changes`() {
        assertEquals("doris8_read", ConnectionPolicy.resolveDataSource("doris8_read", "doris7_read"))
        assertEquals("doris7_read", ConnectionPolicy.resolveDataSource("doris7_read", "doris7_read"))
    }

    @Test
    fun `falls back to default only for blank data source`() {
        assertEquals("doris7_read", ConnectionPolicy.resolveDataSource("", "doris7_read"))
        assertEquals("doris7_read", ConnectionPolicy.resolveDataSource("   ", "doris7_read"))
    }

    @Test
    fun `database must exist in the returned list`() {
        val databases = listOf("hjy_dw", "hjy")
        assertEquals("hjy_dw", ConnectionPolicy.resolveDatabase("hjy_dw", databases, "hjy_dw"))
        assertEquals("hjy_dw", ConnectionPolicy.resolveDatabase("missing", databases, "hjy_dw"))
        assertEquals("hjy_dw", ConnectionPolicy.resolveDatabase("", databases, "hjy_dw"))
    }
}
