import { Smartphone, FolderOpen, Gamepad2, Moon, Keyboard, WifiOff } from 'lucide-react';

export const repo = 'https://github.com/solidSpoon/DashPlayer';
export const download = repo + '/releases/latest';
export const docs = 'https://solidspoon.xyz/DashPlayer/home.html';
export const groups = [
    {
        name: '产品',
        items: [
            ['全部安装包', download],
            ['使用文档', docs],
            ['更新日志', repo + '/blob/main/CHANGELOG.md'],
        ],
    },
    {
        name: '社区',
        items: [
            ['GitHub 仓库', repo],
            ['问题反馈', repo + '/issues'],
            ['开源协议', repo + '/blob/main/LICENSE'],
        ],
    },
];
export const listening = [
    ['双语、盲听，一键切换', '英文、中英双语或全隐藏随时切；画面自带硬字幕，也能一键遮住。'],
    [
        '悬停查词，读懂真实语境',
        '鼠标移上去就出释义，点一下发音。常见词离线秒查，遇到一词多义，还能结合上下文讲清它在这句里的意思。',
    ],
    ['听播客，也有字幕跟着走', '导入播客或有声书，字幕随声音滚动，遇到生词同样随手一滑就能查。'],
];
export const details = [
    [
        Smartphone,
        '离开电脑，手机接着看',
        '换到沙发上，拿起手机就能接着上次的进度看电脑里的视频，还能查词、复习。',
    ],
    [
        FolderOpen,
        '看到哪儿，帮你记着',
        '一整季美剧、整套课程都能按文件夹打开。每集看到哪一分钟，首页都有记录。',
    ],
    [Gamepad2, '用手柄也能逐句听', '用蓝牙遥控器或手柄就能切到下一句、重听上一句、调音量。'],
    [Moon, '怎么舒服，怎么看', '画面大小、窗口比例随手可调；晚上看片切到深色模式，久看不刺眼。'],
    [Keyboard, '常用的键，自己定', '切句、复读、录音都能换成顺手的快捷键，练习时不用低头找按键。'],
    [
        WifiOff,
        '断网也能安心学',
        '视频、字幕、常用词典和学习记录都留在本地，坐飞机、坐高铁没网照样看。',
    ],
] as const;
export const faq = [
    [
        'DashPlayer 是免费的吗？',
        '完全免费，没有会员付费墙或试用期。项目以 AGPL-3.0 协议开源，所有代码都可以在 GitHub 上查看。',
    ],
    [
        '不会配 AI 接口，也能正常用吗？',
        '完全可以。看片、切双语字幕、离线查常用词、本地生成英文字幕都开箱即用。只有整句讲解、语境释义和字幕翻译需要接入 AI，你可以用本地模型，也可以按需填自己的云端接口。',
    ],
    [
        '手机端怎么用？有 iOS 或 Android App 吗？',
        '电脑端支持 macOS、Windows 和 Linux。电脑开着 DashPlayer 时，手机连在同一个 Wi-Fi 下，用手机浏览器打开就能直接接着看片、刷生词，不用额外装 App；Android 也可以安装伴侣应用。',
    ],
    [
        '只能播放本地视频吗？支持听播客吗？',
        '播放都在本地进行，但内置了视频下载功能，看到喜欢的英文视频贴个链接就能存下来学。音频和播客也直接支持，还专门做了播客模式。',
    ],
    [
        '我的视频和学习记录会被上传吗？',
        '不会。视频文件、离线字幕和学习记录都保存在你本地。只有你主动使用云端 AI 功能时，对应的字幕或提问才会发送给你选择的服务商。',
    ],
];
