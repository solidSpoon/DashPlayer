import './LearningStar.css';

/** 玩偶常驻中栏顶部，动作切换时仅重播玩偶动画。 */
export default function LearningStar({ motion }: { motion: 'hello' | 'read' | 'think' | 'reply' | 'idle' }) {
    return <span key={motion} aria-hidden="true" className="learning-star" data-motion={motion} />;
}
