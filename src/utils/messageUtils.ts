import { ATTACHMENT_TYPES, MESSAGE_TYPES, MESSAGE_STATUS, SENDER_TYPES } from '@/constants';
import { AttachmentFile, SendMessagePayload } from '@/store/conversation/conversationTypes';
import type { PendingMessage, MessageBuilderPayload } from '@/store/conversation/conversationTypes';
import type { Message } from '@/types';
import i18n from '@/i18n';
import { hasOneDayPassed } from './dateTimeUtils';

export const getUuid = () =>
  'xxxxxxxx4xxx'.replace(/[xy]/g, c => {
    // eslint-disable-next-line no-bitwise
    const r = (Math.random() * 16) | 0;
    // eslint-disable-next-line no-bitwise
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });

const getAttachmentType = (mimeType?: string) => {
  const kind = mimeType?.split('/')[0];
  const { IMAGE, AUDIO, VIDEO, FILE } = ATTACHMENT_TYPES;
  return [IMAGE, AUDIO, VIDEO].find(type => type === kind) ?? FILE;
};

export const getFileTypeName = (fileType?: string) =>
  fileType ? i18n.t(`CONVERSATION.FILE_TYPES.${fileType}`, { defaultValue: fileType }) : '';

export const createPendingMessage = (data: SendMessagePayload): PendingMessage => {
  const timestamp = Math.floor(new Date().getTime() / 1000);
  const tempMessageId = getUuid();

  const { message, file, sender } = data;
  // With its type and location, a file that fails to send can still be seen or played.
  const tempAttachments = file && [
    { id: tempMessageId, fileType: getAttachmentType(file.type), dataUrl: file.uri },
  ];
  const pendingMessage = {
    ...data,
    content: message || null,
    id: tempMessageId,
    echoId: tempMessageId,
    status: MESSAGE_STATUS.PROGRESS,
    createdAt: timestamp,
    messageType: MESSAGE_TYPES.OUTGOING,
    attachments: tempAttachments ?? null,
    // The sender in the payload has no type, so the message cannot be attributed to the current
    // user once it leaves the progress state. Stamp it here so a failed message stays on the right.
    senderId: sender?.id,
    senderType: SENDER_TYPES.USER,
  };

  return pendingMessage;
};

/** WhatsApp only receives the first file of a message, so each file goes in its own message. */
export const splitByFile = (
  payload: SendMessagePayload,
  files: AttachmentFile[],
): SendMessagePayload[] => {
  if (files.length === 0) return [payload];
  const [first, ...others] = files;
  return [
    { ...payload, file: first },
    ...others.map(file => ({ ...payload, file, message: '', contentAttributes: undefined })),
  ];
};

/**
 * A failed message falls into one of two cases:
 * 1. It failed in the app itself (large attachment, no network). The message never reached the
 *    server, so it has no external error and has to be created again.
 * 2. It reached the server but the channel failed to deliver it (user blocked the account, provider
 *    outage). It has an external error and is retried through the retry endpoint.
 */
export const hasMessageFailedWithExternalError = (message: Message | PendingMessage): boolean => {
  const { status } = message;
  const externalError = (message as Message).contentAttributes?.externalError ?? '';
  return status === MESSAGE_STATUS.FAILED && externalError !== '';
};

/**
 * @param canSendPublicReply Whether the conversation still accepts public replies. The reply window
 *   is measured from the contact's last message, while the age check below is measured from when
 *   the message was queued, so a recent failure can sit outside a closed window.
 */
export const canRetryMessage = (message: Message, canSendPublicReply = true): boolean => {
  const { status, content, attachments, createdAt, private: isPrivate } = message;
  // The server only retries recent messages. One that never left the app has no such limit.
  const isTooOld = !isUnsentMessage(message) && hasOneDayPassed(createdAt);
  if (status !== MESSAGE_STATUS.FAILED || isTooOld) {
    return false;
  }
  // A public reply cannot be delivered once the reply window has closed. Private notes never leave
  // the dashboard, so the window does not apply to them.
  if (!isPrivate && !canSendPublicReply) {
    return false;
  }
  return !!content || !!attachments?.length;
};

/** The app created the message and the server has not confirmed it. */
export const isUnsentMessage = ({
  id,
  echoId,
}: Pick<Message | PendingMessage, 'id' | 'echoId'>): boolean =>
  typeof id === 'string' && id === echoId;

export const buildCreatePayload = (data: PendingMessage): MessageBuilderPayload => {
  let payload;
  const {
    message,
    file,
    private: isPrivate,
    echoId,
    ccEmails,
    bccEmails,
    contentAttributes,
    templateParams,
    toEmails,
  } = data;
  if (file) {
    payload = new FormData();
    if (message) {
      payload.append('content', message);
    }
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-expect-error
    payload.append('attachments[]', {
      uri: file.uri,
      name: file.fileName,
      type: file.type,
    });
    if (file.isVoiceMessage) {
      payload.append('is_voice_message', 'true');
    }
    payload.append('private', isPrivate.toString());
    payload.append('echo_id', echoId);
    payload.append('cc_emails', ccEmails || '');
    payload.append('bcc_emails', bccEmails || '');

    if (toEmails) {
      payload.append('to_emails', toEmails);
    }
    if (contentAttributes) {
      const { inReplyTo, ...rest } = contentAttributes;
      payload.append(
        'content_attributes',
        JSON.stringify({ ...rest, ...(inReplyTo ? { in_reply_to: inReplyTo } : {}) }),
      );
    }
  } else {
    const { inReplyTo, ...restAttributes } = contentAttributes || {};
    payload = {
      content: message,
      private: isPrivate,
      echo_id: echoId,
      content_attributes: {
        ...restAttributes,
        ...(inReplyTo ? { in_reply_to: inReplyTo } : {}),
      },
      cc_emails: ccEmails,
      bcc_emails: bccEmails,
      template_params: templateParams,
    };
  }
  return payload;
};
