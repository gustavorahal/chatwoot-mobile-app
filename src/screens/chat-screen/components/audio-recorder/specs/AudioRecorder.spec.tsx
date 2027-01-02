import React from 'react';
import { Alert, AppState, type AppStateStatus } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';

import { AudioRecorder } from '../AudioRecorder';
import { RecordingLevels } from '../RecordingLevels';
import { createVoiceRecording } from '../voiceRecording';

type Options = Parameters<typeof createVoiceRecording>[0];

let mockIsInCall = false;
let mockIsFocused = true;
let mockPreventRemove: { isBlocked: boolean; onBlocked: (event: object) => void };
const mockLeave = jest.fn();

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(() => Promise.resolve()),
  deactivateKeepAwake: jest.fn(() => Promise.resolve()),
}));
jest.mock('../voiceRecording', () => ({
  MIN_RECORDING_MS: 1000,
  createVoiceRecording: jest.fn(),
}));
jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => mockIsFocused,
  useNavigation: () => ({ dispatch: mockLeave }),
  UNSTABLE_usePreventRemove: (isBlocked: boolean, onBlocked: (event: object) => void) => {
    mockPreventRemove = { isBlocked, onBlocked };
  },
}));
jest.mock('react-redux', () => ({ useStore: () => ({ getState: jest.fn() }) }));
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
jest.mock('@/theme/useTailwind', () => ({
  useTailwind: () => ({ style: () => ({}), color: () => '' }),
}));
jest.mock('@/context', () => ({
  useChatWindowContext: () => ({ setIsVoiceRecorderOpen: jest.fn() }),
  useContainerWidth: () => 400,
}));
jest.mock('@/navigation/split/usePaneRightInset', () => ({ usePaneRightInset: () => 0 }));
jest.mock('@/components-next', () => ({ Icon: () => null }));
jest.mock('@/svg-icons', () => ({ SendIcon: () => null, Trash: () => null }));
jest.mock('../../message-components', () => ({ PauseIcon: () => null, PlayIcon: () => null }));
jest.mock('@/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: () => mockIsInCall,
}));
jest.mock('@/store/call/callSelectors', () => ({}));
jest.mock('@/store/conversation/audioPlayerSlice', () => ({
  setCurrentPlayingAudioSrc: jest.fn(),
}));
jest.mock('@/store/conversation/unsentMessagesSlice', () => ({
  selectUnsentFilePaths: jest.fn(),
  clearRecordingDraft: () => 'clearRecordingDraft',
}));
jest.mock('@/utils/toastUtils', () => ({ showToast: jest.fn() }));
jest.mock('@/i18n', () => ({ t: (key: string) => key.split('.').pop() }));

const recording = {
  start: jest.fn(),
  pause: jest.fn(),
  resume: jest.fn(),
  finish: jest.fn(),
  discard: jest.fn(),
  abandon: jest.fn(),
};
const onRecordingComplete = jest.fn();
const onRecordingWorthKeeping = jest.fn();
const mockDispatch = jest.fn();
let options: Options;
let changeAppState: (state: AppStateStatus) => void;

const element = (isPrivate = false) => (
  <AudioRecorder
    format="audio/ogg"
    isPrivate={isPrivate}
    onRecordingComplete={onRecordingComplete}
    onRecordingWorthKeeping={onRecordingWorthKeeping}
    onRecordingAbandoned={jest.fn()}
  />
);

const renderRecorder = async (isPrivate = false) => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(element(isPrivate));
  });
  return tree;
};

const report = (status: Parameters<Options['onStatus']>[0], position = 5000) =>
  act(async () => {
    options.onStatus(status);
    options.onProgress(position, 0.5);
  });

const button = (tree: TestRenderer.ReactTestRenderer, label: string) =>
  tree.root.findAll(node => node.props.accessibilityLabel === label && node.props.onPress)[0];

describe('AudioRecorder', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsInCall = false;
    mockIsFocused = true;
    jest.mocked(createVoiceRecording).mockImplementation(given => {
      options = given;
      return recording;
    });
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
      changeAppState = listener as typeof changeAppState;
      return { remove: jest.fn() } as never;
    });
  });

  it('keeps the screen on only while recording', async () => {
    const tree = await renderRecorder();
    expect(activateKeepAwakeAsync).not.toHaveBeenCalled();

    await report('recording');
    expect(activateKeepAwakeAsync).toHaveBeenCalledTimes(1);

    await report('paused');
    expect(deactivateKeepAwake).toHaveBeenCalledTimes(1);

    await report('recording');
    await act(async () => tree.unmount());
    expect(deactivateKeepAwake).toHaveBeenCalledTimes(2);
  });

  it('closes the recording when the chat unmounts', async () => {
    const tree = await renderRecorder();
    await act(async () => tree.unmount());
    expect(recording.abandon).toHaveBeenCalledTimes(1);
  });

  it('pauses when the phone locks or the app goes to the background', async () => {
    await renderRecorder();
    act(() => changeAppState('background'));
    expect(recording.pause).toHaveBeenCalledTimes(1);
    act(() => changeAppState('active'));
    expect(recording.pause).toHaveBeenCalledTimes(1);
  });

  it('pauses for an in-app call and when another screen covers the chat', async () => {
    const tree = await renderRecorder();
    mockIsInCall = true;
    await act(async () => tree.update(element()));
    expect(recording.pause).toHaveBeenCalledTimes(1);
    mockIsInCall = false;
    await act(async () => tree.update(element()));
    mockIsFocused = false;
    await act(async () => tree.update(element()));
    expect(recording.pause).toHaveBeenCalledTimes(2);
  });

  it('asks before leaving the chat and only discards after the user confirms', async () => {
    await renderRecorder();
    expect(mockPreventRemove.isBlocked).toBe(false);
    await report('recording');
    expect(mockPreventRemove.isBlocked).toBe(true);

    const action = { type: 'POP' };
    act(() => mockPreventRemove.onBlocked({ data: { action } }));
    expect(recording.pause).toHaveBeenCalledTimes(1);
    expect(recording.discard).not.toHaveBeenCalled();

    const [, , buttons] = jest.mocked(Alert.alert).mock.calls[0];
    buttons!.find(({ style }) => style === 'destructive')!.onPress!();
    expect(recording.discard).toHaveBeenCalledTimes(1);
    expect(mockLeave).toHaveBeenCalledWith(action);
  });

  it('enables pause and send only once there is something to send', async () => {
    const tree = await renderRecorder();
    expect(button(tree, 'PAUSE').props.disabled).toBe(true);
    expect(button(tree, 'SEND').props.disabled).toBe(true);

    await report('recording', 500);
    expect(button(tree, 'PAUSE').props.disabled).toBe(false);
    expect(button(tree, 'SEND').props.disabled).toBe(true);

    await report('recording', 1000);
    expect(button(tree, 'SEND').props.disabled).toBe(false);
  });

  it('sends the finished file', async () => {
    const file = { uri: 'file:///voice.ogg' };
    recording.finish.mockResolvedValue(file);
    const tree = await renderRecorder();
    await report('recording');
    await act(async () => button(tree, 'SEND').props.onPress());
    expect(onRecordingComplete).toHaveBeenCalledWith(file);
  });

  it('keeps a copy of the recording until it closes', async () => {
    const file = { uri: 'file:///voice.ogg' } as Parameters<Options['onWorthKeeping']>[0];
    await renderRecorder();
    act(() => options.onWorthKeeping(file));
    expect(onRecordingWorthKeeping).toHaveBeenCalledWith(file);

    await report('paused');
    expect(mockDispatch).not.toHaveBeenCalledWith('clearRecordingDraft');
    await report('closed');
    expect(mockDispatch).toHaveBeenCalledWith('clearRecordingDraft');
  });

  it('shows the sound that the microphone picks up, and that it records', async () => {
    const tree = await renderRecorder();
    const isShownAsRecording = () =>
      tree.root.findAll(node => node.props.accessibilityLabel === 'RECORDING').length > 0;
    expect(isShownAsRecording()).toBe(false);

    await report('recording');
    await act(async () => {
      for (let i = 0; i < 100; i++) options.onProgress(5000 + i * 100, i / 100);
    });
    const { levels } = tree.root.findByType(RecordingLevels).props;
    expect(levels).toHaveLength(60);
    expect(levels.at(-1)).toBe(0.99);
    expect(isShownAsRecording()).toBe(true);

    await report('paused');
    expect(isShownAsRecording()).toBe(false);
  });

  it('shows that the recording is a private note', async () => {
    const tree = await renderRecorder(true);
    await report('paused');
    expect(JSON.stringify(tree.toJSON())).toContain('PRIVATE_NOTE · PAUSED');
  });
});
