import type { ComponentProps } from 'react';

/** 页内锚点沿用浏览器默认导航，站外地址在隔离的新标签页打开。 */
export function SiteLink({ href, ...props }: ComponentProps<'a'> & { href: string }) {
    return href.startsWith('#') ? (
        <a href={href} {...props} />
    ) : (
        <a href={href} {...props} target="_blank" rel="noopener noreferrer" />
    );
}
