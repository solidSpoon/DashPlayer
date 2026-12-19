/** 视频控制条和当前句操作栏共用深色面板，不采样正在播放的视频。 */
export const videoBarSurface = [
    'text-white/90',
    'bg-[linear-gradient(175deg,rgba(39,39,43,0.88),rgba(18,19,22,0.94))]',
    'shadow-[inset_0_1px_0_rgb(255_255_255/0.22),0_5px_16px_rgb(0_0_0/0.16)]',
];

/** 播客控制条和当前句操作栏随应用主题切换底色和描边。 */
export const podcastBarSurface = [
    'border border-black/5 bg-white/95 text-zinc-700 shadow-[0_6px_24px_rgba(0,0,0,0.08)]',
    'dark:border-white/10 dark:bg-zinc-800/95 dark:text-zinc-200',
];

/** 视频控制条的容器布局与交互反馈。 */
export const playbackPanel = [
    ...videoBarSurface,
    '@container/bar w-full rounded-[17px] px-2 lg:px-4 pointer-events-auto',
    'motion-safe:transition-[opacity,translate] duration-150 ease-out',
    '[&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-1 [&_button:focus-visible]:outline-white/70',
];

/** 控制条始终使用深色底，菜单展开时保留触发按钮的高亮。 */
export const DARK_BAR_BUTTON_HOVER =
    'hover:bg-white/12 hover:text-white data-[state=open]:bg-white/15 data-[state=open]:text-white';

/** 播放模式与字幕轨道仅在悬停或展开时显示底色，窄播放器收紧内边距。 */
export const playbackMenuButton =
    'inline-flex items-center justify-center gap-1.5 h-8 min-w-8 px-2 rounded-lg text-white/90 text-xs font-medium leading-none transition-colors shrink-0 @max-[540px]/bar:px-1.5';

/** 进度轨道视觉上收细，实际可拖动高度独立于轨道粗细。 */
export const playbackProgress = {
    className: 'h-5',
    trackClassName: 'h-[3px] bg-white/20 dark:bg-white/20 group-hover:h-[5px] motion-reduce:transition-none',
    thumbClassName: 'size-3 border-0 bg-primary shadow-sm motion-reduce:transition-none',
};

/** 音量使用白色填充，避免出现两条黄色进度线。 */
export const playbackVolume = {
    sliderTrackClassName: 'h-[3px] bg-white/20 dark:bg-white/20 group-hover:h-1',
    sliderRangeClassName: 'bg-white/85',
    sliderThumbClassName: 'size-2.5 border-0 bg-white',
};
