/**
 * This code was taken from https://github.com/GetStream/react-native-samples/blob/main/projects/WhatsAppClone/src/utils/AudioManager.ts
 * All credits goes the Awesome Developer [@vanGalilea](https://github.com/vanGalilea/vanGalilea)
 */

import AudioRecorderPlayer, { PlayBackType } from 'react-native-audio-recorder-player';

export type Callback = (args: { status: AudioStatus; data?: PlayBackType }) => void;

type Path = string | undefined;

/** Gives the file to play for a path, for example after downloading it. */
type GetFile = () => Promise<string>;

export enum AudioStatus {
  PLAYING = 'PLAYING',
  STARTED = 'STARTED',
  PAUSED = 'PAUSED',
  RESUMED = 'RESUMED',
  STOPPED = 'STOPPED',
}

let audioRecorderPlayer: AudioRecorderPlayer | undefined;
let currentPath: Path;
let currentCallback: Callback = () => {};
let getCurrentFile: GetFile;
let currentPosition = 0;
let cutOff = false;

// Interrupted playback can report premature completion.
const CUT_OFF_GAP_MS = 1500;

const playbackStartListeners = new Set<() => unknown>();

/** Runs the listener, and waits for it, before any playback starts. Returns the unsubscribe. */
export const onPlaybackStart = (listener: () => unknown) => {
  playbackStartListeners.add(listener);
  return () => {
    playbackStartListeners.delete(listener);
  };
};

const announcePlayback = () => Promise.all([...playbackStartListeners].map(listener => listener()));

/** Often enough to follow a voice. The library shares this interval between playing and recording. */
export const reportOften = (player: AudioRecorderPlayer) =>
  player.setSubscriptionDuration(0.1).catch(() => {});

/** Returns false when something else stopped or replaced it before it could start. */
const play = async (from = 0) => {
  cutOff = false;
  const player = new AudioRecorderPlayer();
  audioRecorderPlayer = player;
  try {
    await reportOften(player);
    const file = await getCurrentFile();
    if (audioRecorderPlayer !== player) return false;
    await player.startPlayer(file);
    if (from > 0) await player.seekToPlayer(from);
  } catch (error) {
    // The native player refuses every later start until the failed one is released.
    if (await releasePlayer(player)) cutOff = from > 0;
    throw error;
  }
  player.addPlayBackListener(async e => {
    // The duration of a stream can be unknown.
    if (e.isFinished || e.currentPosition === e.duration) {
      if (currentPosition > 0 && e.duration - currentPosition > CUT_OFF_GAP_MS) {
        const stoppedAt = currentPosition;
        if (!(await releasePlayer(player))) return;
        currentPosition = stoppedAt;
        cutOff = true;
        currentCallback({ status: AudioStatus.PAUSED, data: { ...e, currentPosition: stoppedAt } });
        return;
      }
      currentCallback({
        status: AudioStatus.STOPPED,
        data: e,
      });
      await stopPlayer();
    } else {
      currentPosition = e.currentPosition;
      currentCallback({
        status: AudioStatus.PLAYING,
        data: e,
      });
    }
  });
  return true;
};

const releasePlayer = async (player: AudioRecorderPlayer) => {
  await player.stopPlayer().catch(() => {});
  player.removePlayBackListener();
  if (audioRecorderPlayer !== player) return false;
  audioRecorderPlayer = undefined;
  return true;
};

export const startPlayer = async (
  path: string,
  callback: Callback,
  getFile: GetFile = async () => path,
) => {
  await announcePlayback();
  if (currentPath === undefined) {
    currentPath = path;
    currentCallback = callback;
  } else if (currentPath !== path) {
    if (audioRecorderPlayer !== undefined) {
      await stopPlayer();
    } else {
      currentPosition = 0;
      currentCallback({ status: AudioStatus.STOPPED });
    }
    currentPath = path;
    currentCallback = callback;
  }

  const shouldBeResumed = currentPath === path && currentPosition > 0;

  if (shouldBeResumed) {
    await resumePlayer();
    return true;
  }

  getCurrentFile = getFile;
  if (!(await play())) return false;
  currentCallback({
    status: AudioStatus.STARTED,
  });
  return true;
};

export const pausePlayer = async () => {
  await audioRecorderPlayer?.pausePlayer();
  currentCallback({ status: AudioStatus.PAUSED });
};

export const resumePlayer = async () => {
  await announcePlayback();
  if (!audioRecorderPlayer && currentPath && cutOff) {
    if (!(await play(currentPosition))) return;
  } else {
    await audioRecorderPlayer?.resumePlayer();
  }
  currentCallback({ status: AudioStatus.RESUMED });
};

// Seek completion can precede progress events.
export const seekTo = async (position: number) => {
  currentPosition = position;
  await audioRecorderPlayer?.seekToPlayer(position);
  currentCallback({ status: AudioStatus.PLAYING });
};

export const stopPlayer = async () => {
  cutOff = false;
  await audioRecorderPlayer?.stopPlayer();
  audioRecorderPlayer?.removePlayBackListener();
  currentPosition = 0;
  currentCallback({ status: AudioStatus.STOPPED });
  audioRecorderPlayer = undefined;
};
