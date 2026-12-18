import { useEffect, useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import UrlUtil from '@/common/utils/UrlUtil';
import useInView from '@/fronted/hooks/useInView';

const BAR_COUNT = 32;

/** 将单声道录音按时间等分，取各段峰值并压缩动态范围，让轻声和停顿都可辨认。 */
async function readEnvelope(filePath: string, signal: AbortSignal): Promise<number[]> {
    const response = await fetch(UrlUtil.toUrl(filePath), { signal });
    if (!response.ok) {
        throw new Error(`读取录音失败（${response.status}）`);
    }
    const data = await response.arrayBuffer();
    signal.throwIfAborted();
    const decoder = new OfflineAudioContext(1, 1, 16000);
    const audio = await decoder.decodeAudioData(data);
    signal.throwIfAborted();
    const samples = audio.getChannelData(0);
    const peaks: number[] = [];
    for (let bar = 0; bar < BAR_COUNT; bar++) {
        const start = Math.floor(bar * samples.length / BAR_COUNT);
        const end = Math.floor((bar + 1) * samples.length / BAR_COUNT);
        let peak = 0;
        for (let i = start; i < end; i++) {
            peak = Math.max(peak, Math.abs(samples[i]));
        }
        peaks.push(peak);
    }
    const max = Math.max(...peaks);
    return peaks.map(peak => max === 0 ? 0 : Math.sqrt(peak / max));
}

/** 首次可见时解析当前录音，卸载时取消读取，仅保留绘制所需的峰值。 */
export default function TakeWaveform({ filePath }: { filePath: string }) {
    const { t } = useTranslation('pages');
    const ref = useRef<HTMLSpanElement>(null);
    const visible = useInView(ref);
    const [bars, setBars] = useState<number[] | null>(null);

    useEffect(() => {
        if (!visible) return;
        const controller = new AbortController();
        const { signal } = controller;
        void readEnvelope(filePath, signal).then(
            peaks => { if (!signal.aborted) setBars(peaks); },
            () => { if (!signal.aborted) setBars([]); },
        );
        return () => controller.abort();
    }, [filePath, visible]);

    return (
        <span ref={ref} className="inline-flex h-6 w-20 items-center justify-center">
            {bars && bars.length === 0 && (
                <span title={t('dubbingExport.preview.waveformFailed')}>
                    <TriangleAlert className="text-amber-700 dark:text-amber-400" aria-label={t('dubbingExport.preview.waveformFailed')} />
                </span>
            )}
            {bars && bars.length > 0 && (
                <svg viewBox="0 0 96 28" className="size-full!" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    {bars.map((peak, index) => (
                        <line key={index} x1={index * 3 + 1.5} x2={index * 3 + 1.5}
                            y1={14 - peak * 12} y2={14 + peak * 12} />
                    ))}
                </svg>
            )}
        </span>
    );
}
