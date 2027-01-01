import { File } from 'expo-file-system';

import { rebuildOggFile, rebuildOggOpus } from '@/utils/oggOpus';

jest.mock('expo-file-system', () => ({ File: jest.fn() }));
jest.mock('@sentry/react-native', () => ({ captureException: jest.fn() }));

// The start of a recording made by Android's MediaRecorder: two header pages and three 20 ms
// packets of silence, each in its own page.
const ANDROID_FILE = Uint8Array.from(
  Buffer.from(
    [
      'T2dnUwACAAAAAAAAAADNfOhGAAAAABjGy8wBE09wdXNIZWFkAQE4AYC7AAAAAABPZ2dTAAAAAAAAAAAAAM186EYB',
      'AAAAwycQAAEXT3B1c1RhZ3MHAAAAbGlib3B1cwAAAABPZ2dTAAAAAAAAAAAAAM186EYCAAAArLNM2wEmeAvm6Ocz',
      'PiREjQSXmH6I6upYqblZW5/AEphRxU21/jYEFsUVDUFPZ2dTAADAAwAAAAAAAM186EYDAAAA84RVegEoeAi7GXe5',
      'tE1HO2E+1T/xo+K8IT2AQuHc8DVxpqCI/te9L96I+n9IaE9nZ1MAAIAHAAAAAAAAzXzoRgQAAAB+5YDSASZ4CLuh',
      '3sa0nLP0Ehlsh53/flu7KkvzAEgRLoDiuxe4YMDKaT9i3A==',
    ].join(''),
    'base64',
  ),
);
const SAMPLES_PER_PACKET = 960;

const readPages = (file: Uint8Array) => {
  const bytes = Buffer.from(file);
  const pages = [];
  for (let offset = 0; offset < bytes.length; ) {
    const segments = [...bytes.subarray(offset + 27, offset + 27 + bytes[offset + 26])];
    const dataStart = offset + 27 + segments.length;
    const end = segments.reduce((sum, size) => sum + size, dataStart);
    pages.push({
      bytes: bytes.subarray(offset, end),
      flags: bytes[offset + 5],
      position: bytes.readUInt32LE(offset + 6),
      sequence: bytes.readUInt32LE(offset + 18),
      segments,
      data: bytes.subarray(dataStart, end),
    });
    offset = end;
  }
  return pages;
};
const audioOf = (file: Uint8Array) =>
  Buffer.concat(
    readPages(file)
      .slice(2)
      .map(({ data }) => data),
  );

/** Repeats a packet in the one-packet-per-page layout that Android writes. */
const androidFileWith = (packet: Uint8Array, count: number) => {
  const segments = [...Array(Math.floor(packet.length / 255)).fill(255), packet.length % 255];
  const page = Buffer.concat([
    Buffer.from('OggS'),
    Buffer.alloc(22),
    Buffer.from([segments.length, ...segments]),
    packet,
  ]);
  const headers = readPages(ANDROID_FILE)
    .slice(0, 2)
    .map(({ bytes }) => bytes);
  return Uint8Array.from(Buffer.concat([...headers, ...Array<Buffer>(count).fill(page)]));
};

describe('rebuildOggOpus', () => {
  it('keeps the audio and fixes the position and the end mark that WhatsApp checks', () => {
    const rebuilt = rebuildOggOpus(ANDROID_FILE);
    const pages = readPages(rebuilt);

    expect(audioOf(rebuilt)).toEqual(audioOf(ANDROID_FILE));
    expect(pages.map(({ flags }) => flags)).toEqual([2, 0, 4]);
    expect(pages.map(({ sequence }) => sequence)).toEqual([0, 1, 2]);
    expect(pages[2].position).toBe(3 * SAMPLES_PER_PACKET);
  });

  it('writes the same header pages as Android, checksum included', () => {
    const original = readPages(ANDROID_FILE);
    const rebuilt = readPages(rebuildOggOpus(ANDROID_FILE));
    expect(rebuilt[0].bytes).toEqual(original[0].bytes);
    expect(rebuilt[1].bytes).toEqual(original[1].bytes);
  });

  it('changes nothing when it runs again', () => {
    const rebuilt = rebuildOggOpus(ANDROID_FILE);
    expect(rebuildOggOpus(rebuilt)).toEqual(rebuilt);
  });

  it('leaves out a page that was cut when the app closed', () => {
    const cut = ANDROID_FILE.slice(0, -5);
    const pages = readPages(rebuildOggOpus(cut));
    expect(pages[2].position).toBe(2 * SAMPLES_PER_PACKET);
    expect(pages[2].flags).toBe(4);
  });

  it.each([60, 255, 600])('splits long recordings into valid pages (%i-byte packets)', size => {
    const packet = new Uint8Array(size).fill(7);
    packet[0] = 0x78; // one 20 ms frame
    const file = androidFileWith(packet, 120);
    const rebuilt = rebuildOggOpus(file);
    const pages = readPages(rebuilt);

    expect(audioOf(rebuilt)).toEqual(audioOf(file));
    expect(Math.max(...pages.map(({ segments }) => segments.length))).toBeLessThanOrEqual(255);
    expect(pages.at(-1)!.position).toBe(120 * SAMPLES_PER_PACKET);
  });

  it('refuses a file without audio', () => {
    expect(() => rebuildOggOpus(new Uint8Array())).toThrow('no audio');
  });
});

describe('rebuildOggFile', () => {
  it('leaves the file alone when it cannot be rebuilt', async () => {
    const write = jest.fn();
    jest
      .mocked(File)
      .mockImplementation(() => ({ bytes: async () => new Uint8Array([1, 2]), write }) as never);
    await expect(rebuildOggFile('file:///voice.ogg')).resolves.toBeUndefined();
    expect(write).not.toHaveBeenCalled();
  });
});
