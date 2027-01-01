type NativePlayer = { path?: string };

// Mimics the Android module: one player at a time, and a failed one blocks the next start.
const mockNative = { current: null as NativePlayer | null, brokenPaths: new Set<string>() };
const mockSeek = jest.fn(() => Promise.resolve(''));
let mockOnProgress: (event: { currentPosition: number; duration: number }) => Promise<void>;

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
    await expect(startPlayer('a.ogg', jest.fn())).resolves.toBeUndefined();
    expect(mockNative.current).toEqual({ path: 'a.ogg' });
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
