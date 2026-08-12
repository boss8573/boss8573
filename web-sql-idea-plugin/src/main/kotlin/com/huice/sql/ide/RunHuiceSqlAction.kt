package com.huice.sql.ide

import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.wm.ToolWindowManager

class RunHuiceSqlAction : AnAction() {
    override fun actionPerformed(event: AnActionEvent) {
        val project = event.project ?: return
        val editor = event.getData(CommonDataKeys.EDITOR) ?: return
        val document = editor.document
        val selection = editor.selectionModel
        val sql = if (selection.hasSelection()) selection.selectedText else document.text
        if (sql.isNullOrBlank()) {
            Messages.showWarningDialog(project, "没有可执行的 SQL 内容。", "Huice SQL")
            return
        }
        val toolWindow = ToolWindowManager.getInstance(project).getToolWindow("Huice SQL")
        toolWindow?.show()
        val service = HuiceProjectService.getInstance(project)
        ApplicationManager.getApplication().executeOnPooledThread {
            try {
                service.executeSqlText(sql, service.getCurrentConnection())
            } catch (error: Exception) {
                ApplicationManager.getApplication().invokeLater {
                    Messages.showErrorDialog(project, error.message ?: "SQL 执行失败。", "Huice SQL")
                }
            }
        }
    }
}
