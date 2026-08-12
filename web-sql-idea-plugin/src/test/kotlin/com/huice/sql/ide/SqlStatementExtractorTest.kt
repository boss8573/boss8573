package com.huice.sql.ide

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class SqlStatementExtractorTest {
    @Test
    fun `splits multiple statements by semicolon`() {
        val sql = "SELECT 1;\nSELECT 2;"
        val ranges = SqlStatementExtractor.splitStatements(sql)
        assertEquals(2, ranges.size)
        assertEquals("SELECT 1;", sql.substring(ranges[0].start, ranges[0].end))
        assertEquals("SELECT 2;", sql.substring(ranges[1].start, ranges[1].end))
    }

    @Test
    fun `ignores semicolons inside comments and string literals`() {
        val sql = """
            -- comment ; not a statement
            SELECT ';' FROM `t;` ;
        """.trimIndent()
        val ranges = SqlStatementExtractor.splitStatements(sql)
        assertEquals(1, ranges.size)
        assertTrue(sql.substring(ranges[0].start, ranges[0].end).startsWith("SELECT"))
    }

    @Test
    fun `returns statement under caret without selection`() {
        val sql = "SELECT 1;\n-- note\nSELECT 2;"
        assertEquals("SELECT 1;", SqlStatementExtractor.statementAtOffset(sql, 1))
        assertEquals("SELECT 2;", SqlStatementExtractor.statementAtOffset(sql, 22))
    }

    @Test
    fun `returns blank when there is no statement`() {
        assertTrue(SqlStatementExtractor.splitStatements("  \n-- only comment").isEmpty())
        assertEquals("", SqlStatementExtractor.statementAtOffset("  \n-- only comment", 0))
    }
}
