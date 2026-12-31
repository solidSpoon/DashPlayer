import { Bookmark, RefreshCw, Volume2 } from 'lucide-react';

/** 复刻实拍词典的音标、词义、语境和例句层级，背景只露出画面两侧。 */
export function WordCard() {
    return (
        <>
            <div className="paint">
                <img alt="悬停语境查词卡片，结合视频字幕解释 firm 在句中的意思" src="/frames/paint.webp" />
                <img aria-hidden="true" alt="" src="/frames/brush.webp" />
            </div>
            <div className="word-line">
                … I’m a <mark>firm</mark> believer that a yellow kitchen …
            </div>
            <div className="definition">
                <div className="tool-line">
                    <b>firm</b>
                    <Volume2 aria-hidden="true" />
                    <span>/fɜːm/</span>
                    <i className="grow" />
                    <Bookmark aria-hidden="true" fill="currentColor" className="green" />
                    <RefreshCw aria-hidden="true" />
                </div>
                <div className="meaning">
                    <i>n.</i> 公司
                </div>
                <div className="meaning">
                    <i>adj.</i> 坚固的；坚定的
                </div>
                <div className="context-title">
                    <span className="green">firm</span>　坚定的
                </div>
                <div>
                    这里的 firm 修饰 believer，a firm believer 指坚信某个观点的人；后面的 that
                    从句说明所相信的内容，即黄色的厨房就是快乐的厨房。
                </div>
                <div className="quote">
                    Also, we're uh painting everything yellow because I'm a <mark>firm</mark> believer that a
                    yellow kitchen is a happy kitchen. <Volume2 aria-hidden="true" />
                </div>
                <div className="translation">
                    还有，呃，我们把所有东西都刷成黄色了，因为我坚信黄色的厨房才是快乐的厨房。
                </div>
            </div>
        </>
    );
}
