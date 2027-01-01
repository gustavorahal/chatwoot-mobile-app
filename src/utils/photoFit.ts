import { File } from 'expo-file-system';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat, type ImageManipulatorContext } from 'expo-image-manipulator';

import { MAXIMUM_FILE_UPLOAD_SIZE } from '@/constants';
import type { AttachmentFile } from '@/store/conversation/conversationTypes';

const WHATSAPP_PHOTO_LIMIT = 5_000_000;
const UPLOAD_LIMIT = MAXIMUM_FILE_UPLOAD_SIZE * 1024 * 1024;

const QUALITIES = [0.95, 0.85, 0.75];
// Long side in pixels. The 50 and 200 MP photos of Samsung phones are exact multiples of the first
// one, so they can be decoded straight at that size.
const SIDES = [4080, 3060, 2040, 1020];

type PhotoFile = Pick<AttachmentFile, 'fileSize' | 'isForWhatsApp'> & { type?: string };

/** Leaves out formats such as SVG or Photoshop files, which are artwork and not photos. */
export const isPhoto = (type?: string) =>
  /^image\/(jpe?g|png|gif|bmp|webp|hei[cf])$/.test(type ?? '');

const isAcceptedByWhatsApp = (type?: string) => /^image\/(jpe?g|png)$/.test(type ?? '');

const getLimit = ({ isForWhatsApp }: PhotoFile) =>
  isForWhatsApp ? WHATSAPP_PHOTO_LIMIT : UPLOAD_LIMIT;

export const needsFitting = (file: PhotoFile) =>
  isPhoto(file.type) &&
  ((file.fileSize ?? 0) > getLimit(file) ||
    (!!file.isForWhatsApp && !isAcceptedByWhatsApp(file.type)));

/** Loads the photo already reduced: a whole one of 200 MP would take 800 MB of memory. */
const loadPhoto = async (uri: string, side: number) => {
  const loaded = await Image.loadAsync({ uri }, { maxWidth: side, maxHeight: side });
  let context: ImageManipulatorContext | undefined;
  try {
    // Only the first frame of an animation can be saved as a JPEG, and it has to come from the file.
    context = ImageManipulator.manipulate(loaded.isAnimated ? uri : loaded);
    return await context.renderAsync();
  } finally {
    context?.release();
    loaded.release();
  }
};

const saveWithin = async (limit: number, source: string) => {
  for (const side of SIDES) {
    const image = await loadPhoto(source, side);
    try {
      for (const compress of QUALITIES) {
        const { uri } = await image.saveAsync({ format: SaveFormat.JPEG, compress });
        const saved = new File(uri);
        if (saved.size <= limit) return { uri, fileSize: saved.size };
        saved.delete();
      }
    } finally {
      image.release();
    }
  }
  throw new Error('The photo does not fit the size limit');
};

/** Turns a photo that the channel would refuse into the best JPEG that it accepts. */
export const fitPhoto = async (file: AttachmentFile): Promise<AttachmentFile> => {
  if (!needsFitting(file)) return file;
  return {
    ...file,
    ...(await saveWithin(getLimit(file), file.uri)),
    type: 'image/jpeg',
    fileName: `${file.fileName.replace(/\.\w+$/, '')}.jpg`,
  };
};
