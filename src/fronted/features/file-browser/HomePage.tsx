import React, { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import TitleBar from '@/fronted/components/layout/TitleBar/TitleBar';
import useLayout from '@/fronted/hooks/useLayout';
import useFile from '@/fronted/features/file-browser/fileStore';
import ProjectListCard from '@/fronted/features/file-browser/components/project-list-card';
import { Button } from '@/fronted/components/ui/button';
import { useWatchHistory } from './useWatchHistory';
import ProjectListItem from '@/fronted/features/file-browser/components/project-list-item';
import BrandDuet from '@/fronted/components/layout/BrandDuet';
import idleStar from '../../../../assets/brand/star/idle.png';
import blinkingStar from '../../../../assets/brand/star/blink.webp';
import './HomePage.css';
import {
    AudioLines,
    BookOpen,
    Captions,
    ChevronsDown,
    ArrowDownToLine,
    Download,
    Link2,
    Rotate3D,
    Settings,
    Star
} from 'lucide-react';
import FolderSelector, { FolderSelectAction } from '@/fronted/features/file-browser/components/FolderSelector';
import FileSelector, { FileAction } from '@/fronted/features/file-browser/components/FileSelector';
import { fileBrowserApi } from '@/fronted/features/file-browser/fileBrowserApi';
import { useTranslation as useI18nTranslation } from 'react-i18next';

/** 启动页提供本地打开、链接下载和历史续播。先展示索引，可见项再补齐预览。 */
const HomePage = () => {
    const { t } = useI18nTranslation('nav');
    const { t: tc } = useI18nTranslation('common');
    const navigate = useNavigate();
    const changeSideBar = useLayout((s) => s.changeSideBar);

    /** 在播放器尺寸下打开指定记录，同时收起导航。 */
    async function handleClickById(vId: string) {
        await fileBrowserApi.changeWindowSize('player');
        changeSideBar(false);
        navigate(`/player/${vId}`);
    }

    const { data: history, error: failed } = useWatchHistory();
    const clear = useFile((s) => s.clear);
    const earlierRef = React.useRef<HTMLElement>(null);
    const [pageSize, setPageSize] = React.useState(4);
    const [extra, setExtra] = React.useState(0);
    const visibleCount = 3 + pageSize + extra;
    const firstEarlierId = history?.[3]?.id;

    // 按首行实际高度计算可完整展示的条数，窗口过矮时仍保留一条供滚动查看。
    React.useLayoutEffect(() => {
        const section = earlierRef.current;
        const page = section?.querySelector<HTMLElement>('.launch-page');
        const row = page?.querySelector<HTMLElement>('[role="button"]');
        if (!section || !page || !row) return;

        /** 使用布局偏移量，避免入场动画和滚动位置影响首屏容量。 */
        const measure = () => {
            const available = section.clientHeight - row.offsetTop - parseFloat(getComputedStyle(page).paddingBottom);
            setPageSize(Math.max(1, Math.floor(available / row.getBoundingClientRect().height)));
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(section);
        observer.observe(row);
        return () => observer.disconnect();
    }, [firstEarlierId]);
    const [downloadUrl, setDownloadUrl] = React.useState('');
    const earlier = history?.slice(3, visibleCount);

    /**
     * 提交启动页输入的在线视频链接，切到下载工作台并尝试自动开始下载。
     */
    const handleQuickDownload = async (event: React.FormEvent) => {
        event.preventDefault();
        const trimmed = downloadUrl.trim();
        if (!trimmed) {
            return;
        }
        await fileBrowserApi.changeWindowSize('player');
        navigate('/download', { state: { initialUrl: trimmed, autoStart: true } });
    };

    useEffect(() => {
        fileBrowserApi.changeWindowSize('home').then();
        clear();
    }, [clear]);

    const navItems = [
        { title: t('savedMoments'), path: '/favorite', icon: Star },
        { title: t('vocabularyStudio'), path: '/vocabulary', icon: BookOpen },
        { title: t('mediaDownload'), path: '/download', icon: Download },
        { title: t('subtitleWorkspace'), path: '/transcript', icon: Captions },
        { title: t('dubbingExport'), path: '/dubbing', icon: AudioLines },
        { title: t('playbackRepair'), path: '/repair', icon: Rotate3D },
        { title: t('settingsCenter'), path: '/settings', icon: Settings },
    ];

    const empty = history?.length === 0;

    return (
        <div className="launch-screen">
            <header className="h-10 shrink-0">
                <TitleBar maximizable={false} className="top-0 left-0 w-full h-9 z-50" />
            </header>
            <div className="launch-layout">
                <nav className="launch-nav">
                    <BrandDuet className="launch-brand" />
                    {navItems.map(({ title, path, icon: Icon }) => (
                        <Link key={path} to={path} onClick={() => fileBrowserApi.changeWindowSize('player')}>
                            <Icon size={21} strokeWidth={1.8} aria-hidden />
                            <span>{title}</span>
                        </Link>
                    ))}
                </nav>
                <main className="launch-content scrollbar-none" data-empty={empty}>
                    {empty && (
                        <picture className="launch-welcome">
                            <source media="(prefers-reduced-motion: reduce)" srcSet={idleStar} />
                            <img width={128} height={128} src={blinkingStar} alt="" />
                        </picture>
                    )}
                    <div className="launch-heading">
                        <div>
                            <h1>{empty ? tc('emptyWatchTitle') : tc('recentWatch')}</h1>
                            {empty && <p className="mt-2 text-muted-foreground">{tc('emptyWatchDesc')}</p>}
                        </div>
                        <div className="launch-actions">
                            <FileSelector withMkv onSelected={FileAction.playerAction2(navigate)} />
                            <FolderSelector onSelected={FolderSelectAction.defaultAction2(handleClickById)} />
                        </div>
                    </div>
                    <form className="launch-link" onSubmit={handleQuickDownload}>
                        <Link2 size={20} aria-hidden />
                        <input
                            className="min-w-0 flex-1 select-text outline-none"
                            value={downloadUrl}
                            onChange={(event) => setDownloadUrl(event.target.value)}
                            placeholder={tc('quickDownloadPlaceholder')}
                            aria-label={tc('quickDownloadPlaceholder')}
                        />
                        <button type="submit" disabled={!downloadUrl.trim()} aria-label={tc('quickDownloadAction')}
                            title={tc('quickDownloadAction')}>
                            <ArrowDownToLine size={18} aria-hidden />
                        </button>
                    </form>
                    {failed && <p role="alert">{tc('historyLoadFailed')}</p>}
                    {!history && !failed && <p role="status">{tc('loading')}</p>}
                    {history && !empty && (
                        <div className="launch-covers">
                            {history.slice(0, 3).map((video) => (
                                <ProjectListCard key={video.id} video={video} onSelected={() => handleClickById(video.id)} />
                            ))}
                        </div>
                    )}
                    {earlier && earlier.length > 0 && (
                        <section ref={earlierRef} className="launch-earlier">
                            <div className="launch-page pb-6" data-expanded={extra > 0}>
                                <h2>{tc('earlierRecords')}</h2>
                                {earlier.map((video) => (
                                    <ProjectListItem key={video.id} video={video} onSelected={() => handleClickById(video.id)} />
                                ))}
                            </div>
                            {history && visibleCount < history.length && (
                                <div className="launch-more flex items-center pt-2 pb-6">
                                    <Button variant="ghost" size="sm" className="mx-auto flex rounded-full"
                                        onClick={() => setExtra(extra + 10)}>
                                        {tc('loadMore')} <ChevronsDown className="size-4" />
                                    </Button>
                                </div>
                            )}
                        </section>
                    )}
                </main>
            </div>
        </div>
    );
};

export default HomePage;
