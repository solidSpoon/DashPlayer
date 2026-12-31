'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Download, X } from 'lucide-react';
import { SiteLink } from './SiteLink';
import { download, repo } from './content';

const labels = {
    apple: 'macOS · Apple 芯片（M 系列）',
    intel: 'macOS · Intel 芯片',
    windows: 'Windows · EXE',
    msi: 'Windows · x64 MSI',
    linux: 'Linux · x64 AppImage',
    deb: 'Linux · x64 DEB',
    rpm: 'Linux · x64 RPM',
    android: 'Android · 伴侣应用 APK',
};
/** 仅列出发布流程中有明确对应格式的目标平台。 */
type Target = keyof typeof labels;
/** 同一次发布的安装包，缺失的平台不得推算下载链接。 */
type Release = { tag: string; packages: Partial<Record<Target, string>> };
/** 系统名称用于强调平台，只有确认架构后才指定下载目标。 */
type Device = { os: string; target?: Target };
/** 部分浏览器能通过客户端提示区分苹果芯片和英特尔芯片。 */
type ClientHints = {
    getHighEntropyValues(keys: string[]): Promise<{ architecture?: string; bitness?: string }>;
};

/** 先识别移动设备，避免把平板当成桌面苹果电脑。浏览器未公开芯片信息时由用户选择。 */
async function deviceInfo(): Promise<Device> {
    const ua = navigator.userAgent;
    if (/Android/.test(ua)) return { os: 'Android', target: 'android' };
    if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1))
        return { os: 'iOS' };
    if (/Windows NT/.test(ua)) return { os: 'Windows', target: 'windows' };
    if (/Linux/.test(ua)) return { os: 'Linux', target: /x86_64|amd64/i.test(ua) ? 'linux' : undefined };
    if (!/Macintosh/.test(ua)) return { os: '' };
    const hints = (navigator as Navigator & { userAgentData?: ClientHints }).userAgentData;
    const info = await hints?.getHighEntropyValues(['architecture', 'bitness']);
    if (info?.bitness === '64' && info.architecture === 'arm') return { os: 'macOS', target: 'apple' };
    if (info?.bitness === '64' && info.architecture === 'x86') return { os: 'macOS', target: 'intel' };
    return { os: 'macOS' };
}

/** 首屏与页尾使用同一份下载状态和选择窗口。 */
type DownloadState = { device: Device; url?: string; choose: (trigger: HTMLAnchorElement) => void };
const Context = createContext<DownloadState | null>(null);

/** 获取下载信息，组件必须位于页面的下载容器内。 */
function useDownload() {
    const state = useContext(Context);
    if (!state) throw new Error('缺少下载容器');
    return state;
}

/** 只请求安装包清单。未识别设备、缺包或网络异常时，在原页解释原因并提供可用选项。 */
export function Downloads({ children }: { children: React.ReactNode }) {
    const [device, setDevice] = useState<Device>({ os: '' });
    const [release, setRelease] = useState<Release>();
    const [error, setError] = useState('');
    const dialog = useRef<HTMLDialogElement>(null);

    /** 部分浏览器点击链接时不会自动聚焦，先记录触发点以便关闭弹窗后原位返回。 */
    function choose(trigger: HTMLAnchorElement) {
        trigger.focus({ preventScroll: true });
        dialog.current?.showModal();
    }

    useEffect(() => {
        const controller = new AbortController();
        deviceInfo()
            .then(setDevice)
            .catch(() => setError('浏览器未提供设备信息，请手动选择安装包。'));
        /** 请求失败时显示明确的提示，页面其余内容不依赖发布接口。 */
        async function loadRelease() {
            try {
                const response = await fetch('/api/installers', { signal: controller.signal });
                if (!response.ok) throw new Error('无法读取发布信息');
                const data = await response.json();
                if (!data.packages || !data.tag) throw new Error('发布信息不完整');
                setRelease(data);
            } catch {
                if (!controller.signal.aborted) setError('暂时无法读取安装包，请前往 GitHub 查看最新发布。');
            }
        }
        loadRelease();
        return () => controller.abort();
    }, []);
    const url = device.target && release?.packages[device.target];
    const message =
        error ||
        (!release
            ? '正在查询最新安装包…'
            : device.os === 'iOS'
              ? 'iPhone 和 iPad 可通过浏览器连接同一局域网内的电脑，无需安装。'
              : device.target && !url
                ? `${release.tag} 暂未提供 ${labels[device.target]} 安装包。`
                : device.os === 'macOS' && !device.target
                  ? '请在苹果菜单的“关于本机”中确认芯片类型。'
                  : '请选择适合你设备的安装包。');
    return (
        <Context.Provider value={{ device, url, choose }}>
            {children}
            <dialog
                className="installer"
                ref={dialog}
                aria-labelledby="installer-title"
                onClick={(event) => {
                    if (event.target === event.currentTarget) dialog.current?.close();
                }}
            >
                <div>
                    <button type="button" aria-label="关闭下载窗口" onClick={() => dialog.current?.close()}>
                        <X aria-hidden="true" size={20} />
                    </button>
                    <h2 id="installer-title">下载 DashPlayer</h2>
                    <p role="status">{message}</p>
                    {release && <strong className="release-label">最新版本 {release.tag}</strong>}
                    {release &&
                        (Object.keys(labels) as Target[]).map((key) => {
                            const href = release.packages[key];
                            return (
                                href && (
                                    <SiteLink key={key} href={href}>
                                        {labels[key]}
                                        <Download size={17} aria-hidden="true" />
                                    </SiteLink>
                                )
                            );
                        })}
                    <SiteLink href={repo + '/releases'}>在 GitHub 查看历史版本与全部安装包</SiteLink>
                </div>
            </dialog>
        </Context.Provider>
    );
}

/** 可用时直接链接官方文件，其余情况打开选择窗口。未启用脚本时链接仍能访问发布页。 */
export function DownloadLink() {
    const { device, url, choose } = useDownload();
    return (
        <SiteLink
            href={url ?? download}
            title={url && device.target ? labels[device.target] : '选择安装包'}
            aria-haspopup={url ? undefined : 'dialog'}
            onClick={(event) => {
                if (!url) {
                    event.preventDefault();
                    choose(event.currentTarget);
                }
            }}
        >
            <Download aria-hidden="true" size={19} strokeWidth={2.3} />
            下载 DashPlayer
        </SiteLink>
    );
}

/** 仅在明确识别出桌面系统时高亮对应平台，移动设备保留完整平台列表。 */
export function Platform() {
    const {
        device: { os },
    } = useDownload();
    return (
        <span className="platform">
            {['macOS', 'Windows', 'Linux'].map((name, i) => (
                <span key={name}>
                    {i > 0 && ' / '}
                    <span className={os === name ? 'current' : ''}>
                        {name}
                        {os === name && <span className="sr-only">（当前系统）</span>}
                    </span>
                </span>
            ))}
        </span>
    );
}
