import { BrandStar } from './BrandStar';
import React from 'react';

/** 底部提示条状态对象。 */
export interface SnackbarState {
    /** 提示主文案。 */
    message: string;
    /** 仅在需要反馈学习结果或错误时使用表情。 */
    pose?: 'mastered' | 'error';
    /** 可选操作按钮文案（例如“撤销”）。 */
    actionLabel?: string;
    /** 点击操作按钮时执行的回调。 */
    onAction?: () => void;
}

/**
 * 管理底部提示条展示与自动收起定时器的通用 Hook。
 *
 * @param durationMs 自动关闭延迟（毫秒），默认 4200ms。
 * @returns 当前状态以及展示/关闭方法。
 */
export const useSnackbar = (durationMs = 4200) => {
    const [snackbar, setSnackbar] = React.useState<SnackbarState | null>(null);
    const timerRef = React.useRef<number | null>(null);

    const dismiss = React.useCallback(() => {
        if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
        }
        setSnackbar(null);
    }, []);

    const show = React.useCallback((next: SnackbarState) => {
        setSnackbar(next);
        if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => {
            setSnackbar(null);
            timerRef.current = null;
        }, durationMs);
    }, [durationMs]);

    React.useEffect(() => {
        return () => {
            if (timerRef.current !== null) {
                window.clearTimeout(timerRef.current);
            }
        };
    }, []);

    return { snackbar, show, dismiss };
};

/**
 * 手机端统一底部提示条组件。
 */
export const Snackbar = ({
    state,
    onDismiss,
}: {
    state: SnackbarState | null;
    onDismiss: () => void;
}) => {
    if (!state) {
        return null;
    }
    return (
        <div className="mobile-snackbar" role="status">
            {state.pose && <BrandStar key={state.message} pose={state.pose} size={44} />}
            <span>{state.message}</span>
            {state.actionLabel && state.onAction && (
                <button
                    type="button"
                    className="mobile-snackbar-action"
                    onClick={() => {
                        onDismiss();
                        state.onAction?.();
                    }}
                >
                    {state.actionLabel}
                </button>
            )}
        </div>
    );
};
