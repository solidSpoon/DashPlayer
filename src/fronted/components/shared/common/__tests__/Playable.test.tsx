import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import Playable from '@/fronted/components/shared/common/Playable';
import * as AudioPlayer from '@/fronted/infrastructure/audio/AudioPlayer';
import i18n from '@/fronted/i18n';

vi.mock('@/fronted/infrastructure/audio/AudioPlayer', () => ({
    getTtsUrl: vi.fn().mockResolvedValue('http://mock-tts-url'),
    playAudioUrl: vi.fn().mockResolvedValue(undefined),
}));

describe('Playable Component', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('renders text content with selection allowed', () => {
        render(<Playable>This is an example sentence.</Playable>);
        expect(screen.getByText('This is an example sentence.')).toBeInTheDocument();
    });

    it('plays audio on direct click when no text selection/drag happened', async () => {
        render(<Playable>Play this sentence</Playable>);
        const textElement = screen.getByText('Play this sentence');
        const container = textElement.parentElement!;

        fireEvent.mouseDown(container, { clientX: 100, clientY: 100 });
        fireEvent.mouseUp(container, { clientX: 101, clientY: 100 });

        await waitFor(() => {
            expect(AudioPlayer.getTtsUrl).toHaveBeenCalledWith('Play this sentence');
            expect(AudioPlayer.playAudioUrl).toHaveBeenCalledWith('http://mock-tts-url');
        });
    });

    it('does not play audio on drag selection', async () => {
        render(<Playable>Drag and select this sentence</Playable>);
        const textElement = screen.getByText('Drag and select this sentence');
        const container = textElement.parentElement!;

        // Simulate drag
        fireEvent.mouseDown(container, { clientX: 100, clientY: 100 });
        fireEvent.mouseUp(container, { clientX: 150, clientY: 100 });

        expect(AudioPlayer.getTtsUrl).not.toHaveBeenCalled();
        expect(AudioPlayer.playAudioUrl).not.toHaveBeenCalled();
    });

    it('整句保留单词高亮，点击扬声器只播放一次纯英文原句', async () => {
        render(
            <Playable label="朗读整句" display={<>She <mark>runs</mark> fast.</>}>
                She runs fast.
            </Playable>
        );
        const mark = screen.getByText('runs');
        expect(mark.tagName).toBe('MARK');
        expect(mark.parentElement).toHaveTextContent('She runs fast.');
        const button = screen.getByRole('button', { name: '朗读整句' });
        fireEvent.mouseDown(button);
        fireEvent.mouseUp(button);
        fireEvent.click(button);
        expect(button).toBeDisabled();
        await waitFor(() => expect(button).toBeEnabled());
        expect(AudioPlayer.getTtsUrl).toHaveBeenCalledWith('She runs fast.');
        expect(AudioPlayer.playAudioUrl).toHaveBeenCalledTimes(1);
    });

    it('plays audio when clicking the volume button', async () => {
        render(<Playable showIcon={true}>Click button to play</Playable>);
        const button = screen.getByTitle(i18n.t('speakText', { ns: 'common' }));

        fireEvent.click(button);

        await waitFor(() => {
            expect(AudioPlayer.getTtsUrl).toHaveBeenCalledWith('Click button to play');
            expect(AudioPlayer.playAudioUrl).toHaveBeenCalledWith('http://mock-tts-url');
        });
    });
});

