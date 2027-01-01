import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat, type ImageManipulatorContext } from 'expo-image-manipulator';

import { MAXIMUM_FILE_UPLOAD_SIZE } from '@/constants';
import type { AttachmentFile } from '@/store/conversation/conversationTypes';

const WHATSAPP_PHOTO_LIMIT = 5_000_000;
const UPLOAD_LIMIT = MAXIMUM_FILE_UPLOAD_SIZE * 1024 * 1024;

const QUALITIES = [0.95, 0.85, 0.75];
const SCALES = [1, 0.75, 0.5, 0.25];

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

// A 12 MP photo takes 48 MB of memory, too much to wait for the garbage collector.
const renderAndRelease = async (context: ImageManipulatorContext) => {
  try {
    return await context.renderAsync();
  } finally {
    context.release();
  }
};

const saveWithin = async (limit: number, source: string) => {
  const original = await renderAndRelease(ImageManipulator.manipulate(source));
  try {
    for (const scale of SCALES) {
      const width = Math.round(original.width * scale);
      const image = await renderAndRelease(ImageManipulator.manipulate(original).resize({ width }));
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
  } finally {
    original.release();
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
