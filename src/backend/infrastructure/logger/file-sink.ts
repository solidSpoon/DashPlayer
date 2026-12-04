import fs from 'node:fs';
import path from 'node:path';

import type { SimpleLevel } from '@/common/log/simple-types';

/** 单个日志文件的默认上限（4 MiB），超过即归档为带序号文件。 */
export const DEFAULT_LOG_FILE_MAX_BYTES = 4 * 1024 * 1024;
/** 日志目录默认总容量预算（128 MiB），超出后按修改时间升序删除已归档文件。 */
export const DEFAULT_LOG_DIR_BUDGET_BYTES = 128 * 1024 * 1024;
/** 日志文件默认保留天数。 */
export const DEFAULT_LOG_RETENTION_DAYS = 14;
/** 轮转后触发预算清理的默认防抖/节流间隔（毫秒）。 */
export const DEFAULT_PRUNE_COOLDOWN_MS = 2000;
/**
 * 匹配默认 `main` 前缀的全部受管日志文件名：当天主文件、序号归档与历史 `.old` 文件。
 */
export const LOG_FILE_PATTERN = /^main-\d{4}-\d{2}-\d{2}(?:\.\d+)?(?:\.old)?\.(?:jsonl|log)$/;

/** 受管日志文件的磁盘条目快照。 */
interface LogFileEntry {
    /** 绝对路径。 */
    fullPath: string;
    /** 文件字节数。 */
    size: number;
    /** 最后修改时间（毫秒）。 */
    mtimeMs: number;
}

/** 文件落盘引擎配置。 */
export interface LogFileSinkOptions {
    /** 日志根目录绝对路径。 */
    logDir: string;
    /** 日志文件名前缀，默认 `main`。 */
    prefix?: string;
    /** 单文件字节上限，默认 4 MiB。 */
    maxFileBytes?: number;
    /** 目录总预算字节数，默认 128 MiB。 */
    dirBudgetBytes?: number;
    /** 日志保留天数，默认 14 天。 */
    retentionDays?: number;
    /** 轮转后触发预算清理的最小合并间隔（毫秒）；传入 <= 0 时轮转后立即同步清理。 */
    pruneCooldownMs?: number;
    /** 获取当前时间的函数，默认 `() => new Date()`，便于测试控制跨天。 */
    now?: () => Date;
    /** 生成 logger 自身事件（轮转/落盘失败补记）的单行 JSON。 */
    formatSelfRecord: (level: SimpleLevel, msg: string, data: unknown) => string;
    /** 清理过程异常回调；若未提供则忽略。 */
    onPruneError?: (error: unknown) => void;
}

/** 日志文件落盘引擎能力。 */
export interface LogFileSink {
    /** 追加写入单行 JSON，并在超出单文件上限时自动归档与触发预算清理。 */
    writeLine: (line: string) => void;
    /** 清理过期或超出目录容量预算的历史日志文件。 */
    pruneOldLogs: (days?: number, budgetBytes?: number) => void;
    /** 释放内部定时器（进程退出或测试收尾时调用）。 */
    dispose: () => void;
}

/**
 * 将字符串中的正则特殊字符转义。
 * @param raw 原始前缀文本。
 * @returns 可安全拼入正则表达式的字符串。
 */
function escapeRegExp(raw: string): string {
    return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 格式化本地日期为 `YYYY-MM-DD`。
 * @param date 目标时间。
 * @returns 本地日期字符串。
 */
function formatLocalDay(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * 创建带序号轮转、单调递增编号、故障自愈补记与实时预算清理的 JSONL 文件落盘引擎。
 * @param options 落盘与预算配置。
 * @returns 文件落盘引擎实例。
 */
export function createLogFileSink(options: LogFileSinkOptions): LogFileSink {
    const logDir = options.logDir;
    const prefix = options.prefix ?? 'main';
    const maxFileBytes = options.maxFileBytes ?? DEFAULT_LOG_FILE_MAX_BYTES;
    const dirBudgetBytes = options.dirBudgetBytes ?? DEFAULT_LOG_DIR_BUDGET_BYTES;
    const retentionDays = options.retentionDays ?? DEFAULT_LOG_RETENTION_DAYS;
    const pruneCooldownMs = options.pruneCooldownMs ?? DEFAULT_PRUNE_COOLDOWN_MS;
    const now = options.now ?? (() => new Date());

    const escapedPrefix = escapeRegExp(prefix);
    const managedFilePattern = new RegExp(`^${escapedPrefix}-\\d{4}-\\d{2}-\\d{2}(?:\\.\\d+)?(?:\\.old)?\\.(?:jsonl|log)$`);

    let dirEnsured = false;
    let liveDay = '';
    let liveFilePath = '';
    let liveBytes = 0;
    /** 当前日期的下一个归档序号，保持单调递增，避免旧归档被删后填洞导致时间线乱序。 */
    let nextArchiveSeq = 1;
    let pendingWriteFailure: { error: unknown; count: number } | null = null;
    let isFlushingWriteFailure = false;
    let pruneTimer: ReturnType<typeof setTimeout> | null = null;

    /**
     * 延迟创建日志目录，避免仅导入模块时产生文件系统副作用。
     */
    function ensureDir(): void {
        if (dirEnsured) {
            return;
        }
        fs.mkdirSync(logDir, { recursive: true });
        dirEnsured = true;
    }

    /**
     * 扫描指定日期目录下已有的最大归档序号，保证重启或跨天后序号严格接续递增。
     * @param day `YYYY-MM-DD` 格式的本地日期。
     * @returns 下一个可用归档序号。
     */
    function scanNextArchiveSeq(day: string): number {
        const archivePattern = new RegExp(`^${escapedPrefix}-${escapeRegExp(day)}\\.(\\d+)\\.jsonl$`);
        let maxSeq = 0;
        for (const file of fs.readdirSync(logDir)) {
            const match = archivePattern.exec(file);
            if (!match) {
                continue;
            }
            const seq = Number.parseInt(match[1], 10);
            if (Number.isFinite(seq) && seq > maxSeq) {
                maxSeq = seq;
            }
        }
        return maxSeq + 1;
    }

    /**
     * 计算指定日期的主日志文件路径。
     * @param day 本地日期字符串。
     * @returns 主日志文件绝对路径。
     */
    function livePathForDay(day: string): string {
        return path.join(logDir, `${prefix}-${day}.jsonl`);
    }

    /**
     * 校准当前活动日志文件路径、字节计数与归档起始序号；跨天时自动切换。
     */
    function ensureLiveFile(): void {
        ensureDir();
        const day = formatLocalDay(now());
        if (day === liveDay && liveFilePath) {
            return;
        }
        liveDay = day;
        liveFilePath = livePathForDay(day);
        liveBytes = fs.existsSync(liveFilePath) ? fs.statSync(liveFilePath).size : 0;
        nextArchiveSeq = scanNextArchiveSeq(day);
    }

    /**
     * 调度轮转后的目录预算清理，突发刷屏时合并定时器，避免每次轮转重复全目录扫描。
     */
    function schedulePostRotatePrune(): void {
        if (pruneCooldownMs <= 0) {
            pruneOldLogs();
            return;
        }
        if (pruneTimer) {
            return;
        }
        pruneTimer = setTimeout(() => {
            pruneTimer = null;
            pruneOldLogs();
        }, pruneCooldownMs);
        pruneTimer.unref();
    }

    /**
     * 归档达到大小上限的主文件：重命名为 `<prefix>-<day>.<seq>.jsonl`，序号在同日内单调递增。
     */
    function rotateLiveFile(): void {
        const parsed = path.parse(liveFilePath);
        let seq = nextArchiveSeq;
        let archivedPath = path.join(parsed.dir, `${parsed.name}.${seq}${parsed.ext}`);
        while (fs.existsSync(archivedPath)) {
            seq += 1;
            archivedPath = path.join(parsed.dir, `${parsed.name}.${seq}${parsed.ext}`);
        }

        const bytes = liveBytes;
        fs.renameSync(liveFilePath, archivedPath);
        nextArchiveSeq = seq + 1;

        const archiveLine = `${options.formatSelfRecord('info', 'log archived', { archivedPath, bytes })}\n`;
        fs.appendFileSync(liveFilePath, archiveLine);
        liveBytes = Buffer.byteLength(archiveLine, 'utf8');

        schedulePostRotatePrune();
    }

    /**
     * 暂存一次落盘或归档失败，待文件系统恢复后补记。
     * @param error 文件系统异常。
     */
    function recordWriteFailure(error: unknown): void {
        dirEnsured = false;
        pendingWriteFailure = pendingWriteFailure
            ? { error, count: pendingWriteFailure.count + 1 }
            : { error, count: 1 };
    }

    /**
     * 落盘恢复成功后补记此前累计的落盘失败，保证日志系统自身异常有据可查。
     */
    function flushPendingWriteFailure(): void {
        if (isFlushingWriteFailure || !pendingWriteFailure) {
            return;
        }
        const failure = pendingWriteFailure;
        pendingWriteFailure = null;
        isFlushingWriteFailure = true;
        try {
            const line = `${options.formatSelfRecord('error', 'log write failed', {
                error: failure.error,
                failedCount: failure.count,
            })}\n`;
            fs.appendFileSync(liveFilePath, line);
            liveBytes += Buffer.byteLength(line, 'utf8');
        } catch {
            pendingWriteFailure = failure;
        } finally {
            isFlushingWriteFailure = false;
        }
    }

    /**
     * 追加写入一行 JSON；超出单文件上限时先轮转，再写入当前行。
     * @param line 单行 JSON 字符串（不含末尾换行）。
     */
    function writeLine(line: string): void {
        try {
            ensureLiveFile();
            const entryText = `${line}\n`;
            const bytes = Buffer.byteLength(entryText, 'utf8');
            if (liveBytes + bytes > maxFileBytes && liveBytes > 0) {
                rotateLiveFile();
            }
            fs.appendFileSync(liveFilePath, entryText);
            liveBytes += bytes;
        } catch (error) {
            recordWriteFailure(error);
            return;
        }
        flushPendingWriteFailure();
    }

    /**
     * 列出受管日志文件条目快照。
     * @returns 目录中所有受管日志文件信息。
     */
    function listManagedLogFiles(): LogFileEntry[] {
        if (!fs.existsSync(logDir)) {
            return [];
        }
        return fs.readdirSync(logDir)
            .filter((file) => managedFilePattern.test(file))
            .map((file) => {
                const fullPath = path.join(logDir, file);
                const fileStat = fs.statSync(fullPath);
                return { fullPath, size: fileStat.size, mtimeMs: fileStat.mtimeMs };
            });
    }

    /**
     * 删除超过保留期或超出目录容量预算的历史归档文件，当天正在写入的主文件永不删除。
     * @param days 保留天数，默认使用实例配置。
     * @param budgetBytes 目录容量预算字节数，默认使用实例配置。
     */
    function pruneOldLogs(days = retentionDays, budgetBytes = dirBudgetBytes): void {
        const keepMs = days * 24 * 60 * 60 * 1000;
        const currentMs = now().getTime();
        const currentLiveFile = livePathForDay(formatLocalDay(now()));

        try {
            let totalBytes = 0;
            const retained: LogFileEntry[] = [];

            for (const entry of listManagedLogFiles()) {
                const expired = currentMs - entry.mtimeMs > keepMs;
                if (expired && entry.fullPath !== currentLiveFile) {
                    fs.unlinkSync(entry.fullPath);
                    continue;
                }
                totalBytes += entry.size;
                retained.push(entry);
            }

            if (totalBytes <= budgetBytes) {
                return;
            }

            const archivable = retained
                .filter((entry) => entry.fullPath !== currentLiveFile)
                .sort((a, b) => a.mtimeMs - b.mtimeMs);

            for (const entry of archivable) {
                if (totalBytes <= budgetBytes) {
                    break;
                }
                fs.unlinkSync(entry.fullPath);
                totalBytes -= entry.size;
            }
        } catch (error) {
            options.onPruneError?.(error);
        }
    }

    /**
     * 释放延迟清理定时器。
     */
    function dispose(): void {
        if (pruneTimer) {
            clearTimeout(pruneTimer);
            pruneTimer = null;
        }
    }

    return { writeLine, pruneOldLogs, dispose };
}
