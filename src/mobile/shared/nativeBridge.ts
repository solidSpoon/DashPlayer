import { useEffect } from 'react';

/** Android 远程加载壳可选注入的极简原生桥接口。 */
interface DashPlayerNativeBridge {
    /** 浅色页面启用深色状态栏图标，视频舞台和深色页面关闭。 */
    setLightStatusBar?: (light: boolean) => void;
    /** 使用设备设置允许的系统触觉反馈。 */
    tapFeedback?: () => void;
    /** 打开原生服务器地址配置页。 */
    openServerConfig?: () => void;
    /** 视频正在播放时允许系统自动进入画中画。 */
    setVideoPlaying?: (playing: boolean) => void;
}

/** 读取 Android 远程加载壳注入的原生桥；普通浏览器中为 undefined。 */
export const getNativeBridge = (): DashPlayerNativeBridge | undefined => {
    return (window as unknown as { DashPlayerNative?: DashPlayerNativeBridge }).DashPlayerNative;
};

/**
 * 同步当前页面的视频播放状态，并让小窗操作沿用页面的播放控制。
 * 离开播放页时取消自动进入，旧版客户端和浏览器不注册原生事件。
 */
export function useNativePictureInPicture(playing: boolean, togglePlay: () => void): void {
    useEffect(() => {
        const bridge = getNativeBridge();
        if (!bridge?.setVideoPlaying) {
            return;
        }
        bridge.setVideoPlaying(playing);
        return () => {
            if (playing) {
                bridge.setVideoPlaying?.(false);
            }
        };
    }, [playing]);

    useEffect(() => {
        if (!getNativeBridge()?.setVideoPlaying) {
            return;
        }
        window.addEventListener('dash-pip-toggle', togglePlay);
        return () => window.removeEventListener('dash-pip-toggle', togglePlay);
    }, [togglePlay]);
}
