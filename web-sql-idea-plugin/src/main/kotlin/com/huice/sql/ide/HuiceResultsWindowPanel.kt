package com.huice.sql.ide

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.project.Project
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.FlowLayout
import java.awt.datatransfer.StringSelection
import javax.swing.JButton
import javax.swing.JLabel
import javax.swing.JPanel
import javax.swing.JTable
import javax.swing.SwingUtilities
import javax.swing.table.DefaultTableModel

class HuiceResultsWindowPanel(private val project: Project) : JPanel(BorderLayout()) {
    private val service = HuiceProjectService.getInstance(project)
    private val resultStatus = JLabel("等待查询...")
    private val resultTable = JTable(DefaultTableModel(0, 0))
    private val resultModel = resultTable.model as DefaultTableModel
    private val executedSqlArea = JBTextArea(3, 80)
    private val rerunButton = JButton("重跑上次")
    private val copySqlButton = JButton("复制 SQL")

    init {
        resultTable.autoResizeMode = JTable.AUTO_RESIZE_OFF
        executedSqlArea.isEditable = false
        executedSqlArea.lineWrap = true
        executedSqlArea.wrapStyleWord = true

        val controls = JPanel(FlowLayout(FlowLayout.LEFT, 8, 2))
        controls.add(resultStatus)
        controls.add(rerunButton)
        controls.add(copySqlButton)

        val sqlPanel = JPanel(BorderLayout())
        sqlPanel.add(JLabel("已执行 SQL"), BorderLayout.NORTH)
        sqlPanel.add(JBScrollPane(executedSqlArea), BorderLayout.CENTER)
        sqlPanel.border = JBUI.Borders.empty(2, 6, 4, 6)

        add(controls, BorderLayout.NORTH)
        add(JBScrollPane(resultTable), BorderLayout.CENTER)
        add(sqlPanel, BorderLayout.SOUTH)

        wireActions()
        service.setResultsPanel(this)
    }

    private fun wireActions() {
        rerunButton.addActionListener {
            rerunButton.isEnabled = false
            resultStatus.text = "正在重跑上次查询..."
            ApplicationManager.getApplication().executeOnPooledThread {
                try {
                    val result = service.rerunLastQuery()
                    SwingUtilities.invokeLater {
                        rerunButton.isEnabled = true
                        if (result == null) resultStatus.text = "没有可重跑的查询"
                    }
                } catch (error: Exception) {
                    SwingUtilities.invokeLater {
                        rerunButton.isEnabled = true
                        resultStatus.text = "重跑失败: ${error.message}"
                    }
                }
            }
        }
        copySqlButton.addActionListener {
            val text = executedSqlArea.text
            if (text.isNotBlank()) {
                java.awt.Toolkit.getDefaultToolkit().systemClipboard.setContents(StringSelection(text), null)
                resultStatus.text = "已复制 SQL"
            }
        }
    }

    fun setResult(result: QueryRunResult) {
        SwingUtilities.invokeLater {
            resultStatus.text = "${result.rowCount} 行，耗时 ${result.durationMs} ms；数据源 ${result.connection.dataSource} / ${result.connection.database}"
            val columnNames = result.columns.toTypedArray()
            val rowData = result.rows.map { row -> row.map { cell -> cell?.toString() ?: "NULL" }.toTypedArray() }.toTypedArray()
            resultModel.setDataVector(rowData, columnNames)
            executedSqlArea.text = result.executedSql
        }
    }

    fun setError(message: String, sql: String?) {
        SwingUtilities.invokeLater {
            resultStatus.text = "执行失败: $message"
            resultModel.setDataVector(Array(0) { arrayOfNulls<Any>(0) }, arrayOfNulls<Any>(0))
            executedSqlArea.text = sql.orEmpty()
        }
    }
}
