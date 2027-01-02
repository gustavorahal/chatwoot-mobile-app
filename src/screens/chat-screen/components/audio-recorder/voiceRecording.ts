import { Alert, DeviceEventEmitter, PermissionsAndroid, Platform } from 'react-native';
import * as Sentry from '@sentry/react-native';
import AudioRecorderPlayer, {
  AVEncodingOption,
  type AudioSet,
  type RecordBackType,
} from 'react-native-audio-recorder-player';
import ReactNativeBlobUtil from 'react-native-blob-util';
import { openSettings } from 'react-native-permissions';

import i18n from '@/i18n';
import type { AttachmentFile } from '@/store/conversation/conversationTypes';
import { convertAacToWav } from '@/utils/audioConverter';
import { onPlaybackStart, reportOften, stopPlayer } from './AudioManager';

export type RecordingFormat = 'audio/ogg' | 'audio/aac' | 'audio/m4a' | 'audio/wav';
export type RecordingStatus = 'starting' | 'recording' | 'paused' | 'closed';

// At most 15 MB in the largest format, under the 16 MB that WhatsApp accepts for audio.
export const MAX_RECORDING_MS = 30 * 60 * 1000;
export const MIN_RECORDING_MS = 1000;
// A quiet room is at about -50 dB, and full scale is 0 dB.
const SILENCE_DB = -50;
const LEFTOVER_AGE_MS = 24 * 60 * 60 * 1000;

// Both Android formats stay playable when a recording is cut short. MP4 does not, because its index
// is only written when the recording stops.
const ANDROID_AAC: AudioSet = {
  OutputFormatAndroid: 6, // AAC_ADTS
  AudioEncoderAndroid: 3, // AAC
  AudioSamplingRateAndroid: 44100,
  AudioEncodingBitRateAndroid: 64000,
};

const ANDROID_OPUS = {
  OutputFormatAndroid: 11, // OGG
  AudioEncoderAndroid: 7, // OPUS
  AudioSamplingRateAndroid: 48000,
  AudioEncodingBitRateAndroid: 32000,
} as unknown as AudioSet; // The library types do not list these two values.

const getRecorderSettings = (format: RecordingFormat): AudioSet => ({
  AVFormatIDKeyIOS: AVEncodingOption.aac,
  AVNumberOfChannelsKeyIOS: 2,
  AVSampleRateKeyIOS: 44100,
  AudioSourceAndroid: 1, // MIC
  AudioChannelsAndroid: 1,
  ...(format === 'audio/ogg' ? ANDROID_OPUS : ANDROID_AAC),
});

const player = new AudioRecorderPlayer();

// The native module has a single recorder, so a new recording first closes the previous one.
let current: VoiceRecording | undefined;

const recordingsFolder = () => `${ReactNativeBlobUtil.fs.dirs.DocumentDir}/voice-messages`;

const toFilePath = (uri: string) => uri.replace(/^file:\/+/, '/');

const toLevel = (decibels = SILENCE_DB) => Math.min(Math.max(1 - decibels / SILENCE_DB, 0), 1);

const deleteFile = (path: string) => ReactNativeBlobUtil.fs.unlink(path).catch(() => {});

/** Deletes old recordings, except those that an unsent message still needs. */
const deleteLeftovers = async (folder: string, pathsInUse: string[]) => {
  const names = await ReactNativeBlobUtil.fs.ls(folder);
  const leftovers = names.filter(name => {
    const recordedAt = Number(name.match(/^voice-(\d+)\./)?.[1]);
    const isOld = Date.now() - recordedAt > LEFTOVER_AGE_MS;
    return isOld && !pathsInUse.includes(`${folder}/${name}`);
  });
  await Promise.all(leftovers.map(name => deleteFile(`${folder}/${name}`)));
};

const preparePath = async (format: RecordingFormat, pathsInUse: string[]) => {
  if (Platform.OS === 'ios') return `voice-${Date.now()}.m4a`;
  const folder = recordingsFolder();
  if (!(await ReactNativeBlobUtil.fs.isDir(folder))) {
    await ReactNativeBlobUtil.fs.mkdir(folder);
  }
  deleteLeftovers(folder, pathsInUse).catch(Sentry.captureException);
  return `${folder}/voice-${Date.now()}.${format === 'audio/ogg' ? 'ogg' : 'aac'}`;
};

const requestMicrophone = async () => {
  if (Platform.OS !== 'android') return true;
  const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
  return result === PermissionsAndroid.RESULTS.GRANTED;
};

const showMicrophoneBlocked = () =>
  Alert.alert(
    i18n.t('CONVERSATION.VOICE_RECORDER.MICROPHONE_BLOCKED_TITLE'),
    i18n.t('CONVERSATION.VOICE_RECORDER.MICROPHONE_BLOCKED_BODY'),
    [
      { text: i18n.t('CONVERSATION.VOICE_WIDGET.NOT_NOW'), style: 'cancel' },
      {
        text: i18n.t('CONVERSATION.VOICE_WIDGET.OPEN_SETTINGS'),
        onPress: () => {
          openSettings().catch(() => {});
        },
      },
    ],
  );

const toAttachment = (path: string, format: RecordingFormat, fileSize?: number): AttachmentFile => {
  const fileName = path.slice(path.lastIndexOf('/') + 1);
  return {
    uri: `file://${path}`,
    originalPath: path,
    type: format,
    fileName,
    name: fileName,
    fileSize,
    isVoiceMessage: true,
  };
};

const describeRecording = async (
  path: string,
  format: RecordingFormat,
): Promise<AttachmentFile> => {
  const finalPath = format === 'audio/wav' ? toFilePath(await convertAacToWav(path)) : path;
  const { size } = await ReactNativeBlobUtil.fs.stat(finalPath);
  if (!Number(size)) throw new Error('The recording is empty');
  return toAttachment(finalPath, format, Number(size));
};

type VoiceRecordingOptions = {
  format: RecordingFormat;
  /** Recordings of unsent messages, which must stay on disk. */
  getPathsInUse: () => string[];
  /** Whether recording now would only produce silence, for example with the app in the background. */
  mustPause: () => boolean;
  onStatus: (status: RecordingStatus) => void;
  /** Reports the length so far and how loud the microphone is now, from 0 (silence) to 1. */
  onProgress: (milliseconds: number, level: number) => void;
  /** There is enough audio to keep if the app closes. Only for formats that survive that. */
  onWorthKeeping: (file: AttachmentFile) => void;
  /** Something other than the user paused the recording. */
  onInterrupted: (reason: 'microphone' | 'limit') => void;
  /** The recording closed before the user sent or discarded it. */
  onAbandoned: (file: AttachmentFile) => void;
};

export type VoiceRecording = ReturnType<typeof createVoiceRecording>;

export const createVoiceRecording = (options: VoiceRecordingOptions) => {
  let status: RecordingStatus = 'starting';
  let path: string | undefined;
  let position = 0;
  let isInterrupted = false;
  let isKept = false;
  let starting: Promise<void> = Promise.resolve();
  let closing: Promise<void> | undefined;
  // Pause and resume run one at a time, so fast taps cannot leave the screen and the recorder in
  // different states.
  let queue: Promise<unknown> = Promise.resolve();
  const unsubscribes: (() => void)[] = [];

  const setStatus = (next: RecordingStatus) => {
    status = next;
    options.onStatus(next);
  };
  const isClosed = () => status === 'closed';

  const pause = () => {
    queue = queue
      .then(async () => {
        if (status !== 'recording') return;
        await player.pauseRecorder();
        if (!isClosed()) setStatus('paused');
      })
      .catch(error => {
        // The recorder broke, so nothing more can be recorded. Keep what there is.
        Sentry.captureException(error);
        abandon();
      });
    return queue;
  };

  const resume = () => {
    queue = queue
      .then(async () => {
        if (status !== 'paused' || position >= MAX_RECORDING_MS) return;
        await stopPlayer().catch(() => {});
        await player.resumeRecorder();
        isInterrupted = false;
        if (!isClosed()) setStatus('recording');
      })
      .catch(() => options.onInterrupted('microphone'));
    return queue;
  };

  const interrupt = (reason: 'microphone' | 'limit') => {
    if (isClosed() || status === 'paused' || isInterrupted) return;
    isInterrupted = true;
    // While starting, the pause waits for the recorder to be ready.
    if (status === 'starting') return;
    options.onInterrupted(reason);
    pause();
  };

  const listen = () => {
    player.removeRecordBackListener();
    player.addRecordBackListener(({ currentPosition, currentMetering }: RecordBackType) => {
      if (isClosed()) return;
      position = currentPosition;
      options.onProgress(position, toLevel(currentMetering));
      if (!isKept && path && position >= MIN_RECORDING_MS && Platform.OS === 'android') {
        isKept = true;
        options.onWorthKeeping(toAttachment(path, options.format));
      }
      if (position >= MAX_RECORDING_MS) interrupt('limit');
    });
    const interruption = DeviceEventEmitter.addListener('rn-recordinterrupted', () =>
      interrupt('microphone'),
    );
    unsubscribes.push(
      () => player.removeRecordBackListener(),
      () => interruption.remove(),
      onPlaybackStart(pause),
    );
  };

  const open = async () => {
    const previous = current;
    current = recording;
    await previous?.abandon();
    if (isClosed()) return;
    if (!(await requestMicrophone())) {
      close();
      showMicrophoneBlocked();
      return;
    }
    await stopPlayer().catch(() => {});
    const requestedPath = await preparePath(options.format, options.getPathsInUse());
    if (isClosed()) return;
    listen();
    await reportOften(player);
    const uri = await player.startRecorder(
      requestedPath,
      getRecorderSettings(options.format),
      true, // Also measure the sound level.
    );
    if (!uri?.startsWith('file:')) throw new Error(`The recorder did not start: ${uri}`);
    path = toFilePath(uri);
    if (isClosed()) return;
    setStatus('recording');
    if (isInterrupted) options.onInterrupted('microphone');
    if (isInterrupted || options.mustPause()) await pause();
  };

  const start = () => {
    starting = open().catch(error => {
      Sentry.captureException(error);
      if (isClosed()) return;
      close();
      const isMicrophoneInUse = error instanceof Error && error.message.includes('in use');
      Alert.alert(
        i18n.t(`CONVERSATION.VOICE_RECORDER.${isMicrophoneInUse ? 'IN_CALL' : 'START_ERROR'}`),
      );
    });
  };

  /** The only way out of a recording: it always releases the microphone. */
  const close = () => {
    if (closing) return closing;
    setStatus('closed');
    closing = (async () => {
      await starting;
      await queue;
      unsubscribes.forEach(unsubscribe => unsubscribe());
      // A failed stop still leaves everything recorded so far in the file.
      if (path) await player.stopRecorder().catch(Sentry.captureException);
      if (current === recording) current = undefined;
    })();
    return closing;
  };

  /** Returns nothing when the recording is already closing, so a double tap cannot send it twice. */
  const finish = async () => {
    if (closing) return undefined;
    await close();
    if (!path) throw new Error('Nothing was recorded');
    return describeRecording(path, options.format);
  };

  const discard = async () => {
    if (closing) return closing;
    await close();
    if (path) await deleteFile(path);
  };

  const abandon = async () => {
    if (closing) return closing;
    const isWorthKeeping = position >= MIN_RECORDING_MS;
    if (!isWorthKeeping) return discard();
    try {
      const file = await finish();
      if (file) options.onAbandoned(file);
    } catch (error) {
      Sentry.captureException(error);
    }
  };

  const recording = { start, pause, resume, finish, discard, abandon };
  return recording;
};
