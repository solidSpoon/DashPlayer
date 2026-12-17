import type { MobileSubtitleLine } from '@/common/contracts/mobile-web';
import StrUtil from '@/common/utils/str-util';
import type { Sentence } from '@/common/types/SentenceC';

/**
 * 检测解析出的字幕是否为纯中文字幕（英文字幕位基本全空）。
 *
 * 本应用的主字幕位是英文，纯中文 srt 会导致英文轨道没有可显示的内容。
 * 保守阈值：有内容的句子至少 5 条，且其中 80% 以上只有中文。
 *
 * @param sentences 解析出的字幕句子。
 * @returns 是否疑似纯中文字幕。
 */
export function detectChineseOnlySubtitle(sentences: readonly (
    Pick<Sentence, 'text' | 'textZH'> | Pick<MobileSubtitleLine, 'en' | 'zh'>
)[]): boolean {
    let withContent = 0;
    let chineseOnly = 0;
    for (const sentence of sentences) {
        const hasEnglish = StrUtil.isNotBlank('en' in sentence ? sentence.en : sentence.text);
        const hasChinese = StrUtil.isNotBlank('zh' in sentence ? sentence.zh : sentence.textZH);
        if (!hasEnglish && !hasChinese) {
            continue;
        }
        withContent += 1;
        if (!hasEnglish && hasChinese) {
            chineseOnly += 1;
        }
    }
    return withContent >= 5 && chineseOnly / withContent >= 0.8;
}
