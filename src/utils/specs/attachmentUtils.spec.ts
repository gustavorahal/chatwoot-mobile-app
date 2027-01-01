import { ATTACHMENT_TYPES } from '@/constants';
import type { ImageMetadata, Message } from '@/types';
import { getDownloadableUrls, groupAttachmentsByType } from '../attachmentUtils';

const attachment = (fileType: string, dataUrl: string | null, id: number) =>
  ({ fileType, dataUrl, id }) as unknown as ImageMetadata;

describe('groupAttachmentsByType', () => {
  it('keeps media without a source, so an expired story still reaches its placeholder', () => {
    const withSource = attachment(ATTACHMENT_TYPES.IMAGE, 'https://cdn/1.png', 1);
    const withoutSource = attachment(ATTACHMENT_TYPES.IMAGE, null, 2);

    expect(groupAttachmentsByType([withSource, withoutSource]).media).toEqual([
      withSource,
      withoutSource,
    ]);
  });

  it('drops audio and files without a source', () => {
    const grouped = groupAttachmentsByType([
      attachment(ATTACHMENT_TYPES.AUDIO, null, 1),
      attachment(ATTACHMENT_TYPES.FILE, null, 2),
    ]);

    expect(grouped.recordings).toEqual([]);
    expect(grouped.files).toEqual([]);
  });

  it('keeps a location, which carries coordinates instead of a source', () => {
    const location = attachment(ATTACHMENT_TYPES.LOCATION, null, 1);

    expect(groupAttachmentsByType([location]).locations).toEqual([location]);
  });

  it('keeps images ahead of videos', () => {
    const video = attachment(ATTACHMENT_TYPES.VIDEO, 'https://cdn/1.mp4', 1);
    const image = attachment(ATTACHMENT_TYPES.IMAGE, 'https://cdn/2.png', 2);

    expect(groupAttachmentsByType([video, image]).media).toEqual([image, video]);
  });
});

describe('getDownloadableUrls', () => {
  const attachments = [
    attachment(ATTACHMENT_TYPES.FILE, 'https://cdn/quote.pdf', 1),
    attachment(ATTACHMENT_TYPES.IMAGE, 'https://cdn/photo.jpg', 2),
    attachment(ATTACHMENT_TYPES.IMAGE, null, 3),
  ];

  it('saves photos to the gallery and shares every file', () => {
    expect(getDownloadableUrls({ id: 1, attachments } as Message)).toEqual({
      gallery: ['https://cdn/photo.jpg'],
      all: ['https://cdn/photo.jpg', 'https://cdn/quote.pdf'],
    });
  });

  it('offers nothing for a message that is not on the server yet', () => {
    const unsent = { id: 'local', echoId: 'local', attachments } as unknown as Message;
    expect(getDownloadableUrls(unsent)).toEqual({ gallery: [], all: [] });
  });
});
