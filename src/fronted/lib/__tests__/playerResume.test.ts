import { describe, expect, it } from 'vitest';
import { computeResumeTime } from '@/fronted/lib/playerResume';

describe('断点续播时间计算', () => {
    it('没有播放进度时从头开始', () => {
        expect(computeResumeTime({ progress: 0, duration: 100 })).toBe(0);
    });

    it('未接近片尾时保留原进度', () => {
        expect(computeResumeTime({ progress: 50, duration: 100 })).toBe(50);
    });

    it('接近或到达片尾时重置为从头播放', () => {
        expect(computeResumeTime({ progress: 98, duration: 100 })).toBe(0);
        expect(computeResumeTime({ progress: 100, duration: 100 })).toBe(0);
    });

    it('短视频接近片尾时同样重置为从头播放', () => {
        expect(computeResumeTime({ progress: 19, duration: 20 })).toBe(0);
    });

    it('进度或总时长为异常数值时安全兜底而不返回 NaN', () => {
        expect(computeResumeTime({ progress: NaN, duration: 100 })).toBe(0);
        expect(computeResumeTime({ progress: 20, duration: NaN })).toBe(20);
    });
});
