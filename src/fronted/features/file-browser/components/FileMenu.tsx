import React from 'react';
import { Folder, Trash2 } from 'lucide-react';
import { ContextMenuGroup, ContextMenuItem } from '@/fronted/components/ui/context-menu';
import { DropdownMenuGroup, DropdownMenuItem } from '@/fronted/components/ui/dropdown-menu';
import { swrApiMutate } from '@/fronted/lib/swr-util';
import i18n from '@/fronted/i18n';
import type WatchHistoryVO from '@/common/types/WatchHistoryVO';
import { fileBrowserApi } from '../fileBrowserApi';

/** 文件行在右键菜单、更多菜单和快捷按钮间共用的操作。 */
export interface FileActionItem {
    icon: React.ReactNode;
    text: string;
    disabled?: boolean;
    destructive?: boolean;
    onClick: () => void;
}

/** 首页及播放器的历史记录操作，播放中的记录由调用方禁止删除。 */
export function historyActions(video: WatchHistoryVO, disableDelete: boolean): FileActionItem[] {
    return [
        {
            icon: <Folder />,
            text: i18n.t('common:showInExplorer'),
            onClick: () => fileBrowserApi.openFolder(video.basePath),
        },
        {
            icon: <Trash2 />,
            text: i18n.t('common:delete'),
            destructive: true,
            disabled: disableDelete,
            onClick: async () => {
                await fileBrowserApi.deleteWatchHistoryGroup(video.id);
                await swrApiMutate('watch-history/list');
            },
        },
    ];
}

/** 两种菜单共用操作和禁用状态，各自保留原有的焦点管理与键盘导航。 */
export function FileMenuItems({ actions, trigger }: {
    actions: FileActionItem[];
    trigger: 'context' | 'more';
}) {
    const Group = trigger === 'context' ? ContextMenuGroup : DropdownMenuGroup;
    const Item = trigger === 'context' ? ContextMenuItem : DropdownMenuItem;
    return (
        <Group>
            {actions.map((action) => (
                <Item
                    key={action.text}
                    disabled={action.disabled}
                    destructive={action.destructive}
                    onSelect={action.onClick}
                >
                    {action.icon}
                    {action.text}
                </Item>
            ))}
        </Group>
    );
}
