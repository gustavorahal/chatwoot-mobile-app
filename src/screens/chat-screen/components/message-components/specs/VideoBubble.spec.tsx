import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import { VideoBubble, VideoThumbnail } from '../VideoBubble';

type StatusListener = (event: { status: string }) => void;

const mockPlayer = {
  status: 'loading',
  listeners: new Set<StatusListener>(),
  addListener: (name: string, listener: StatusListener) => {
    if (name === 'statusChange') mockPlayer.listeners.add(listener);
    return { remove: () => mockPlayer.listeners.delete(listener) };
  },
  replaceAsync: jest.fn(() => Promise.resolve()),
};

jest.mock('expo-video', () => ({ useVideoPlayer: () => mockPlayer, VideoView: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const animation = { duration: () => animation, easing: () => animation };
  return { __esModule: true, default: { View }, Easing: {}, FadeIn: animation, FadeOut: animation };
});
jest.mock('@/theme/useTailwind', () => ({ useTailwind: () => ({ style: () => ({}) }) }));
jest.mock('@/components-next/spinner', () => ({ Spinner: () => null }));

const report = (status: string) =>
  act(() => mockPlayer.listeners.forEach(listener => listener({ status })));

describe.each([
  ['VideoBubble', VideoBubble],
  ['VideoThumbnail', VideoThumbnail],
])('%s', (_, Video) => {
  it('loads the video again after it fails, until the chat closes', () => {
    jest.useFakeTimers();
    mockPlayer.replaceAsync.mockClear();
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(<Video videoSrc="https://server/a.mp4" />);
    });
    report('error');
    expect(mockPlayer.replaceAsync).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);
    expect(mockPlayer.replaceAsync).toHaveBeenCalledWith({ uri: 'https://server/a.mp4' });

    report('loading');
    report('error');
    act(() => renderer.unmount());
    jest.advanceTimersByTime(60_000);
    expect(mockPlayer.replaceAsync).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });
});
