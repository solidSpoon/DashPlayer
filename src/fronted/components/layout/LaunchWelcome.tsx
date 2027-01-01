import React from 'react';
import idleStar from '../../../../assets/brand/star/idle.png';
import blinkingStar from '../../../../assets/brand/star/blink.webp';
import './LaunchWelcome.css';

/** 首页与离线资源引导共用的欢迎图，系统要求减少动态效果时使用静态原图。 */
export default function LaunchWelcome() {
    return (
        <picture className="launch-welcome">
            <source media="(prefers-reduced-motion: reduce)" srcSet={idleStar} />
            <img width={128} height={128} src={blinkingStar} alt="" />
        </picture>
    );
}
