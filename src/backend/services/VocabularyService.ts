import { inject, injectable } from 'inversify';
import TYPES from '@/backend/ioc/types';
import { getMainLogger } from '@/backend/infrastructure/logger';
import type AiProviderService from '@/backend/services/AiProviderService';
import type FileSystemGateway from '@/backend/services/gateways/storage/FileSystemGateway';
import type VideoLearningClipWordRepository from '@/backend/services/repositories/VideoLearningClipWordRepository';
import type WordsRepository from '@/backend/services/repositories/WordsRepository';
import type SubtitleService from '@/backend/services/SubtitleService';
import type { VideoLearningService } from '@/backend/services/VideoLearningService';
import type { WordMatchService } from '@/backend/services/WordMatchService';
import VocabularyDefinitionGenerator from '@/backend/services/vocabulary/VocabularyDefinitionGenerator';
import {
    exportVocabularyWorkbookBase64,
    parseVocabularyWorkbookBuffer,
    type VocabularyExportRow,
} from '@/backend/services/vocabulary/VocabularyExcelCodec';
import { lemmatizeWord } from '@/backend/utils/language/VocabularyMatcher';

export interface GetAllWordsParams {
    search?: string;
}

export interface GetAllWordsResult {
    success: boolean;
    data?: unknown[];
    error?: string;
}

export interface ExportTemplateResult {
    success: boolean;
    data?: string;
    error?: string;
}

export interface ImportWordsResult {
    success: boolean;
    message?: string;
    error?: string;
}

/**
 * 收藏单词的返回数据。
 */
export interface FavoriteWordData {
    /** 入库的单词（原始形态，小写）。 */
    word: string;
    /** 单词释义。 */
    translate: string;
    /** 单词此前是否已存在。 */
    alreadyExists: boolean;
}

export interface FavoriteWordResult {
    success: boolean;
    data?: FavoriteWordData;
    error?: string;
}

/**
 * 编辑单词参数；单词本身是业务键，需用旧单词定位记录。
 */
export interface UpdateWordParams {
    /** 编辑前的单词。 */
    oldWord: string;
    /** 编辑后的单词。 */
    word: string;
    /** 编辑后的释义。 */
    translate: string;
}

export interface SimpleActionResult {
    success: boolean;
    error?: string;
}

/** 删除单词结果；成功时携带实际删除的入库单词（已还原为原始形态）。 */
export interface DeleteWordResult {
    success: boolean;
    data?: { word: string };
    error?: string;
}

/**
 * 设置单词掌握状态的参数。
 */
export interface SetWordMasteredParams {
    /** 单词。 */
    word: string;
    /** 是否已掌握。 */
    mastered: boolean;
}

/**
 * 设置单词掌握状态的返回结果。
 */
export interface SetWordMasteredResult {
    success: boolean;
    data?: { word: string; mastered: boolean };
    error?: string;
}

export interface GenerateDefinitionResult {
    success: boolean;
    data?: string;
    error?: string;
}

export default interface VocabularyService {
    getAllWords(params: GetAllWordsParams): Promise<GetAllWordsResult>;
    exportTemplate(): Promise<ExportTemplateResult>;
    importWords(filePath: string): Promise<ImportWordsResult>;
    /**
     * 收藏单词：还原为原始形态后入库。
     *
     * 行为说明：
     * - 输入的变体（复数、时态等）先还原为原始形态（lemma）再查重入库；
     * - 释义优先使用调用方随交互携带的词典结果（如播放器弹窗已查到的释义），
     *   未携带或为空时才调用词典 AI 生成；
     * - 已存在的单词若已标为掌握，则重置回学习中。
     *
     * @param word 用户点击的单词原文（可能是复数、时态等变体）。
     * @param translate 调用方已有的释义文本；为空时由 AI 生成。
     */
    favoriteWord(word: string, translate?: string): Promise<FavoriteWordResult>;
    /**
     * 编辑单词与释义；单词变化时同步迁移片段关联。
     */
    updateWord(params: UpdateWordParams): Promise<SimpleActionResult>;
    /**
     * 设置单词的已掌握状态。
     */
    setWordMastered(params: SetWordMasteredParams): Promise<SetWordMasteredResult>;
    /**
     * 删除单词，并清理其片段关联。
     *
     * 行为说明：
     * - 输入的变体（复数、时态等）先还原为原始形态（lemma）再删除，与收藏入口对称；
     * - 成功时返回实际删除的入库单词，供前端同步生词高亮词表。
     */
    deleteWord(word: string): Promise<DeleteWordResult>;
    /**
     * 调用 AI 为单词生成简明中文释义。
     */
    generateDefinition(word: string): Promise<GenerateDefinitionResult>;
}

/**
 * 单词管理与导入导出服务实现。
 */
@injectable()
export class VocabularyServiceImpl implements VocabularyService {
    private readonly logger = getMainLogger('VocabularyServiceImpl');
    private readonly definitionGenerator: VocabularyDefinitionGenerator;

    public constructor(
        @inject(TYPES.VideoLearningService)
        private readonly videoLearningService: VideoLearningService,
        @inject(TYPES.WordsRepository)
        private readonly wordsRepository: WordsRepository,
        @inject(TYPES.WordMatchService)
        private readonly wordMatchService: WordMatchService,
        @inject(TYPES.AiProviderService)
        aiProviderService: AiProviderService,
        @inject(TYPES.VideoLearningClipWordRepository)
        private readonly clipWordRepository: VideoLearningClipWordRepository,
        @inject(TYPES.SubtitleService)
        private readonly subtitleService: SubtitleService,
        @inject(TYPES.FileSystemGateway)
        private readonly fileSystemGateway: FileSystemGateway,
    ) {
        this.definitionGenerator = new VocabularyDefinitionGenerator(aiProviderService);
    }

    async getAllWords(params: GetAllWordsParams = {}): Promise<GetAllWordsResult> {
        try {
            const wordsResult = await this.wordsRepository.getAll({ search: params.search });

            return {
                success: true,
                data: wordsResult.map((word) => ({
                    id: word.id,
                    word: word.word,
                    translate: word.translate || '',
                    mastered: Boolean(word.mastered),
                    created_at: word.created_at,
                    updated_at: word.updated_at,
                })),
            };
        } catch (error) {
            this.logger.error('获取单词失败', { error });
            return {
                success: false,
                error: error instanceof Error ? error.message : '获取单词失败',
            };
        }
    }

    /**
     * 导出单词管理模板。
     *
     * 行为说明：
     * - 第一个工作表导出当前用户词表，作为后续导入的唯一数据源；
     * - 第二个工作表导出内置默认词表，便于用户恢复模板内容。
     *
     * @returns Base64 编码的 Excel 文件内容。
     */
    async exportTemplate(): Promise<ExportTemplateResult> {
        try {
            const wordsResult = await this.getAllWords();
            if (!wordsResult.success || !wordsResult.data) {
                return {
                    success: false,
                    error: wordsResult.error || '获取单词数据失败',
                };
            }

            const base64 = await exportVocabularyWorkbookBase64(wordsResult.data as VocabularyExportRow[]);
            return {
                success: true,
                data: base64,
            };
        } catch (error) {
            this.logger.error('导出模板失败', { error });
            return {
                success: false,
                error: error instanceof Error ? error.message : '导出模板失败',
            };
        }
    }

    /**
     * 导入单词 Excel。
     *
     * 行为说明：
     * - 仅以第一个工作表为准，第二个默认词表页仅供参考；
     * - 导入结果会全量覆盖当前单词表；
     * - 导入完成后会同步重建单词管理片段索引。
     *
     * @param filePath Excel 文件路径。
     * @returns 导入结果。
     */
    async importWords(filePath: string): Promise<ImportWordsResult> {
        try {
            const fileBuffer = await this.fileSystemGateway.readBinaryFile(filePath);
            const parsed = parseVocabularyWorkbookBuffer(fileBuffer);
            if (!parsed.ok) {
                return {
                    success: false,
                    error: parsed.error,
                };
            }

            const existingWords = await this.wordsRepository.getAll();
            const existingMasteredMap = new Map(existingWords.map((item) => [item.word, item.mastered]));
            const importedWords = parsed.rows.map((item) => ({
                ...item,
                mastered: item.mastered !== undefined ? item.mastered : (existingMasteredMap.get(item.word) ?? false),
            }));
            const existingWordSet = new Set(existingWords.map((item) => item.word));
            const importedWordSet = new Set(importedWords.map((item) => item.word));
            const retainedCount = importedWords.filter((item) => existingWordSet.has(item.word)).length;
            const addedCount = importedWords.length - retainedCount;
            const removedCount = existingWords.filter((item) => !importedWordSet.has(item.word)).length;

            await this.wordsRepository.replaceAll(importedWords);
            this.wordMatchService.invalidateVocabularyCache();
            this.subtitleService.invalidateVocabularyAnalysisCache();

            try {
                await this.videoLearningService.syncFromOss();
                this.videoLearningService.invalidateClipAnalysisCache();
            } catch (syncError) {
                this.logger.error('同步单词管理片段失败', { error: syncError });
                return {
                    success: false,
                    error: syncError instanceof Error
                        ? `单词导入完成，但同步单词管理片段失败：${syncError.message}`
                        : '单词导入完成，但同步单词管理片段失败',
                };
            }

            return {
                success: true,
                message: `导入完成：共 ${importedWords.length} 条，保留 ${retainedCount} 条，新增 ${addedCount} 条，删除 ${removedCount} 条，已同步单词管理片段`,
            };
        } catch (error) {
            this.logger.error('导入单词失败', { error });
            return {
                success: false,
                error: error instanceof Error ? error.message : '导入单词失败',
            };
        }
    }

    /**
     * 收藏单词。
     */
    async favoriteWord(word: string, translate?: string): Promise<FavoriteWordResult> {
        try {
            const input = word?.trim() ?? '';
            if (!input) {
                return {
                    success: false,
                    error: '单词不能为空',
                };
            }

            const lemma = lemmatizeWord(input);
            const existing = await this.wordsRepository.findByWord(lemma);
            if (existing) {
                // 曾标记为已掌握的词被用户再次主动收藏时，恢复到学习中并失效匹配缓存。
                if (existing.mastered) {
                    await this.wordsRepository.setMastered(existing.word, false);
                    this.invalidateVocabularyCaches();
                }
                return {
                    success: true,
                    data: {
                        word: existing.word,
                        translate: existing.translate || '',
                        alreadyExists: true,
                    },
                };
            }

            const carriedTranslate = translate?.trim() ?? '';
            const finalTranslate = carriedTranslate || await this.definitionGenerator.generate(lemma);
            try {
                await this.wordsRepository.insertOne({ word: lemma, translate: finalTranslate });
            } catch (insertError) {
                // 并发收藏同一词的不同变体时会撞唯一约束；重新查到记录即转为已存在返回。
                const raced = await this.wordsRepository.findByWord(lemma);
                if (raced) {
                    return {
                        success: true,
                        data: {
                            word: raced.word,
                            translate: raced.translate || '',
                            alreadyExists: true,
                        },
                    };
                }
                throw insertError;
            }
            this.invalidateVocabularyCaches();

            return {
                success: true,
                data: {
                    word: lemma,
                    translate: finalTranslate,
                    alreadyExists: false,
                },
            };
        } catch (error) {
            this.logger.error('收藏单词失败', { error });
            return {
                success: false,
                error: error instanceof Error ? error.message : '收藏单词失败',
            };
        }
    }

    /**
     * 编辑单词与释义。
     */
    async updateWord(params: UpdateWordParams): Promise<SimpleActionResult> {
        try {
            const oldWord = params.oldWord?.trim().toLowerCase() ?? '';
            const newWord = params.word?.trim().toLowerCase() ?? '';
            if (!oldWord || !newWord) {
                return {
                    success: false,
                    error: '单词不能为空',
                };
            }

            const target = await this.wordsRepository.findByWord(oldWord);
            if (!target) {
                return {
                    success: false,
                    error: '未找到要编辑的单词',
                };
            }

            if (newWord !== oldWord) {
                const conflict = await this.wordsRepository.findByWord(newWord);
                if (conflict) {
                    return {
                        success: false,
                        error: '目标单词已存在',
                    };
                }
            }

            const translate = params.translate?.trim() ?? '';
            await this.wordsRepository.updateByWord(oldWord, { word: newWord, translate });
            if (newWord !== oldWord) {
                await this.clipWordRepository.renameWord(oldWord, newWord);
            }
            this.invalidateVocabularyCaches();

            return { success: true };
        } catch (error) {
            this.logger.error('更新单词失败', { error });
            return {
                success: false,
                error: error instanceof Error ? error.message : '更新单词失败',
            };
        }
    }

    /**
     * 设置单词的已掌握状态。
     */
    async setWordMastered(params: SetWordMasteredParams): Promise<SetWordMasteredResult> {
        try {
            const normalized = params.word?.trim().toLowerCase() ?? '';
            if (!normalized) {
                return {
                    success: false,
                    error: '单词不能为空',
                };
            }

            const existing = await this.wordsRepository.findByWord(normalized);
            if (!existing) {
                return {
                    success: false,
                    error: '未找到要更新的单词',
                };
            }

            const mastered = Boolean(params.mastered);
            await this.wordsRepository.setMastered(existing.word, mastered);
            this.invalidateVocabularyCaches();

            return {
                success: true,
                data: {
                    word: existing.word,
                    mastered,
                },
            };
        } catch (error) {
            this.logger.error('更新单词掌握状态失败', { error });
            return {
                success: false,
                error: error instanceof Error ? error.message : '更新单词掌握状态失败',
            };
        }
    }

    /**
     * 删除单词，并清理其学习片段关联。
     */
    async deleteWord(word: string): Promise<DeleteWordResult> {
        try {
            const input = word?.trim() ?? '';
            if (!input) {
                return {
                    success: false,
                    error: '单词不能为空',
                };
            }

            const lemma = lemmatizeWord(input);
            await this.wordsRepository.deleteByWord(lemma);
            await this.clipWordRepository.deleteByWord(lemma);
            this.invalidateVocabularyCaches();

            return { success: true, data: { word: lemma } };
        } catch (error) {
            this.logger.error('删除单词失败', { error });
            return {
                success: false,
                error: error instanceof Error ? error.message : '删除单词失败',
            };
        }
    }

    /**
     * 调用 AI 为单词生成简明中文释义。
     */
    async generateDefinition(word: string): Promise<GenerateDefinitionResult> {
        try {
            const input = word?.trim() ?? '';
            if (!input) {
                return {
                    success: false,
                    error: '单词不能为空',
                };
            }

            const translate = await this.definitionGenerator.generate(input);
            return {
                success: true,
                data: translate,
            };
        } catch (error) {
            this.logger.error('生成释义失败', { error });
            return {
                success: false,
                error: error instanceof Error ? error.message : '生成释义失败',
            };
        }
    }

    /**
     * 词表发生变化后失效相关缓存，保证生词高亮与分析结果及时更新。
     */
    private invalidateVocabularyCaches(): void {
        this.wordMatchService.invalidateVocabularyCache();
        this.subtitleService.invalidateVocabularyAnalysisCache();
        this.videoLearningService.invalidateClipAnalysisCache();
    }
}
