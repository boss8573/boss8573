package com.huice.sql.ide

data class StatementRange(val start: Int, val end: Int)

object SqlStatementExtractor {
    fun statementAtOffset(text: String, offset: Int): String {
        if (text.isBlank()) return ""
        val ranges = splitStatements(text)
        val range = ranges.firstOrNull { offset >= it.start && offset < it.end }
            ?: ranges.firstOrNull { it.start >= offset }
        return range?.let { text.substring(it.start, it.end).trim() } ?: ""
    }

    fun splitStatements(text: String): List<StatementRange> {
        val ranges = mutableListOf<StatementRange>()
        var start = 0
        var index = 0
        var state = "normal"
        var hasContent = false
        while (index < text.length) {
            val current = text[index]
            val next = text.getOrNull(index + 1)
            when (state) {
                "lineComment" -> {
                    if (current == '\n' || current == '\r') {
                        state = "normal"
                        if (!hasContent) start = index + 1
                    }
                    index++
                }
                "blockComment" -> {
                    if (current == '*' && next == '/') {
                        index += 2
                        state = "normal"
                        if (!hasContent) start = index
                    } else {
                        index++
                    }
                }
                "singleQuote", "doubleQuote", "backtick" -> {
                    val quote = if (state == "singleQuote") '\'' else if (state == "doubleQuote") '"' else '`'
                    if (current == '\\' && next != null) {
                        index += 2
                    } else if (current == quote) {
                        if (next == quote) index += 2 else {
                            index++
                            state = "normal"
                        }
                    } else {
                        index++
                    }
                }
                else -> {
                    when {
                        current == '-' && next == '-' -> {
                            state = "lineComment"
                            index += 2
                        }
                        current == '/' && next == '*' -> {
                            state = "blockComment"
                            index += 2
                        }
                        current == '\'' -> {
                            hasContent = true
                            state = "singleQuote"
                            index++
                        }
                        current == '"' -> {
                            hasContent = true
                            state = "doubleQuote"
                            index++
                        }
                        current == '`' -> {
                            hasContent = true
                            state = "backtick"
                            index++
                        }
                        current == ';' -> {
                            addRange(text, ranges, start, index + 1)
                            start = index + 1
                            hasContent = false
                            index++
                        }
                        else -> {
                            if (!current.isWhitespace()) hasContent = true
                            index++
                        }
                    }
                }
            }
        }
        if ((state == "lineComment" || state == "blockComment") && !hasContent) {
            start = text.length
        }
        addRange(text, ranges, start, text.length)
        return ranges
    }

    private fun addRange(text: String, ranges: MutableList<StatementRange>, rawStart: Int, rawEnd: Int) {
        var start = rawStart
        var end = rawEnd
        while (start < end && text[start].isWhitespace()) start++
        while (end > start && text[end - 1].isWhitespace()) end--
        if (end > start) ranges.add(StatementRange(start, end))
    }
}
