import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * 测试夹具中的预置词条。
 */
export interface FixtureBuiltinWord {
    /** 词典原始词形（保留大小写）。 */
    word: string;
    /** 音标。 */
    phonetic?: string;
    /** 每个义项单独保存词性与简明释义。 */
    definitions: { partOfSpeech: string; meaning: string }[];
    /** Collins 星级（1-5）。 */
    collins?: number;
    /** Oxford 收录标记（0-3）。 */
    oxford?: number;
    /** BNC 词频排名。 */
    bnc?: number;
    /** COCA 词频排名。 */
    frq?: number;
    /** 空格分隔的考试标签。 */
    tags?: string;
}

/** 测试词表资源，结束时删除临时目录。 */
export interface BuiltinDictionaryFixture {
    directory: string;
    filePath: string;
    close: () => void;
}

/** 按文件名指定版本，每行写入一个样例词条。 */
export function createBuiltinDictionaryFixture(
    words: FixtureBuiltinWord[],
    version = 1,
): BuiltinDictionaryFixture {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dashplayer-builtin-dict-'));
    const filePath = path.join(dir, `dictionary.v${version}.jsonl`);
    const lines = words.map(entry => JSON.stringify({ phonetic: '', ...entry }));
    fs.writeFileSync(filePath, lines.join('\n'));
    return { directory: dir, filePath, close: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
