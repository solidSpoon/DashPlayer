import React from 'react';
import SettingsPageShell from '@/fronted/features/settings/components/form/SettingsPageShell';
import { Skeleton } from '@/fronted/components/ui/skeleton';

/** 载入时预留两行选项的空间，避免短暂出现旧版卡片。 */
export const SettingsLoadingSkeleton = ({
    title,
    description,
}: {
    title: string;
    description?: string;
}) => {
    return (
        <div className="w-full h-full min-h-0">
            <SettingsPageShell title={title} description={description}>
                <div className="space-y-4">
                    <div className="space-y-6">
                        <div className="flex flex-wrap gap-2 justify-between items-center">
                            <div className="space-y-2">
                                <Skeleton className="h-4 w-32" />
                                <Skeleton className="h-3 w-48" />
                            </div>
                            <Skeleton className="h-9 w-36" />
                        </div>
                        <div className="flex flex-wrap gap-2 justify-between items-center">
                            <div className="space-y-2">
                                <Skeleton className="h-4 w-28" />
                                <Skeleton className="h-3 w-40" />
                            </div>
                            <Skeleton className="h-9 w-48" />
                        </div>
                    </div>
                </div>
            </SettingsPageShell>
        </div>
    );
};
