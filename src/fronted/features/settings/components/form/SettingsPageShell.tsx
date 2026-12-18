import React from 'react';
import './SettingsPageShell.css';

/** 设置子页的无障碍标题、正文和页尾操作。 */
export interface SettingsPageShellProps {
    title: string;
    description?: React.ReactNode;
    children: React.ReactNode;
    actions?: React.ReactNode;
}

/** 当前分类已在导航中标明，正文从第一个功能分组开始独立滚动。 */
const SettingsPageShell = ({ title, description, children, actions }: SettingsPageShellProps) => (
    <div className="settings-scroll settings-detail">
        <header className="sr-only">
            <h1>{title}</h1>
            {description && <p>{description}</p>}
        </header>
        {children}
        {actions && <footer className="settings-actions">{actions}</footer>}
    </div>
);

export default SettingsPageShell;
