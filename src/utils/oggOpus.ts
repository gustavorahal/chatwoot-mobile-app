import { File } from 'expo-file-system';
import * as Sentry from '@sentry/react-native';

/**
 * Android's recorder writes Ogg files that players accept and WhatsApp rejects: page positions are
 * one packet behind and the last page is not marked as the end. This builds the pages again around
 * the same Opus packets, so the audio itself does not change.
 */
const HEADER_SIZE = 27;
const SAMPLES_PER_MS = 48; // Ogg Opus positions always count at 48 kHz
const PACKETS_PER_PAGE = 50;
const MAX_SEGMENTS = 255;
const FIRST_PAGE = 2;
const LAST_PAGE = 4;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index << 24;
  for (let bit = 0; bit < 8; bit++) value = (value << 1) ^ (value < 0 ? 0x04c11db7 : 0);
  return value >>> 0;
});

const checksum = (bytes: Uint8Array) => {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) {
    crc = (crc << 8) ^ CRC_TABLE[(crc >>> 24) ^ bytes[i]];
  }
  return crc >>> 0;
};

const isPageAt = (file: Uint8Array, offset: number) =>
  String.fromCharCode(...file.subarray(offset, offset + 4)) === 'OggS';

/** A recording that was cut short can end in the middle of a page, which is left out. */
const readPackets = (file: Uint8Array) => {
  const packets: Uint8Array[] = [];
  let unfinished: number[] = [];
  let offset = 0;
  while (isPageAt(file, offset)) {
    const dataStart = offset + HEADER_SIZE + file[offset + 26];
    const segments = file.subarray(offset + HEADER_SIZE, dataStart);
    const pageEnd = segments.reduce((end, size) => end + size, dataStart);
    if (pageEnd > file.length) break;
    let position = dataStart;
    segments.forEach(size => {
      unfinished.push(...file.subarray(position, position + size));
      position += size;
      if (size === 255) return;
      packets.push(Uint8Array.from(unfinished));
      unfinished = [];
    });
    offset = pageEnd;
  }
  return packets;
};

/** The first byte of a packet holds its frame size and frame count (RFC 6716, section 3.1). */
const countSamples = (packet: Uint8Array) => {
  const config = packet[0] >> 3;
  const frameCode = packet[0] & 3;
  let frameMs = [2.5, 5, 10, 20][config % 4];
  if (config < 12) frameMs = [10, 20, 40, 60][config % 4];
  else if (config < 16) frameMs = [10, 20][config % 2];
  const frames = [1, 2, 2, packet[1] & 63][frameCode];
  return frames * frameMs * SAMPLES_PER_MS;
};

const segmentsOf = (packet: Uint8Array) => [
  ...Array<number>(Math.floor(packet.length / 255)).fill(255),
  packet.length % 255,
];

type Page = { packets: Uint8Array[]; segments: number[]; position: number };

const writePage = (page: Page, flags: number, serial: number, sequence: number) => {
  const dataStart = HEADER_SIZE + page.segments.length;
  const bytes = new Uint8Array(page.packets.reduce((size, { length }) => size + length, dataStart));
  const view = new DataView(bytes.buffer);
  bytes.set([0x4f, 0x67, 0x67, 0x53, 0, flags]); // "OggS", version, flags
  view.setUint32(6, page.position, true); // the upper half stays 0 for the first 24 hours
  view.setUint32(14, serial, true);
  view.setUint32(18, sequence, true);
  bytes[26] = page.segments.length;
  bytes.set(page.segments, HEADER_SIZE);
  let offset = dataStart;
  page.packets.forEach(packet => {
    bytes.set(packet, offset);
    offset += packet.length;
  });
  view.setUint32(22, checksum(bytes), true);
  return bytes;
};

export const rebuildOggOpus = (file: Uint8Array): Uint8Array => {
  const [head, tags, ...audio] = readPackets(file);
  if (!audio.length) throw new Error('The Ogg file has no audio');

  const pages: Page[] = [head, tags].map(packet => ({
    packets: [packet],
    segments: segmentsOf(packet),
    position: 0,
  }));
  let position = 0;
  let page: Page | undefined;
  audio.forEach(packet => {
    const segments = segmentsOf(packet);
    const isFull =
      page &&
      (page.packets.length === PACKETS_PER_PAGE ||
        page.segments.length + segments.length > MAX_SEGMENTS);
    if (!page || isFull) {
      page = { packets: [], segments: [], position };
      pages.push(page);
    }
    position += countSamples(packet);
    page.packets.push(packet);
    page.segments.push(...segments);
    page.position = position;
  });

  const serial = new DataView(file.buffer, file.byteOffset).getUint32(14, true);
  const written = pages.map((current, index) => {
    const flags = (index === 0 ? FIRST_PAGE : 0) | (index === pages.length - 1 ? LAST_PAGE : 0);
    return writePage(current, flags, serial, index);
  });
  const result = new Uint8Array(written.reduce((size, { length }) => size + length, 0));
  let offset = 0;
  written.forEach(bytes => {
    result.set(bytes, offset);
    offset += bytes.length;
  });
  return result;
};

/** Rebuilds a recording in place. Running it again on the same file changes nothing. */
export const rebuildOggFile = async (uri: string) => {
  try {
    const file = new File(uri);
    file.write(rebuildOggOpus(await file.bytes()));
  } catch (error) {
    // The original still reaches the server, which reports the failure in the conversation.
    Sentry.captureException(error);
  }
};
