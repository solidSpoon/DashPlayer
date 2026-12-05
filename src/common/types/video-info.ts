import { z } from 'zod';

/** 单条音频流元数据 Schema。 */
const AudioTrackInfoSchema = z.object({
    streamIndex: z.number(),
    audioOrdinal: z.number(),
    codec: z.string(),
    language: z.string().optional(),
    title: z.string().optional(),
    channels: z.number().optional(),
    isDefault: z.boolean().optional(),
});

/** 媒体探测元数据 Schema。 */
const VideoInfoSchema = z.object({
    filename: z.string(),
    duration: z.number(),
    size: z.number(),
    modifiedTime: z.number(),
    createdTime: z.number(),
    bitrate: z.number().optional(),
    containerFormat: z.string().optional(),
    videoCodec: z.string().optional(),
    videoProfile: z.string().optional(),
    videoLevel: z.number().optional(),
    videoPixFmt: z.string().optional(),
    videoCodecTag: z.string().optional(),
    videoWidth: z.number().optional(),
    videoHeight: z.number().optional(),
    videoColorTransfer: z.string().optional(),
    videoColorPrimaries: z.string().optional(),
    audioCodec: z.string().optional(),
    audioChannels: z.number().optional(),
    audioTracks: z.array(AudioTrackInfoSchema).optional(),
    selectedAudioStreamIndex: z.number().optional(),
});

type VideoInfo = z.infer<typeof VideoInfoSchema>;

export {
    VideoInfoSchema,
    type VideoInfo,
};
