import { useEffect, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';
import * as Sentry from '@sentry/react-native';
import {
  UNSTABLE_usePreventRemove as usePreventRemove,
  useIsFocused,
  useNavigation,
} from '@react-navigation/native';
import { useStore } from 'react-redux';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';

import { useAppDispatch, useAppSelector } from '@/hooks';
import i18n from '@/i18n';
import type { RootState } from '@/store';
import {
  selectHasActiveCall,
  selectHasIncomingCall,
  selectIsJoining,
} from '@/store/call/callSelectors';
import { setCurrentPlayingAudioSrc } from '@/store/conversation/audioPlayerSlice';
import type { AttachmentFile } from '@/store/conversation/conversationTypes';
import {
  clearRecordingDraft,
  selectUnsentFilePaths,
} from '@/store/conversation/unsentMessagesSlice';
import { showToast } from '@/utils/toastUtils';
import {
  createVoiceRecording,
  type RecordingFormat,
  type RecordingStatus,
  type VoiceRecording,
} from './voiceRecording';

const KEEP_AWAKE_TAG = 'audio-recorder';
const MAX_LEVELS = 60;

type UseVoiceRecordingOptions = {
  format: RecordingFormat;
  onWorthKeeping: (file: AttachmentFile) => void;
  onAbandoned: (file: AttachmentFile) => void;
  onClosed: () => void;
};

export const useVoiceRecording = (options: UseVoiceRecordingOptions) => {
  const latest = useRef(options);
  latest.current = options;

  const store = useStore<RootState>();
  const dispatch = useAppDispatch();
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const isInCall = useAppSelector(
    state => selectHasActiveCall(state) || selectHasIncomingCall(state) || selectIsJoining(state),
  );

  const mustPause = !isFocused || isInCall;
  const mustPauseRef = useRef(mustPause);
  mustPauseRef.current = mustPause;

  const [status, setStatus] = useState<RecordingStatus>('starting');
  const [position, setPosition] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const recording = useRef<VoiceRecording | null>(null);

  useEffect(() => {
    dispatch(setCurrentPlayingAudioSrc(''));
    const opened = createVoiceRecording({
      format: latest.current.format,
      getPathsInUse: () => selectUnsentFilePaths(store.getState()),
      mustPause: () => mustPauseRef.current || AppState.currentState !== 'active',
      onStatus: next => {
        setStatus(next);
        if (next !== 'closed') return;
        dispatch(clearRecordingDraft());
        latest.current.onClosed();
      },
      onProgress: (milliseconds, level) => {
        setPosition(milliseconds);
        setLevels(previous => [...previous, level].slice(-MAX_LEVELS));
      },
      onInterrupted: reason =>
        showToast({
          message: i18n.t(
            reason === 'limit'
              ? 'CONVERSATION.VOICE_RECORDER.LIMIT_REACHED'
              : 'CONVERSATION.VOICE_RECORDER.INTERRUPTED',
          ),
        }),
      onWorthKeeping: file => latest.current.onWorthKeeping(file),
      onAbandoned: file => latest.current.onAbandoned(file),
    });
    recording.current = opened;
    opened.start();
    return () => {
      opened.abandon();
    };
  }, [dispatch, store]);

  // Android records silence once the app is in the background, the phone is locked or a call starts.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      if (next !== 'active') recording.current?.pause();
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (mustPause) recording.current?.pause();
  }, [mustPause]);

  // The phone must not lock itself in the middle of a sentence.
  useEffect(() => {
    if (status !== 'recording') return;
    activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(Sentry.captureException);
    return () => {
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(Sentry.captureException);
    };
  }, [status]);

  usePreventRemove(status === 'recording' || status === 'paused', ({ data }) => {
    recording.current?.pause();
    Alert.alert(
      i18n.t('CONVERSATION.VOICE_RECORDER.DISCARD.TITLE'),
      i18n.t('CONVERSATION.VOICE_RECORDER.DISCARD.MESSAGE'),
      [
        { text: i18n.t('CONVERSATION.VOICE_RECORDER.DISCARD.KEEP'), style: 'cancel' },
        {
          text: i18n.t('CONVERSATION.VOICE_RECORDER.DISCARD.CONFIRM'),
          style: 'destructive',
          onPress: () => {
            recording.current?.discard();
            navigation.dispatch(data.action);
          },
        },
      ],
    );
  });

  return { status, position, levels, recording };
};
