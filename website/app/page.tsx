import { SiteLink } from './SiteLink';
import { Captions, Check, Link2, Plus } from 'lucide-react';
import { SiGithub } from '@icons-pack/react-simple-icons';
import './duet.css';
import { repo, groups, listening, details, faq } from './content';
import { BrandDuet } from './interactive';
import { DownloadLink, Downloads, Platform } from './download';
import { PlayerPreview, DictionaryPreview } from './preview';
import { ListeningControls } from './listening';
import { Wander } from './wander';

/** 页首只展示互动标识和品牌名，下载与仓库入口集中在主标题下方。 */
function Header() {
    return (
        <header className="wrap flex items-center">
            <div className="brand">
                <BrandDuet />
                <SiteLink href="#top">DashPlayer</SiteLink>
            </div>
        </header>
    );
}

/** 首尾复用两枚按钮与发布列表链接，仅首屏显示支持的平台。 */
function Actions({ showPlatforms = false }: { showPlatforms?: boolean }) {
    return (
        <>
            <div className="actions">
                <DownloadLink />
                <SiteLink href={repo}>
                    <SiGithub size={18} title="" aria-hidden="true" />
                    GitHub
                </SiteLink>
            </div>
            <div className="trust">
                {showPlatforms && (
                    <>
                        支持 <Platform /> ·{' '}
                    </>
                )}
                <SiteLink href={repo + '/releases'}>其他版本</SiteLink>
            </div>
        </>
    );
}

/** 用较轻的首行引出学习场景，第二行突出产品价值。 */
function Hero() {
    return (
        <section className="hero text-center">
            <svg
                className="fine-lines"
                viewBox="0 0 1440 610"
                preserveAspectRatio="none"
                fill="none"
                aria-hidden="true"
            >
                {[0, 1, 2].map((i) => (
                    <g key={i} stroke="currentColor" strokeWidth={i === 1 ? 1.6 : 0.8}>
                        <path
                            d={`M-10 ${130 + i * 34} C 130 200 55 ${300 + i * 34} 230 ${340 + i * 19} S 350 490 340 620`}
                        />
                        <path
                            d={`M1450 ${65 + i * 32} C1270 130 1430 ${330 + i * 28} 1180 ${360 + i * 22} S 970 500 970 620`}
                        />
                    </g>
                ))}
            </svg>
            <div className="wrap">
                <h1>
                    <span className="hero-lead">
                        用你真正爱看的视频<span className="comma">，</span>
                    </span>
                    在
                    <span className="highlight">
                        真实语境
                        <svg aria-hidden="true" viewBox="0 0 280 24" preserveAspectRatio="none">
                            <path
                                fill="currentColor"
                                d="M4 11 Q106 -2 272 6 Q281 7 276 17 Q160 12 13 23 Q2 23 4 11Z"
                            />
                        </svg>
                    </span>
                    中学习英语
                </h1>
                <p>
                    不再受限于听力软件的资源库。
                    <br className="sm:hidden" />
                    任何你想看的英文视频，都能成为你的学习素材。
                </p>
                <Actions showPlatforms />
                <PlayerPreview />
            </div>
        </section>
    );
}

/** 先介绍逐句精听和播放配置，再展示素材准备、字幕查词与复习。 */
function FeatureSections() {
    return (
        <section className="wrap" id="features" aria-label="核心功能">
            <ListeningControls />
            <div className="prepare">
                <article>
                    <Link2 aria-hidden="true" />
                    <div>
                        <h2>手头没视频？贴个链接就行</h2>
                        <p>刷到喜欢的 Vlog、脱口秀或科普视频，复制链接贴进来，直接存到本地就能学。</p>
                    </div>
                </article>
                <article>
                    <Captions aria-hidden="true" />
                    <div>
                        <h2>视频没字幕？离线一键生成</h2>
                        <p>导入视频，直接在你电脑上把英文对白转成字幕。断网也能用，不用再到处找字幕。</p>
                    </div>
                </article>
            </div>
            <article className="feature listening">
                <div>
                    <span className="label">字幕与查词</span>
                    <h2>
                        字幕随你切，
                        <br />
                        生词随手查
                    </h2>
                    <ul>
                        {listening.map(([name, copy]) => (
                            <li key={name}>
                                <Check aria-hidden="true" size={16} />
                                <div>
                                    <strong>{name}</strong>：{copy}
                                </div>
                            </li>
                        ))}
                    </ul>
                </div>
                <DictionaryPreview />
            </article>
            <SentenceExample />
            <article className="feature review-section">
                <div>
                    <span className="label">词汇工坊 · 手机端词汇漫游</span>
                    <h2>
                        像刷短视频一样，
                        <br />
                        复习你的生词
                    </h2>
                    <p>看片时随手收藏生词，DashPlayer 会帮你把原片里的那几秒留下来。</p>
                    <p>
                        等车或睡前刷几分钟手机，上滑换词，看一眼当时的画面、听一句原声对白——比干背词表记得牢得多。
                    </p>
                    <ul>
                        <li>
                            <Check aria-hidden="true" size={16} />
                            只听这一句，或回放整段，听听前后说了什么
                        </li>
                        <li>
                            <Check aria-hidden="true" size={16} />
                            先藏起中文，或关掉字幕试试盲听
                        </li>
                        <li>
                            <Check aria-hidden="true" size={16} />
                            记住了就标为「已熟悉」，还想练就选「稍后看」
                        </li>
                    </ul>
                </div>
                <Wander />
            </article>
        </section>
    );
}

/** 用随片英文字幕与人工讲解示范整句学习，避免把示例当成实时模型回答。 */
function SentenceExample() {
    return (
        <article className="lesson">
            <div>
                <span className="label">整句学习</span>
                <h2>
                    单词都认识，
                    <br />
                    整句却没听懂？
                </h2>
                <p>
                    遇到绕口的长句或地道表达，结合上下文一键拆开讲透。还有疑问？顺着往下追问就行。
                </p>
            </div>
            <div className="example" role="group" aria-label="整句学习示例">
                <blockquote lang="en">
                    I’m <em>not gonna lie</em>, it took me a while to <mark>get the hang of it</mark>.
                </blockquote>
                <p>老实说，我花了好一阵才摸到门道。</p>
                <dl>
                    <div>
                        <dt>not gonna lie</dt>
                        <dd>口语高频开场白，意思是「说实话 / 老实讲」，用来引出坦诚的想法。</dd>
                    </div>
                    <div>
                        <dt>get the hang of it</dt>
                        <dd>和“挂住”没关系，地道意思是「摸到门道 / 渐渐上手了」。</dd>
                    </div>
                </dl>
            </div>
        </article>
    );
}

/** 将六项日常功能排列为简洁的图标列表。 */
function BentoDetails() {
    return (
        <section id="details">
            <div className="wrap">
                <div className="text-center">
                    <span className="label">日常使用</span>
                    <h2>顺手的小细节，每天都用得上</h2>
                </div>
                <div className="cards">
                    {details.map(([Icon, title, copy]) => (
                        <article key={title}>
                            <Icon aria-hidden="true" />
                            <h3>{title}</h3>
                            <p>{copy}</p>
                        </article>
                    ))}
                </div>
            </div>
        </section>
    );
}

/** 使用原生折叠控件，支持同时展开多个问题。 */
function Faq() {
    return (
        <section id="faq" className="wrap">
            <div>
                <h2>常见问题</h2>
                <p>
                    想知道怎么开始，或数据存在哪里？
                    <br />
                    还有其他问题？欢迎在{' '}
                    <SiteLink href={repo + '/issues'} className="underline underline-offset-4">
                        GitHub Issues
                    </SiteLink>{' '}
                    提问。
                </p>
            </div>
            <div>
                {faq.map(([q, a]) => (
                    <details key={q}>
                        <summary>
                            {q}
                            <Plus aria-hidden="true" size={20} />
                        </summary>
                        <p>{a}</p>
                    </details>
                ))}
            </div>
        </section>
    );
}

/** 在功能介绍和常见问题之间提供下载入口，沿用首屏的安装包选择逻辑。 */
function DownloadCta() {
    return (
        <section id="download" aria-labelledby="download-title">
            <div className="wrap invitation">
                <img className="invitation-star" src="/star/smile.png" width="160" height="160" alt="" />
                <div>
                    <h2 id="download-title">
                        找一段爱看的视频，
                        <br />
                        用 DashPlayer 试试看
                    </h2>
                    <p>刷剧、看访谈、听播客，顺手就把英语练了。</p>
                </div>
                <div className="text-center">
                    <Actions />
                </div>
            </div>
        </section>
    );
}

/** 页脚展示品牌、产品与社区链接。 */
function Footer() {
    return (
        <footer>
            <div className="wrap">
                <div className="bottom">
                    <div>
                        <SiteLink className="brand" href="#top">
                            DashPlayer
                        </SiteLink>
                        <p>专为英语学习打造的开源视频播放器</p>
                    </div>
                    {groups.map(({ name, items }) => (
                        <nav key={name} aria-label={name}>
                            <strong>{name}</strong>
                            {items.map(([label, url]) => (
                                <SiteLink key={url} href={url}>
                                    {label}
                                </SiteLink>
                            ))}
                        </nav>
                    ))}
                </div>
                <div className="copyright">© 2024–2026 solidSpoon. All rights reserved.</div>
            </div>
        </footer>
    );
}

/** 按阅读顺序组织官网各区块与页内锚点。 */
export default function Home() {
    return (
        <Downloads>
            <div id="top">
                <SiteLink href="#main" className="sr-only focus:not-sr-only">
                    跳到正文
                </SiteLink>
                <Header />
                <main id="main">
                    <Hero />
                    <FeatureSections />
                    <BentoDetails />
                    <DownloadCta />
                    <Faq />
                </main>
                <Footer />
            </div>
        </Downloads>
    );
}
