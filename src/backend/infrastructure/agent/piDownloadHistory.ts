import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';

/** 逐行读取原生会话或事件日志。损坏的记录必须中止续聊，避免悄悄丢失上下文。 */
async function* readRecords(file: string) {
    const input = createReadStream(file, { encoding: 'utf8' });
    try {
        for await (const line of createInterface({ input, crlfDelay: Infinity })) {
            if (line.trim()) yield JSON.parse(line);
        }
    } finally {
        input.destroy();
    }
}

/**
 * 返回下载工作区唯一的原生会话文件。旧版未启用原生存储，首次追问时
 * 按消息结束事件还原第三版会话链，保留工具调用和结果，不重发历史请求。
 */
export async function prepareDownloadHistory(dir: string, cwd: string, rpcLog: string): Promise<string> {
    // 系统临时目录等路径可能经符号链接指向同一工作区，按真实路径比较。
    const workspace = await fsp.realpath(cwd);
    const files = (await fsp.readdir(dir)).filter((name) => name.endsWith('.jsonl'));
    if (files.length > 1) throw new Error('下载记录包含多个会话，无法确定要继续的对话');
    if (files.length === 1) {
        const file = path.join(dir, files[0]);
        let header = false;
        let hasUser = false;
        for await (const entry of readRecords(file)) {
            if (!header) {
                if (entry.type !== 'session' || await fsp.realpath(entry.cwd) !== workspace) {
                    throw new Error('下载会话与工作区不匹配');
                }
                header = true;
            }
            if (entry.type === 'message' && entry.message?.role === 'user') hasUser = true;
        }
        if (!hasUser) throw new Error('下载会话缺少原始请求，无法继续');
        return file;
    }

    const id = randomUUID();
    const lines: string[] = [];
    let parentId: string | null = null;
    let hasUser = false;
    for await (const { record } of readRecords(rpcLog)) {
        if (record.type !== 'message_end') continue;
        const { message } = record;
        const timestamp = new Date(message.timestamp).toISOString();
        if (!parentId) lines.push(JSON.stringify({ type: 'session', version: 3, id, timestamp, cwd: workspace }));
        if (message.role === 'user') hasUser = true;
        const entryId = randomUUID().slice(0, 8);
        lines.push(JSON.stringify({ type: 'message', id: entryId, parentId, timestamp, message }));
        parentId = entryId;
    }
    if (!hasUser) throw new Error('下载事件记录缺少原始请求，无法继续');
    const file = path.join(dir, id + '.jsonl');
    await fsp.writeFile(file + '.tmp', lines.join('\n') + '\n', 'utf8');
    await fsp.rename(file + '.tmp', file);
    return file;
}
