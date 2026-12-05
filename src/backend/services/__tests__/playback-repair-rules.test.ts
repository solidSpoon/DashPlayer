import { describe, expect, it } from 'vitest';

import {
    decideRepair,
    type PlaybackFacts,
} from '@/backend/services/playback-repair-rules';
import type { LearnedCapabilityOverlay } from '@/common/contracts/playback-repair';

/**
 * 构造一份视频文件的事实集合，按需覆盖字段。
 */
const videoFacts = (overrides: Partial<PlaybackFacts>): PlaybackFacts => ({
    fileName: 'sample.mp4',
    hasVideoStream: true,
    hasAudioStream: true,
    ...overrides,
});

/**
 * 构造一份纯音频文件的事实集合。
 */
const audioFacts = (overrides: Partial<PlaybackFacts>): PlaybackFacts => ({
    fileName: 'sample.mp3',
    hasVideoStream: false,
    hasAudioStream: true,
    ...overrides,
});

describe('播放修复判定规则', () => {
    describe('按完整流能力与封装的精确判定', () => {
        it('CBR MP3 可直接播放，VBR 和无法判定的 MP3 都要修复', () => {
            expect(decideRepair(audioFacts({ fileName: 'a.mp3', mp3BitrateMode: 'cbr' }))).toEqual({
                needsRepair: false,
                reason: 'playable',
            });
            expect(decideRepair(audioFacts({ fileName: 'a.mp3', mp3BitrateMode: 'vbr' })).recipe).toBe('audio-transcode');
            expect(decideRepair(audioFacts({ fileName: 'a.mp3', mp3BitrateMode: 'unknown' })).reason).toBe('mp3-seek-imprecise');
        });

        it('WMA、ALAC 等不被浏览器通用的音频会转成 M4A，常规 AAC M4A 直接播放', () => {
            expect(decideRepair(audioFacts({ fileName: 'a.wma' })).recipe).toBe('audio-transcode');
            expect(decideRepair(audioFacts({ fileName: 'a.m4a', audioCodec: 'alac' })).reason).toBe('unsupported-audio');
            expect(decideRepair(audioFacts({ fileName: 'a.m4a', audioCodec: 'aac' })).needsRepair).toBe(false);
        });

        it('MKV 里 8-bit H.264 + AAC 只换壳，DTS 音轨只转音频', () => {
            expect(decideRepair(videoFacts({
                fileName: 'a.mkv',
                videoCodec: 'h264',
                videoProfile: 'High',
                videoPixFmt: 'yuv420p',
                audioCodec: 'aac',
            }))).toEqual({
                needsRepair: true,
                reason: 'unsupported-container',
                recipe: 'remux-copy',
            });
            expect(decideRepair(videoFacts({
                fileName: 'a.mkv',
                videoCodec: 'h264',
                videoPixFmt: 'yuv420p',
                audioCodec: 'dts',
            })).recipe).toBe('video-copy-audio-transcode');
        });

        it('AVI/FLV 内部如果是可搬运的 H.264+AAC 只换容器，老编码或 WMV2 才整片重编码', () => {
            expect(decideRepair(videoFacts({
                fileName: 'a.flv',
                videoCodec: 'h264',
                videoPixFmt: 'yuv420p',
                audioCodec: 'aac',
            })).recipe).toBe('remux-copy');
            expect(decideRepair(videoFacts({ fileName: 'a.wmv', videoCodec: 'wmv2', audioCodec: 'wmav2' })).recipe).toBe('full-transcode');
            expect(decideRepair(videoFacts({ fileName: 'a.mp4', videoCodec: 'mpeg4', audioCodec: 'aac' })).reason).toBe('undecodable-video');
        });

        it('10-bit H.264、4:2:2 H.264 与 HDR 片源判定为视频不可直接搬运，需要重编码', () => {
            expect(decideRepair(videoFacts({
                fileName: 'anime.mp4',
                videoCodec: 'h264',
                videoProfile: 'High 10',
                videoPixFmt: 'yuv420p10le',
                audioCodec: 'aac',
            }))).toEqual({ needsRepair: true, reason: 'undecodable-video', recipe: 'full-transcode' });

            expect(decideRepair(videoFacts({
                fileName: 'cam.mp4',
                videoCodec: 'h264',
                videoProfile: 'High 4:2:2',
                videoPixFmt: 'yuv422p',
                audioCodec: 'aac',
            })).recipe).toBe('full-transcode');

            expect(decideRepair(videoFacts({
                fileName: 'hdr.mp4',
                videoCodec: 'hevc',
                videoPixFmt: 'yuv420p10le',
                videoColorTransfer: 'smpte2084',
                audioCodec: 'aac',
            })).recipe).toBe('full-transcode');
        });

        it('MP4 内 HEVC 标记为 hev1 时触发 1 秒 remux-copy 补写 hvc1 标签', () => {
            expect(decideRepair(videoFacts({
                fileName: 'mac.mp4',
                videoCodec: 'hevc',
                videoCodecTag: 'hev1',
                audioCodec: 'aac',
            }))).toEqual({
                needsRepair: true,
                reason: 'unsupported-container',
                recipe: 'remux-copy',
            });
        });

        it('只有音轨的 MKV：可搬编码只换容器，不可搬编码转音频', () => {
            expect(decideRepair(videoFacts({ fileName: 'a.mkv', hasVideoStream: false, audioCodec: 'aac' })).recipe).toBe('audio-transcode');
            expect(decideRepair(videoFacts({ fileName: 'a.mkv', hasVideoStream: false, audioCodec: 'dts' })).reason).toBe('unsupported-audio');
        });

        it('无视频流且音频可播的 MP4 可直接播放', () => {
            expect(decideRepair(videoFacts({ fileName: 'a.mp4', hasVideoStream: false, audioCodec: 'mp3' })).needsRepair).toBe(false);
        });
    });

    describe('学习覆盖层叠加', () => {
        it('实测不可解的视频签名被收紧为整片重编码', () => {
            const learned: LearnedCapabilityOverlay = { video: 'unplayable' };
            const decision = decideRepair(videoFacts({ fileName: 'a.mkv', videoCodec: 'h264', audioCodec: 'aac' }), learned);
            expect(decision).toEqual({ needsRepair: true, reason: 'undecodable-video', recipe: 'full-transcode' });
        });

        it('实测不可解的音频签名让 MKV 从换壳升级为音频转码', () => {
            const learned: LearnedCapabilityOverlay = { audio: 'unplayable' };
            expect(decideRepair(videoFacts({ fileName: 'a.mkv', videoCodec: 'h264', audioCodec: 'aac' }), learned).recipe)
                .toBe('video-copy-audio-transcode');
        });

        it('实测不可解的音频签名让只有音轨的 MP4 转音频', () => {
            const learned: LearnedCapabilityOverlay = { audio: 'unplayable' };
            const decision = decideRepair(videoFacts({ fileName: 'a.mp4', hasVideoStream: false, audioCodec: 'mp3' }), learned);
            expect(decision).toEqual({ needsRepair: true, reason: 'unsupported-audio', recipe: 'audio-transcode' });
        });

        it('学习层只收紧不放松：白名单外的编码不因实测可解而免修', () => {
            const learned: LearnedCapabilityOverlay = { video: 'playable' };
            expect(decideRepair(videoFacts({ fileName: 'a.mp4', videoCodec: 'mpeg4', audioCodec: 'aac' }), learned).recipe)
                .toBe('full-transcode');
        });
    });
});
