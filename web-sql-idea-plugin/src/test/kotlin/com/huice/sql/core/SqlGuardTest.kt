package com.huice.sql.core

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class SqlGuardTest {
    @Test
    fun `accepts read only statements`() {
        assertEquals("SELECT 1", SqlGuard.validateReadOnlySql("SELECT 1"))
        assertEquals("select * from t", SqlGuard.validateReadOnlySql("select * from t;"))
        assertEquals("WITH cte AS (SELECT 1) SELECT * FROM cte", SqlGuard.validateReadOnlySql("WITH cte AS (SELECT 1) SELECT * FROM cte"))
        assertEquals("DESC users", SqlGuard.validateReadOnlySql("DESC users"))
        assertEquals("describe users", SqlGuard.validateReadOnlySql("describe users"))
        assertEquals("SHOW CREATE TABLE users", SqlGuard.validateReadOnlySql("SHOW CREATE TABLE users"))
    }

    @Test
    fun `rejects write statements`() {
        for (sql in listOf(
            "INSERT INTO t VALUES (1)",
            "UPDATE t SET a = 1",
            "DELETE FROM t",
            "MERGE INTO t USING s ON t.id = s.id WHEN MATCHED THEN UPDATE SET a = s.a",
            "TRUNCATE TABLE t",
            "CREATE TABLE t (id INT)",
            "ALTER TABLE t ADD COLUMN a INT",
            "DROP TABLE t",
            "GRANT SELECT ON t TO u",
            "REVOKE SELECT ON t FROM u",
            "CALL proc()",
            "SET a = 1",
            "USE db",
            "EXPLAIN SELECT 1",
            "VALUES (1)"
        )) {
            assertThrows(SqlValidationError::class.java) { SqlGuard.validateReadOnlySql(sql) }
        }
    }

    @Test
    fun `rejects multiple statements and mid statement semicolons`() {
        assertThrows(SqlValidationError::class.java) { SqlGuard.validateReadOnlySql("SELECT 1; SELECT 2") }
        assertThrows(SqlValidationError::class.java) { SqlGuard.validateReadOnlySql("SELECT 1; DROP TABLE t;") }
        assertEquals("SELECT 1", SqlGuard.validateReadOnlySql("SELECT 1;"))
        assertEquals("SELECT 1", SqlGuard.validateReadOnlySql("SELECT 1 /* ; */;"))
    }

    @Test
    fun `ignores comments and quoted separators`() {
        assertEquals("SELECT" + " ".repeat(15) + "1", SqlGuard.validateReadOnlySql("SELECT /* comment */ 1"))
        assertEquals("SELECT 1", SqlGuard.validateReadOnlySql("SELECT 1 -- trailing comment"))
        assertEquals("SELECT ';'", SqlGuard.validateReadOnlySql("SELECT ';'"))
        assertEquals("SELECT '--'", SqlGuard.validateReadOnlySql("SELECT '--'"))
        assertEquals("SELECT `a;b`", SqlGuard.validateReadOnlySql("SELECT `a;b`"))
    }

    @Test
    fun `rejects unterminated comments and strings`() {
        assertThrows(SqlValidationError::class.java) { SqlGuard.validateReadOnlySql("SELECT 1 /*") }
        assertThrows(SqlValidationError::class.java) { SqlGuard.validateReadOnlySql("SELECT '1") }
        assertThrows(SqlValidationError::class.java) { SqlGuard.validateReadOnlySql("SELECT \"1") }
    }

    @Test
    fun `restricts show statements`() {
        assertThrows(SqlValidationError::class.java) { SqlGuard.validateReadOnlySql("SHOW TABLES") }
        assertThrows(SqlValidationError::class.java) { SqlGuard.validateReadOnlySql("SHOW DATABASES") }
        assertThrows(SqlValidationError::class.java) { SqlGuard.validateReadOnlySql("SHOW CREATE TABLE") }
    }

    @Test
    fun `rejects unsafe with queries`() {
        assertThrows(SqlValidationError::class.java) {
            SqlGuard.validateReadOnlySql("WITH cte AS (DELETE FROM t RETURNING *) SELECT * FROM cte")
        }
        assertThrows(SqlValidationError::class.java) {
            SqlGuard.validateReadOnlySql("WITH cte AS (SELECT 1) DELETE FROM t")
        }
        assertThrows(SqlValidationError::class.java) {
            SqlGuard.validateReadOnlySql("WITH cte AS (SELECT 1)")
        }
    }

    @Test
    fun `rejects empty and unbalanced sql`() {
        assertThrows(SqlValidationError::class.java) { SqlGuard.validateReadOnlySql("") }
        assertThrows(SqlValidationError::class.java) { SqlGuard.validateReadOnlySql("   ") }
        assertThrows(SqlValidationError::class.java) { SqlGuard.validateReadOnlySql("SELECT (1") }
        assertThrows(SqlValidationError::class.java) { SqlGuard.validateReadOnlySql("SELECT 1)") }
    }

    @Test
    fun `builds query and payload`() {
        assertEquals("SELECT 1;", SqlGuard.buildQuery("SELECT 1"))
        val payload = SqlGuard.buildQueryPayload("SELECT 1", dataSource = "doris7_read", database = "hjy_dw", runTimeOut = 120)
        assertEquals("doris7_read", JsonUtils.primitiveText(payload.get("dataSource")))
        assertEquals("hjy_dw", JsonUtils.primitiveText(payload.get("database")))
        assertEquals("SELECT 1;", JsonUtils.primitiveText(payload.get("sql")))
        assertEquals("120", JsonUtils.primitiveText(payload.get("runTimeOut")))
        assertEquals(false, JsonUtils.booleanOr(payload.get("sqlCheck"), true))
    }
}
