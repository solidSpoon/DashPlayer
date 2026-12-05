import type { ClipMeta, OssBaseMeta } from '@/common/types/clipMeta';


export interface ClipOssService extends OssService<ClipMeta> {

    /**
     * 写入一条学习/收藏片段及元数据，并返回落盘后的完整元数据。
     */
    putClip(key: string, sourcePath: string, metadata: ClipMeta): Promise<OssBaseMeta & ClipMeta>;

    updateTags(key: string, tags: string[]): Promise<void>;
}

export interface OssService<T> {
    putFile(key: string, fileName: string, sourcePath: string): Promise<void>;

    delete(key: string): Promise<void>;

    get(key: string): Promise<T & OssBaseMeta | null>

    updateMetadata(key: string, newMetadata: Partial<T>): Promise<void>;

    list(): Promise<string[]>;
}
