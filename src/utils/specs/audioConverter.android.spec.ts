import { File } from 'expo-file-system';

import { preparePlayableAudio } from '@/utils/audioConverter.android';

const mockFiles = new Set<string>();

jest.mock('expo-file-system', () => {
  class MockFile {
    uri: string;
    constructor(folder: string, name: string) {
      this.uri = `${folder}/${name}`;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    async move(target: MockFile) {
      mockFiles.delete(this.uri);
      mockFiles.add(target.uri);
    }
    static downloadFileAsync = jest.fn();
  }
  return { File: MockFile, Paths: { cache: 'file:///cache' } };
});
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_: string, value: string) => Buffer.from(value).toString('hex'),
}));
jest.mock('@/utils/messageUtils', () => ({ getUuid: () => 'uuid' }));

const download = jest.mocked(File.downloadFileAsync);
const VOICE = { dataUrl: 'https://example.com/voice.ogg', contentType: 'audio/ogg' };

describe('preparePlayableAudio on Android', () => {
  beforeEach(() => {
    mockFiles.clear();
    download.mockReset().mockImplementation(async (_, target) => {
      mockFiles.add((target as File).uri);
      return target as File;
    });
  });

  it('downloads a voice message once, because a stream has no duration', async () => {
    const file = await preparePlayableAudio(VOICE);
    expect(file).toMatch(/^file:\/\/\/cache\/audio_/);
    expect([...mockFiles]).toEqual([file]);
    expect(await preparePlayableAudio(VOICE)).toBe(file);
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('streams when the download fails', async () => {
    download.mockRejectedValue(new Error('No space left'));
    expect(await preparePlayableAudio(VOICE)).toBe(VOICE.dataUrl);
  });

  it('does not download what plays well from its own address', async () => {
    const song = { dataUrl: 'https://example.com/song.mp3' };
    const unsent = { dataUrl: 'file:///files/voice.ogg' };
    expect(await preparePlayableAudio(song)).toBe(song.dataUrl);
    expect(await preparePlayableAudio(unsent)).toBe(unsent.dataUrl);
    expect(download).not.toHaveBeenCalled();
  });
});
