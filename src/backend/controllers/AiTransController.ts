// src/backend/controllers/AiTransController.ts

import registerRoute from '@/backend/controllers/ipc/registerRoute';

import { inject, injectable } from 'inversify';
import TYPES from '@/backend/ioc/types'; // 使用接口定义
import type Controller from '@/backend/controllers/Controller';
import type VocabularyService from '@/backend/services/VocabularyService';
import type TranslateService from '@/backend/services/TranslateService';
import type SubtitleTranslationService from '@/backend/services/subtitle-translation/SubtitleTranslationService';

@injectable()
export default class AiTransController implements Controller {
    /** 注入词卡、生词和字幕翻译服务。 */
    constructor(
        @inject(TYPES.VocabularyService) private readonly vocabulary: VocabularyService,
        @inject(TYPES.TranslateService) private readonly translateService: TranslateService,
        @inject(TYPES.SubtitleTranslationService) private readonly subtitleTranslationService: SubtitleTranslationService,
    ) {}

    /**
     * 更新当前字幕播放位置并提交翻译需求。
     *
     * @param params 字幕文件哈希与当前播放索引。
     */
    public async updateSubtitleDemand(params: {
        fileHash: string;
        currentIndex: number;
        demandId: number;
        rendererSessionId: string;
    }): Promise<void> {
        await this.subtitleTranslationService.updateDemand(params);
    }

    /**
     * 释放指定字幕文件的后端翻译会话。
     *
     * @param params 待释放的字幕文件哈希与 renderer 会话标识。
     */
    public async releaseSubtitleSession(params: { fileHash: string; rendererSessionId: string }): Promise<void> {
        this.subtitleTranslationService.releaseSession(params.fileHash, params.rendererSessionId);
    }

    /**
     * 注册词卡查询及字幕翻译路由，纠正后补查本地分词可能漏掉的生词
     */
    registerRoutes(): void {
        registerRoute('ai-trans/word', async (p) => {
            const card = await this.translateService.lookup(p);
            const lemma = card.context?.lemma;
            if (!lemma || lemma === p.word) return card;
            return { ...card, correctedWordInVocabulary: await this.vocabulary.isLearningWord(lemma) };
        });

        registerRoute('ai-trans/update-subtitle-demand', (p) => this.updateSubtitleDemand(p));
        registerRoute('ai-trans/release-subtitle-session', (p) => this.releaseSubtitleSession(p));
        registerRoute('ai-trans/clear-subtitle-translation-cache', async () => ({
            deleted: await this.subtitleTranslationService.clearTranslationCache(),
        }));
        registerRoute('ai-trans/clear-dictionary-cache', async () => ({
            deleted: await this.translateService.clearDictionaryCache(),
        }));
    }
}
