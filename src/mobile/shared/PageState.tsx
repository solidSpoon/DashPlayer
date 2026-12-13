import React from 'react';
import { Loader2 } from 'lucide-react';

/** 统一页面状态视图入参。 */
export interface PageStateProps {
    /** 是否展示加载指示器。 */
    loading?: boolean;
    /** 主标题文案。 */
    title?: React.ReactNode;
    /** 辅助说明文案。 */
    description?: React.ReactNode;
    /** 底部可选操作按钮。 */
    action?: React.ReactNode;
}

/**
 * 手机端统一的加载态、空态与错误态视图。
 */
export const PageState = ({ loading, title, description, action }: PageStateProps) => {
    return (
        <div className="state">
            {loading && <Loader2 size={24} className="dl-spin" />}
            {title && <div className="state-title">{title}</div>}
            {description && <div className="state-text">{description}</div>}
            {action}
        </div>
    );
};
