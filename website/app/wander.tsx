'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, Clock, Menu, MoreHorizontal, Repeat1, Volume2 } from 'lucide-react';
import './wander.css';

const clips = [
    {
        word: 'curious',
        meaning: '/ˈkjʊriəs/　好奇的',
        before: '… please don’t talk to me about titles.',
        sentence: 'Okay, we can talk about titles. I was just curious.',
        translation: '好吧，我们可以聊聊片名。我只是有点好奇。',
        after: 'Yeah, how do you come to them?',
    },
    {
        word: 'reality',
        meaning: '/riˈæləti/　现实，实际情况',
        before: 'If you own a home, you’d think rising prices would make you better off.',
        sentence: 'But the reality is you always have to live somewhere.',
        translation: '但现实是，你总得有个地方住。',
        after: 'So if you sell your overpriced home, you’re just gonna have to buy another one.',
    },
    {
        word: 'beneficial',
        meaning: '/ˌbenɪˈfɪʃəl/　有益的，有用的',
        before: 'Also, I thought that I would have to make new friends to replace these stainless steel ones, but I realized that I could just pry the covers off.',
        sentence: 'I love when buying cheap stuff turns out to be uh surprisingly beneficial.',
        translation: '买来的便宜货居然这么有用，我就喜欢这种惊喜。',
        after: 'There we go.',
    },
];

/** 手机里的视频、字幕和词义整体上滑，侧栏固定。只播放当前片段，下一段提前显示封面。 */
export function Wander() {
    const screen = useRef<HTMLDivElement>(null);
    const [index, setIndex] = useState(0);
    const [visible, setVisible] = useState(false);
    const [sliding, setSliding] = useState(false);
    const [ended, setEnded] = useState(false);

    useEffect(() => {
        const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
        let inView = false;
        /** 同时考虑视口、标签页和系统偏好，离屏时停止播放和换词。 */
        function syncVisibility() {
            setVisible(inView && !document.hidden && !motion.matches);
        }
        const observer = new IntersectionObserver(
            ([entry]) => {
                inView = entry.intersectionRatio >= 0.35;
                syncVisibility();
            },
            { threshold: 0.35 },
        );
        observer.observe(screen.current!);
        document.addEventListener('visibilitychange', syncVisibility);
        motion.addEventListener('change', syncVisibility);
        return () => {
            observer.disconnect();
            document.removeEventListener('visibilitychange', syncVisibility);
            motion.removeEventListener('change', syncVisibility);
        };
    }, []);

    useEffect(() => {
        if (!visible || sliding) return;
        if (ended) {
            const timer = window.setTimeout(() => setSliding(true), 750);
            return () => window.clearTimeout(timer);
        }
        const video = screen.current!.querySelector('video')!;
        video.muted = true;
        video.play().catch((error: DOMException) => {
            if (error.name !== 'AbortError') console.error('词汇漫游静音演示播放失败', error);
        });
        return () => video.pause();
    }, [visible, index, sliding, ended]);

    /** 滑动完成才轮换片段，复用已经进场的画面，避免黑帧。 */
    function advance() {
        setIndex((current) => (current + 1) % clips.length);
        setEnded(false);
        setSliding(false);
    }

    return (
        <figure
            className="wander"
            role="img"
            aria-label="手机词汇漫游静音演示，原片、双语字幕和高亮生词一起向上滑动。"
        >
            <div className="handset" aria-hidden="true">
                <div className="screen" ref={screen} data-visible={visible}>
                    <div className="reel-track" data-sliding={sliding} onAnimationEnd={advance}>
                        {[clips[index], clips[(index + 1) % clips.length]].map((clip, slot) => {
                            const [left, right] = clip.sentence.split(clip.word);
                            return (
                                <div className="reel" key={clip.word}>
                                    <video
                                        poster={'/wander/' + clip.word + '.jpg'}
                                        src={'/wander/' + clip.word + '.mp4'}
                                        muted
                                        playsInline
                                        preload="none"
                                        disablePictureInPicture
                                        onEnded={slot === 0 ? () => setEnded(true) : undefined}
                                    />
                                    <div className="subtitles">
                                        <div className="gloss">{clip.meaning}</div>
                                        <small>{clip.before}</small>
                                        <div lang="en">
                                            {left}
                                            <mark>{clip.word}</mark>
                                            {right}
                                        </div>
                                        <div className="zh">{clip.translation}</div>
                                        <small>{clip.after}</small>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                    <div className="wordbar">
                        <Menu />
                        <b>{clips[index].word}</b>
                        <Volume2 />
                        <span>
                            正常
                            <ChevronDown />
                        </span>
                        <MoreHorizontal />
                    </div>
                    <div className="rail">
                        <span>
                            <CheckCircle2 />
                            已熟悉
                        </span>
                        <span>
                            <Clock />
                            稍后看
                        </span>
                        <span>
                            <Repeat1 />
                            单句
                        </span>
                        <span>
                            <b>1×</b>倍速
                        </span>
                        <span>
                            <ChevronDown />
                            下一个
                        </span>
                    </div>
                </div>
            </div>
        </figure>
    );
}
