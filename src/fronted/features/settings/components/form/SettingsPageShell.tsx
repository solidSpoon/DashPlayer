import React from 'react';
import { cn } from '@/fronted/lib/utils';

/** 设置子页的标题、说明、工具与正文。 */
export interface SettingsPageShellProps {
    title: string;
    description?: React.ReactNode;
    children: React.ReactNode;
    /** 与标题并列的操作区，宽度不足时移到下一行。 */
    tools?: React.ReactNode;
    actions?: React.ReactNode;
    className?: string;
    contentClassName?: string;
}

/** 固定页头与工具，滚动长列表时仍可直接操作。 */
const SettingsPageShell = ({
    title,
    description,
    children,
    actions,
    tools,
    className,
    contentClassName,
}: SettingsPageShellProps) => {
    return (
        <div className={cn('h-full min-h-0 flex flex-col', className)}>
            <header className="flex flex-wrap items-center justify-between gap-3 py-6">
                <div className="min-w-0 flex-[1_1_18rem] space-y-1">
                    <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
                    {description && (
                        <p className="text-[13px] leading-relaxed text-muted-foreground">{description}</p>
                    )}
                </div>
                {tools}
            </header>
            <div
                className={cn(
                    'flex-1 min-h-0 overflow-y-auto pr-1 pb-8 scrollbar-thin scrollbar-thumb-rounded-full scrollbar-thumb-stone-200 dark:scrollbar-thumb-neutral-700',
                    contentClassName,
                )}
            >
                {children}
                {actions ? (
                    <div className="flex justify-end gap-2 pt-6 pb-1">{actions}</div>
                ) : null}
            </div>
        </div>
    );
};

SettingsPageShell.defaultProps = {
    description: undefined,
    actions: undefined,
    className: '',
    contentClassName: '',
};

export default SettingsPageShell;
