import './PlaybackCover.css';

/** 为当前条目的封面叠加声波，随同一列表的预览播放状态律动，暂停时保持静止。 */
export default function PlaybackCover() {
    return (
        <span className="playback-cover" aria-hidden="true">
            <i /><i /><i /><i /><i />
        </span>
    );
}
