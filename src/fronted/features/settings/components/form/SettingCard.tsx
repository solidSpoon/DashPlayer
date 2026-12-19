import React from 'react';
import { cn } from '@/fronted/lib/utils';

/** 功能分组的标题、说明和可选操作。 */
export interface SettingCardProps extends Omit<React.HTMLAttributes<HTMLElement>, 'title'> {
    title?: React.ReactNode;
    description?: React.ReactNode;
    icon?: React.ElementType;
    headerAction?: React.ReactNode;
    children: React.ReactNode;
}

/** 单个选项的说明和关联控件。 */
export interface SettingRowProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
    title: React.ReactNode;
    description?: React.ReactNode;
    icon?: React.ElementType;
    children?: React.ReactNode;
    alignTop?: boolean;
}

/** 每个功能分组只显示一次标题，右侧可放置状态或操作。 */
export const SettingCard = ({
    title, description, icon: Icon, headerAction, children, className, ...props
}: SettingCardProps) => (
    <section className={cn('settings-section', className)} {...props}>
        {(title || description || headerAction) && (
            <div className="settings-section-heading">
                <div>
                    {title && <h2>{Icon && <Icon aria-hidden="true" />}{title}</h2>}
                    {description && <div className="settings-caption">{description}</div>}
                </div>
                {headerAction}
            </div>
        )}
        <div className="settings-fields">{children}</div>
    </section>
);

/** 组名与主设置标题一致，子项可以是设置行或自定义输入区。 */
export interface SettingGroupProps {
    label: string;
    children: React.ReactNode;
}

/** 第一行作为主设置，后续子项共用缩进和紧凑间距；仅有主项时保持普通行布局。 */
export const SettingGroup = ({ label, children }: SettingGroupProps) => (
    <div role="group" aria-label={label} className="settings-group">
        {children}
    </div>
);

/** 控件宽度不足时换到说明下方，保留窄窗口中的操作空间。 */
export const SettingRow = ({
    title, description, icon: Icon, children, alignTop = false, className, ...props
}: SettingRowProps) => (
    <div className={cn('settings-field', className)} {...props}>
        <div>
            <h3 className="flex items-center gap-2">
                {Icon && <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
                {title}
            </h3>
            {description && <div className="settings-caption">{description}</div>}
        </div>
        {children && <div className={cn('flex min-w-0 items-center gap-2', alignTop && 'self-start')}>{children}</div>}
    </div>
);
