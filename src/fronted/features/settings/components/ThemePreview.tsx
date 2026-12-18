import type { AppearanceTheme } from '@/common/contracts/appearance-setting-vo';

/** 用同一个播放器画面展示两种主题，缩略图颜色独立于当前窗口主题。 */
export default function ThemePreview({ theme }: { theme: AppearanceTheme }) {
    const dark = theme === 'dark';
    const ink = dark ? '#f6f6f5' : '#252524';
    return (
        <svg className="theme-preview" viewBox="0 0 160 92" aria-hidden="true">
            <rect width="160" height="92" fill={dark ? '#242526' : '#f6f5f2'} />
            <rect x="5" y="5" width="108" height="82" rx="6" fill={dark ? '#121214' : '#fff'} />
            <svg x="9" y="9" width="100" height="55" viewBox="0 0 100 55">
                <rect width="100" height="55" fill={dark ? '#313e61' : '#ffe6b9'} />
                {dark ? (
                    <>
                        <path d="M73 7a9 9 0 1 0 10 12A10 10 0 0 1 73 7" fill="#fff2c9" />
                        <path d="M17 12h2m-1-1v2m20 4h2m-1-1v2m21-9h1m29 4h1M9 19h1" stroke="#f9f5da" strokeLinecap="round" />
                    </>
                ) : (
                    <circle cx="73" cy="17" r="10" fill="#ffb333" />
                )}
                <path d="M0 31 17 18 33 29 45 23 65 34 83 23 100 32V55H0Z" fill={dark ? '#58698c' : '#e7ab73'} />
                <path d="M0 24 20 32 34 30 63 42 100 27V55H0Z" fill={dark ? '#23304d' : '#9d6b53'} />
                <path d="M0 38Q27 34 47 42T100 36V55H0Z" fill={dark ? '#141d34' : '#553f39'} />
                <path d="M46 21 46 34 57 27.5Z" fill="white" stroke="white" strokeLinejoin="round" />
            </svg>
            <path d="M28 71h62M38 77h42" stroke={ink} strokeWidth="2.5" strokeLinecap="round" opacity=".7" />
            {[12, 33, 54].map(y => (
                <g key={y} fill={ink}>
                    <rect x="119" y={y} width="34" height="3" rx="1.5" opacity=".55" />
                    <rect x="119" y={y + 6} width="23" height="2.5" rx="1.25" opacity=".22" />
                </g>
            ))}
            <path d="M119 79h33" stroke={ink} opacity=".18" strokeWidth="3" strokeLinecap="round" />
            <path d="M119 79h16" stroke="#f6bf1b" strokeWidth="3" strokeLinecap="round" />
        </svg>
    );
}
