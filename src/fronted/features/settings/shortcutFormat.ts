/**
 * 格式化单个按键为标准符号或名称。
 */
export const formatKeySymbol = (key: string): string => {
    const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPod|iPad/i.test(navigator.platform);
    const lower = key.toLowerCase();

    switch (lower) {
        case 'meta':
        case 'cmd':
        case 'command':
            return isMac ? '⌘' : 'Win';
        case 'alt':
        case 'option':
            return isMac ? '⌥' : 'Alt';
        case 'shift':
            return isMac ? '⇧' : 'Shift';
        case 'ctrl':
        case 'control':
            return isMac ? '⌃' : 'Ctrl';
        case 'space':
        case ' ':
            return 'Space';
        case 'enter':
        case 'return':
            return isMac ? '↩' : 'Enter';
        case 'backspace':
            return isMac ? '⌫' : 'Backspace';
        case 'escape':
        case 'esc':
            return 'Esc';
        case 'arrowup':
        case 'up':
            return '↑';
        case 'arrowdown':
        case 'down':
            return '↓';
        case 'arrowleft':
        case 'left':
            return '←';
        case 'arrowright':
        case 'right':
            return '→';
        case 'slash':
            return '/';
        case 'tab':
            return '⇥';
        default:
            return key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1);
    }
};

/**
 * 解析快捷键字符串，规范化并去重。
 */
export const parseShortcutList = (value: string): string[] => Array.from(new Set(
    value
        .split(',')
        .map((item) => item.trim().replaceAll(' ', ''))
        .filter((item) => item !== ''),
));
