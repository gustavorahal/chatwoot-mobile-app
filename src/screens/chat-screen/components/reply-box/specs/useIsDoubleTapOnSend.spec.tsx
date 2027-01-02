import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { useIsDoubleTapOnSend } from '../useIsDoubleTapOnSend';

describe('useIsDoubleTapOnSend', () => {
  let isDoubleTap: () => boolean;
  let renderer: TestRenderer.ReactTestRenderer;

  const Probe = ({ isMicrophoneShown }: { isMicrophoneShown: boolean }) => {
    isDoubleTap = useIsDoubleTapOnSend(isMicrophoneShown);
    return null;
  };
  const open = (isMicrophoneShown: boolean) =>
    act(() => {
      renderer = TestRenderer.create(<Probe isMicrophoneShown={isMicrophoneShown} />);
    });
  const show = (isMicrophoneShown: boolean) =>
    act(() => renderer.update(<Probe isMicrophoneShown={isMicrophoneShown} />));

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('accepts a tap right after the chat opens', () => {
    open(true);

    expect(isDoubleTap()).toBe(false);
  });

  it('catches the second tap after a message is sent', () => {
    open(false);
    show(true);

    expect(isDoubleTap()).toBe(true);
    jest.advanceTimersByTime(500);
    expect(isDoubleTap()).toBe(false);
  });

  it('catches it when a draft came back right after the chat opened', () => {
    open(true);
    show(false);
    expect(isDoubleTap()).toBe(false);
    show(true);

    expect(isDoubleTap()).toBe(true);
  });
});
