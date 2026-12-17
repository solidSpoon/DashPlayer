import React from 'react';
import idle from '../../../assets/brand/star/idle.png';
import smile from '../../../assets/brand/star/smile.png';
import blink from '../../../assets/brand/star/blink.webp';
import mastered from '../../../assets/brand/star/mastered.webp';
import refresh from '../../../assets/brand/star/refresh.webp';

const poses = { idle, smile, blink, mastered, refresh, error: idle };

/** 装饰性星星按场景选择素材，减少动态效果时保留对应的静态表情。 */
export const BrandStar = ({ pose, size = 104 }: { pose: keyof typeof poses; size?: number }) => (
    <picture className={`brand-star star-${pose}`}>
        <source media="(prefers-reduced-motion: reduce)" srcSet={pose === 'mastered' || pose === 'smile' ? smile : idle} />
        <img width={size} height={size} alt="" src={poses[pose]} draggable={false} />
    </picture>
);
