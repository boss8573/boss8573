package com.huice.sql.core

object ConnectionPolicy {
    fun resolveDataSource(requested: String, defaultDataSource: String): String {
        val trimmed = requested.trim()
        return if (trimmed.isEmpty()) defaultDataSource else trimmed
    }

    fun resolveDatabase(requested: String, databases: List<String>, defaultDatabase: String): String {
        val trimmed = requested.trim()
        return if (trimmed.isNotEmpty() && trimmed in databases) trimmed else defaultDatabase
    }
}
