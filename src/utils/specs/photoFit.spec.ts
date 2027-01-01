import { ImageManipulator } from 'expo-image-manipulator';
import { File } from 'expo-file-system';
import type { AttachmentFile } from '@/store/conversation/conversationTypes';
import { fitPhoto, needsFitting } from '../photoFit';

jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: jest.fn() },
  SaveFormat: { JPEG: 'jpeg' },
}));
jest.mock('expo-file-system', () => ({ File: jest.fn() }));

const MB = 1_000_000;

const photo = (overrides: Partial<AttachmentFile> = {}): AttachmentFile => ({
  uri: 'file:///photo.jpg',
  type: 'image/jpeg',
  fileName: 'photo.jpg',
  fileSize: 2 * MB,
  isForWhatsApp: true,
  ...overrides,
});

describe('needsFitting', () => {
  it.each([
    ['a small JPEG', {}, false],
    ['a small PNG', { type: 'image/png' }, false],
    ['a JPEG over the WhatsApp limit', { fileSize: 6 * MB }, true],
    ['a HEIC of any size', { type: 'image/heic' }, true],
    ['a WebP of any size', { type: 'image/webp' }, true],
    [
      'a large photo sent as a document',
      { type: 'application/octet-stream', fileSize: 9 * MB },
      false,
    ],
    ['a Photoshop file', { type: 'image/vnd.adobe.photoshop', fileSize: 9 * MB }, false],
    ['a large video', { type: 'video/mp4', fileSize: 9 * MB }, false],
    ['a 6 MB photo outside WhatsApp', { isForWhatsApp: false, fileSize: 6 * MB }, false],
    ['a WebP outside WhatsApp', { isForWhatsApp: false, type: 'image/webp' }, false],
    ['a 30 MB photo outside WhatsApp', { isForWhatsApp: false, fileSize: 30 * MB }, true],
  ])('%s', (_, overrides, expected) => {
    expect(needsFitting(photo(overrides))).toBe(expected);
  });
});

describe('fitPhoto', () => {
  const sizes: Record<string, number> = {};
  const deleted: string[] = [];

  /** Every saved file takes `bytesPerPixel` bytes at full quality, and less below it. */
  const mockCamera = (bytesPerPixel: number) => {
    const image = (width: number) => ({
      width,
      release: jest.fn(),
      saveAsync: async ({ compress }: { compress: number }) => {
        const uri = `file:///${width}-${compress}.jpg`;
        sizes[uri] = width * width * bytesPerPixel * compress;
        return { uri };
      },
    });
    (ImageManipulator.manipulate as jest.Mock).mockImplementation(() => {
      let width = 4000;
      const context = {
        resize: (size: { width: number }) => {
          width = size.width;
          return context;
        },
        renderAsync: async () => image(width),
        release: jest.fn(),
      };
      return context;
    });
  };

  beforeEach(() => {
    deleted.length = 0;
    (File as unknown as jest.Mock).mockImplementation((uri: string) => ({
      size: sizes[uri],
      delete: () => deleted.push(uri),
    }));
  });

  it('sends a photo that already fits untouched', async () => {
    const file = photo();
    expect(await fitPhoto(file)).toBe(file);
    expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
  });

  it('lowers the quality before the dimensions, and keeps only the file it uses', async () => {
    mockCamera(0.36);
    const fitted = await fitPhoto(photo({ type: 'image/heic', fileName: 'IMG.1.heic' }));
    expect(fitted).toMatchObject({
      uri: 'file:///4000-0.85.jpg',
      type: 'image/jpeg',
      fileName: 'IMG.1.jpg',
    });
    expect(deleted).toEqual(['file:///4000-0.95.jpg']);
  });

  it('reduces the dimensions when the quality alone is not enough', async () => {
    mockCamera(0.5);
    expect((await fitPhoto(photo({ fileSize: 9 * MB }))).uri).toBe('file:///3000-0.95.jpg');
  });

  it('fails when nothing fits, so the message can be retried or deleted', async () => {
    mockCamera(100);
    await expect(fitPhoto(photo({ fileSize: 9 * MB }))).rejects.toThrow();
  });
});
