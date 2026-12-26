import type { ModelFile, ModelSource } from './file-model';

export const TTS_MODEL_ID = 'kitten-tts-2-mini';

/** 两个仓库使用不同的默认分支，按可达性优先选择国内源。 */
export const TTS_SOURCES: readonly ModelSource[] = [
    {
        pageUrl: 'https://www.modelscope.cn/models/KittenML/kitten-tts-2-mini',
        resolveBase: 'https://www.modelscope.cn/models/KittenML/kitten-tts-2-mini/resolve/master',
    },
    {
        pageUrl: 'https://huggingface.co/KittenML/kitten-tts-2-mini',
        resolveBase: 'https://huggingface.co/KittenML/kitten-tts-2-mini/resolve/main',
    },
];

/** 两个音色共享的固定版本文件，手动安装与联网下载使用同一校验清单。 */
export const TTS_FILES: readonly ModelFile[] = [
    {
        path: 'kitten_tts_2_mini.onnx', bytes: 82711386,
        sha256: 'fa821c1cdd8f7fbfdbd5d1cae0a767673871d62696b85af7db059a9bd26b42d2',
    },
    {
        path: 'voices_en.npz', bytes: 5747328,
        sha256: '5c18573d075f53f6f218c2056dfc84ad10e976e81e23d55e5a7a6adc6e9135a4',
    },
    {
        path: 'vocab.json', bytes: 1324,
        sha256: 'b007200ac2a7973ac25c509f8346815076b9d9f33758cb0bfe4de99e2f58f851',
    },
];
