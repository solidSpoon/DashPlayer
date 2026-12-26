/** 观看记录的展示数据。 */
type WatchHistoryVO = {
    id: string;
    basePath: string;
    fileName: string;
    /**
     * 实际用于播放的文件路径；命中受管修复缓存时指向缓存产物，否则缺省（回退 basePath + fileName）。
     */
    playbackPath?: string;
    isFolder: boolean;
    updatedAt: Date;
    /** 秒数，列表尚未探测或轻量详情未请求时为零。 */
    duration: number;
    current_position: number;
    srtFile: string;
    playing: boolean;
    /**
     * 用户是否手动设置过播客模式；未设置过时该字段为 null。
     */
    podcastModeUserSet: boolean | null;
    /**
     * 用户手动选择的播客模式（true=播客模式，false=普通模式）；未设置过时为 null。
     */
    podcastModeManual: boolean | null;
};
export default WatchHistoryVO;
