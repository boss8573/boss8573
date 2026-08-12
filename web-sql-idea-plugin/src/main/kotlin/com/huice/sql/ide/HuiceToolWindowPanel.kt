package com.huice.sql.ide

import com.huice.sql.core.TenantResolution
import com.intellij.ide.util.PropertiesComponent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.project.Project
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import com.intellij.util.ui.JBUI
import java.awt.BorderLayout
import java.awt.FlowLayout
import java.awt.GridBagConstraints
import java.awt.GridBagLayout
import java.awt.Insets
import java.awt.datatransfer.StringSelection
import javax.swing.JButton
import javax.swing.JComboBox
import javax.swing.JLabel
import javax.swing.JPanel
import javax.swing.JPasswordField
import javax.swing.JSplitPane
import javax.swing.JTable
import javax.swing.JTextField
import javax.swing.SwingUtilities
import javax.swing.table.DefaultTableModel

class HuiceToolWindowPanel(private val project: Project) : JPanel(BorderLayout()) {
    private val service = HuiceProjectService.getInstance(project)
    private var syncingUi = false

    private val emailField = JTextField(24)
    private val codeField = JPasswordField(12)
    private val sendCodeButton = JButton("发送验证码")
    private val loginButton = JButton("登录")
    private val logoutButton = JButton("退出")
    private val loginStatus = JLabel("未登录")

    private val dataSourceCombo = JComboBox<String>()
    private val databaseCombo = JComboBox<String>()
    private val timeoutField = JTextField("60", 6)
    private val tenantField = JTextField(22)
    private val tenantDetailLabel = JLabel(" ")
    private val resolveTenantButton = JButton("切换租户")

    private val sqlEditor = JBTextArea(8, 60)
    private val runButton = JButton("执行 SQL")
    private val rerunButton = JButton("重跑上次")
    private val resultStatus = JLabel(" ")
    private val resultTable = JTable(DefaultTableModel(0, 0))
    private val resultModel = resultTable.model as DefaultTableModel

    private val mcpUrlField = JTextField(28)
    private val mcpTokenField = JTextField(40)
    private val copyConfigButton = JButton("复制 MCP 配置")
    private val copyUrlButton = JButton("复制 URL")

    init {
        sqlEditor.putClientProperty("JTextArea.lineWrap", true)
        sqlEditor.lineWrap = true
        sqlEditor.wrapStyleWord = true

        val form = JPanel(GridBagLayout())
        val gbc = GridBagConstraints()
        gbc.insets = JBUI.insets(4, 6, 4, 6)
        gbc.anchor = GridBagConstraints.WEST
        gbc.fill = GridBagConstraints.HORIZONTAL

        gbc.gridx = 0
        gbc.gridy = 0
        form.add(JLabel("邮箱"), gbc)
        gbc.gridx = 1
        gbc.weightx = 1.0
        form.add(emailField, gbc)
        gbc.gridx = 2
        gbc.weightx = 0.0
        form.add(sendCodeButton, gbc)

        gbc.gridx = 0
        gbc.gridy = 1
        form.add(JLabel("验证码"), gbc)
        gbc.gridx = 1
        gbc.weightx = 1.0
        form.add(codeField, gbc)
        gbc.gridx = 2
        gbc.weightx = 0.0
        form.add(loginButton, gbc)
        gbc.gridx = 3
        form.add(logoutButton, gbc)

        gbc.gridx = 0
        gbc.gridy = 2
        gbc.gridwidth = 4
        form.add(loginStatus, gbc)
        gbc.gridwidth = 1

        gbc.gridx = 0
        gbc.gridy = 3
        form.add(JLabel("数据源"), gbc)
        gbc.gridx = 1
        gbc.weightx = 1.0
        form.add(dataSourceCombo, gbc)
        gbc.gridx = 2
        gbc.weightx = 0.0
        form.add(JLabel("数据库"), gbc)
        gbc.gridx = 3
        gbc.weightx = 1.0
        form.add(databaseCombo, gbc)

        gbc.gridx = 0
        gbc.gridy = 4
        gbc.weightx = 0.0
        form.add(JLabel("超时(秒)"), gbc)
        gbc.gridx = 1
        form.add(timeoutField, gbc)
        gbc.gridx = 2
        form.add(JLabel("租户"), gbc)
        gbc.gridx = 3
        form.add(tenantField, gbc)

        gbc.gridx = 0
        gbc.gridy = 5
        gbc.gridwidth = 2
        form.add(resolveTenantButton, gbc)
        gbc.gridx = 2
        gbc.gridwidth = 2
        form.add(JLabel("输入租户名称/ID 后点击切换"), gbc)
        gbc.gridwidth = 1

        gbc.gridx = 0
        gbc.gridy = 6
        gbc.gridwidth = 4
        form.add(tenantDetailLabel, gbc)
        gbc.gridwidth = 1

        val sqlPanel = JPanel(BorderLayout())
        sqlPanel.add(JLabel("SQL（只读 SELECT / WITH / DESC / SHOW CREATE TABLE）"), BorderLayout.NORTH)
        sqlPanel.add(JBScrollPane(sqlEditor), BorderLayout.CENTER)
        val buttonBar = JPanel(FlowLayout(FlowLayout.LEFT, 4, 4))
        buttonBar.add(runButton)
        buttonBar.add(rerunButton)
        sqlPanel.add(buttonBar, BorderLayout.SOUTH)

        resultTable.autoResizeMode = JTable.AUTO_RESIZE_OFF
        val resultPanel = JPanel(BorderLayout())
        resultPanel.add(resultStatus, BorderLayout.NORTH)
        resultPanel.add(JBScrollPane(resultTable), BorderLayout.CENTER)

        val split = JSplitPane(JSplitPane.VERTICAL_SPLIT, sqlPanel, resultPanel)
        split.dividerLocation = 220
        split.resizeWeight = 0.45

        val mcpPanel = JPanel(GridBagLayout())
        val mgbc = GridBagConstraints()
        mgbc.insets = JBUI.insets(2, 6, 2, 6)
        mgbc.anchor = GridBagConstraints.WEST
        mgbc.fill = GridBagConstraints.HORIZONTAL
        mgbc.gridx = 0
        mgbc.gridy = 0
        mcpPanel.add(JLabel("MCP URL"), mgbc)
        mgbc.gridx = 1
        mgbc.weightx = 1.0
        mcpPanel.add(mcpUrlField, mgbc)
        mgbc.gridx = 2
        mgbc.weightx = 0.0
        mcpPanel.add(copyUrlButton, mgbc)
        mgbc.gridx = 0
        mgbc.gridy = 1
        mcpPanel.add(JLabel("Token"), mgbc)
        mgbc.gridx = 1
        mgbc.weightx = 1.0
        mcpPanel.add(mcpTokenField, mgbc)
        mgbc.gridx = 2
        mgbc.weightx = 0.0
        mcpPanel.add(copyConfigButton, mgbc)

        val content = JPanel(BorderLayout())
        content.add(form, BorderLayout.NORTH)
        content.add(split, BorderLayout.CENTER)
        content.add(mcpPanel, BorderLayout.SOUTH)
        add(JBScrollPane(content), BorderLayout.CENTER)

        wireActions()
        service.setPanel(this)
        loadInitial()
    }

    private fun wireActions() {
        sendCodeButton.addActionListener {
            runBackground(
                onStart = { sendCodeButton.isEnabled = false; loginStatus.text = "正在发送验证码..." },
                task = { service.sendVerificationCode(emailField.text) },
                onSuccess = { loginStatus.text = "验证码已发送到 ${it ?: emailField.text}" },
                onError = { loginStatus.text = "发送失败: ${it.message}" }
            )
        }
        loginButton.addActionListener {
            runBackground(
                onStart = { loginButton.isEnabled = false; loginStatus.text = "正在登录..." },
                task = { service.login(emailField.text, String(codeField.password)) },
                onSuccess = { loginStatus.text = "登录成功: ${it ?: ""}" },
                onError = { loginStatus.text = "登录失败: ${it.message}" }
            )
        }
        logoutButton.addActionListener {
            runBackground(
                onStart = { logoutButton.isEnabled = false },
                task = { service.logout() },
                onSuccess = { loginStatus.text = "已退出登录" },
                onError = { loginStatus.text = "退出失败: ${it.message}" }
            )
        }
        dataSourceCombo.addActionListener {
            if (syncingUi) return@addActionListener
            val selected = dataSourceCombo.selectedItem as? String ?: return@addActionListener
            if (selected == service.getCurrentConnection().dataSource) return@addActionListener
            ApplicationManager.getApplication().executeOnPooledThread {
                try {
                    service.refreshDatabasesSilently(selected)
                } finally {
                    SwingUtilities.invokeLater {
                        val databases = service.databasesForDataSource(selected)
                        if (!syncingUi) {
                            syncingUi = true
                            try {
                                databaseCombo.removeAllItems()
                                databases.forEach { databaseCombo.addItem(it) }
                            } finally {
                                syncingUi = false
                            }
                        }
                        service.saveConnection(service.getCurrentConnection().copy(dataSource = selected, database = databases.firstOrNull() ?: "hjy"))
                    }
                }
            }
        }
        databaseCombo.addActionListener {
            if (syncingUi) return@addActionListener
            val database = databaseCombo.selectedItem as? String
            val dataSource = dataSourceCombo.selectedItem as? String
            if (database != null && dataSource != null) {
                service.saveConnection(service.getCurrentConnection().copy(dataSource = dataSource, database = database))
            }
        }
        resolveTenantButton.addActionListener {
            runBackground(
                onStart = { resolveTenantButton.isEnabled = false; loginStatus.text = "正在解析租户..." },
                task = { service.resolveTenantConnection(tenantField.text) },
                onSuccess = { resolution ->
                    if (resolution != null) {
                        loginStatus.text = "已切换租户: ${resolution.tenantId}"
                        SwingUtilities.invokeLater {
                            syncingUi = true
                            try {
                                dataSourceCombo.selectedItem = service.getCurrentConnection().dataSource
                                databaseCombo.selectedItem = service.getCurrentConnection().database
                            } finally {
                                syncingUi = false
                            }
                        }
                    }
                },
                onError = { loginStatus.text = "租户切换失败: ${it.message}" }
            )
        }
        runButton.addActionListener {
            runBackground(
                onStart = { runButton.isEnabled = false; resultStatus.text = "正在执行 SQL..." },
                task = { service.executeSqlText(sqlEditor.text, service.getCurrentConnection()) },
                onSuccess = { showResult(it) },
                onError = { resultStatus.text = "执行失败: ${it.message}" }
            )
        }
        rerunButton.addActionListener {
            runBackground(
                onStart = { rerunButton.isEnabled = false; resultStatus.text = "正在重跑上次查询..." },
                task = { service.rerunLastQuery() },
                onSuccess = { if (it != null) showResult(it) else resultStatus.text = "没有可重跑的查询" },
                onError = { resultStatus.text = "重跑失败: ${it.message}" }
            )
        }
        copyConfigButton.addActionListener {
            val config = service.getClientConfig("mcpServers")?.toString()
            if (config != null) {
                java.awt.Toolkit.getDefaultToolkit().systemClipboard.setContents(StringSelection(config), null)
                resultStatus.text = "MCP 配置已复制"
            } else {
                resultStatus.text = "MCP 服务未启动"
            }
        }
        copyUrlButton.addActionListener {
            if (mcpUrlField.text.isNotBlank()) {
                java.awt.Toolkit.getDefaultToolkit().systemClipboard.setContents(StringSelection(mcpUrlField.text), null)
                resultStatus.text = "MCP URL 已复制"
            }
        }
    }

    private fun loadInitial() {
        val savedEmail = PropertiesComponent.getInstance(project).getValue("huiceSql.email", "")
        if (savedEmail.isNotBlank()) emailField.text = savedEmail
    }

    fun setConnectionOptions(dataSources: List<String>, databases: List<String>, currentDataSource: String, currentDatabase: String) {
        SwingUtilities.invokeLater {
            syncingUi = true
            try {
                val sourceOptions = if (currentDataSource.isBlank() || currentDataSource in dataSources) {
                    dataSources
                } else {
                    listOf(currentDataSource) + dataSources.filter { it != currentDataSource }
                }
                val existingSources = (0 until dataSourceCombo.itemCount).map { dataSourceCombo.getItemAt(it) as? String }
                if (existingSources != sourceOptions) {
                    dataSourceCombo.removeAllItems()
                    sourceOptions.forEach { dataSourceCombo.addItem(it) }
                }
                val databaseOptions = if (currentDatabase.isBlank() || currentDatabase in databases) {
                    databases
                } else {
                    listOf(currentDatabase) + databases.filter { it != currentDatabase }
                }
                val existingDatabases = (0 until databaseCombo.itemCount).map { databaseCombo.getItemAt(it) as? String }
                if (existingDatabases != databaseOptions) {
                    databaseCombo.removeAllItems()
                    databaseOptions.forEach { databaseCombo.addItem(it) }
                }
            } finally {
                syncingUi = false
            }
        }
    }

    fun setConnection(dataSource: String, database: String, runTimeOut: Int) {
        SwingUtilities.invokeLater {
            syncingUi = true
            try {
                if (dataSource.isNotBlank() && (0 until dataSourceCombo.itemCount).none { dataSourceCombo.getItemAt(it) == dataSource }) {
                    dataSourceCombo.addItem(dataSource)
                }
                dataSourceCombo.selectedItem = dataSource
                if (database.isNotBlank() && (0 until databaseCombo.itemCount).none { databaseCombo.getItemAt(it) == database }) {
                    databaseCombo.addItem(database)
                }
                databaseCombo.selectedItem = database
                timeoutField.text = runTimeOut.toString()
            } finally {
                syncingUi = false
            }
        }
    }

    fun setLoginState(authenticated: Boolean, email: String) {
        SwingUtilities.invokeLater {
            loginStatus.text = if (authenticated) "已登录: $email" else "未登录"
            sendCodeButton.isEnabled = true
            loginButton.isEnabled = true
            logoutButton.isEnabled = authenticated
            runButton.isEnabled = authenticated
            resolveTenantButton.isEnabled = authenticated
            if (authenticated) PropertiesComponent.getInstance(project).setValue("huiceSql.email", email)
        }
    }

    fun setTenant(tenant: TenantResolution) {
        SwingUtilities.invokeLater {
            val parts = mutableListOf<String>()
            if (tenant.tenantId.isNotBlank()) parts += "租户 ID: ${tenant.tenantId}"
            if (tenant.label.isNotBlank() && tenant.label != tenant.tenantId) parts += "名称: ${tenant.label}"
            if (tenant.source.isNotBlank()) parts += "集群: ${tenant.source}"
            if (tenant.dataSource.isNotBlank()) parts += "数据源: ${tenant.dataSource}"
            if (tenant.database.isNotBlank()) parts += "数据库: ${tenant.database}"
            tenantDetailLabel.text = parts.joinToString("  ").ifBlank { " " }
        }
    }

    fun setMcpInfo(url: String, authorization: String) {
        SwingUtilities.invokeLater {
            mcpUrlField.text = url
            mcpTokenField.text = authorization
        }
    }

    fun setResult(result: QueryRunResult?) {
        SwingUtilities.invokeLater {
            if (result == null) {
                resultStatus.text = " "
                resultModel.setDataVector(Array(0) { arrayOfNulls<Any>(0) }, arrayOfNulls<Any>(0))
                return@invokeLater
            }
            val columnNames = result.columns.toTypedArray()
            val rowData = result.rows.map { row -> row.map { cell -> cell?.toString() ?: "NULL" }.toTypedArray() }.toTypedArray()
            resultModel.setDataVector(rowData, columnNames)
            resultStatus.text = "${result.rowCount} 行，耗时 ${result.durationMs} ms；数据源 ${result.connection.dataSource} / ${result.connection.database}"
            runButton.isEnabled = true
            rerunButton.isEnabled = true
        }
    }

    private fun showResult(result: QueryRunResult?) {
        setResult(result)
        runButton.isEnabled = true
        rerunButton.isEnabled = true
    }

    private fun <T> runBackground(
        onStart: () -> Unit,
        task: () -> T?,
        onSuccess: (T?) -> Unit,
        onError: (Exception) -> Unit
    ) {
        SwingUtilities.invokeLater(onStart)
        ApplicationManager.getApplication().executeOnPooledThread {
            try {
                val value = task()
                SwingUtilities.invokeLater { onSuccess(value) }
            } catch (error: Exception) {
                SwingUtilities.invokeLater { onError(error) }
            } finally {
                SwingUtilities.invokeLater {
                    sendCodeButton.isEnabled = true
                    loginButton.isEnabled = true
                    logoutButton.isEnabled = service.isAuthenticated()
                    runButton.isEnabled = true
                    rerunButton.isEnabled = true
                    resolveTenantButton.isEnabled = true
                }
            }
        }
    }
}
