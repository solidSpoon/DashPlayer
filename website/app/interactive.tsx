'use client';

import { useState, useRef } from 'react';
import { X, ZoomIn } from 'lucide-react';

/** 直接放大传入的展示组件。原位置始终保留，关闭时由浏览器恢复触发按钮的焦点。 */
export function PreviewZoom({
    label,
    frame,
    children,
}: {
    label: string;
    frame: string;
    children: React.ReactNode;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [open, setOpen] = useState(false);
    return (
        <figure className={frame}>
            {children}
            <button
                type="button"
                className="zoom-trigger"
                aria-label={'放大查看。' + label}
                aria-haspopup="dialog"
                onClick={() => {
                    setOpen(true);
                    dialog.current?.showModal();
                }}
            >
                <ZoomIn className="enlarge" aria-hidden="true" size={34} />
            </button>
            <dialog
                ref={dialog}
                className="zoom-dialog"
                aria-label={label}
                onClose={() => setOpen(false)}
                onClick={(event) => {
                    if (event.target === event.currentTarget) dialog.current?.close();
                }}
            >
                <button
                    type="button"
                    className="zoom-close"
                    aria-label="关闭预览"
                    onClick={() => dialog.current?.close()}
                >
                    <X aria-hidden="true" size={22} />
                </button>
                {open && (
                    <div className="zoom-scroll">
                        <div className="zoom-content">{children}</div>
                    </div>
                )}
            </dialog>
        </figure>
    );
}

/** 沿用桌面侧栏的合体动作。按钮只控制标识，旁边的产品名负责返回页首。 */
export function BrandDuet() {
    const [joined, setJoined] = useState(false);

    /** 将鼠标相对双眼的位置映射到五行五列的视线帧，触摸输入不触发跟随。 */
    function followPointer(event: React.PointerEvent<HTMLButtonElement>) {
        if (event.pointerType !== 'mouse') return;
        const box = event.currentTarget.getBoundingClientRect();
        const x = Math.round(Math.max(-2, Math.min(2, ((event.clientX - box.left) / box.width - 0.77) * 8)));
        const y = Math.round(Math.max(-2, Math.min(2, ((event.clientY - box.top) / box.height - 0.69) * 8)));
        event.currentTarget.style.setProperty('--gaze', String(12 + y * 5 + x));
    }

    return (
        <button
            type="button"
            className="sidebar-duet"
            aria-label="让小星星与字母 d 合体"
            aria-pressed={joined}
            onClick={() => setJoined(!joined)}
            onPointerMove={followPointer}
            onPointerLeave={(event) => event.currentTarget.style.removeProperty('--gaze')}
        />
    );
}
