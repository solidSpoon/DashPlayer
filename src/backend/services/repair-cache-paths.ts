import { createHash } from 'crypto';
import path from 'path';

/**
 * 播放修复缓存路径的纯计算规则（不做任何磁盘 I/O）。
 *
 * 产物集中放在媒体库下的 `repair_cache/` 目录中，以源文件规范化绝对路径的 SHA-256 前缀
 * 作为稳定缓存键，从而彻底避免向用户原始媒体目录写入 `.html5.mp4` 副本。
 */

/** 写入过程中的临时后缀，避免未完成产物被当成有效缓存。 */
const PART_SUFFIX = '.part';

/** 修复版伴生元数据文件名后缀，用于在总账页还原源文件路径与所用配方。 */
const META_SUFFIX = '.meta.json';

/**
 * 播放修复缓存的一组固定输出路径。
 */
export interface RepairCachePaths {
    /** 最终可播缓存文件（`.mp4` 或 `.m4a`）。 */
    outputPath: string;
    /** 写入中的临时文件路径（`<outputPath>.part`）。 */
    tempPath: string;
    /** 提取出的内嵌文本字幕路径（`<key>.srt`）。 */
    subtitlePath: string;
    /** 伴生元文件路径（`<key>.meta.json`）。 */
    metadataPath: string;
}

/**
 * 规范化源文件路径，作为缓存键的稳定输入。
 *
 * Windows 路径大小写与斜杠风格可能混用，统一转换后再哈希。
 *
 * @param sourcePath 源媒体绝对路径。
 * @returns 规范化路径。
 */
function normalizeSourcePathForHash(sourcePath: string): string {
    const resolved = path.resolve(sourcePath);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * 计算源文件对应的缓存键（24 位十六进制 SHA-256 前缀）。
 *
 * @param sourcePath 源媒体绝对路径。
 * @returns 缓存键。
 */
export function buildRepairCacheKey(sourcePath: string): string {
    return createHash('sha256')
        .update(normalizeSourcePathForHash(sourcePath))
        .digest('hex')
        .slice(0, 24);
}

/**
 * 计算源文件在受管缓存目录中的产物、临时文件与提取字幕路径。
 *
 * @param cacheDir 受管缓存目录绝对路径。
 * @param sourcePath 源媒体绝对路径。
 * @param isAudio 是否为纯音频（无可用视频流）。
 * @returns 固定输出路径集合。
 */
export function getRepairCachePaths(
    cacheDir: string,
    sourcePath: string,
    isAudio: boolean,
): RepairCachePaths {
    const key = buildRepairCacheKey(sourcePath);
    const ext = isAudio ? '.m4a' : '.mp4';
    const outputPath = path.join(cacheDir, `${key}${ext}`);
    return {
        outputPath,
        tempPath: `${outputPath}${PART_SUFFIX}`,
        subtitlePath: path.join(cacheDir, `${key}.srt`),
        metadataPath: path.join(cacheDir, `${key}${META_SUFFIX}`),
    };
}

/**
 * 列出源文件在缓存目录中可能存在的所有媒体产物候选路径（视频 `.mp4` 与纯音频 `.m4a`）。
 *
 * 查找缓存时无需先跑 ffprobe：纯音频也可能伪装在 `.mkv` 容器里，两个后缀各查一次即可。
 *
 * @param cacheDir 受管缓存目录绝对路径。
 * @param sourcePath 源媒体绝对路径。
 * @returns 候选产物路径列表（优先 `.mp4`，其次 `.m4a`）。
 */
export function getRepairCacheCandidateOutputs(cacheDir: string, sourcePath: string): [string, string] {
    const key = buildRepairCacheKey(sourcePath);
    return [
        path.join(cacheDir, `${key}.mp4`),
        path.join(cacheDir, `${key}.m4a`),
    ];
}

/**
 * 根据任意缓存文件（或临时路径）算出对应的 `.srt` 字幕缓存路径。
 *
 * @param cacheDir 受管缓存目录绝对路径。
 * @param sourcePath 源媒体绝对路径。
 * @returns 字幕缓存文件路径。
 */
export function getRepairCacheSubtitlePath(cacheDir: string, sourcePath: string): string {
    const key = buildRepairCacheKey(sourcePath);
    return path.join(cacheDir, `${key}.srt`);
}

/**
 * 计算源文件在受管目录中对应的伴生元数据文件路径（`<key>.meta.json`）。
 *
 * @param cacheDir 受管目录绝对路径。
 * @param sourcePath 源媒体绝对路径。
 * @returns 元数据文件路径。
 */
export function getRepairCacheMetadataPath(cacheDir: string, sourcePath: string): string {
    const key = buildRepairCacheKey(sourcePath);
    return path.join(cacheDir, `${key}${META_SUFFIX}`);
}

/**
 * 校验目标路径是否严格位于受管修复缓存目录内，防止删除接口误删外部文件或源文件。
 *
 * @param cacheDir 受管缓存目录绝对路径。
 * @param targetPath 待校验路径。
 * @returns 路径位于缓存目录内部时返回 `true`。
 */
export function isManagedRepairCachePath(cacheDir: string, targetPath: string): boolean {
    const resolvedDir = path.resolve(cacheDir);
    const resolvedTarget = path.resolve(targetPath);
    const relative = path.relative(resolvedDir, resolvedTarget);
    if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
        return false;
    }
    return true;
}

/**
 * 判断缓存目录下的文件名是否属于临时写入文件（`.part`）。
 *
 * @param fileName 文件名。
 * @returns 为 `.part` 临时文件时返回 `true`。
 */
export function isRepairTempFileName(fileName: string): boolean {
    return fileName.toLowerCase().endsWith(PART_SUFFIX);
}

/**
 * 判断文件名是否属于伴生元数据文件（`.meta.json`）。
 *
 * @param fileName 文件名。
 * @returns 为 `.meta.json` 元数据文件时返回 `true`。
 */
export function isRepairMetadataFileName(fileName: string): boolean {
    return fileName.toLowerCase().endsWith(META_SUFFIX);
}

/**
 * 判断文件名是否属于已完成的修复版媒体产物（`.mp4` 或 `.m4a`，不含 `.part`）。
 *
 * @param fileName 文件名。
 * @returns 为有效媒体产物文件名时返回 `true`。
 */
export function isRepairMediaFileName(fileName: string): boolean {
    const lower = fileName.toLowerCase();
    return (lower.endsWith('.mp4') || lower.endsWith('.m4a')) && !lower.endsWith(PART_SUFFIX);
}
