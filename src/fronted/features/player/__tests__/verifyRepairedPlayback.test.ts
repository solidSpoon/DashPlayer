import { describe, expect, it } from 'vitest';

import {
    assessPlaybackVerification,
    type PlaybackVerificationTarget,
} from '../verifyRepairedPlayback';

/** 构造验收目标。 */
const target = (expectVideo: boolean, expectAudio: boolean): PlaybackVerificationTarget => ({ expectVideo, expectAudio });

describe('修复产物客户端轻量化验收判定', () => {
    it('视频元数据合法且具备画面宽度时通过', () => {
        const result = assessPlaybackVerification(target(true, true), {
            videoWidth: 1280,
            duration: 120,
        });
        expect(result).toEqual({ ok: true, failedDimensions: [] });
    });

    it('视频产物画面宽度为 0 时判视频维度失败', () => {
        const result = assessPlaybackVerification(target(true, true), {
            videoWidth: 0,
            duration: 120,
        });
        expect(result.ok).toBe(false);
        expect(result.failedDimensions).toEqual(['video']);
    });

    it('时长无效或触发媒体错误时判定验收失败', () => {
        expect(
            assessPlaybackVerification(target(true, true), {
                videoWidth: 1280,
                duration: 0,
            }),
        ).toEqual({ ok: false, failedDimensions: ['video', 'audio'] });

        expect(
            assessPlaybackVerification(target(false, true), {
                videoWidth: 0,
                duration: 60,
                hasMediaError: true,
            }),
        ).toEqual({ ok: false, failedDimensions: ['audio'] });
    });

    it('纯音频产物不要求视频画面宽度', () => {
        const result = assessPlaybackVerification(target(false, true), {
            videoWidth: 0,
            duration: 180,
        });
        expect(result).toEqual({ ok: true, failedDimensions: [] });
    });
});
