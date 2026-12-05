import path from 'path';
import type {
    LearnedCapabilityOverlay,
    Mp3BitrateMode,
    RepairEffortTier,
    RepairReason,
    RepairRecipe,
} from '@/common/contracts/playback-repair';
import MediaUtil from '@/common/utils/MediaUtil';
import { isHdrTransfer } from '@/common/utils/media-codec-string';

/**
 * 播放修复的判定规则（纯逻辑，不做任何 I/O）。
 *
 * 判定顺序遵循「先看容器能不能在全平台打开，再看视频流编码/位深/色彩/标签能否解码，
 * 最后看音频流能否解码出声」，不再按扩展名一刀切，也不再让 10-bit H.264 误判为可搬。
 */

/** 可以原样搬进 MP4、且浏览器可解码的基础视频编码。 */
const COPYABLE_VIDEO_CODECS = new Set(['h264', 'hevc', 'vp8', 'vp9', 'av1']);

/**
 * H.264 仅 8-bit 4:2:0 才能被跨平台 Chromium 普遍硬解/软解。
 * High 10（10-bit）、4:2:2、4:4:4 必须重编码为 8-bit `yuv420p`。
 */
const COPYABLE_H264_PIX_FMTS = new Set(['yuv420p', 'yuvj420p', 'nv12']);

/** 可以原样搬进 MP4 且浏览器能直接解码出声的音频编码。 */
const COPYABLE_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus']);

/**
 * 纯音频文件在浏览器里可直接解码且定位准确的音频编码白名单。
 *
 * 注意：ALAC 在 Windows/Linux Chromium 下无法播放，AC3/DTS/WMA 普遍无法解码。
 */
const PLAYABLE_AUDIO_FILE_CODECS = new Set(['aac', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_s24le', 'pcm_f32le', 'mp3']);

/** Chromium 原生可以直接打开的视频容器扩展名（仍需进一步校验流编码与标签）。 */
const PLAYABLE_VIDEO_CONTAINERS = new Set(['.mp4', '.m4v', '.mov', '.webm']);

/** 需要更换容器但无需盲目重编视频的扩展名（如 MKV/AVI/FLV/WMV 等）。 */
const NON_HTML5_AUDIO_CONTAINERS = new Set(['.wma']);

/**
 * 判断视频编码基础名是否属于现代浏览器支持范畴。
 *
 * @param codec ffprobe 报告的视频编码名。
 * @returns 基础编码名在白名单内时返回 `true`。
 */
export function isCopyableVideoCodec(codec: string): boolean {
    return COPYABLE_VIDEO_CODECS.has(codec.trim().toLowerCase());
}

/**
 * 判断音频编码是否可以直接搬进 MP4 并在 Chromium 里解码出声。
 *
 * @param codec ffprobe 报告的音频编码名。
 * @returns 可以原样搬运时返回 `true`。
 */
export function isCopyableAudioCodec(codec: string): boolean {
    return COPYABLE_AUDIO_CODECS.has(codec.trim().toLowerCase());
}

/**
 * 判断视频流在当前位深/色度采样/Profile/HDR 维度上是否允许直接搬运而不重编码。
 *
 * @param facts 媒体流事实集合。
 * @returns 可以无损搬运视频流时返回 `true`。
 */
export function isCopyableVideoStream(facts: PlaybackFacts): boolean {
    const codec = (facts.videoCodec ?? '').trim().toLowerCase();
    if (codec === '' || !isCopyableVideoCodec(codec)) {
        return false;
    }

    const pixFmt = (facts.videoPixFmt ?? '').trim().toLowerCase();
    const profile = (facts.videoProfile ?? '').trim().toLowerCase();

    if (codec === 'h264') {
        if (pixFmt !== '' && !COPYABLE_H264_PIX_FMTS.has(pixFmt)) {
            return false;
        }
        if (profile.includes('10') || profile.includes('4:2:2') || profile.includes('422') || profile.includes('4:4:4') || profile.includes('444')) {
            return false;
        }
    }

    // 4:2:2 / 4:4:4 的 HEVC/VP9 在消费级设备硬解中普遍不支持。
    if (pixFmt.includes('422') || pixFmt.includes('444')) {
        return false;
    }

    // HDR（PQ/HLG）片源在普通 SDR 显示器或部分 WebView 上直接播放常出现灰屏或过曝，需要色调映射重编码。
    if (isHdrTransfer(facts.videoColorTransfer)) {
        return false;
    }

    return true;
}

/**
 * 判断修复配方的工作量分级。
 *
 * @param recipe 修复配方。
 * @returns `fast` / `medium` / `heavy`。
 */
export function estimateRepairEffort(recipe: RepairRecipe): RepairEffortTier {
    if (recipe === 'remux-copy' || recipe === 'audio-transcode') {
        return 'fast';
    }
    if (recipe === 'video-copy-audio-transcode') {
        return 'medium';
    }
    return 'heavy';
}

/**
 * 估算修复产物大致占用空间（字节），用于在开始前向用户给出存储预期。
 *
 * @param recipe 修复配方。
 * @param sourceSizeBytes 源文件大小（字节）。
 * @param durationSeconds 媒体时长（秒）。
 * @returns 估算产物大小（字节）；缺乏基础尺寸信息时返回 `undefined`。
 */
export function estimateOutputBytes(
    recipe: RepairRecipe,
    sourceSizeBytes?: number,
    durationSeconds?: number,
): number | undefined {
    if (recipe === 'remux-copy') {
        return sourceSizeBytes && sourceSizeBytes > 0 ? sourceSizeBytes : undefined;
    }
    if (recipe === 'audio-transcode') {
        if (durationSeconds && durationSeconds > 0) {
            // 128 kbps AAC 约 16 KB/s
            return Math.round(durationSeconds * 16 * 1024);
        }
        return sourceSizeBytes && sourceSizeBytes > 0 ? sourceSizeBytes : undefined;
    }
    if (recipe === 'video-copy-audio-transcode') {
        return sourceSizeBytes && sourceSizeBytes > 0 ? sourceSizeBytes : undefined;
    }
    if (durationSeconds && durationSeconds > 0) {
        // 1080p veryfast/硬编约 3~4 Mbps + 128k 音频 ≈ 450 KB/s，再受源体积约束避免低清源虚高。
        const durationEstimate = Math.round(durationSeconds * 450 * 1024);
        return sourceSizeBytes && sourceSizeBytes > 0
            ? Math.min(durationEstimate, Math.round(sourceSizeBytes * 1.15))
            : durationEstimate;
    }
    return sourceSizeBytes && sourceSizeBytes > 0 ? sourceSizeBytes : undefined;
}

/**
 * 判定修复所需的事实集合。
 */
export interface PlaybackFacts {
    /** 媒体文件名（含扩展名）。 */
    fileName: string;
    /** 容器内是否存在有效正片视频流（不含封面图）。 */
    hasVideoStream: boolean;
    /** 容器内是否存在音轨。 */
    hasAudioStream: boolean;
    /** ffprobe 报告的容器格式名。 */
    containerFormat?: string;
    /** 容器内视频编码；没有视频流时为空。 */
    videoCodec?: string;
    /** 视频 Profile（如 High、High 10）。 */
    videoProfile?: string;
    /** 视频像素格式（如 yuv420p、yuv420p10le）。 */
    videoPixFmt?: string;
    /** 视频流封装标签（如 avc1、hvc1、hev1）。 */
    videoCodecTag?: string;
    /** 视频色彩传输特性（如 smpte2084、arib-std-b67）。 */
    videoColorTransfer?: string;
    /** 容器内音频编码；没有音轨时为空。 */
    audioCodec?: string;
    /** 选中音轨的声道数。 */
    audioChannels?: number;
    /** MP3 的码率模式；非 MP3 文件为空。 */
    mp3BitrateMode?: Mp3BitrateMode;
}

/**
 * 判定结论。
 */
export interface RepairDecision {
    /** 是否需要修复。 */
    needsRepair: boolean;
    /** 结论原因。 */
    reason: RepairReason;
    /** 需要修复时给出的配方。 */
    recipe?: RepairRecipe;
}

/**
 * 判定修复配方；结合完整流元数据与本机实测学习覆盖层。
 *
 * 学习覆盖层只收紧不放松：实测不可解的完整签名会收紧修复配方，
 * 白名单外的编码不会因实测可解而放行。
 *
 * @param facts 判定所需事实。
 * @param learned 本机实测结论；无证据时传空。
 * @returns 判定结论。
 */
export function decideRepair(facts: PlaybackFacts, learned?: LearnedCapabilityOverlay): RepairDecision {
    const extension = path.extname(facts.fileName).toLowerCase();
    const audioCodec = (facts.audioCodec ?? '').trim().toLowerCase();
    const audioUnplayable = audioCodec !== '' && learned?.audio === 'unplayable';

    if (MediaUtil.isAudio(facts.fileName)) {
        if (NON_HTML5_AUDIO_CONTAINERS.has(extension)) {
            return { needsRepair: true, reason: 'unsupported-container', recipe: 'audio-transcode' };
        }
        if (extension === '.mp3') {
            if (facts.mp3BitrateMode === 'cbr') {
                return { needsRepair: false, reason: 'playable' };
            }
            return { needsRepair: true, reason: 'mp3-seek-imprecise', recipe: 'audio-transcode' };
        }
        if (audioUnplayable || (audioCodec !== '' && !PLAYABLE_AUDIO_FILE_CODECS.has(audioCodec))) {
            return { needsRepair: true, reason: 'unsupported-audio', recipe: 'audio-transcode' };
        }
        return { needsRepair: false, reason: 'playable' };
    }

    // 只有音轨的视频容器（如只装音乐的 MKV/MP4）：没有视频流，无需重编码视频。
    if (!facts.hasVideoStream) {
        if (audioUnplayable || (audioCodec !== '' && !isCopyableAudioCodec(audioCodec))) {
            return { needsRepair: true, reason: 'unsupported-audio', recipe: 'audio-transcode' };
        }
        if (!PLAYABLE_VIDEO_CONTAINERS.has(extension)) {
            return { needsRepair: true, reason: 'unsupported-container', recipe: 'audio-transcode' };
        }
        return { needsRepair: false, reason: 'playable' };
    }

    const videoPlayableBySpec = isCopyableVideoStream(facts) && learned?.video !== 'unplayable';
    if (!videoPlayableBySpec) {
        return { needsRepair: true, reason: 'undecodable-video', recipe: 'full-transcode' };
    }

    const audioPlayable = !audioUnplayable && (audioCodec === '' || isCopyableAudioCodec(audioCodec));
    if (!audioPlayable) {
        return { needsRepair: true, reason: 'unsupported-audio', recipe: 'video-copy-audio-transcode' };
    }

    // HEVC 装在 MP4/MOV 中却标成 hev1 时，macOS/Safari/iOS 会拒播，仅需 1 秒换标签 remux-copy。
    const isHevcHev1Tag = (facts.videoCodec ?? '').trim().toLowerCase() === 'hevc'
        && (facts.videoCodecTag ?? '').trim().toLowerCase() === 'hev1';
    if (!PLAYABLE_VIDEO_CONTAINERS.has(extension) || isHevcHev1Tag) {
        return { needsRepair: true, reason: 'unsupported-container', recipe: 'remux-copy' };
    }

    return { needsRepair: false, reason: 'playable' };
}
