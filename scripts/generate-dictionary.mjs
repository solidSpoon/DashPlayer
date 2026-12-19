import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { createJiti } from 'jiti';
import { z } from 'zod';

const { createSemaphore } = createJiti(import.meta.url, { alias: { '@': join(process.cwd(), 'src') } })('@/backend/utils/concurrency');
const work = '.cache/dictionary';
const source = 'tubelex-en-lemma-pos.tsv.xz';
const sha = '08dd7dc728a808dd1d2ce22bf8e1086ba50671dd5c9c09ff31a3feb0400d3245';
const model = 'deepseek-flash';
const prompt = `为中文学习者编写离线美式英语词典。输入是词头数组，逐个写出最常用的现代英语义项。只输出 JSON 对象 {"rows":[["turn","tɝːn","v.","转动；转向；变得","n.","轮次；转弯"],["breakfast","ˈbrɛkfəst","n.","早餐"]]}。
每个词一条数组，前两项是照抄输入的词头和一个美式国际音标（不带斜杠，只给一个读音），后面为一至三对词性、简体中文释义。按常用程度排列，每种词性只出现一次，同一词性内用中文分号隔开最多三个不同义项，近义词只取一个。只写这个词本身的含义，不混入短语义、例句、词源或讲解。功能词应简注功能（如 the 表示特指，不能简单译为“这；那”）。兼类词要覆盖常用词性，勿把罕见用法排在常用义前。音标按主要词性，含多音节时标注主重音。缩写按常用读法，感叹声按口语，注意不规则变形。词性使用 n. v. adj. adv. prep. conj. pron. det. art. aux. modal. interj. num. abbr. phr. 等常见缩写。词头原样保留大小写、空格和连字符，不得漏词、替换或增词。`;
const pos = z.string().regex(/^[a-z]{1,10}\.$/);
const meaning = z.string().trim().min(1).max(80).regex(/\p{Script=Han}/u).regex(/^[^\r\n]+$/u);
const pronunciation = z.string().trim().min(1).max(100).regex(/^[^\/\[\]\p{Script=Han}\r\n]+$/u);
const entrySchema = z.object({
    word: z.string().min(1), phonetic: pronunciation,
    definitions: z.array(z.object({ partOfSpeech: pos, meaning })).min(1).max(3),
});

/** 将完整文件原子替换到缓存目录，中断时只重做尚未落盘的部分。 */
function save(path, data) {
    writeFileSync(path + '.tmp', data);
    renameSync(path + '.tmp', path);
}

/** 固定词频文件摘要，按频道覆盖数、总频次、字母顺序选出两万条并合并默认生词。 */
async function candidates() {
    const path = join(work, source);
    if (!existsSync(path)) {
        const response = await fetch('https://raw.githubusercontent.com/naist-nlp/tubelex/main/frequencies/' + source);
        if (!response.ok) throw new Error('下载词表失败 ' + response.status);
        const bytes = Buffer.from(await response.arrayBuffer());
        if (createHash('sha256').update(bytes).digest('hex') !== sha) throw new Error('上游词表已变更，请先核对版本');
        save(path, bytes);
    }
    if (createHash('sha256').update(readFileSync(path)).digest('hex') !== sha) throw new Error('词频文件校验失败');
    const text = execFileSync('xz', ['-dc', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const rows = [];
    for (const line of text.split('\n').slice(1)) {
        const [word, count, , channels, tag] = line.split('\t', 5);
        if (tag !== 'PROPN' && /^[a-z]+$/.test(word)) rows.push({ word, count: Number(count), channels: Number(channels) });
    }
    rows.sort((a, b) => b.channels - a.channels || b.count - a.count || a.word.localeCompare(b.word, 'en'));
    const words = new Set(rows.slice(0, 20000).map(row => row.word));
    for (const line of readFileSync('resources/default-vocabulary.jsonl', 'utf8').trim().split('\n')) {
        words.add(JSON.parse(line).word.trim().toLowerCase());
    }
    return [...words];
}

/** 将模型的紧凑数组转换为应用使用的结构化词条，不按返回位置猜测词头。 */
function unpack(row) {
    if (!Array.isArray(row) || row.length < 4 || row.length > 8 || row.length % 2) return;
    const [word, phonetic, ...pairs] = row;
    const definitions = [];
    for (let i = 0; i < pairs.length; i += 2) {
        const partOfSpeech = pairs[i];
        if (definitions.some(item => item.partOfSpeech === partOfSpeech)) return;
        definitions.push({ partOfSpeech, meaning: pairs[i + 1] });
    }
    const result = entrySchema.safeParse({ word, phonetic, definitions });
    if (result.success) return result.data;
}

/** 每次请求一组词。仅重试临时网络故障、限流和服务端错误；鉴权或余额错误立即停止。 */
async function requestBatch(words, key) {
    const body = JSON.stringify({
        model, thinking: { type: 'disabled' }, response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: prompt }, { role: 'user', content: JSON.stringify(words) }],
        max_tokens: 4096, temperature: 0.1,
    });
    for (let attempt = 0; ; attempt++) {
        let response;
        try {
            response = await fetch('https://api.deepseek.com/v1/chat/completions', {
                method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120000),
                headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body,
            });
        } catch (error) {
            if (attempt >= 2) throw new Error('网络错误：' + (error.cause?.code ?? error.name));
        }
        if (response?.ok) {
            const result = await response.json();
            const choice = result.choices[0];
            if (choice.finish_reason !== 'stop') throw new Error('模型未完整返回：' + choice.finish_reason);
            const { rows } = JSON.parse(choice.message.content);
            if (!Array.isArray(rows)) throw new Error('模型返回的词表结构错误');
            return { rows, usage: result.usage };
        }
        if (response) {
            await response.body?.cancel();
            if (attempt >= 2 || (response.status !== 429 && response.status < 500)) throw new Error('请求失败 ' + response.status);
        }
        await delay(1500 * (2 ** attempt));
    }
}

/** 分组时避免尾部单独请求一个词。只剩一个漏词时带上已完成的相邻词，保留原结果。 */
function batches(missing, size, words) {
    const groups = [];
    for (let i = 0; i < missing.length; i += size) groups.push(missing.slice(i, i + size));
    if (groups.at(-1)?.length === 1) {
        const last = groups.at(-1);
        last.push(groups.length > 1 ? groups.at(-2).pop() : words.find(word => word !== last[0]));
    }
    return groups;
}

/** 只在需要付费调用时读取密钥，输入不回显，不接受命令行明文密钥。 */
async function readKey() {
    if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY;
    const input = createInterface({ input: process.stdin, output: process.stderr, terminal: false });
    try {
        if (process.stdin.isTTY) execFileSync('stty', ['-echo'], { stdio: 'inherit' });
        const key = (await input.question('DeepSeek API Key: ')).trim();
        if (!key) throw new Error('未提供密钥');
        return key;
    } finally {
        if (process.stdin.isTTY) execFileSync('stty', ['echo'], { stdio: 'inherit' });
        input.close();
    }
}

// 抽查发现的字幕占位符、误还原词形和歧义片段，不作为独立词条发布。
const excluded = new Set(['unotok', 'deve', 'bookshelve', 'reminisc', 'speld', 'unw', 'th', 'ing', 'str']);

/** 发布前应用人工复核的义项，保留原始模型缓存供比对。 */
function reviewed(entry) {
    const corrections = {
        orbital: ['adj.', '轨道的；眼眶的'],
        godfather: ['n.', '教父；黑帮首领'],
        by: ['prep.', '由；通过；在……之前或当时'],
        grandparent: ['n.', '祖父母或外祖父母中的一人'],
        trunk: ['n.', '树干；汽车后备箱；象鼻'],
    };
    if (!Object.hasOwn(corrections, entry.word)) return entry;
    const [pos, meaning] = corrections[entry.word];
    const definitions = entry.definitions.filter(item => item.partOfSpeech !== pos);
    return entrySchema.parse({ ...entry, definitions: [{ partOfSpeech: pos, meaning }, ...definitions.slice(0, 2)] });
}

/** 先试跑少量词条，完整运行按批缓存；仅在全部词头验证通过后发布有序文件。 */
async function main() {
    const { values } = parseArgs({ options: {
        limit: { type: 'string' }, batch: { type: 'string', default: '48' },
        jobs: { type: 'string', default: '12' }, prepare: { type: 'boolean' },
    } });
    const size = z.coerce.number().int().min(4).max(64).parse(values.batch);
    const jobs = z.coerce.number().int().min(1).max(100).parse(values.jobs);
    mkdirSync(work, { recursive: true });
    const all = await candidates();
    const selected = all.filter(word => !excluded.has(word));
    const words = selected.slice(0, z.coerce.number().int().min(2).max(selected.length).parse(values.limit ?? selected.length));
    const hash = createHash('sha256').update(JSON.stringify([model, prompt, all])).digest('hex').slice(0, 16);
    const cache = join(work, hash);
    mkdirSync(cache, { recursive: true });
    save(join(work, 'words.txt'), selected.join('\n') + '\n');
    console.log('候选', all.length, '本次', words.length, '缓存目录', cache);
    if (values.prepare) return;
    const entries = new Map();
    const allowed = new Set(all);
    const checkpoint = join(cache, 'entries.jsonl');
    if (existsSync(checkpoint)) {
        for (const line of readFileSync(checkpoint, 'utf8').trim().split('\n')) {
            const entry = entrySchema.parse(JSON.parse(line));
            if (!allowed.has(entry.word) || entries.has(entry.word)) throw new Error('缓存词头异常：' + entry.word);
            entries.set(entry.word, entry);
        }
    }
    let missing = words.filter(word => !entries.has(word));
    const key = missing.length ? await readKey() : undefined;
    let done = 0, input = 0, output = 0;
    const start = Date.now();
    for (let round = 0; round < 3 && missing.length; round++) {
        const groups = batches(missing, Math.max(4, size >> round), words);
        const pool = createSemaphore({ capacity: jobs, name: 'dictionary' });
        let failure;
        await Promise.all(groups.map(group => pool.runExclusive(async () => {
            if (failure) return;
            try {
                const { rows, usage } = await requestBatch(group, key);
                input += usage.prompt_tokens;
                output += usage.completion_tokens;
                const accepted = new Map();
                const seen = new Set();
                for (const row of rows) {
                    const entry = unpack(row);
                    if (!entry || !group.includes(entry.word) || entries.has(entry.word)) continue;
                    if (seen.has(entry.word)) accepted.delete(entry.word);
                    else accepted.set(entry.word, entry);
                    seen.add(entry.word);
                }
                if (accepted.size) {
                    const data = [...accepted.values()].map(entry => JSON.stringify(entry)).join('\n') + '\n';
                    appendFileSync(checkpoint, data);
                    for (const [word, entry] of accepted) entries.set(word, entry);
                }
                done++;
                if (done % 20 === 0 || groups.length < 10) console.log('完成批次', done, '已保存', entries.size, '耗时秒', Math.round((Date.now() - start) / 1000));
            } catch (error) {
                failure = error;
            }
        })));
        console.log('输入与输出用量', input, output);
        if (failure) throw failure;
        missing = words.filter(word => !entries.has(word));
        if (missing.length) console.warn('待重新生成', missing.length, missing.slice(0, 12));
    }
    if (missing.length) throw new Error('仍有未通过校验的词条：' + missing.join(', '));
    const dest = join(work, words.length === selected.length ? 'dictionary.v2.jsonl' : 'preview.jsonl');
    save(dest, words.map(word => JSON.stringify(reviewed(entries.get(word)))).join('\n') + '\n');
    console.log('已生成', dest, words.length);
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
