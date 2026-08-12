package com.huice.sql.ide

import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys

class RunSelectionHuiceSqlAction : AnAction() {
    override fun actionPerformed(event: AnActionEvent) {
        val project = event.project ?: return
        val editor = event.getData(CommonDataKeys.EDITOR) ?: return
        val sql = editor.selectionModel.selectedText
        if (sql.isNullOrBlank()) {
            HuiceSqlActionRunner.showWarning(project, "请先在 SQL 编辑器中选中要执行的查询语句。")
            return
        }
        HuiceSqlActionRunner.runSql(project, sql)
    }
}
