/**
 * 管理全局布局状态，包括侧边栏、窗口分级尺寸、全屏和播客模式。
 */
import {create} from 'zustand';
import {subscribeWithSelector} from 'zustand/middleware';

export type ScreenSize = 'sm' | 'md' | 'lg' | 'xl' | '2xl';
const SCREEN_SIZES: ScreenSize[] = ['sm', 'md', 'lg', 'xl', '2xl'];
/** 记录当前窗口尺寸分级、布局和播放模式。 */
export type UseLayoutState = {
    showSideBar: boolean;
    width: ScreenSize;
    height: ScreenSize;
    fullScreen: boolean;
    podcastMode: boolean;
    chatting: boolean;
};

export type UseLayoutActions = {
    changeSideBar: (show: boolean) => void;
    changeFullScreen: (full: boolean) => void;
    setPodcastMode: (mode: boolean) => void;
    changeChatting: (chatting: boolean) => void;
};

const useLayout = create<UseLayoutState & UseLayoutActions>()(
    subscribeWithSelector((set) => ({
        showSideBar: true,
        chatting: false,
        width: '2xl',
        height: '2xl',
        fullScreen: false,
        changeSideBar: (show: boolean) => {
            set({showSideBar: show});
        },
        changeFullScreen: (full: boolean) => {
            set({fullScreen: full});
        },
        podcastMode: false,
        setPodcastMode: (mode: boolean) => {
            set({podcastMode: mode});
        },
        changeChatting: (chatting: boolean) => {
            set({chatting});
        }
    }))
);

const updateSize = () => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    let w: ScreenSize = '2xl';
    let h: ScreenSize = '2xl';
    if (width < 640) {
        w = 'sm';
    } else if (width < 768) {
        w = 'md';
    } else if (width < 1024) {
        w = 'lg';
    } else if (width < 1280) {
        w = 'xl';
    }
    if (height < 500) {
        h = 'sm';
    } else if (height < 600) {
        h = 'md';
    } else if (height < 700) {
        h = 'lg';
    } else if (height < 800) {
        h = 'xl';
    }

    useLayout.setState({width: w, height: h});
};

export const cpW = (screen: ScreenSize, condition: ScreenSize) => {
    return (SCREEN_SIZES.indexOf(condition) <=
        SCREEN_SIZES.indexOf(screen)) as boolean;
};

export const cpH = (screen: ScreenSize, condition: ScreenSize) => {
    return (SCREEN_SIZES.indexOf(condition) <=
        SCREEN_SIZES.indexOf(screen)) as boolean;
};

updateSize();
window.addEventListener('resize', updateSize);

export default useLayout;
