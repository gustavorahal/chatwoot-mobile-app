import * as Crypto from 'expo-crypto';
import { File, Paths } from 'expo-file-system';

import { iosNeedsConversion, type AudioAttachmentSource } from '@/utils/audioSource';
import { getUuid } from '@/utils/messageUtils';

const download = async (url: string) => {
  const key = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, url);
  const file = new File(Paths.cache, `audio_${key}`);
  if (!file.exists) {
    // Under another name until it is complete.
    const partial = new File(Paths.cache, `audio_${key}.${getUuid()}`);
    await File.downloadFileAsync(url, partial);
    await partial.move(file, { overwrite: true });
  }
  return file.uri;
};

/**
 * Android plays every format, but it cannot tell how long an Ogg stream is, and then the progress
 * cannot be shown. It can for a file on the phone. Formats that iOS plays by itself tell their
 * length in a stream too.
 */
export const preparePlayableAudio = async (source: AudioAttachmentSource): Promise<string> => {
  const { dataUrl } = source;
  if (!dataUrl.startsWith('http') || iosNeedsConversion(source) === false) return dataUrl;
  return download(dataUrl).catch(() => dataUrl);
};

export const convertAacToWav = async (inputPath: string): Promise<string> => {
  return '';
};
