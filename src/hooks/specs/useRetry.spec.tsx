import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { useRetry } from '../useRetry';

describe('useRetry', () => {
  const load = jest.fn();
  let retry: ReturnType<typeof useRetry>;
  let renderer: TestRenderer.ReactTestRenderer;

  const Probe = ({ source }: { source: string }) => {
    retry = useRetry(source);
    return null;
  };
  const open = (source: string) =>
    act(() => {
      renderer = TestRenderer.create(<Probe source={source} />);
    });
  const failAndWait = (milliseconds: number) => {
    const isRetrying = retry(load);
    jest.advanceTimersByTime(milliseconds);
    return isRetrying;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    load.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it('waits longer after each failure and then gives up', () => {
    open('https://server/a.jpg');

    [1000, 2000, 4000, 8000, 15000].forEach((delay, index) => {
      expect(failAndWait(delay - 1)).toBe(true);
      expect(load).toHaveBeenCalledTimes(index);
      jest.advanceTimersByTime(1);
      expect(load).toHaveBeenCalledTimes(index + 1);
    });
    expect(failAndWait(60_000)).toBe(false);
    expect(load).toHaveBeenCalledTimes(5);
  });

  it('starts over with another source', () => {
    open('https://server/a.jpg');
    failAndWait(1000);
    failAndWait(0);
    act(() => renderer.update(<Probe source="https://server/b.jpg" />));

    jest.advanceTimersByTime(60_000);
    expect(load).toHaveBeenCalledTimes(1);
    failAndWait(1000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('ignores a late failure of the previous source', () => {
    open('https://server/a.jpg');
    const retryPrevious = retry;
    act(() => renderer.update(<Probe source="https://server/b.jpg" />));

    expect(retryPrevious(load)).toBe(false);
    jest.advanceTimersByTime(60_000);
    expect(load).not.toHaveBeenCalled();
  });

  it('stops on unmount', () => {
    open('https://server/a.jpg');
    failAndWait(0);
    act(() => renderer.unmount());

    expect(failAndWait(60_000)).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it('does not retry a file on the phone', () => {
    open('file:///a.jpg');

    expect(failAndWait(60_000)).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });
});
