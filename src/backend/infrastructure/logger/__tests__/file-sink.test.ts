import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createLogFileSink } from '@/backend/infrastructure/logger/file-sink';

describe('日志文件落盘与轮转预算引擎', () => {
    const tempDirs: string[] = [];

    function makeTempDir(): string {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-file-sink-'));
        tempDirs.push(dir);
        return dir;
    }

    afterEach(() => {
        for (const dir of tempDirs.splice(0)) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('超过单文件上限后按单调递增序号归档，删除旧归档后也不会回填旧序号', () => {
        const logDir = makeTempDir();
        const fixedNow = new Date(2026, 11, 5, 10, 0, 0);
        const sink = createLogFileSink({
            logDir,
            maxFileBytes: 240,
            dirBudgetBytes: 1024 * 1024,
            pruneCooldownMs: 0,
            now: () => fixedNow,
            formatSelfRecord: (level, msg, data) => JSON.stringify({ level, module: 'logger-rotate', msg, data }),
        });

        for (let i = 0; i < 6; i += 1) {
            sink.writeLine(JSON.stringify({ index: i, payload: 'x'.repeat(90) }));
        }

        const archive1 = path.join(logDir, 'main-2026-12-05.1.jsonl');
        const archive2 = path.join(logDir, 'main-2026-12-05.2.jsonl');
        expect(fs.existsSync(archive1)).toBe(true);
        expect(fs.existsSync(archive2)).toBe(true);

        // 模拟预算清理删掉最旧的 .1 归档，再触发新轮转时应递增到 .3 而非回填 .1
        fs.unlinkSync(archive1);
        for (let i = 6; i < 10; i += 1) {
            sink.writeLine(JSON.stringify({ index: i, payload: 'x'.repeat(90) }));
        }

        expect(fs.existsSync(archive1)).toBe(false);
        expect(fs.existsSync(path.join(logDir, 'main-2026-12-05.3.jsonl'))).toBe(true);

        const liveLines = fs.readFileSync(path.join(logDir, 'main-2026-12-05.jsonl'), 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as { msg?: string });
        expect(liveLines.some((item) => item.msg === 'log archived')).toBe(true);
        sink.dispose();
    });

    it('轮转后立即执行目录预算清理且永远保留当天正在写入的主文件', () => {
        const logDir = makeTempDir();
        const fixedNow = new Date(2026, 11, 5, 10, 0, 0);
        const oldArchive = path.join(logDir, 'main-2026-12-04.1.jsonl');
        fs.writeFileSync(oldArchive, 'a'.repeat(500));
        const yesterday = new Date(fixedNow.getTime() - 24 * 60 * 60 * 1000);
        fs.utimesSync(oldArchive, yesterday, yesterday);

        const sink = createLogFileSink({
            logDir,
            maxFileBytes: 220,
            dirBudgetBytes: 550,
            pruneCooldownMs: 0,
            now: () => fixedNow,
            formatSelfRecord: (level, msg, data) => JSON.stringify({ level, module: 'logger-rotate', msg, data }),
        });

        for (let i = 0; i < 8; i += 1) {
            sink.writeLine(JSON.stringify({ index: i, payload: 'y'.repeat(100) }));
        }

        expect(fs.existsSync(oldArchive)).toBe(false);
        expect(fs.existsSync(path.join(logDir, 'main-2026-12-05.jsonl'))).toBe(true);
        sink.dispose();
    });

    it('落盘失败后恢复可写时补记 log write failed 与累计失败次数', () => {
        const parentDir = makeTempDir();
        const blockingFile = path.join(parentDir, 'blocked');
        fs.writeFileSync(blockingFile, 'not-a-directory');

        const fixedNow = new Date(2026, 11, 5, 10, 0, 0);
        const sink = createLogFileSink({
            logDir: blockingFile,
            maxFileBytes: 4096,
            pruneCooldownMs: 0,
            now: () => fixedNow,
            formatSelfRecord: (level, msg, data) => JSON.stringify({ level, module: 'logger-rotate', msg, data }),
        });

        sink.writeLine(JSON.stringify({ msg: 'dropped-1' }));
        sink.writeLine(JSON.stringify({ msg: 'dropped-2' }));

        // 移除同名普通文件恢复目录可写，下一次写入应补记累计 2 次失败
        fs.unlinkSync(blockingFile);
        sink.writeLine(JSON.stringify({ msg: 'recovered' }));

        const content = fs.readFileSync(path.join(blockingFile, 'main-2026-12-05.jsonl'), 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as { msg: string; data?: { failedCount?: number } });

        const failRecord = content.find((item) => item.msg === 'log write failed');
        expect(failRecord).toBeDefined();
        expect(failRecord?.data?.failedCount).toBe(2);
        sink.dispose();
    });
});
