package com.huice.sql.ide

import com.huice.sql.core.McpHttpServer
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.PersistentStateComponent
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.State
import com.intellij.openapi.components.Storage

@State(name = "HuiceSqlState", storages = [Storage("huiceSql.xml")])
@Service
class HuiceSqlState : PersistentStateComponent<HuiceSqlState.State> {
    @JvmField
    var state: State = State()

    override fun getState(): State = state

    override fun loadState(state: State) {
        this.state = state
    }

    fun resolveMcpAuthToken(): String {
        val fixed = state.mcpAuthToken.trim()
        if (fixed.isNotEmpty()) return fixed
        val generated = McpHttpServer.makeToken()
        state.mcpAuthToken = generated
        return generated
    }

    class State {
        var mcpAuthToken: String = ""
        var mcpHttpPort: Int = 0
        var mcpHttpPath: String = "/mcp"
    }

    companion object {
        fun getInstance(): HuiceSqlState =
            ApplicationManager.getApplication().getService(HuiceSqlState::class.java)
    }
}
