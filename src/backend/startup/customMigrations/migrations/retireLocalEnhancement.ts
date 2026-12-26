import type { CustomMigration } from '../types';

/** 下线本地增强，旧用户继续离线翻译和查词，不改变其他用户的服务选择。 */
export const retireLocalEnhancement: CustomMigration = {
    id: 'retire-local-enhancement-v1',
    description: '迁移本地增强翻译和词典设置',
    /** 只替换退役选项，重复执行不覆盖新选择，也不触碰用户的模型文件。 */
    async run({ settings }) {
        if (settings.getPersisted('providers.subtitleTranslation') === 'local') {
            settings.set('providers.subtitleTranslation', 'local-mt');
        }
        if (settings.getPersisted('providers.dictionary') === 'local') {
            settings.set('providers.dictionary', 'none');
        }
        settings.delete('models.local.active');
    },
};
