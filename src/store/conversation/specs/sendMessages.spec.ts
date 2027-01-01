import { configureStore } from '@reduxjs/toolkit';
import { AxiosError } from 'axios';
import { File } from 'expo-file-system';
import { MESSAGE_STATUS } from '@/constants';
import { splitByFile } from '@/utils/messageUtils';
import { toAttachmentFile } from '@/utils/attachmentUtils';
import { fitPhoto } from '@/utils/photoFit';
import { conversationActions } from '../conversationActions';
import { ConversationService } from '../conversationService';
import type { PendingMessage, SendMessagePayload } from '../conversationTypes';
import unsentMessagesReducer, { failInterruptedMessages } from '../unsentMessagesSlice';

jest.mock('@/services/APIService', () => ({ apiService: {} }));
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@sentry/react-native', () => ({ captureException: jest.fn() }));
jest.mock('@/utils/photoFit', () => ({ fitPhoto: jest.fn() }));
jest.mock('expo-file-system', () => ({ File: jest.fn() }));
jest.mock('../conversationService', () => ({ ConversationService: { sendMessage: jest.fn() } }));

const send = ConversationService.sendMessage as jest.Mock;
const fit = fitPhoto as jest.Mock;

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

const noAnswer = (code: string) => new AxiosError('No answer', code);
const refused = Object.assign(new AxiosError('Refused', 'ERR_BAD_REQUEST'), {
  response: { data: { errors: ['Not supported'] } },
});

const missing = new Set<string>();
const deleted: string[] = [];

beforeEach(() => {
  send.mockReset();
  fit.mockReset().mockImplementation(async file => file);
  missing.clear();
  deleted.length = 0;
  (File as unknown as jest.Mock).mockImplementation((uri: string) => ({
    exists: !missing.has(uri),
    delete: () => deleted.push(uri),
  }));
});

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

  it.each([
    ['the server refused it', () => send.mockRejectedValueOnce(refused)],
    [
      'its file is gone',
      () => {
        missing.add('file:///b.jpg');
        send.mockRejectedValueOnce(noAnswer('ERR_NETWORK'));
      },
    ],
  ])('sends the others when %s', async (_, failSecond) => {
    send.mockImplementation(confirm).mockImplementationOnce(confirm);
    failSecond();
    const store = createStore();
    await sendPhotos(store);

    expect(send).toHaveBeenCalledTimes(3);
    expect(names(unsent(store))).toEqual(['b.jpg']);
    expect(unsent(store)[0]).toMatchObject({
      status: MESSAGE_STATUS.FAILED,
      mayHaveBeenSent: false,
    });
  });

  it('sends the others when one cannot be shrunk', async () => {
    send.mockImplementation(confirm);
    fit.mockRejectedValueOnce(new Error('The photo does not fit the size limit'));
    const store = createStore();
    await sendPhotos(store);

    expect(send).toHaveBeenCalledTimes(2);
    expect(names(unsent(store))).toEqual(['a.jpg']);
  });

  it.each([
    ['ERR_NETWORK', false],
    ['ECONNABORTED', true],
  ])('stops at %s and leaves the rest ready to be retried', async (code, mayHaveBeenSent) => {
    send.mockImplementationOnce(confirm).mockRejectedValueOnce(noAnswer(code));
    const store = createStore();
    await sendPhotos(store);

    expect(send).toHaveBeenCalledTimes(2);
    const left = unsent(store);
    expect(names(left)).toEqual(['b.jpg', 'c.jpg']);
    expect(left.map(({ status }) => status)).toEqual(Array(2).fill(MESSAGE_STATUS.FAILED));
    expect(left.map(message => !!message.mayHaveBeenSent)).toEqual([mayHaveBeenSent, false]);
    expect(left.some(({ isQueued }) => isQueued)).toBe(false);
  });

  it('brings nothing back when the user signs out and the connection drops', async () => {
    const store = createStore();
    send.mockImplementationOnce(async () => {
      store.dispatch({ type: 'auth/logout' });
      throw noAnswer('ERR_NETWORK');
    });
    await sendPhotos(store);

    expect(unsent(store)).toEqual([]);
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

describe('the smaller copy of a photo', () => {
  const sendOne = (store: Store) =>
    store.dispatch(
      conversationActions.sendMessages(splitByFile(payload, [photos[0]])) as never,
    ) as Promise<void>;

  beforeEach(() => {
    fit.mockImplementation(async file => ({ ...file, uri: 'file:///cache/smaller.jpg' }));
  });

  it('is deleted after it is sent', async () => {
    send.mockImplementation(confirm);
    await sendOne(createStore());
    expect(deleted).toEqual(['file:///cache/smaller.jpg']);
  });

  it('is deleted after a failure, and the retry uses the original', async () => {
    send.mockRejectedValueOnce(noAnswer('ERR_NETWORK'));
    const store = createStore();
    await sendOne(store);

    expect(deleted).toEqual(['file:///cache/smaller.jpg']);
    expect(unsent(store)[0].file?.uri).toBe('file:///a.jpg');
  });

  it('does not change the outcome when it cannot be deleted', async () => {
    (File as unknown as jest.Mock).mockImplementation(() => ({
      delete: () => {
        throw new Error('Already gone');
      },
    }));
    send.mockImplementation(confirm);
    const store = createStore();
    await sendOne(store);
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

  it('keeps the photo an image in a private note, even if it was marked as a document', () => {
    const file = toAttachmentFile(
      { uri: 'file:///a.png', type: 'image/png', isDocument: true },
      false,
    );
    expect(file.type).toBe('image/png');
  });
});
