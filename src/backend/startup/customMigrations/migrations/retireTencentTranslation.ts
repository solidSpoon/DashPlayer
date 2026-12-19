import { eq } from 'drizzle-orm';
import { sentenceTranslates } from '@/backend/infrastructure/db/tables/sentenceTranslates';
import type { CustomMigration } from '../types';

/** 下线腾讯翻译，旧用户迁到本地轻量翻译，不自动向其他云端服务发送字幕。 */
export const retireTencentTranslation: CustomMigration = {
    id: 'retire-tencent-translation-v1',
    description: '移除腾讯翻译配置和专属缓存',
    /** 只迁移仍选用旧引擎的用户。重复运行时保留其他服务的设置和缓存。 */
    async run({ settings, db, logger }) {
        const key = 'providers.subtitleTranslation';
        const previous = settings.getPersisted(key)
            ?? settings.getPersisted('subtitleTranslation.engine')
            ?? settings.getPersisted('translation.engine');
        if (previous === 'tencent') settings.set(key, 'local-mt');
        settings.delete('apiKeys.tencent.secretId');
        settings.delete('apiKeys.tencent.secretKey');
        settings.delete('translation.engine');
        settings.delete('subtitleTranslation.engine');
        const removed = await db.delete(sentenceTranslates).where(eq(sentenceTranslates.mode, 'tencent'));
        logger.info('清理旧字幕翻译配置', { switched: previous === 'tencent', deleted: removed.changes });
    },
};
