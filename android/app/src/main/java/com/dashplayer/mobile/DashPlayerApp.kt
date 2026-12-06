package com.dashplayer.mobile

import android.app.Application
import com.dashplayer.mobile.data.DashPlayerApi
import com.dashplayer.mobile.data.SettingsRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/**
 * 应用全局入口，持有轻量单例依赖（设置仓库、HTTP 客户端与进程级协程作用域）。
 */
class DashPlayerApp : Application() {

    lateinit var settingsRepository: SettingsRepository
        private set

    lateinit var api: DashPlayerApi
        private set

    /** 应用进程级协程作用域，用于页面销毁时安全提交播放进度等收尾请求。 */
    val applicationScope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onCreate() {
        super.onCreate()
        settingsRepository = SettingsRepository(this)
        api = DashPlayerApi()
    }
}
