package com.huice.sql.ide

import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys

class RunHuiceSqlAction : AnAction() {
    override fun actionPerformed(event: AnActionEvent) {
        val project = event.project ?: return
        val editor = event.getData(CommonDataKeys.EDITOR) ?: return
        val document = editor.document
        val selection = editor.selectionModel
        val sql = if (selection.hasSelection()) {
            selection.selectedText
        } else {
            SqlStatementExtractor.statementAtOffset(document.text, editor.caretModel.offset)
        }
        if (sql.isNullOrBlank()) {
            HuiceSqlActionRunner.showWarning(project, "没有找到可执行的 SQL。可先选中 SQL，或把光标放在语句内。")
            return
        }
        HuiceSqlActionRunner.runSql(project, sql)
    }
}
