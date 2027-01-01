import { ATTACHMENT_TYPES } from '@/constants';
import type { AttachmentFile } from '@/store/conversation/conversationTypes';
import type { PickedFile } from '@/store/conversation/sendMessageSlice';
import { ImageMetadata, Message } from '@/types';
import { isUnsentMessage } from './messageUtils';

// Attachments render grouped by type rather than in payload order: media, then
// audio, then files.
const VISUAL_MEDIA_TYPES = [
  ATTACHMENT_TYPES.IMAGE,
  ATTACHMENT_TYPES.VIDEO,
  ATTACHMENT_TYPES.IG_REEL,
];

// Audio and file bubbles hand the source to a native player or file path, so an
// attachment without one cannot render. Media is filtered where it is rendered,
// since an expired story shows a placeholder that needs no source. Locations carry
// coordinates instead of a source.

export const groupAttachmentsByType = (attachments: ImageMetadata[]) => {
  const ofType = (...types: string[]) =>
    attachments.filter(attachment => types.includes(attachment.fileType));

  return {
    media: ofType(...VISUAL_MEDIA_TYPES).sort(
      (a, b) => VISUAL_MEDIA_TYPES.indexOf(a.fileType) - VISUAL_MEDIA_TYPES.indexOf(b.fileType),
    ),
    recordings: ofType(ATTACHMENT_TYPES.AUDIO).filter(({ dataUrl }) => dataUrl),
    files: ofType(ATTACHMENT_TYPES.FILE).filter(({ dataUrl }) => dataUrl),
    locations: ofType(ATTACHMENT_TYPES.LOCATION),
  };
};

/** What the long-press menu can save to the gallery and share. */
export const getDownloadableUrls = (message: Message) => {
  const attachments = isUnsentMessage(message) ? [] : (message.attachments ?? []);
  const { media, recordings, files } = groupAttachmentsByType(attachments);
  const toUrls = (group: ImageMetadata[]) => group.flatMap(({ dataUrl }) => dataUrl || []);
  return { gallery: toUrls(media), all: toUrls([...media, ...recordings, ...files]) };
};

/**
 * The server takes the kind of attachment from this content type, not from the file itself. What is
 * not an image, audio or video goes to WhatsApp as a document, which keeps the original file. The
 * choice only matters there: a private note shows the photo.
 */
export const toAttachmentFile = (
  { uri, type, fileName, fileSize, isDocument }: PickedFile,
  isForWhatsApp: boolean,
): AttachmentFile => ({
  uri: uri ?? '',
  type: (isDocument && isForWhatsApp) || !type ? 'application/octet-stream' : type,
  fileName: fileName ?? '',
  fileSize,
  isForWhatsApp,
});
