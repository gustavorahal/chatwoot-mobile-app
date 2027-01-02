import { useCallback, useEffect, useRef } from 'react';

const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000];

/**
 * The server announces a message before its file reaches the storage, so the first requests for the
 * file can fail. The returned function loads it again after a wait that grows with every failure.
 * It returns false when it gives up. A new source starts over, and the old one is not retried.
 */
export const useRetry = (source: string) => {
  const current = useRef<{
    source: string;
    failures: number;
    timer?: ReturnType<typeof setTimeout>;
  }>(undefined);

  useEffect(() => {
    const state: NonNullable<typeof current.current> = { source, failures: 0 };
    current.current = state;
    return () => {
      clearTimeout(state.timer);
      current.current = undefined;
    };
  }, [source]);

  return useCallback(
    (load: () => void) => {
      const state = current.current;
      if (state?.source !== source || !source.startsWith('http')) return false;
      if (state.timer) return true;
      const delay = RETRY_DELAYS_MS[state.failures];
      if (delay === undefined) return false;
      state.failures += 1;
      state.timer = setTimeout(() => {
        state.timer = undefined;
        load();
      }, delay);
      return true;
    },
    [source],
  );
};
