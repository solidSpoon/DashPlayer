import './listening.css';

/** 概括精听、播放模式和录音跟读。 */
export function ListeningControls() {
    return (
        <article className="listening-controls">
            <h2>每一句，都按你的节奏来</h2>
            <dl>
                <div>
                    <dt>逐句精听</dt>
                    <dd>空格暂停，方向键切句重听，遇到生词鼠标一滑就能查——高频操作全都很顺手。</dd>
                </div>
                <div>
                    <dt>快慢节奏，随你定</dt>
                    <dd>听不清就单句循环，从慢速一路练到原速；也能每句播完自动停一拍，留出消化时间。</dd>
                </div>
                <div>
                    <dt>开口跟读，听听差别</dt>
                    <dd>随时录下自己的声音，和原声轮流放一遍，重音和语调差在哪一听就明白。</dd>
                </div>
            </dl>
        </article>
    );
}
