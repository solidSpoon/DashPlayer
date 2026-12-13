import React from 'react';

/** 全局侧边导航抽屉上下文值。 */
export interface MobileDrawerContextValue {
    /** 打开侧边导航抽屉。 */
    openDrawer: () => void;
    /** 关闭侧边导航抽屉。 */
    closeDrawer: () => void;
}

const MobileDrawerContext = React.createContext<MobileDrawerContextValue | null>(null);

/**
 * 提供全局侧边抽屉开关能力的上下文包装组件。
 */
export const MobileDrawerProvider = ({
    value,
    children,
}: {
    value: MobileDrawerContextValue;
    children: React.ReactNode;
}) => (
    <MobileDrawerContext.Provider value={value}>
        {children}
    </MobileDrawerContext.Provider>
);

/**
 * 获取全局侧边抽屉开关方法。
 *
 * @returns 包含 `openDrawer` 与 `closeDrawer` 的操作对象。
 * @throws 未在 `MobileDrawerProvider` 内调用时抛出异常。
 */
export const useMobileDrawer = (): MobileDrawerContextValue => {
    const ctx = React.useContext(MobileDrawerContext);
    if (!ctx) {
        throw new Error('useMobileDrawer 必须在 MobileDrawerProvider 内使用');
    }
    return ctx;
};
