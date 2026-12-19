/**
 * 预置词典音标的展示格式。
 *
 * @param value 词典原始音标。
 * @returns 形如 `/wɒ:lts/` 的展示文本；为空时返回空字符串。
 */
export const formatPhonetic = (value: string | undefined | null): string => {
    if (!value) {
        return '';
    }
    const trimmed = value.trim().replace(/^\/+/, '').replace(/\/+$/, '');
    return trimmed ? `/${trimmed}/` : '';
};
