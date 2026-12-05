// ".mp4,.webm,.wav,.srt"

import StrUtil from '@/common/utils/str-util';

export const SupportedVideoFormats = ['.mp4', '.avi', '.mov', '.wmv', '.flv', '.webm'];
export const UnsupportedVideoFormats = ['.mkv'];
export const SupportedAudioFormats = ['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.wma', '.aac'];
export const SupportedSubtitleFormats = ['.srt', '.vtt', '.ass'];
export const AllFormats = [...SupportedVideoFormats, ...UnsupportedVideoFormats, ...SupportedAudioFormats, ...SupportedSubtitleFormats];
export const SupportedFormats = [...SupportedVideoFormats, ...SupportedAudioFormats, ...SupportedSubtitleFormats];
/** 全部媒体文件（视频 + 音频，不含字幕），与 {@link MediaUtil.isMedia} 的判定范围一致。 */
export const MediaFormats = [...SupportedVideoFormats, ...UnsupportedVideoFormats, ...SupportedAudioFormats];
export default class MediaUtil {
    public static isSrt(path: string): boolean {
        if (StrUtil.isBlank(path)) {
            return false;
        }
        return path.toLowerCase().endsWith('.srt');
    }

    public static isVtt(path: string): boolean {
        if (StrUtil.isBlank(path)) {
            return false;
        }
        return path.toLowerCase().endsWith('.vtt');
    }

    public static isAss(path: string): boolean {
        if (StrUtil.isBlank(path)) {
            return false;
        }
        return path.toLowerCase().endsWith('.ass');
    }

    public static isSubtitle(path: string): boolean {
        return MediaUtil.isSrt(path) || MediaUtil.isVtt(path) || MediaUtil.isAss(path);
    }

    public static supported(path: string): boolean {
        if (StrUtil.isBlank(path)) {
            return false;
        }
        const lower = path.toLowerCase();
        return SupportedFormats.some(f => lower.endsWith(f));
    }

    public static isVideo(path: string): boolean {
        if (StrUtil.isBlank(path)) {
            return false;
        }
        const lower = path.toLowerCase();
        // SupportedVideoFormats and UnsupportedVideoFormats
        return [...SupportedVideoFormats, ...UnsupportedVideoFormats].some(f => lower.endsWith(f));
    }

    public static isAudio(path: string): boolean {
        if (StrUtil.isBlank(path)) {
            return false;
        }
        const lower = path.toLowerCase();
        return SupportedAudioFormats.some(f => lower.endsWith(f));
    }

    public static isMedia(path: string): boolean {
        return MediaUtil.isVideo(path) || MediaUtil.isAudio(path);
    }

    public static fileName(path: string): string {
        if (StrUtil.isBlank(path)) {
            return '';
        }
        const fileSeparator = path.lastIndexOf('/') > 0 ? '/' : '\\';
        return path.substring(path.lastIndexOf(fileSeparator) + 1);
    }
}
