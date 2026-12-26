import { readFile } from 'node:fs/promises';
import { fromDir } from 'misaki-js';

// 构建期生成词典音素表，单词点读时无需加载完整的英语标注器。
const phonemize = await fromDir()('us');
const dictionary = await readFile(new URL('../resources/dictionary.v2.jsonl', import.meta.url), 'utf8');
const entries = new Map();
for (const line of dictionary.trim().split('\n')) {
    const { word } = JSON.parse(line);
    const phones = phonemize(word);
    if (!phones.trim()) throw new Error('词典音素为空：' + word);
    entries.set(word, phones);
}
process.stdout.write(JSON.stringify(Object.fromEntries(entries)));
