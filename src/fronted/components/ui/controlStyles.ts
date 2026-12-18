/** 键盘焦点与鼠标悬停分开处理，避免点击后一直保留外圈。 */
export const controlFocus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/35 focus-visible:ring-offset-2 ring-offset-background"

/** 输入框、多行文本和标准下拉共用边界，触发区的高度由控件决定。 */
export const fieldSurface = "min-w-0 w-full rounded-[10px] border border-foreground/10 bg-muted/45 px-3 transition-colors enabled:hover:border-foreground/20 focus-visible:border-foreground/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/10 aria-invalid:border-destructive disabled:cursor-not-allowed disabled:opacity-50"

/** 普通弹窗与确认弹窗共用外观，窄窗口和长内容保留可滚动的操作空间。 */
export const dialogStyles = {
  overlay: "fixed inset-0 z-50 bg-black/40",
  content: "fixed left-1/2 top-1/2 z-50 grid w-[calc(100%-2rem)] max-w-lg max-h-[90dvh] -translate-x-1/2 -translate-y-1/2 gap-5 overflow-y-auto scrollbar-thin rounded-2xl border border-foreground/10 bg-popover text-popover-foreground p-5 sm:p-6 shadow-[0_12px_48px_rgb(0_0_0/0.18)]",
  transition: "motion-safe:data-[state=open]:animate-in motion-safe:data-[state=closed]:animate-out motion-safe:fade-in-0 motion-safe:fade-out-0 duration-150",
  header: "flex min-w-0 flex-col gap-1.5 text-left [overflow-wrap:anywhere]",
  footer: "flex flex-wrap justify-end gap-2",
}
