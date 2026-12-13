package com.dashplayer.mobile.data

import com.dashplayer.mobile.BuildConfig
import java.io.IOException

/** 设置页显示的电脑端版本和检查结果，仅需升级时在侧栏提示。 */
data class VersionStatus(
    val desktop: String,
    val message: String,
    val showBadge: Boolean = false,
)

/** 比较两端三段数字版本，只有后缀不同则提示核对发行版本，不猜测升级方向。 */
suspend fun DashPlayerApi.checkVersion(serverUrl: String): VersionStatus {
    val desktop = try {
        getDesktopVersion(serverUrl)
    } catch (error: MobileApiException) {
        return if (error.isUnsupportedEndpoint) {
            VersionStatus("无法获取", "电脑端不支持版本查询，建议更新电脑端。", true)
        } else {
            VersionStatus("查询失败", error.message.orEmpty())
        }
    } catch (error: IOException) {
        return VersionStatus("未连接", "无法连接电脑端，请检查服务地址和网络。")
    } catch (error: IllegalArgumentException) {
        return VersionStatus("查询失败", "服务地址或版本响应格式有误。")
    }

    val phone = BuildConfig.VERSION_NAME
    val pattern = Regex("""(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:[-+].+)?""")
    val remote = pattern.matchEntire(desktop) ?: return VersionStatus("格式错误", "电脑端返回的版本号无效。")
    val local = requireNotNull(pattern.matchEntire(phone))
    if (desktop == phone) return VersionStatus(desktop, "两端版本一致")
    val index = (1..3).firstOrNull { remote.groupValues[it] != local.groupValues[it] }
    val advice = when {
        index == null -> "请核对两端发行版本。"
        remote.groupValues[index].toBigInteger() < local.groupValues[index].toBigInteger() -> "建议更新电脑端。"
        else -> "建议更新手机端。"
    }
    return VersionStatus(desktop, "两端版本不一致，部分功能可能无法使用。$advice", true)
}
