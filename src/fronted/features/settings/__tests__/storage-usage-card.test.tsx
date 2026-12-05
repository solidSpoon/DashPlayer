import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { applyLanguageSetting } from '@/fronted/i18n';
import StorageUsageCard from '@/fronted/features/settings/components/StorageUsageCard';
import type { StorageUsageVO } from '@/common/contracts/storage-usage-vo';

const mockUsage: StorageUsageVO = {
    totalBytes: 1024 * 1024 * 100, // 100 MB
    items: [
        { category: 'videos', bytes: 1024 * 1024 * 60 },
        { category: 'word_clips', bytes: 1024 * 1024 * 20 },
        { category: 'repair_cache', bytes: 1024 * 1024 * 12 },
        { category: 'models', bytes: 1024 * 1024 * 10 },
        { category: 'temp', bytes: 1024 * 1024 * 5 },
        { category: 'favorite_clips', bytes: 1024 * 1024 * 5 },
        { category: 'other', bytes: 0 },
    ],
};

beforeAll(async () => {
    await applyLanguageSetting('zh-CN');
});

afterEach(() => {
    cleanup();
});

describe('存储用量卡片', () => {
    it('处于 loading 且用量尚未返回时，展示骨架屏', () => {
        render(
            <StorageUsageCard
                usage={null}
                loading={true}
                onRefresh={vi.fn()}
            />,
        );

        expect(screen.getByTestId('storage-usage-skeleton')).toBeInTheDocument();
    });

    it('加载完成并拿到用量数据时，展示总占用与各分类明细', () => {
        render(
            <StorageUsageCard
                usage={mockUsage}
                loading={false}
                onRefresh={vi.fn()}
            />,
        );

        expect(screen.queryByTestId('storage-usage-skeleton')).not.toBeInTheDocument();
        expect(screen.getByText('100.00 MB')).toBeInTheDocument();
        expect(screen.getByText('60.00 MB')).toBeInTheDocument();
        expect(screen.getByText('60.0%')).toBeInTheDocument();
        expect(screen.getByText('视频文件')).toBeInTheDocument();
        expect(screen.getByText('播放修复版')).toBeInTheDocument();
    });

    it('加载完成但没有任何文件占用空间时，展示空状态提示', () => {
        const emptyUsage: StorageUsageVO = {
            totalBytes: 0,
            items: [],
        };

        render(
            <StorageUsageCard
                usage={emptyUsage}
                loading={false}
                onRefresh={vi.fn()}
            />,
        );

        expect(screen.getByText('媒体库当前没有占用空间的文件')).toBeInTheDocument();
    });
});
