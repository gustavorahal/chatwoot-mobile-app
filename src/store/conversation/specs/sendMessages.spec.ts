import { configureStore } from '@reduxjs/toolkit';
import { MESSAGE_STATUS } from '@/constants';
import { splitByFile } from '@/utils/messageUtils';
import { toAttachmentFile } from '@/utils/attachmentUtils';
import { conversationActions } from '../conversationActions';
import { ConversationService } from '../conversationService';
import type { PendingMessage, SendMessagePayload } from '../conversationTypes';
import unsentMessagesReducer, { failInterruptedMessages } from '../unsentMessagesSlice';

jest.mock('@/services/APIService', () => ({ apiService: {} }));
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@sentry/react-native', () => ({ captureException: jest.fn() }));
jest.mock('@/utils/photoFit', () => ({ fitPhoto: async (file: unknown) => file }));
jest.mock('../conversationService', () => ({ ConversationService: { sendMessage: jest.fn() } }));

const send = ConversationService.sendMessage as jest.Mock;

const payload = {
  conversationId: 7,
  message: 'Two options',
  private: false,
  sender: { id: 1 },
  contentAttributes: { inReplyTo: 55 },
} as SendMessagePayload;

const photos = ['a', 'b', 'c'].map(name =>
  toAttachmentFile(
    { uri: `file:///${name}.jpg`, type: 'image/jpeg', fileName: `${name}.jpg` },
    true,
  ),
);

const createStore = () =>
  configureStore({
    reducer: {
      auth: () => ({ user: { account_id: 1 } }),
      conversations: () => ({ entities: {} }),
      unsentMessages: unsentMessagesReducer,
    },
    middleware: getDefaultMiddleware => getDefaultMiddleware({ serializableCheck: false }),
  });

type Store = ReturnType<typeof createStore>;
const unsent = (store: Store) => Object.values(store.getState().unsentMessages.messages);
const names = (messages: PendingMessage[]) => messages.map(({ file }) => file?.fileName);
const sendPhotos = (store: Store) =>
  store.dispatch(conversationActions.sendMessages(splitByFile(payload, photos)) as never);

// The FormData of Node turns files into text.
class RecordedFormData {
  fields: Record<string, unknown> = {};
  append(name: string, value: unknown) {
    this.fields[name] = value;
  }
}
global.FormData = RecordedFormData as unknown as typeof FormData;

const sentFields = () => send.mock.calls.map(([, body]) => (body as RecordedFormData).fields);

const confirm = async (_: number, body: RecordedFormData) => ({
  id: send.mock.calls.length,
  conversation_id: 7,
  echo_id: body.fields.echo_id,
});

beforeEach(() => send.mockReset());

describe('sending several photos', () => {
  it('sends one message per photo, in order, with text and quoted reply on the first only', async () => {
    send.mockImplementation(confirm);
    const store = createStore();
    await sendPhotos(store);

    const fields = sentFields();
    expect(fields.map(field => (field['attachments[]'] as { name: string }).name)).toEqual([
      'a.jpg',
      'b.jpg',
      'c.jpg',
    ]);
    expect(fields.map(({ content }) => content)).toEqual(['Two options', undefined, undefined]);
    expect(fields.map(({ content_attributes: attributes }) => attributes)).toEqual([
      '{"in_reply_to":55}',
      undefined,
      undefined,
    ]);
    expect(new Set(fields.map(({ echo_id: echoId }) => echoId)).size).toBe(3);
    expect(unsent(store)).toEqual([]);
  });

  it('keeps only the photo that failed, ready to be retried', async () => {
    send
      .mockImplementationOnce(confirm)
      .mockRejectedValueOnce({ code: 'ERR_NETWORK' })
      .mockImplementationOnce(confirm);
    const store = createStore();
    await sendPhotos(store);

    expect(send).toHaveBeenCalledTimes(3);
    expect(names(unsent(store))).toEqual(['b.jpg']);
    expect(unsent(store)[0]).toMatchObject({
      status: MESSAGE_STATUS.FAILED,
      mayHaveBeenSent: false,
    });
  });

  it('waits for each photo, and keeps all of them if the app closes meanwhile', async () => {
    send.mockReturnValue(new Promise(() => {}));
    const store = createStore();
    sendPhotos(store);
    await new Promise(resolve => setTimeout(resolve));

    expect(send).toHaveBeenCalledTimes(1);
    const restored = Object.values(
      failInterruptedMessages(store.getState().unsentMessages).messages,
    );
    expect(names(restored)).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
    expect(restored.map(({ status }) => status)).toEqual(Array(3).fill(MESSAGE_STATUS.FAILED));
    // Only the first one left the phone, so only that one asks before sending again.
    expect(restored.map(({ mayHaveBeenSent }) => mayHaveBeenSent)).toEqual([true, false, false]);
    expect(restored.some(({ isQueued }) => isQueued)).toBe(false);
  });

  it('stops when the user signs out', async () => {
    const store = createStore();
    send.mockImplementationOnce(async (...args: [number, RecordedFormData]) => {
      store.dispatch({ type: 'auth/logout' });
      return confirm(...args);
    });
    await sendPhotos(store);

    expect(send).toHaveBeenCalledTimes(1);
    expect(unsent(store)).toEqual([]);
  });
});

describe('splitByFile', () => {
  it('keeps a message without files as it is', () => {
    expect(splitByFile(payload, [])).toEqual([payload]);
  });
});

describe('toAttachmentFile', () => {
  it('keeps the name of a photo sent as a document and hides that it is an image', () => {
    const file = toAttachmentFile(
      { uri: 'file:///art.png', type: 'image/png', fileName: 'art.png', isDocument: true },
      true,
    );
    expect(file).toMatchObject({ fileName: 'art.png', type: 'application/octet-stream' });
  });
});
