package com.huice.sql.core

import com.google.gson.JsonObject
import com.huice.sql.core.JsonUtils.jsonObject

class SqlValidationError(message: String) : Exception(message)

object SqlGuard {
    private val readOnlyStarts = setOf("SELECT", "WITH", "DESC", "DESCRIBE", "SHOW")
    private val disallowedMainStatements = setOf(
        "INSERT", "UPDATE", "DELETE", "MERGE", "TRUNCATE", "CREATE", "ALTER", "DROP",
        "GRANT", "REVOKE", "CALL", "SET", "USE", "EXPLAIN", "VALUES"
    )

    fun stripSqlComments(sql: String): String {
        val output = StringBuilder()
        var state = "normal"
        var index = 0
        while (index < sql.length) {
            val current = sql[index]
            val next = if (index + 1 < sql.length) sql[index + 1] else null
            when (state) {
                "lineComment" -> {
                    if (current == '\n' || current == '\r') {
                        output.append(current)
                        state = "normal"
                    } else {
                        output.append(' ')
                    }
                    index += 1
                    continue
                }
                "blockComment" -> {
                    if (current == '*' && next == '/') {
                        output.append("  ")
                        index += 2
                        state = "normal"
                    } else {
                        output.append(if (current == '\n' || current == '\r') current else ' ')
                        index += 1
                    }
                    continue
                }
                "singleQuote", "doubleQuote", "backtick" -> {
                    val quote = when (state) {
                        "singleQuote" -> '\''
                        "doubleQuote" -> '"'
                        else -> '`'
                    }
                    output.append(current)
                    if (current == '\\' && next != null) {
                        output.append(next)
                        index += 2
                        continue
                    }
                    if (current == quote) {
                        if (next == current) {
                            output.append(next)
                            index += 2
                        } else {
                            state = "normal"
                            index += 1
                        }
                    } else {
                        index += 1
                    }
                    continue
                }
            }
            when {
                current == '-' && next == '-' -> {
                    output.append("  ")
                    index += 2
                    state = "lineComment"
                }
                current == '/' && next == '*' -> {
                    output.append("  ")
                    index += 2
                    state = "blockComment"
                }
                current == '\'' -> {
                    state = "singleQuote"
                    output.append(current)
                    index += 1
                }
                current == '"' -> {
                    state = "doubleQuote"
                    output.append(current)
                    index += 1
                }
                current == '`' -> {
                    state = "backtick"
                    output.append(current)
                    index += 1
                }
                else -> {
                    output.append(current)
                    index += 1
                }
            }
        }
        if (state == "blockComment") throw SqlValidationError("SQL contains an unterminated block comment.")
        if (state == "singleQuote" || state == "doubleQuote" || state == "backtick") {
            throw SqlValidationError("SQL contains an unterminated string or quoted identifier.")
        }
        return output.toString()
    }

    private data class Token(val type: String, val value: String, val depth: Int)

    private fun tokenizeSql(sql: String): List<Token> {
        val tokens = mutableListOf<Token>()
        var index = 0
        var depth = 0
        while (index < sql.length) {
            val current = sql[index]
            if (current.isWhitespace()) {
                index += 1
                continue
            }
            if (current == '\'') {
                index += 1
                while (index < sql.length) {
                    if (sql[index] == '\\') {
                        index += 2
                        continue
                    }
                    if (sql[index] == '\'') {
                        if (index + 1 < sql.length && sql[index + 1] == '\'') index += 2 else {
                            index += 1
                            break
                        }
                    } else {
                        index += 1
                    }
                }
                continue
            }
            if (current == '"' || current == '`') {
                val quote = current
                index += 1
                while (index < sql.length) {
                    if (sql[index] == '\\') {
                        index += 2
                        continue
                    }
                    if (sql[index] == quote) {
                        if (index + 1 < sql.length && sql[index + 1] == quote) index += 2 else {
                            index += 1
                            break
                        }
                    } else {
                        index += 1
                    }
                }
                continue
            }
            when (current) {
                '(' -> {
                    tokens.add(Token("paren", "(", depth))
                    depth += 1
                    index += 1
                    continue
                }
                ')' -> {
                    depth -= 1
                    if (depth < 0) throw SqlValidationError("SQL parentheses are unbalanced.")
                    tokens.add(Token("paren", ")", depth))
                    index += 1
                    continue
                }
                ';' -> {
                    tokens.add(Token("semicolon", ";", depth))
                    index += 1
                    continue
                }
                ',' -> {
                    tokens.add(Token("comma", ",", depth))
                    index += 1
                    continue
                }
            }
            if (current.isLetter() || current == '_') {
                val start = index
                index += 1
                while (index < sql.length && (sql[index].isLetterOrDigit() || sql[index] == '_' || sql[index] == '$')) {
                    index += 1
                }
                tokens.add(Token("word", sql.substring(start, index).uppercase(), depth))
                continue
            }
            index += 1
        }
        if (depth != 0) throw SqlValidationError("SQL parentheses are unbalanced.")
        return tokens
    }

    private fun removeTrailingSemicolon(sql: String, tokens: List<Token>): String {
        val semicolons = tokens.filter { it.type == "semicolon" }
        if (semicolons.size > 1) throw SqlValidationError("Only a single SQL statement is allowed; multiple statements are not supported.")
        if (semicolons.isEmpty()) return sql.trim()
        val trimmed = sql.trimEnd()
        if (!trimmed.endsWith(";")) throw SqlValidationError("A semicolon in SQL may only appear at the end of the statement.")
        return trimmed.dropLast(1).trim()
    }

    fun validateReadOnlySql(sql: String): String {
        if (sql.isBlank()) throw SqlValidationError("Enter the SQL query to execute.")
        val withoutComments = stripSqlComments(sql).trim()
        if (withoutComments.isEmpty()) throw SqlValidationError("SQL is empty and cannot be executed.")
        val tokens = tokenizeSql(withoutComments)
        val cleaned = removeTrailingSemicolon(withoutComments, tokens)
        val cleanedTokens = tokenizeSql(cleaned)
        val firstWord = cleanedTokens.firstOrNull { it.type == "word" && it.depth == 0 }?.value
        if (firstWord == null || firstWord !in readOnlyStarts) {
            throw SqlValidationError("Only SELECT, WITH, DESC, DESCRIBE, and SHOW CREATE TABLE statements are allowed.")
        }
        if (firstWord == "SHOW") {
            val topWords = cleanedTokens.filter { it.type == "word" && it.depth == 0 }.map { it.value }
            if (!(topWords.getOrNull(0) == "SHOW" && topWords.getOrNull(1) == "CREATE" && topWords.getOrNull(2) == "TABLE" && topWords.size >= 4)) {
                throw SqlValidationError("Only SHOW CREATE TABLE is supported for SHOW statements.")
            }
        }
        if (firstWord == "DESC" || firstWord == "DESCRIBE") {
            val rest = cleaned.replace(Regex("^(DESC|DESCRIBE)\\b", RegexOption.IGNORE_CASE), "").trim()
            if (rest.isEmpty()) throw SqlValidationError("DESC requires a table name.")
        }
        if (firstWord == "WITH") {
            val mainStatement = cleanedTokens.firstOrNull {
                it.type == "word" && it.depth == 0 && it.value != "WITH" &&
                    (it.value in readOnlyStarts || it.value in disallowedMainStatements)
            }
            if (mainStatement == null) throw SqlValidationError("WITH query must end with a SELECT statement.")
            if (mainStatement.value != "SELECT") {
                throw SqlValidationError("WITH main statement ${mainStatement.value} is not allowed; only SELECT is supported.")
            }
            val cteWrite = cleanedTokens.firstOrNull {
                it.type == "word" && it.depth > 0 && it.value in disallowedMainStatements
            }
            if (cteWrite != null) {
                throw SqlValidationError("Unsafe statement ${cteWrite.value} inside WITH is not allowed; only SELECT is supported.")
            }
        }
        return cleaned
    }

    fun buildQuery(sql: String): String = "${validateReadOnlySql(sql)};"

    fun buildQueryPayload(
        sql: String,
        dataSource: String = "doris7_read",
        database: String = "hjy_dw",
        runTimeOut: Int = 60,
        sqlCheck: Boolean = false,
        extraPayload: JsonObject? = null
    ): JsonObject {
        val payload = extraPayload?.deepCopy() ?: JsonObject()
        payload.addProperty("dataSource", dataSource)
        payload.addProperty("database", database)
        payload.addProperty("sql", buildQuery(sql))
        payload.addProperty("runTimeOut", runTimeOut.toString())
        payload.addProperty("sqlCheck", sqlCheck)
        return payload
    }

    fun jsonObject(vararg pairs: Pair<String, Any?>): JsonObject = JsonUtils.jsonObject(*pairs)
}
