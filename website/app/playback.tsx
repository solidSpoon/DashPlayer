import {
    AudioLines,
    Bookmark,
    GraduationCap,
    History,
    Languages,
    LayoutGrid,
    LocateFixed,
    Maximize,
    Mic,
    Pin,
    Play,
    SkipBack,
    SkipForward,
    SlidersHorizontal,
    Square,
    Volume2,
} from 'lucide-react';

const currentLine = 2;
const lines = [
    ["Uh it's but it's quite a lot of different experiments.", '呃，不过那是挺多不同的实验。'],
    [
        'So um so I bought I bought him an iPod and I put I put all these experiments onto it.',
        '所以我就给他买了个 iPod，把这些实验全装进去了。',
    ],
    [
        'You know, so so because I knew he had a long flight, right?',
        '你知道，因为我知道他要坐很长时间的飞机，对吧？',
    ],
    [
        'So you know, g go and listen to this and then he and he flew and then from there he flew to London.',
        '所以你知道，去听听这个，然后他……他就飞走了，然后从那儿飞去了伦敦。',
    ],
    ['We were uh working in London, I think.', '我们当时在伦敦工作，我记得。'],
    ['Um and I think I said, well, what do you think?', '嗯，我记得我说，哎，你觉得怎么样？'],
    [
        "And he goes, it's in there somewhere, but I have to tell you something.",
        '他说，就在里面某处，但我得告诉你一件事。',
    ],
];

/** 对照分栏播放模式重绘进度条和播放控制，时间对应实拍视频帧。 */
function PlaybackBar() {
    return (
        <div className="transport">
            <div className="seek-line">
                <i />
            </div>
            <div className="deck">
                <SkipBack aria-hidden="true" fill="currentColor" />
                <span className="play-disc">
                    <Play aria-hidden="true" fill="currentColor" />
                </span>
                <SkipForward aria-hidden="true" fill="currentColor" />
                <span className="clock">
                    16:10 <span>/  1:10:31</span>
                </span>
                <span className="grow" />
                <span>
                    <SlidersHorizontal aria-hidden="true" />
                    播放模式
                </span>
                <span>
                    <Languages aria-hidden="true" />
                    双语
                </span>
                <span className="mask-option">
                    <Square aria-hidden="true" />
                    挡字幕
                </span>
                <span>
                    <Volume2 aria-hidden="true" />
                    100
                </span>
                <AudioLines aria-hidden="true" />
                <Pin aria-hidden="true" />
                <Maximize aria-hidden="true" />
            </div>
        </div>
    );
}

/** 按真实字幕顺序排版，右栏滚动到当前句附近，窄屏使用隐藏侧栏的布局。 */
export function Playback() {
    return (
        <div className="playback">
            <div className="stage">
                <div className="film">
                    <img
                        alt="DashPlayer 双语字幕播放界面，视频中两位访谈嘉宾坐在录音室的红沙发上相视而笑"
                        src="/frames/interview.webp"
                        fetchPriority="high"
                    />
                    <PlaybackBar />
                </div>
                <div className="caption-area">
                    <div>
                        You know, so so because I knew he had a long <em>flight</em>, right?
                    </div>
                    <small>{lines[currentLine][1]}</small>
                    <span>
                        <Mic aria-hidden="true" />
                        <Bookmark aria-hidden="true" />
                        <History aria-hidden="true" />
                        <GraduationCap aria-hidden="true" />
                    </span>
                </div>
            </div>
            <div className="sentences">
                {lines.map(([line, zh], i) => (
                    <div className={i === currentLine ? 'now-speaking' : ''} key={line}>
                        {i === currentLine && <AudioLines aria-hidden="true" />}
                        {line}
                        <small>{zh}</small>
                    </div>
                ))}
                <aside>
                    <LocateFixed aria-hidden="true" />
                    <LayoutGrid aria-hidden="true" />
                </aside>
            </div>
        </div>
    );
}
