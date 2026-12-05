/**
 * 媒体编码能力签名与 RFC 6381 MIME 字符串拼装（纯逻辑，无副作用）。
 *
 * 用于替代仅靠裸编码名（如 `h264`）缓存播放能力的脆弱方案：
 * 把 `codec + profile + pix_fmt` 组合成完整签名，防止 10-bit 动漫或异常流
 * 污染整台机器对普通 8-bit 影片的播放能力判断，并为 `navigator.mediaCapabilities.decodingInfo`
 * 提供标准的 `contentType` 字符串。
 */

/** 规范化拼接视频能力签名用的缺失字段占位符。 */
const UNKNOWN_SEGMENT = 'unknown';

/**
 * 规范化字符串段：去首尾空白并转小写，空值用占位符代替。
 *
 * @param value 原始字段。
 * @returns 规范化片段。
 */
function normalizeSegment(value?: string | null): string {
    const trimmed = (value ?? '').trim().toLowerCase();
    return trimmed.length > 0 ? trimmed : UNKNOWN_SEGMENT;
}

/**
 * 生成视频流能力签名。
 *
 * 格式为 `<codec>:<profile>:<pixFmt>`，例如 `h264:high:yuv420p` 或 `h264:high 10:yuv420p10le`。
 * 缺省部分用 `unknown` 填充，确保不同位深和色度采样不会互相覆盖。
 *
 * @param info 视频流关键属性。
 * @returns 规范化签名；缺少视频编码名时返回 `undefined`。
 */
export function buildVideoCapabilitySignature(info: {
    codec?: string;
    profile?: string;
    pixFmt?: string;
}): string | undefined {
    const codec = (info.codec ?? '').trim().toLowerCase();
    if (codec.length === 0) {
        return undefined;
    }
    return `${codec}:${normalizeSegment(info.profile)}:${normalizeSegment(info.pixFmt)}`;
}

/**
 * 生成音频流能力签名。
 *
 * 格式为 `<codec>:<channelBucket>`（`mono` / `stereo` / `multich` / `unknown`），
 * 区分双声道 AAC 与多声道 AAC/AC3。
 *
 * @param info 音频流关键属性。
 * @returns 规范化签名；缺少音频编码名时返回 `undefined`。
 */
export function buildAudioCapabilitySignature(info: {
    codec?: string;
    channels?: number;
}): string | undefined {
    const codec = (info.codec ?? '').trim().toLowerCase();
    if (codec.length === 0) {
        return undefined;
    }
    let channelBucket = UNKNOWN_SEGMENT;
    if (typeof info.channels === 'number' && info.channels > 0) {
        if (info.channels === 1) {
            channelBucket = 'mono';
        } else if (info.channels === 2) {
            channelBucket = 'stereo';
        } else {
            channelBucket = 'multich';
        }
    }
    return `${codec}:${channelBucket}`;
}

/**
 * 根据色彩传输特性判断是否属于 HDR（PQ / HLG）视频。
 *
 * @param colorTransfer ffprobe 报告的 `color_transfer`。
 * @returns 属于 `smpte2084` 或 `arib-std-b67` 时返回 `true`。
 */
export function isHdrTransfer(colorTransfer?: string): boolean {
    const normalized = (colorTransfer ?? '').trim().toLowerCase();
    return normalized === 'smpte2084' || normalized === 'arib-std-b67';
}

/**
 * 判断像素格式或 Profile 是否明确为 10-bit 或更高位深。
 *
 * @param profile 视频 Profile。
 * @param pixFmt 像素格式。
 * @returns 属于高位深时返回 `true`。
 */
function is10BitStream(profile?: string, pixFmt?: string): boolean {
    const p = (profile ?? '').toLowerCase();
    const f = (pixFmt ?? '').toLowerCase();
    return p.includes('10') || f.includes('10le') || f.includes('10be') || f.includes('p010');
}

/**
 * 将 ffprobe 报告的 H.264 profile/pixFmt 映射为 RFC 6381 `profile_idc + constraint` 十六进制。
 *
 * @param profile H.264 Profile。
 * @param pixFmt 像素格式。
 * @returns 四位十六进制前缀（例如 `6400`）。
 */
function resolveAvcProfileHex(profile?: string, pixFmt?: string): string {
    const p = (profile ?? '').toLowerCase();
    const f = (pixFmt ?? '').toLowerCase();
    if (p.includes('4:4:4') || p.includes('444') || f.includes('444')) {
        return 'f400';
    }
    if (p.includes('4:2:2') || p.includes('422') || f.includes('422')) {
        return '7a00';
    }
    if (is10BitStream(profile, pixFmt)) {
        return '6e00';
    }
    if (p.includes('constrained baseline')) {
        return '42e0';
    }
    if (p.includes('baseline')) {
        return '4200';
    }
    if (p.includes('extended')) {
        return '5800';
    }
    if (p.includes('main')) {
        return '4d00';
    }
    return '6400';
}

/**
 * 将 ffprobe 报告的 level 整数转换为两位十六进制（默认 40 即 Level 4.0）。
 *
 * @param level ffprobe 报告的 level（例如 40、41、51）。
 * @returns 两位十六进制字符串。
 */
function formatAvcLevelHex(level?: number): string {
    const clamped = typeof level === 'number' && Number.isFinite(level) && level > 0 && level <= 255
        ? Math.round(level)
        : 40;
    return clamped.toString(16).padStart(2, '0');
}

/**
 * 为 `navigator.mediaCapabilities.decodingInfo` 拼装视频 MIME + RFC 6381 `contentType`。
 *
 * @param info 视频编码、Profile、Level 与像素格式。
 * @returns 标准 `contentType` 字符串；无法映射时返回 `undefined`。
 */
export function buildVideoContentType(info: {
    codec?: string;
    profile?: string;
    level?: number;
    pixFmt?: string;
}): string | undefined {
    const codec = (info.codec ?? '').trim().toLowerCase();
    if (codec.length === 0) {
        return undefined;
    }

    switch (codec) {
        case 'h264': {
            const profileHex = resolveAvcProfileHex(info.profile, info.pixFmt);
            const levelHex = formatAvcLevelHex(info.level);
            return `video/mp4; codecs="avc1.${profileHex}${levelHex}"`;
        }
        case 'hevc': {
            // ffprobe 的 HEVC level 常见为 120（Level 4.0 = 4 * 30）或 150（Level 5.0）。
            const hevcLevel = typeof info.level === 'number' && Number.isFinite(info.level) && info.level > 0
                ? Math.round(info.level)
                : 120;
            const isMain10 = is10BitStream(info.profile, info.pixFmt);
            return isMain10
                ? `video/mp4; codecs="hvc1.2.4.L${hevcLevel}.90"`
                : `video/mp4; codecs="hvc1.1.6.L${hevcLevel}.90"`;
        }
        case 'vp8':
            return 'video/webm; codecs="vp8"';
        case 'vp9': {
            const bitDepth = is10BitStream(info.profile, info.pixFmt) ? '10' : '08';
            const profileNum = bitDepth === '10' ? '02' : '00';
            return `video/webm; codecs="vp09.${profileNum}.41.${bitDepth}"`;
        }
        case 'av1': {
            const bitDepth = is10BitStream(info.profile, info.pixFmt) ? '10' : '08';
            return `video/mp4; codecs="av01.0.08M.${bitDepth}"`;
        }
        default:
            return undefined;
    }
}

/**
 * 为 `navigator.mediaCapabilities.decodingInfo` 拼装音频 MIME + `contentType`。
 *
 * @param codec ffprobe 报告的音频编码名。
 * @returns 标准 `contentType` 字符串；无法映射时返回 `undefined`。
 */
export function buildAudioContentType(codec?: string): string | undefined {
    const normalized = (codec ?? '').trim().toLowerCase();
    switch (normalized) {
        case 'aac':
            return 'audio/mp4; codecs="mp4a.40.2"';
        case 'mp3':
            return 'audio/mpeg';
        case 'opus':
            return 'audio/webm; codecs="opus"';
        case 'vorbis':
            return 'audio/webm; codecs="vorbis"';
        case 'flac':
            return 'audio/flac';
        case 'alac':
            return 'audio/mp4; codecs="alac"';
        case 'ac3':
            return 'audio/mp4; codecs="ac-3"';
        case 'eac3':
            return 'audio/mp4; codecs="ec-3"';
        default:
            return undefined;
    }
}
