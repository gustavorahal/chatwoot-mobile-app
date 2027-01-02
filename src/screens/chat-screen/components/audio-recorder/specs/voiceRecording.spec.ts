import {
  Alert,
  DeviceEventEmitter,
  NativeModules,
  PermissionsAndroid,
  Platform,
} from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';

import { onPlaybackStart } from '../AudioManager';
import { createVoiceRecording, MAX_RECORDING_MS, type VoiceRecording } from '../voiceRecording';

// The real library JavaScript runs against a stand-in for its native module, because the bugs these
// tests guard against lived between the two.
jest.mock('react-native-audio-recorder-player', () => {
  const { NativeModules: modules } = jest.requireActual('react-native');
  modules.RNAudioRecorderPlayer = {
    startRecorder: jest.fn(),
    stopRecorder: jest.fn(),
    pauseRecorder: jest.fn(),
    resumeRecorder: jest.fn(),
    setSubscriptionDuration: jest.fn(() => Promise.resolve('set')),
    stopPlayer: jest.fn(() => Promise.resolve('stopped')),
  };
  return jest.requireActual('react-native-audio-recorder-player');
});
jest.mock('react-native-blob-util', () => ({
  fs: {
    dirs: { DocumentDir: '/files' },
    isDir: jest.fn(() => Promise.resolve(true)),
    mkdir: jest.fn(() => Promise.resolve()),
    ls: jest.fn(() => Promise.resolve([])),
    stat: jest.fn(() => Promise.resolve({ size: 4096 })),
    unlink: jest.fn(() => Promise.resolve()),
  },
}));
jest.mock('react-native-permissions', () => ({ openSettings: jest.fn() }));
jest.mock('@sentry/react-native', () => ({ captureException: jest.fn() }));
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@/utils/audioConverter', () => ({ convertAacToWav: jest.fn() }));

const FOLDER = '/files/voice-messages';
const fs = jest.mocked(ReactNativeBlobUtil.fs);
const native = NativeModules.RNAudioRecorderPlayer as Record<string, jest.Mock>;
let held: { path: string; paused: boolean } | null;

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
const tick = (currentPosition: number, currentMetering?: number) =>
  DeviceEventEmitter.emit('rn-recordback', { currentPosition, currentMetering });

const opened: VoiceRecording[] = [];
const open = (overrides: Partial<Parameters<typeof createVoiceRecording>[0]> = {}) => {
  const onStatus = jest.fn();
  const options = {
    format: 'audio/ogg' as const,
    getPathsInUse: () => [],
    mustPause: () => false,
    onStatus,
    onProgress: jest.fn(),
    onWorthKeeping: jest.fn(),
    onInterrupted: jest.fn(),
    onAbandoned: jest.fn(),
    ...overrides,
  };
  const recording = createVoiceRecording(options);
  opened.push(recording);
  recording.start();
  const status = () => onStatus.mock.lastCall?.[0] ?? 'starting';
  return { ...options, recording, status };
};

describe('voice recording', () => {
  let now = 1_800_000_000_000;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.spyOn(Date, 'now').mockImplementation(() => (now += 1000));
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('granted');
    held = null;
    native.startRecorder.mockImplementation(async (path: string) => {
      if (held) throw new Error('startRecorder has already been called.');
      held = { path, paused: false };
      return `file:///${path}`;
    });
    native.stopRecorder.mockImplementation(async () => {
      const { path } = held!;
      held = null;
      return `file:///${path}`;
    });
    native.pauseRecorder.mockImplementation(async () => {
      held!.paused = true;
    });
    native.resumeRecorder.mockImplementation(async () => {
      held!.paused = false;
    });
  });

  afterEach(async () => {
    await Promise.all(opened.splice(0).map(recording => recording.discard()));
    jest.restoreAllMocks();
  });

  it('releases the microphone and keeps the audio when its chat closes', async () => {
    const chat = open();
    await flush();
    const { path } = held!;
    tick(5000);

    await chat.recording.abandon();

    expect(held).toBeNull();
    expect(chat.onAbandoned).toHaveBeenCalledWith(
      expect.objectContaining({ uri: `file://${path}`, type: 'audio/ogg', isVoiceMessage: true }),
    );
  });

  it('reports how loud the microphone is, often enough to follow a voice', async () => {
    const onProgress = jest.fn();
    open({ onProgress });
    await flush();
    const [, , isMeasuring] = native.startRecorder.mock.lastCall!;
    expect(isMeasuring).toBe(true);
    expect(native.setSubscriptionDuration).toHaveBeenLastCalledWith(0.1);

    // -160 is what Android reports when the microphone gives nothing at all.
    [-160, -50, -25, 0].forEach(decibels => tick(5000, decibels));
    expect(onProgress.mock.calls.map(([, level]) => level)).toEqual([0, 0, 0.5, 1]);
  });

  it('records even if the level cannot be reported more often', async () => {
    native.setSubscriptionDuration.mockRejectedValueOnce(new Error('unavailable'));
    const chat = open();
    await flush();
    expect(chat.status()).toBe('recording');
  });

  it('never sends the audio of one chat from another', async () => {
    const first = open();
    await flush();
    const firstPath = held!.path;
    tick(5000);

    const second = open();
    await flush();
    const secondPath = held!.path;
    const sent = await second.recording.finish();

    expect(secondPath).not.toBe(firstPath);
    expect(sent?.originalPath).toBe(secondPath);
    expect(first.status()).toBe('closed');
    expect(first.onAbandoned).toHaveBeenCalledWith(
      expect.objectContaining({ originalPath: firstPath }),
    );
  });

  it('does not start after the chat closed during the permission request', async () => {
    let answer!: (result: 'granted') => void;
    jest
      .spyOn(PermissionsAndroid, 'request')
      .mockReturnValue(new Promise(resolve => (answer = resolve)));
    const chat = open();
    await flush();

    const closed = chat.recording.abandon();
    answer('granted');
    await closed;

    expect(native.startRecorder).not.toHaveBeenCalled();
  });

  it('releases the microphone when the chat closes while the recorder is starting', async () => {
    let started!: () => void;
    native.startRecorder.mockImplementation(
      (path: string) =>
        new Promise(resolve => {
          started = () => {
            held = { path, paused: false };
            resolve(`file:///${path}`);
          };
        }),
    );
    const chat = open();
    await flush();

    const closed = chat.recording.abandon();
    started();
    await closed;

    expect(held).toBeNull();
    expect(chat.status()).toBe('closed');
  });

  it('closes and keeps what was recorded when the recorder fails to stop', async () => {
    native.stopRecorder.mockImplementation(async () => {
      held = null;
      throw new Error('stop failed');
    });
    const chat = open();
    await flush();
    const { path } = held!;

    await expect(chat.recording.finish()).resolves.toMatchObject({ originalPath: path });

    const next = open();
    await flush();
    expect(next.status()).toBe('recording');
  });

  it('refuses to send an empty file', async () => {
    fs.stat.mockResolvedValueOnce({ size: 0 } as never);
    const chat = open();
    await flush();

    await expect(chat.recording.finish()).rejects.toThrow('empty');
    expect(held).toBeNull();
  });

  it('sends once when the send button is tapped twice', async () => {
    const chat = open();
    await flush();

    const files = await Promise.all([chat.recording.finish(), chat.recording.finish()]);

    expect(files.filter(Boolean)).toHaveLength(1);
  });

  it('does not delete a recording that is being sent', async () => {
    const chat = open();
    await flush();

    await Promise.all([chat.recording.finish(), chat.recording.discard()]);

    expect(fs.unlink).not.toHaveBeenCalled();
  });

  it('pauses right after starting when it would only record silence', async () => {
    const chat = open({ mustPause: () => true });
    await flush();

    expect(chat.status()).toBe('paused');
    expect(held!.paused).toBe(true);
  });

  it('pauses when a call takes the microphone while the recorder is starting', async () => {
    native.startRecorder.mockImplementationOnce(async (path: string) => {
      held = { path, paused: false };
      DeviceEventEmitter.emit('rn-recordinterrupted');
      return `file:///${path}`;
    });
    const chat = open();
    await flush();

    expect(chat.status()).toBe('paused');
    expect(chat.onInterrupted).toHaveBeenCalledWith('microphone');
  });

  it('keeps what was recorded when the recorder fails to pause', async () => {
    const chat = open();
    await flush();
    const { path } = held!;
    tick(5000);
    native.pauseRecorder.mockRejectedValueOnce(new Error('pause failed'));

    await chat.recording.pause();
    await flush();

    expect(held).toBeNull();
    expect(chat.status()).toBe('closed');
    expect(chat.onAbandoned).toHaveBeenCalledWith(expect.objectContaining({ originalPath: path }));
  });

  it('closes and explains when the microphone is not allowed', async () => {
    jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('never_ask_again');

    const chat = open();
    await flush();

    expect(chat.status()).toBe('closed');
    expect(native.startRecorder).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith(
      'CONVERSATION.VOICE_RECORDER.MICROPHONE_BLOCKED_TITLE',
      expect.anything(),
      expect.anything(),
    );
  });

  it('explains that it cannot record during a phone call', async () => {
    native.startRecorder.mockRejectedValueOnce(new Error('The microphone is in use.'));
    const chat = open();
    await flush();

    expect(chat.status()).toBe('closed');
    expect(Alert.alert).toHaveBeenCalledWith('CONVERSATION.VOICE_RECORDER.IN_CALL');
  });

  it('offers the file for recovery once, when there is enough audio', async () => {
    const chat = open();
    await flush();
    tick(500);
    expect(chat.onWorthKeeping).not.toHaveBeenCalled();
    tick(1000);
    tick(1500);
    expect(chat.onWorthKeeping).toHaveBeenCalledTimes(1);
    expect(chat.onWorthKeeping).toHaveBeenCalledWith(
      expect.objectContaining({ originalPath: held!.path, isVoiceMessage: true }),
    );
  });

  it('pauses once when a call takes the microphone', async () => {
    const chat = open();
    await flush();

    DeviceEventEmitter.emit('rn-recordinterrupted');
    DeviceEventEmitter.emit('rn-recordinterrupted');
    await flush();

    expect(chat.status()).toBe('paused');
    expect(held!.paused).toBe(true);
    expect(chat.onInterrupted).toHaveBeenCalledTimes(1);
  });

  it('stays paused while the microphone is still in use', async () => {
    const chat = open();
    await flush();
    await chat.recording.pause();
    native.resumeRecorder.mockRejectedValueOnce(new Error('The microphone is in use.'));

    await chat.recording.resume();
    expect(chat.status()).toBe('paused');
    expect(chat.onInterrupted).toHaveBeenCalledWith('microphone');

    await chat.recording.resume();
    expect(chat.status()).toBe('recording');
    expect(held!.paused).toBe(false);
  });

  it('keeps the screen and the recorder in the same state after fast taps', async () => {
    const chat = open();
    await flush();

    await Promise.all([chat.recording.pause(), chat.recording.resume(), chat.recording.pause()]);

    expect(chat.status()).toBe('paused');
    expect(held!.paused).toBe(true);
  });

  it('stops growing at the size limit', async () => {
    const chat = open();
    await flush();

    tick(MAX_RECORDING_MS);
    await flush();
    await chat.recording.resume();

    expect(chat.status()).toBe('paused');
    expect(chat.onInterrupted).toHaveBeenCalledWith('limit');
  });

  it('deletes old recordings except those of unsent messages', async () => {
    fs.ls.mockResolvedValueOnce(['voice-1.ogg', 'voice-2.ogg', `voice-${now}.ogg`]);

    open({ getPathsInUse: () => [`${FOLDER}/voice-2.ogg`] });
    await flush();

    expect(fs.unlink).toHaveBeenCalledTimes(1);
    expect(fs.unlink).toHaveBeenCalledWith(`${FOLDER}/voice-1.ogg`);
  });

  it('stops listening for playback once closed', async () => {
    const chat = open();
    await flush();
    await chat.recording.discard();

    const unsubscribe = onPlaybackStart(jest.fn());
    unsubscribe();

    expect(DeviceEventEmitter.listenerCount('rn-recordback')).toBe(0);
    expect(DeviceEventEmitter.listenerCount('rn-recordinterrupted')).toBe(0);
  });
});
