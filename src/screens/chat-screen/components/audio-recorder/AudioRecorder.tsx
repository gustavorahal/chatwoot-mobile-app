import { useTailwind } from '@/theme/useTailwind';
import React from 'react';
import { Alert, Pressable, View } from 'react-native';
import Animated, { SlideInDown, SlideOutDown } from 'react-native-reanimated';
import { isUndefined } from 'lodash';
import * as Sentry from '@sentry/react-native';

import { TEXT_INPUT_CONTAINER_HEIGHT } from '@/constants';
import { useChatWindowContext, useContainerWidth } from '@/context';
import { SendIcon, Trash } from '@/svg-icons';
import { Icon } from '@/components-next';
import i18n from '@/i18n';
import { PauseIcon, PlayIcon } from '../message-components';
import type { AttachmentFile } from '@/store/conversation/conversationTypes';
import { usePaneRightInset } from '@/navigation/split/usePaneRightInset';
import { MIN_RECORDING_MS, type RecordingFormat } from './voiceRecording';
import { RecordingLevels } from './RecordingLevels';
import { useVoiceRecording } from './useVoiceRecording';

const BLINK_MS = 500;

/**
 * The function `millisecondsToTimeString` converts a given number of milliseconds into a formatted
 * time string in the format "mm:ss".
 * @param {number} milliseconds - The `milliseconds` parameter is a number representing the duration in
 * milliseconds that you want to convert to a time string.
 * @returns The function `millisecondsToTimeString` returns a string in the format "mm:ss", where "mm"
 * represents the minutes and "ss" represents the seconds.
 */
const millisecondsToTimeString = (milliseconds: number | undefined) => {
  // Check if the input is not a valid number or is negative
  if ((milliseconds && isNaN(milliseconds)) || isUndefined(milliseconds)) {
    return '00:00';
  }

  // Convert milliseconds to seconds
  const totalSeconds = Math.floor(milliseconds / 1000);

  // Calculate the minutes and seconds
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  // Create the time string with leading zeros
  const minutesString = String(minutes).padStart(2, '0');
  const secondsString = String(seconds).padStart(2, '0');

  return `${minutesString}:${secondsString}`;
};

type AudioRecorderProps = {
  format: RecordingFormat;
  isPrivate: boolean;
  onRecordingComplete: (audioFile: AttachmentFile) => void;
  /** The recording is long enough to recover if the app closes. */
  onRecordingWorthKeeping: (audioFile: AttachmentFile) => void;
  /** The chat closed before the user sent or discarded the recording. */
  onRecordingAbandoned: (audioFile: AttachmentFile) => void;
};

export const AudioRecorder = ({
  format,
  isPrivate,
  onRecordingComplete,
  onRecordingWorthKeeping,
  onRecordingAbandoned,
}: AudioRecorderProps) => {
  const tailwind = useTailwind();
  const RecorderSegmentWidth = useContainerWidth() - usePaneRightInset() - 8 - 80 - 12;
  const { setIsVoiceRecorderOpen } = useChatWindowContext();

  const { status, position, levels, recording } = useVoiceRecording({
    format,
    onWorthKeeping: onRecordingWorthKeeping,
    onAbandoned: onRecordingAbandoned,
    onClosed: () => setIsVoiceRecorderOpen(false),
  });

  const isOpen = status === 'recording' || status === 'paused';
  const canSend = isOpen && position >= MIN_RECORDING_MS;
  // The same colors as the private note bubble.
  const ink = isPrivate ? 'text-amber-950' : 'text-whiteA-A12';
  const fill = isPrivate ? 'bg-amber-950' : 'bg-white';
  const iconColor = isPrivate ? tailwind.color('text-amber-950') : 'white';

  // It follows the recorder instead of a clock, so it stops when the recorder does.
  const isDotBright = Math.floor(position / BLINK_MS) % 2 === 0;

  const deleteRecording = () => recording.current?.discard();

  const sendRecording = async () => {
    try {
      const audioFile = await recording.current?.finish();
      if (audioFile) onRecordingComplete(audioFile);
    } catch (error) {
      Sentry.captureException(error);
      Alert.alert(i18n.t('CONVERSATION.VOICE_RECORDER.SEND_ERROR'));
    }
  };

  const toggleRecording = () =>
    status === 'recording' ? recording.current?.pause() : recording.current?.resume();

  const label = [
    isPrivate && i18n.t('CONVERSATION.VOICE_RECORDER.PRIVATE_NOTE'),
    status === 'paused' && i18n.t('CONVERSATION.VOICE_RECORDER.PAUSED'),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Animated.View
      exiting={SlideOutDown.mass(1).damping(18).stiffness(105)}
      entering={SlideInDown.mass(1).damping(18).stiffness(105)}
      style={tailwind.style(
        'px-1 flex flex-row items-center overflow-hidden',
        `max-h-[${TEXT_INPUT_CONTAINER_HEIGHT}px]`,
      )}>
      <Pressable
        onPress={deleteRecording}
        accessibilityLabel={i18n.t('CONVERSATION.VOICE_RECORDER.DELETE')}
        style={tailwind.style('h-10 w-10 flex items-center justify-center')}>
        <Icon icon={<Trash />} size={28} />
      </Pressable>
      <Animated.View
        style={tailwind.style(
          'px-3 py-[7px] rounded-2xl min-h-9 flex flex-row items-center justify-between mx-1.5',
          isPrivate ? 'bg-amber-100' : 'bg-blue-800',
          `w-[${RecorderSegmentWidth}px]`,
        )}>
        <Pressable
          onPress={toggleRecording}
          disabled={!isOpen}
          accessibilityLabel={i18n.t(
            status === 'paused'
              ? 'CONVERSATION.VOICE_RECORDER.RESUME'
              : 'CONVERSATION.VOICE_RECORDER.PAUSE',
          )}
          hitSlop={12}>
          <Icon
            icon={
              status === 'paused' ? <PlayIcon fill={iconColor} /> : <PauseIcon fill={iconColor} />
            }
          />
        </Pressable>
        {label ? (
          <Animated.Text
            numberOfLines={1}
            style={tailwind.style(
              'shrink pl-3 text-xs leading-[14px] font-inter-420-20 tracking-[0.32px]',
              ink,
            )}>
            {label}
          </Animated.Text>
        ) : null}
        <RecordingLevels levels={levels} barStyle={fill} />
        {status === 'recording' ? (
          <View
            accessible
            accessibilityLabel={i18n.t('CONVERSATION.VOICE_RECORDER.RECORDING')}
            style={tailwind.style(
              'h-2 w-2 mr-1.5 rounded-full',
              fill,
              isDotBright ? '' : 'opacity-30',
            )}
          />
        ) : null}
        <Animated.Text
          style={[
            tailwind.style('text-xs leading-[14px] font-inter-420-20 tracking-[0.32px]', ink),
            // Keeps the bars still while the digits change.
            { fontVariant: ['tabular-nums'] },
          ]}>
          {millisecondsToTimeString(position)}
        </Animated.Text>
      </Animated.View>
      <Pressable
        disabled={!canSend}
        onPress={sendRecording}
        accessibilityLabel={i18n.t('CONVERSATION.VOICE_RECORDER.SEND')}
        style={tailwind.style(
          'h-10 w-10 flex items-center justify-center',
          canSend ? '' : 'opacity-40',
        )}>
        <Animated.View
          style={tailwind.style(
            'flex items-center justify-center h-7 w-7 rounded-full',
            isPrivate ? 'bg-amber-700' : 'bg-blue-800',
          )}>
          <Icon icon={<SendIcon />} size={16} />
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
};
