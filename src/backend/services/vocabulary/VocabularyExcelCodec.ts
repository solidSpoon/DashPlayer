import * as XLSX from 'xlsx';
import { loadDefaultVocabulary } from '@/backend/utils/defaultVocabulary';

/**
 * 解析后的待导入词表行。
 */
export interface ParsedImportedWordRow {
    word: string;
    translate: string | null;
    mastered: boolean | undefined;
    created_at: string;
    updated_at: string;
}

/**
 * 词表导出行的最小结构。
 */
export interface VocabularyExportRow {
    word: string;
    translate: string | null;
    mastered?: boolean;
}

const MASTERED_COLUMN_KEYS = ['已掌握', '状态', 'mastered', 'Mastered'];
const TRUTHY_MASTERED_VALUES = ['是', '已掌握', 'true', '1', 'yes', 'y'];

/**
 * 将单词列表转换为 Excel 工作表。
 *
 * @param rows 单词数据。
 * @returns 配置好列宽的工作表。
 */
export function createVocabularyWorksheet(
    rows: Array<{ 英文: string; 释义: string; 已掌握?: string }>,
): XLSX.WorkSheet {
    const headers = ['英文', '释义', '已掌握'];
    const worksheet = rows.length > 0
        ? XLSX.utils.json_to_sheet(rows, { header: headers })
        : XLSX.utils.aoa_to_sheet([headers]);

    worksheet['!cols'] = [
        { wch: 25 },
        { wch: 50 },
        { wch: 12 },
    ];

    return worksheet;
}

/**
 * 为默认词表工作表补充恢复说明区域。
 *
 * 行为说明：
 * - 说明放在右侧独立单元格，不遮挡词表正文。
 * - 单元格正文只显示简短标题，详细说明通过批注展示。
 *
 * @param worksheet 默认词表工作表。
 */
export function addDefaultVocabularyRestoreNote(worksheet: XLSX.WorkSheet): void {
    worksheet.E1 = {
        t: 's',
        v: '恢复说明',
        c: [
            {
                a: 'DashPlayer',
                t: '如果想恢复默认词表，可以把这一页的内容复制到第一个工作表“单词管理”里，然后再导入；“已掌握”列填“是”表示已掌握，留空表示学习中。',
            },
        ],
    };

    const range = XLSX.utils.decode_range(worksheet['!ref'] ?? 'A1');
    range.e.c = Math.max(range.e.c, 4);
    range.e.r = Math.max(range.e.r, 0);
    worksheet['!ref'] = XLSX.utils.encode_range(range);

    const baseCols = worksheet['!cols'] ?? [];
    baseCols[0] = baseCols[0] ?? { wch: 25 };
    baseCols[1] = baseCols[1] ?? { wch: 50 };
    baseCols[2] = baseCols[2] ?? { wch: 12 };
    baseCols[4] = baseCols[4] ?? { wch: 12 };
    worksheet['!cols'] = baseCols;
}

/**
 * 解析导入行中的“已掌握”状态；当工作表不包含掌握状态列时返回 undefined 以保留历史状态。
 *
 * @param row 导入的单元格行对象。
 * @param hasMasteredColumn 工作表表头是否包含掌握状态列。
 * @returns 解析后的布尔值；老版本两列表格无此列时返回 undefined。
 */
export function parseMasteredValue(
    row: Record<string, unknown>,
    hasMasteredColumn: boolean,
): boolean | undefined {
    if (!hasMasteredColumn) {
        return undefined;
    }
    const matchedKey = MASTERED_COLUMN_KEYS.find((key) => Object.prototype.hasOwnProperty.call(row, key));
    if (!matchedKey) {
        return false;
    }
    const rawValue = row[matchedKey];
    if (typeof rawValue === 'boolean') {
        return rawValue;
    }
    if (typeof rawValue === 'number') {
        return rawValue === 1;
    }
    if (typeof rawValue !== 'string') {
        return false;
    }
    const normalized = rawValue.trim().toLowerCase();
    return TRUTHY_MASTERED_VALUES.includes(normalized);
}

/**
 * 解析导入工作表并归一化为完整词表。
 *
 * 行为说明：
 * - 仅解析第一个工作表；
 * - 单词统一小写归一，并以小写形式为键去重，后出现的行覆盖前面的内容，避免撞唯一约束；
 * - 空行会被忽略；若表头含“已掌握”等列则同步解析掌握状态。
 *
 * @param worksheet Excel 工作表。
 * @returns 归一化后的完整单词列表。
 */
export function parseImportedWords(worksheet: XLSX.WorkSheet): ParsedImportedWordRow[] {
    const headerRows = XLSX.utils.sheet_to_json(worksheet, { header: 1 }) as unknown[][];
    const firstRowHeaders = Array.isArray(headerRows[0])
        ? headerRows[0].map((cell) => String(cell ?? '').trim())
        : [];
    const hasMasteredColumn = MASTERED_COLUMN_KEYS.some((col) => firstRowHeaders.includes(col));

    const jsonData = XLSX.utils.sheet_to_json(worksheet);
    const now = new Date().toISOString();
    const importedWords = new Map<string, { word: string; translate: string | null; mastered?: boolean }>();

    for (const row of jsonData as Array<Record<string, unknown>>) {
        const english = row['英文'] || row['word'] || row['Word'];
        const translate = row['释义'] || row['translate'] || row['Translation'];

        if (!english || typeof english !== 'string' || english.trim() === '') {
            continue;
        }

        const wordText = english.trim().toLowerCase();
        importedWords.set(wordText, {
            word: wordText,
            translate: typeof translate === 'string' ? translate.trim() : null,
            mastered: parseMasteredValue(row, hasMasteredColumn),
        });
    }

    return Array.from(importedWords.values()).map((item) => ({
        word: item.word,
        translate: item.translate || null,
        mastered: item.mastered,
        created_at: now,
        updated_at: now,
    }));
}

/**
 * 将当前词表与内置默认词表打包为 Base64 编码的 Excel 模板。
 *
 * @param currentWords 当前词表记录。
 * @returns Base64 编码的 `.xlsx` 文件内容。
 */
export async function exportVocabularyWorkbookBase64(currentWords: VocabularyExportRow[]): Promise<string> {
    const defaultWords = await loadDefaultVocabulary();
    const currentVocabularyRows = currentWords.map((word) => ({
        英文: word.word,
        释义: word.translate || '',
        已掌握: word.mastered ? '是' : '',
    }));
    const defaultVocabularyRows = defaultWords.map((word) => ({
        英文: word.word,
        释义: word.translate || '',
        已掌握: '',
    }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, createVocabularyWorksheet(currentVocabularyRows), '单词管理');
    const defaultWorksheet = createVocabularyWorksheet(defaultVocabularyRows);
    addDefaultVocabularyRestoreNote(defaultWorksheet);
    XLSX.utils.book_append_sheet(wb, defaultWorksheet, '默认词表');

    const excelBuffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    return Buffer.from(excelBuffer).toString('base64');
}

/**
 * 从 Excel 二进制内容解析第一个工作表为归一化单词列表。
 *
 * @param fileBuffer Excel 文件字节。
 * @returns 成功返回单词列表，工作表缺失或为空时返回失败原因。
 */
export function parseVocabularyWorkbookBuffer(
    fileBuffer: Buffer,
): { ok: true; rows: ParsedImportedWordRow[] } | { ok: false; error: string } {
    const workbook = XLSX.read(fileBuffer, { type: 'buffer' });
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) {
        return { ok: false, error: '导入失败：未找到第一个工作表' };
    }

    const worksheet = workbook.Sheets[sheetName];
    if (!worksheet) {
        return { ok: false, error: '导入失败：第一个工作表内容为空' };
    }

    return { ok: true, rows: parseImportedWords(worksheet) };
}
