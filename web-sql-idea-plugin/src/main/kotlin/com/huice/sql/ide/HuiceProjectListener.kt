package com.huice.sql.ide

import com.intellij.openapi.project.Project
import com.intellij.openapi.project.ProjectManagerListener

class HuiceProjectListener : ProjectManagerListener {
    override fun projectOpened(project: Project) {
        HuiceProjectService.getInstance(project).start()
    }

    override fun projectClosed(project: Project) {
        HuiceProjectService.getInstance(project).stop()
    }
}
