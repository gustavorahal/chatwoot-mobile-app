import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import { AudioBubblePlayer } from '../AudioBubble';
import { resumePlayer, startPlayer } from '../../audio-recorder';
import { showToast } from '@/utils/toastUtils';

let mockPlayingSrc = '';

jest.mock('react-native-reanimated', () => {
  const { Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: { View, Text },
    useSharedValue: (value: number) => ({ value }),
  };
});
jest.mock('../../audio-recorder', () => ({
  AudioStatus: { PAUSED: 'PAUSED', STOPPED: 'STOPPED' },
  startPlayer: jest.fn(),
  resumePlayer: jest.fn(),
  pausePlayer: jest.fn(() => Promise.resolve()),
  stopPlayer: jest.fn(() => Promise.resolve()),
}));
jest.mock('react-redux', () => ({ useDispatch: () => jest.fn() }));
jest.mock('@/hooks', () => ({ useAppSelector: () => mockPlayingSrc }));
jest.mock('@/store/conversation/audioPlayerSlice', () => ({
  setCurrentPlayingAudioSrc: jest.fn(),
}));
jest.mock('@/theme/useTailwind', () => ({
  useTailwind: () => ({ style: () => ({}), color: () => '' }),
}));
jest.mock('@/components-next/common', () => ({ Icon: () => null, Slider: () => null }));
jest.mock('@/components-next/spinner', () => ({ Spinner: 'Spinner' }));
jest.mock('@/svg-icons', () => ({ FileErrorIcon: () => null }));
jest.mock('@/utils/audioConverter', () => ({ preparePlayableAudio: jest.fn() }));
jest.mock('@/utils/audioSource', () => ({ iosNeedsConversion: () => false }));
jest.mock('@/utils/toastUtils', () => ({ showToast: jest.fn() }));

const renderBubble = async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(<AudioBubblePlayer audioSrc="a.ogg" variant="user" />);
  });
  return tree;
};

const button = (tree: TestRenderer.ReactTestRenderer) =>
  tree.root.findAll(node => 'hitSlop' in node.props && !!node.props.onPress)[0];
const tap = (tree: TestRenderer.ReactTestRenderer) => act(async () => button(tree).props.onPress());
const isSpinning = (tree: TestRenderer.ReactTestRenderer) =>
  tree.root.findAll(node => String(node.type) === 'Spinner').length > 0;

describe('AudioBubblePlayer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPlayingSrc = '';
  });

  it('can be tapped again after the audio fails to start', async () => {
    jest.mocked(startPlayer).mockRejectedValue(new Error('Prepare failed.'));
    const tree = await renderBubble();
    await tap(tree);

    expect(showToast).toHaveBeenCalledTimes(1);
    expect(button(tree).props.disabled).toBe(false);
    expect(isSpinning(tree)).toBe(false);

    await tap(tree);
    expect(startPlayer).toHaveBeenCalledTimes(2);
  });

  it('can be tapped again after the audio fails to resume', async () => {
    mockPlayingSrc = 'a.ogg';
    jest.mocked(resumePlayer).mockRejectedValue(new Error('Prepare failed.'));
    const tree = await renderBubble();
    await tap(tree);
    expect(showToast).toHaveBeenCalledTimes(1);

    await tap(tree);
    expect(resumePlayer).toHaveBeenCalledTimes(2);
  });
});
