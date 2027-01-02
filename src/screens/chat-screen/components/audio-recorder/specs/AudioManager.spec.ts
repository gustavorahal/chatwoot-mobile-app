type NativePlayer = { path?: string };

// Mimics the Android module: one player at a time, and a failed one blocks the next start.
const mockNative = { current: null as NativePlayer | null, brokenPaths: new Set<string>() };
const mockSeek = jest.fn(() => Promise.resolve(''));
let mockOnProgress: (event: {
  currentPosition: number;
  duration: number;
  isFinished?: boolean;
}) => Promise<void>;

jest.mock('react-native-audio-recorder-player', () => ({
  __esModule: true,
  default: class {
    startPlayer = async (path: string) => {
      if (mockNative.current) throw new Error('Player is already running. Stop it first.');
      mockNative.current = { path };
      if (mockNative.brokenPaths.has(path)) throw new Error('Prepare failed.');
      return path;
    };
    stopPlayer = async () => {
      mockNative.current = null;
      return '';
    };
    resumePlayer = async () => '';
    seekToPlayer = mockSeek;
    setSubscriptionDuration = async () => '';
    addPlayBackListener = (listener: typeof mockOnProgress) => {
      mockOnProgress = listener;
    };
    removePlayBackListener = () => {};
  },
}));

const load = () => {
  let manager!: typeof import('../AudioManager');
  jest.isolateModules(() => {
    manager = jest.requireActual('../AudioManager');
  });
  return manager;
};

describe('AudioManager', () => {
  beforeEach(() => {
    mockNative.current = null;
    mockNative.brokenPaths.clear();
    mockSeek.mockClear();
  });

  it('plays after a failed start', async () => {
    const { startPlayer } = load();
    mockNative.brokenPaths.add('a.ogg');
    await expect(startPlayer('a.ogg', jest.fn())).rejects.toThrow('Prepare failed.');

    mockNative.brokenPaths.clear();
    await expect(startPlayer('a.ogg', jest.fn())).resolves.toBe(true);
    expect(mockNative.current).toEqual({ path: 'a.ogg' });
  });

  it('plays the file that was prepared for the audio', async () => {
    const { startPlayer } = load();
    await startPlayer('https://a.ogg', jest.fn(), async () => 'file:///a');
    expect(mockNative.current).toEqual({ path: 'file:///a' });
  });

  it('does not start an audio that was stopped while it was being prepared', async () => {
    const { startPlayer, stopPlayer } = load();
    let finishDownload!: (file: string) => void;
    const started = startPlayer(
      'https://a.ogg',
      jest.fn(),
      () => new Promise(resolve => (finishDownload = resolve)),
    );
    await new Promise(process.nextTick);
    // For example because the chat closed or a recording began.
    await stopPlayer();
    finishDownload('file:///a');
    await expect(started).resolves.toBe(false);
    expect(mockNative.current).toBeNull();
  });

  it('stops at the end even if the duration is unknown', async () => {
    const { startPlayer, AudioStatus } = load();
    const callback = jest.fn();
    await startPlayer('a.ogg', callback);
    await mockOnProgress({ currentPosition: 2000, duration: -1 });
    await mockOnProgress({ currentPosition: 2100, duration: -1, isFinished: true });
    expect(mockNative.current).toBeNull();
    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ status: AudioStatus.STOPPED }));
  });

  it('continues a cut off audio from where it stopped after a failed resume', async () => {
    const { startPlayer, resumePlayer } = load();
    await startPlayer('a.ogg', jest.fn());
    await mockOnProgress({ currentPosition: 4000, duration: 60000 });
    await mockOnProgress({ currentPosition: 60000, duration: 60000 });

    mockNative.brokenPaths.add('a.ogg');
    await expect(resumePlayer()).rejects.toThrow('Prepare failed.');

    mockNative.brokenPaths.clear();
    await resumePlayer();
    expect(mockNative.current).toEqual({ path: 'a.ogg' });
    expect(mockSeek).toHaveBeenLastCalledWith(4000);
  });
});
