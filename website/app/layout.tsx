import './globals.css';

export const metadata = {
    title: 'DashPlayer - 用你喜欢的视频，在真实语境中学英语',
    description:
        'DashPlayer 是一款免费开源的英语学习视频播放器。支持双语字幕、按句精听、内置离线词典与语境释义、本地 AI 字幕生成、AI 整句拆解与词汇工坊视频切片复习，支持 macOS、Windows 与 Linux。',
};

/** 设置整页的中文阅读环境，保留路由提供的正文。 */
export default function Layout({ children }: { children: React.ReactNode }) {
    return (
        <html lang="zh-CN">
            <body>{children}</body>
        </html>
    );
}
