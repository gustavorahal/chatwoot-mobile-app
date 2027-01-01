import React from 'react';
import { Platform } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';

import { AudioRecorder } from '../AudioRecorder';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(() => Promise.resolve()),
  deactivateKeepAwake: jest.fn(() => Promise.resolve()),
}));

const mockStartRecorder = jest.fn();

jest.mock('react-native-audio-recorder-player', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    addRecordBackListener: jest.fn(),
    startRecorder: (...args: unknown[]) => mockStartRecorder(...args),
    pauseRecorder: jest.fn(() => Promise.resolve()),
    resumeRecorder: jest.fn(() => Promise.resolve()),
    stopRecorder: jest.fn(() => Promise.resolve('file:///audio-0.m4a')),
  })),
  AVEncodingOption: { aac: 'aac' },
}));
jest.mock('react-native-blob-util', () => ({
  fs: { dirs: { CacheDir: '/cache' }, stat: jest.fn() },
}));
jest.mock('react-native-reanimated', () => {
  const { Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
  const transition = {
    mass: () => transition,
    damping: () => transition,
    stiffness: () => transition,
  };
  return {
    __esModule: true,
    default: { View, Text },
    SlideInDown: transition,
    SlideOutDown: transition,
  };
});
jest.mock('@/theme/useTailwind', () => ({ useTailwind: () => ({ style: () => ({}) }) }));
jest.mock('@/context', () => ({
  useChatWindowContext: () => ({ setIsVoiceRecorderOpen: jest.fn() }),
  useContainerWidth: () => 400,
}));
jest.mock('@/navigation/split/usePaneRightInset', () => ({ usePaneRightInset: () => 0 }));
jest.mock('@/components-next', () => ({ Icon: () => null }));
jest.mock('@/svg-icons', () => ({ SendIcon: () => null, Trash: () => null }));
jest.mock('../../message-components', () => ({ PauseIcon: () => null, PlayIcon: () => null }));
jest.mock('@/hooks', () => ({ useAppDispatch: () => jest.fn(), useAppSelector: () => [] }));
jest.mock('@/store/conversation/localRecordedAudioCacheSlice', () => ({
  addNewCachePath: jest.fn(),
  selectLocalRecordedAudioCacheFilePaths: jest.fn(),
}));
jest.mock('@/utils/audioConverter', () => ({ convertAacToWav: jest.fn() }));

const renderRecorder = async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      <AudioRecorder onRecordingComplete={jest.fn()} audioFormat="audio/m4a" />,
    );
  });
  return tree;
};

const pressPauseOrResume = async (tree: TestRenderer.ReactTestRenderer) => {
  const [toggle] = tree.root.findAll(node => node.props.hitSlop === 12);
  await act(async () => toggle.props.onPress());
};

describe('AudioRecorder keep awake', () => {
  const originalOS = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.replaceProperty(Platform, 'OS', 'ios');
    mockStartRecorder.mockResolvedValue('file:///audio-0.m4a');
  });

  afterEach(() => {
    jest.replaceProperty(Platform, 'OS', originalOS);
  });

  it('keeps the screen on while recording and releases it on unmount', async () => {
    const tree = await renderRecorder();

    expect(activateKeepAwakeAsync).toHaveBeenCalledTimes(1);
    expect(deactivateKeepAwake).not.toHaveBeenCalled();

    await act(async () => tree.unmount());

    expect(deactivateKeepAwake).toHaveBeenCalledTimes(1);
  });

  it('lets the screen turn off while paused and keeps it on again after resuming', async () => {
    const tree = await renderRecorder();

    await pressPauseOrResume(tree);
    expect(deactivateKeepAwake).toHaveBeenCalledTimes(1);

    await pressPauseOrResume(tree);
    expect(activateKeepAwakeAsync).toHaveBeenCalledTimes(2);
  });

  it('does not keep the screen on before the recording has started', async () => {
    mockStartRecorder.mockReturnValue(new Promise(() => {}));

    await renderRecorder();

    expect(activateKeepAwakeAsync).not.toHaveBeenCalled();
  });
});
