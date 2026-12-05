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

/** 导入时识别的掌握状态列名（兼顾新版“是否掌握”与历史“已掌握”等字段）。 */
const MASTERED_COLUMN_KEYS = ['是否掌握', '已掌握', '状态', 'mastered', 'Mastered'];
const TRUTHY_MASTERED_VALUES = ['是', '已掌握', 'true', '1', 'yes', 'y'];

/** SheetJS 内部 CFB ZIP 条目视图，用于写入样式表、冻结窗格与数据验证。 */
interface XlsxCfbEntry {
    content: Uint8Array;
    size: number;
}

/** SheetJS 内部 CFB 归档包视图。 */
interface XlsxCfbPackage {
    FileIndex: XlsxCfbEntry[];
}

/** SheetJS 内置 CFB 工具的窄类型接口，避免在业务模块中泄露 any。 */
interface XlsxCfbApi {
    read(data: Buffer, opts: { type: 'buffer' }): XlsxCfbPackage;
    find(pkg: XlsxCfbPackage, path: string): XlsxCfbEntry | null;
    write(pkg: XlsxCfbPackage, opts: { type: 'buffer'; fileType: 'zip' }): Uint8Array;
}

/** 单元格样式索引（与 `buildVocabularyStylesXml` 中的 `<cellXfs>` 一一对应）。 */
const CELL_STYLE = {
    DEFAULT: 0,
    HEADER_LEFT: 1,
    HEADER_CENTER: 2,
    WORD_EVEN: 3,
    WORD_ODD: 4,
    TRANSLATE_EVEN: 5,
    TRANSLATE_ODD: 6,
    STATUS_YES: 7,
    STATUS_NO_EVEN: 8,
    STATUS_NO_ODD: 9,
    RESTORE_NOTE: 10,
} as const;

/**
 * 将「单词管理」数据转换为工作表（3 列：英文、释义、是否掌握）。
 *
 * @param rows 单词管理行数据。
 * @returns 配置好列宽的工作表。
 */
export function createManageVocabularyWorksheet(
    rows: Array<{ 英文: string; 释义: string; 是否掌握: string }>,
): XLSX.WorkSheet {
    const headers = ['英文', '释义', '是否掌握'];
    const worksheet = rows.length > 0
        ? XLSX.utils.json_to_sheet(rows, { header: headers })
        : XLSX.utils.aoa_to_sheet([headers]);

    worksheet['!cols'] = [
        { wch: 26 },
        { wch: 54 },
        { wch: 14 },
    ];

    return worksheet;
}

/**
 * 将「默认词表」参考数据转换为工作表（仅 2 列：英文、释义，不含掌握状态列）。
 *
 * @param rows 默认词表行数据。
 * @returns 配置好列宽的工作表。
 */
export function createDefaultVocabularyWorksheet(
    rows: Array<{ 英文: string; 释义: string }>,
): XLSX.WorkSheet {
    const headers = ['英文', '释义'];
    const worksheet = rows.length > 0
        ? XLSX.utils.json_to_sheet(rows, { header: headers })
        : XLSX.utils.aoa_to_sheet([headers]);

    worksheet['!cols'] = [
        { wch: 26 },
        { wch: 54 },
    ];

    return worksheet;
}

/**
 * 为默认词表工作表补充恢复说明区域。
 *
 * 行为说明：
 * - 说明放在 D1 独立单元格，不遮挡 A、B 两列词表正文；
 * - 单元格正文显示简短标题，详细说明通过批注展示。
 *
 * @param worksheet 默认词表工作表。
 */
export function addDefaultVocabularyRestoreNote(worksheet: XLSX.WorkSheet): void {
    worksheet.D1 = {
        t: 's',
        v: '恢复说明',
        c: [
            {
                a: 'DashPlayer',
                t: '如果想恢复默认词表，只需复制本页 A、B 两列（「英文」「释义」）到第一个工作表「单词管理」里再导入即可；「单词管理」的「是否掌握」列支持下拉选择“是”或“否”，留空默认按“否”处理。',
            },
        ],
    };

    const range = XLSX.utils.decode_range(worksheet['!ref'] ?? 'A1');
    range.e.c = Math.max(range.e.c, 3);
    range.e.r = Math.max(range.e.r, 0);
    worksheet['!ref'] = XLSX.utils.encode_range(range);

    const baseCols = worksheet['!cols'] ?? [];
    baseCols[0] = baseCols[0] ?? { wch: 26 };
    baseCols[1] = baseCols[1] ?? { wch: 54 };
    baseCols[2] = baseCols[2] ?? { wch: 4 };
    baseCols[3] = baseCols[3] ?? { wch: 16 };
    worksheet['!cols'] = baseCols;
}

/**
 * 解析导入行中的掌握状态；当工作表不包含掌握状态列时返回 undefined 以保留历史状态。
 *
 * @param row 导入的单元格行对象。
 * @param hasMasteredColumn 工作表表头是否包含掌握状态列。
 * @returns 解析后的布尔值；无此列时返回 undefined。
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
 * - 空行会被忽略；若表头含「是否掌握」或历史「已掌握」等列则同步解析掌握状态。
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
 * 构建词汇管理 Excel 专用的 OOXML 样式表（含表头、斑马纹、自动换行、状态徽章与边框）。
 */
function buildVocabularyStylesXml(): string {
    return [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
        '<fonts count="5">',
        // 0: 正文默认（深色）
        '<font><sz val="11"/><color rgb="FF0F172A"/><name val="PingFang SC"/></font>',
        // 1: 表头白色粗体
        '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="PingFang SC"/></font>',
        // 2: 释义柔和深灰
        '<font><sz val="11"/><color rgb="FF334155"/><name val="PingFang SC"/></font>',
        // 3: 已掌握（是）翡翠绿粗体
        '<font><b/><sz val="11"/><color rgb="FF047857"/><name val="PingFang SC"/></font>',
        // 4: 恢复说明蓝色粗体
        '<font><b/><sz val="11"/><color rgb="FF1D4ED8"/><name val="PingFang SC"/></font>',
        '</fonts>',
        '<fills count="6">',
        '<fill><patternFill patternType="none"/></fill>',
        '<fill><patternFill patternType="gray125"/></fill>',
        // 2: 表头深石板蓝底
        '<fill><patternFill patternType="solid"><fgColor rgb="FF1E293B"/></patternFill></fill>',
        // 3: 奇数数据行极浅灰底（斑马纹）
        '<fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>',
        // 4: 已掌握浅绿底
        '<fill><patternFill patternType="solid"><fgColor rgb="FFECFDF5"/></patternFill></fill>',
        // 5: 恢复说明浅蓝底
        '<fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/></patternFill></fill>',
        '</fills>',
        '<borders count="4">',
        '<border><left/><right/><top/><bottom/><diagonal/></border>',
        // 1: 表头底边框
        '<border><left style="thin"><color rgb="FF334155"/></left><right style="thin"><color rgb="FF334155"/></right><top style="thin"><color rgb="FF1E293B"/></top><bottom style="medium"><color rgb="FF0F172A"/></bottom><diagonal/></border>',
        // 2: 数据行浅灰细边框
        '<border><left style="thin"><color rgb="FFE2E8F0"/></left><right style="thin"><color rgb="FFE2E8F0"/></right><top style="thin"><color rgb="FFE2E8F0"/></top><bottom style="thin"><color rgb="FFE2E8F0"/></bottom><diagonal/></border>',
        // 3: 恢复说明蓝灰细边框
        '<border><left style="thin"><color rgb="FFBFDBFE"/></left><right style="thin"><color rgb="FFBFDBFE"/></right><top style="thin"><color rgb="FFBFDBFE"/></top><bottom style="thin"><color rgb="FFBFDBFE"/></bottom><diagonal/></border>',
        '</borders>',
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
        '<cellXfs count="11">',
        // 0: DEFAULT
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
        // 1: HEADER_LEFT
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>',
        // 2: HEADER_CENTER
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
        // 3: WORD_EVEN
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>',
        // 4: WORD_ODD
        '<xf numFmtId="0" fontId="0" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>',
        // 5: TRANSLATE_EVEN
        '<xf numFmtId="0" fontId="2" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>',
        // 6: TRANSLATE_ODD
        '<xf numFmtId="0" fontId="2" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>',
        // 7: STATUS_YES
        '<xf numFmtId="0" fontId="3" fillId="4" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
        // 8: STATUS_NO_EVEN
        '<xf numFmtId="0" fontId="2" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
        // 9: STATUS_NO_ODD
        '<xf numFmtId="0" fontId="2" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
        // 10: RESTORE_NOTE
        '<xf numFmtId="0" fontId="4" fillId="5" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
        '</cellXfs>',
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
        '</styleSheet>',
    ].join('');
}

/**
 * 为 `<row ...>` 标签注入固定行高并为其内部每个 `<c ...>` 注入对应的样式索引。
 */
function styleSheetRows(
    sheetXml: string,
    resolveCellStyle: (rowNumber: number, columnLetter: string) => number | undefined,
): string {
    return sheetXml.replace(
        /<row r="(\d+)"([^>]*)>([\s\S]*?)<\/row>/g,
        (_full, rowStr: string, rowAttrs: string, rowBody: string) => {
            const rowNumber = Number(rowStr);
            const rowHeight = rowNumber === 1 ? 28 : 22;
            const cleanedRowAttrs = rowAttrs
                .replace(/\s+ht="[^"]*"/g, '')
                .replace(/\s+customHeight="[^"]*"/g, '');
            const styledBody = rowBody.replace(
                /<c r="([A-Z]+)\d+"([^>]*)>/g,
                (cellOpen, colLetter: string, cellAttrs: string) => {
                    const styleIdx = resolveCellStyle(rowNumber, colLetter);
                    if (styleIdx === undefined) {
                        return cellOpen;
                    }
                    const cleanedAttrs = cellAttrs.replace(/\s+s="[^"]*"/g, '');
                    if (cleanedAttrs.endsWith('/')) {
                        return `<c r="${colLetter}${rowNumber}"${cleanedAttrs.slice(0, -1)} s="${styleIdx}"/>`;
                    }
                    return `<c r="${colLetter}${rowNumber}"${cleanedAttrs} s="${styleIdx}">`;
                },
            );
            return `<row r="${rowNumber}"${cleanedRowAttrs} ht="${rowHeight}" customHeight="1">${styledBody}</row>`;
        },
    );
}

/**
 * 为工作表冻结首行（滚动时表头始终固定可见）。
 */
function freezeTopRow(sheetXml: string): string {
    const frozenView = '<sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView>';
    return sheetXml.replace(
        /<sheetView[^>]*\/>/,
        frozenView,
    );
}

/**
 * 更新 CFB 包内指定 XML 条目的文本内容及字节长度。
 */
function updateCfbXmlEntry(pkg: XlsxCfbPackage, cfb: XlsxCfbApi, entryPath: string, xml: string): void {
    const entry = cfb.find(pkg, entryPath);
    if (!entry) {
        throw new Error(`导出模板失败：缺少工作簿内部节点 ${entryPath}`);
    }
    const nextBytes = Buffer.from(xml, 'utf8');
    entry.content = nextBytes;
    entry.size = nextBytes.length;
}

/**
 * 对导出的词汇工作簿写入美观样式、冻结首行、自动筛选以及「是否掌握」下拉选择数据验证。
 */
function applyVocabularyWorkbookStyling(
    rawBuffer: Buffer,
    options: {
        manageRowCount: number;
        masteredRowFlags: boolean[];
    },
): Buffer {
    const cfb = (XLSX as unknown as { CFB: XlsxCfbApi }).CFB;
    const pkg = cfb.read(rawBuffer, { type: 'buffer' });

    // 1. 写入统一样式表
    updateCfbXmlEntry(pkg, cfb, '/xl/styles.xml', buildVocabularyStylesXml());

    // 2. 美化工作表 1「单词管理」并添加自动筛选 + 「是否掌握」下拉选择
    const sheet1Entry = cfb.find(pkg, '/xl/worksheets/sheet1.xml');
    if (!sheet1Entry) {
        throw new Error('导出模板失败：未找到「单词管理」工作表 XML');
    }
    let sheet1Xml = freezeTopRow(Buffer.from(sheet1Entry.content).toString('utf8'));
    sheet1Xml = styleSheetRows(sheet1Xml, (rowNumber, col) => {
        if (rowNumber === 1) {
            return col === 'C' ? CELL_STYLE.HEADER_CENTER : CELL_STYLE.HEADER_LEFT;
        }
        const isOddDataRow = rowNumber % 2 === 1;
        if (col === 'A') {
            return isOddDataRow ? CELL_STYLE.WORD_ODD : CELL_STYLE.WORD_EVEN;
        }
        if (col === 'B') {
            return isOddDataRow ? CELL_STYLE.TRANSLATE_ODD : CELL_STYLE.TRANSLATE_EVEN;
        }
        if (col === 'C') {
            const isMastered = options.masteredRowFlags[rowNumber - 2] ?? false;
            if (isMastered) {
                return CELL_STYLE.STATUS_YES;
            }
            return isOddDataRow ? CELL_STYLE.STATUS_NO_ODD : CELL_STYLE.STATUS_NO_EVEN;
        }
        return CELL_STYLE.DEFAULT;
    });

    const lastManageRow = Math.max(1, options.manageRowCount + 1);
    const validationEndRow = Math.max(10_000, options.manageRowCount + 1000);
    const sheet1Extensions = [
        `<autoFilter ref="A1:C${lastManageRow}"/>`,
        `<dataValidations count="1">`,
        `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" `,
        `promptTitle="是否掌握" prompt="请从下拉列表中选择“是”或“否”（留空默认按“否”处理）" `,
        `errorTitle="输入无效" error="请从下拉列表中选择“是”或“否”" `,
        `sqref="C2:C${validationEndRow}">`,
        `<formula1>"是,否"</formula1>`,
        `</dataValidation></dataValidations>`,
    ].join('');
    sheet1Xml = sheet1Xml.replace('</sheetData>', `</sheetData>${sheet1Extensions}`);
    updateCfbXmlEntry(pkg, cfb, '/xl/worksheets/sheet1.xml', sheet1Xml);

    // 3. 美化工作表 2「默认词表」（仅两列：英文、释义，D1 为恢复说明徽章）
    const sheet2Entry = cfb.find(pkg, '/xl/worksheets/sheet2.xml');
    if (sheet2Entry) {
        let sheet2Xml = freezeTopRow(Buffer.from(sheet2Entry.content).toString('utf8'));
        sheet2Xml = styleSheetRows(sheet2Xml, (rowNumber, col) => {
            if (rowNumber === 1) {
                if (col === 'D') {
                    return CELL_STYLE.RESTORE_NOTE;
                }
                return col === 'A' || col === 'B' ? CELL_STYLE.HEADER_LEFT : undefined;
            }
            const isOddDataRow = rowNumber % 2 === 1;
            if (col === 'A') {
                return isOddDataRow ? CELL_STYLE.WORD_ODD : CELL_STYLE.WORD_EVEN;
            }
            if (col === 'B') {
                return isOddDataRow ? CELL_STYLE.TRANSLATE_ODD : CELL_STYLE.TRANSLATE_EVEN;
            }
            return undefined;
        });
        updateCfbXmlEntry(pkg, cfb, '/xl/worksheets/sheet2.xml', sheet2Xml);
    }

    return Buffer.from(cfb.write(pkg, { type: 'buffer', fileType: 'zip' }));
}

/**
 * 将当前词表与内置默认词表打包为 Base64 编码的美化 Excel 模板。
 *
 * @param currentWords 当前词表记录。
 * @returns Base64 编码的 `.xlsx` 文件内容。
 */
export async function exportVocabularyWorkbookBase64(currentWords: VocabularyExportRow[]): Promise<string> {
    const defaultWords = await loadDefaultVocabulary();
    const currentVocabularyRows = currentWords.map((word) => ({
        英文: word.word,
        释义: word.translate || '',
        是否掌握: word.mastered ? '是' : '否',
    }));
    const defaultVocabularyRows = defaultWords.map((word) => ({
        英文: word.word,
        释义: word.translate || '',
    }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, createManageVocabularyWorksheet(currentVocabularyRows), '单词管理');
    const defaultWorksheet = createDefaultVocabularyWorksheet(defaultVocabularyRows);
    addDefaultVocabularyRestoreNote(defaultWorksheet);
    XLSX.utils.book_append_sheet(wb, defaultWorksheet, '默认词表');

    const rawExcelBuffer = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
    const styledExcelBuffer = applyVocabularyWorkbookStyling(rawExcelBuffer, {
        manageRowCount: currentVocabularyRows.length,
        masteredRowFlags: currentWords.map((word) => Boolean(word.mastered)),
    });
    return styledExcelBuffer.toString('base64');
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
