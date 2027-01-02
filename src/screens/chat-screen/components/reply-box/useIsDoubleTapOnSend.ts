import { useEffect, useRef } from 'react';

const DOUBLE_TAP_MS = 500;

/**
 * The microphone takes the place of the send button, so a double tap on send would also start a
 * new recording. Tells whether a tap on the microphone is the second one of such a double tap.
 */
export const useIsDoubleTapOnSend = (isMicrophoneShown: boolean) => {
  const replacedSendAt = useRef(0);

  useEffect(() => {
    // A microphone that is there from the start has replaced nothing.
    if (isMicrophoneShown) return;
    return () => {
      replacedSendAt.current = Date.now();
    };
  }, [isMicrophoneShown]);

  return () => Date.now() - replacedSendAt.current < DOUBLE_TAP_MS;
};
