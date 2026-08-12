package com.huice.sql.ide

import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys

class ResolveTenantFromSelectionHuiceSqlAction : AnAction() {
    override fun actionPerformed(event: AnActionEvent) {
        val project = event.project ?: return
        val editor = event.getData(CommonDataKeys.EDITOR) ?: return
        val selected = editor.selectionModel.selectedText
            ?.replace(Regex("\\s+"), " ")
            ?.trim()
        if (selected.isNullOrBlank()) {
            HuiceSqlActionRunner.showWarning(project, "请先选中租户名称、租户 ID 或网页端租户文本。")
            return
        }
        val sql = SqlStatementExtractor.statementAtOffset(editor.document.text, editor.caretModel.offset)
        if (sql.isBlank()) {
            HuiceSqlActionRunner.showWarning(project, "没有找到可执行的当前 SQL 语句。请把光标放在要执行的语句内。")
            return
        }
        HuiceSqlActionRunner.resolveTenantAndRunSql(project, selected, sql)
    }
}
