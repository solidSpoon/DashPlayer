import type { OpenAIDictionaryResult } from '@/common/types/DictionaryResult';

/**
 * 预置词典数据读取接口。
 *
 * 启动时按资源版本同步预制词条到用户数据库，
 * 不依赖任何密钥配置，用于在用户未配置词典服务时提供开箱即用的查词能力。
 */
export default interface BuiltinDictionaryStore {
    /**
     * 查询单词，未命中返回 null。
     *
     * 行为说明：
     * - 大小写不敏感，首尾空白会被清理；
     * - 原样查询未命中时，先还原为原始形态（lemma）再查一次，覆盖复数、时态等变体。
     *
     * @param word 查询词。
     * @param exact 已确定句中原形时禁止二次还原。
     */
    lookup(word: string, exact?: boolean): OpenAIDictionaryResult | null;
}
