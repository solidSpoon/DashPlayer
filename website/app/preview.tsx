import { WordCard } from './closeups';
import { Playback } from './playback';
import { PreviewZoom } from './interactive';
import './preview.css';

/** 只有首屏播放器提供放大操作，静态词卡直接展示实际释义和例句。 */
export function PlayerPreview() {
    return (
        <PreviewZoom
            label="DashPlayer 双语字幕播放界面，录音室双人访谈画面下方显示当前句和译文，宽屏右侧同步显示字幕列表。"
            frame="player"
        >
            <div aria-hidden="true" className="art">
                <Playback />
            </div>
        </PreviewZoom>
    );
}

/** 用单一描述概括查词示意，装饰性工具栏不参与焦点导航。 */
export function DictionaryPreview() {
    return (
        <figure
            className="shot"
            role="img"
            aria-label="悬停查词示例。firm 修饰 believer，a firm believer 指坚信某个观点的人。"
        >
            <div className="art" aria-hidden="true">
                <WordCard />
            </div>
        </figure>
    );
}
