package com.huice.sql.ide

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages

object HuiceSqlActionRunner {
    fun runSql(project: Project, sql: String) {
        if (sql.isBlank()) {
            showWarning(project, "没有可执行的 SQL 内容。")
            return
        }
        val service = HuiceProjectService.getInstance(project)
        service.showResultsToolWindow()
        ApplicationManager.getApplication().executeOnPooledThread {
            try {
                service.executeSqlText(sql, service.getCurrentConnection())
            } catch (error: Exception) {
                showError(project, error)
            }
        }
    }

    fun resolveTenantAndRunSql(project: Project, tenantText: String, sql: String) {
        if (tenantText.isBlank() || sql.isBlank()) {
            showWarning(project, "请选中租户名称/ID，并把光标放在要执行的 SQL 语句内。")
            return
        }
        val service = HuiceProjectService.getInstance(project)
        service.showResultsToolWindow()
        ApplicationManager.getApplication().executeOnPooledThread {
            try {
                service.resolveTenantConnection(tenantText)
                service.executeSqlText(sql, service.getCurrentConnection())
            } catch (error: Exception) {
                showError(project, error)
            }
        }
    }

    fun showWarning(project: Project, message: String) {
        Messages.showWarningDialog(project, message, "Huice SQL")
    }

    private fun showError(project: Project, error: Exception) {
        ApplicationManager.getApplication().invokeLater {
            Messages.showErrorDialog(project, error.message ?: "操作失败。", "Huice SQL")
        }
    }
}
