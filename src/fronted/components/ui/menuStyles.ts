/** 桌面菜单共用外观，定位、键盘导航和焦点恢复由各自的基础组件负责。 */
export const menuStyles = {
  surface: [
    "min-w-40 max-w-[calc(100vw-1rem)] rounded-xl border border-foreground/10 bg-popover text-popover-foreground",
    "shadow-[0_2px_5px_rgb(0_0_0/0.06),0_10px_30px_rgb(0_0_0/0.12)]",
    "motion-safe:data-[state=open]:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-[0.98] duration-100",
  ],
  item: [
    "relative flex min-h-8 cursor-default select-none items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] leading-5 font-medium [overflow-wrap:anywhere] outline-none",
    "data-[highlighted]:bg-accent data-[state=open]:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
    "[&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  ],
  indicator: "absolute left-2 flex size-4 items-center justify-center",
  label: "px-2 py-1.5 text-xs font-medium text-muted-foreground",
  separator: "mx-2 my-1 h-px bg-foreground/10",
  shortcut: "ml-auto pl-4 text-xs text-muted-foreground",
  destructive: "text-[color:var(--menu-danger)] data-[highlighted]:bg-destructive/10",
}
