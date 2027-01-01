import { MESSAGE_STATUS, MESSAGE_TYPES } from '@/constants';
import type { Conversation } from '@/types/Conversation';
import type { PendingMessage } from '../conversationTypes';
import conversationReducer, {
  addOrUpdateMessage,
  clearAllConversations,
  addConversation,
  removeUnsentMessage,
} from '../conversationSlice';
import unsentMessagesReducer, {
  clearRecordingDraft,
  saveRecordingDraft,
  failInterruptedMessages,
  restoreUnsentMessages,
} from '../unsentMessagesSlice';

jest.mock('@/services/APIService', () => ({ apiService: {} }));
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@sentry/react-native', () => ({ captureException: jest.fn() }));

const ACCOUNT_ID = 1;

const conversation = (overrides = {}) =>
  ({
    id: 7,
    accountId: ACCOUNT_ID,
    messages: [
      { id: 100, createdAt: 10 },
      { id: 101, createdAt: 30 },
    ],
    ...overrides,
  }) as unknown as Conversation;

const unsent = (overrides = {}) =>
  ({
    id: 'local-1',
    echoId: 'local-1',
    accountId: ACCOUNT_ID,
    conversationId: 7,
    createdAt: 20,
    messageType: MESSAGE_TYPES.OUTGOING,
    status: MESSAGE_STATUS.FAILED,
    file: { uri: 'file:///voice.ogg', originalPath: '/voice.ogg' },
    ...overrides,
  }) as unknown as PendingMessage;

const INIT = { type: '@@INIT' };
type Action = Parameters<typeof conversationReducer>[1];
const initial = {
  auth: { user: { account_id: ACCOUNT_ID } } as never,
  conversations: conversationReducer(undefined, INIT),
  unsentMessages: unsentMessagesReducer(undefined, INIT),
};
const run = (actions: Action[], start = initial) =>
  actions.reduce(
    (state, action) =>
      restoreUnsentMessages({
        ...state,
        conversations: conversationReducer(state.conversations, action),
        unsentMessages: unsentMessagesReducer(state.unsentMessages, action),
      }),
    start,
  );
const messageIds = (state: typeof initial) =>
  state.conversations.entities[7]?.messages.map(({ id }) => id);

describe('unsent messages', () => {
  it('survive a refresh of the conversation list, in their place', () => {
    const state = run([
      addConversation(conversation()),
      addOrUpdateMessage(unsent()),
      clearAllConversations(),
      addConversation(conversation()),
    ]);
    expect(messageIds(state)).toEqual([100, 'local-1', 101]);
  });

  it('are kept when the upload fails while the conversation is not loaded', () => {
    const state = run([
      addConversation(conversation()),
      addOrUpdateMessage(unsent({ status: MESSAGE_STATUS.PROGRESS })),
      clearAllConversations(),
      addOrUpdateMessage(unsent()),
      addConversation(conversation()),
    ]);
    expect(state.conversations.entities[7].messages[1].status).toBe(MESSAGE_STATUS.FAILED);
  });

  it('are replaced by the message that the server confirms', () => {
    const state = run([
      addConversation(conversation()),
      addOrUpdateMessage(unsent()),
      addOrUpdateMessage({ id: 102, echoId: 'local-1', conversationId: 7, createdAt: 20 }),
      clearAllConversations(),
      addConversation(conversation()),
    ]);
    expect(state.unsentMessages.messages).toEqual({});
    expect(messageIds(state)).toEqual([100, 101]);
  });

  it('do not show up in the same conversation number of another account', () => {
    const state = run([
      addOrUpdateMessage(unsent({ accountId: 2 })),
      addConversation(conversation()),
      addOrUpdateMessage(unsent({ accountId: 2 })),
    ]);
    expect(messageIds(state)).toEqual([100, 101]);
    expect(Object.keys(state.unsentMessages.messages)).toEqual(['local-1']);
  });

  it('can be deleted', () => {
    const state = run([
      addConversation(conversation()),
      addOrUpdateMessage(unsent()),
      removeUnsentMessage({ conversationId: 7, id: 'local-1' }),
    ]);
    expect(messageIds(state)).toEqual([100, 101]);
    expect(state.unsentMessages.messages).toEqual({});
  });

  it('are forgotten on logout', () => {
    const state = run([addOrUpdateMessage(unsent()), { type: 'auth/logout' } as Action]);
    expect(state.unsentMessages.messages).toEqual({});
  });

  it('include the recording that was in progress when the app closed', () => {
    const draft = unsent({ status: MESSAGE_STATUS.PROGRESS });
    const recording = run([addConversation(conversation()), saveRecordingDraft(draft)]);
    expect(messageIds(recording)).toEqual([100, 101]);

    const { recordingDraft, messages } = failInterruptedMessages(recording.unsentMessages);
    expect(recordingDraft).toBeUndefined();
    expect(messages['local-1']).toMatchObject({
      status: MESSAGE_STATUS.FAILED,
      mayHaveBeenSent: false,
    });

    const closed = run([clearRecordingDraft()], recording);
    expect(failInterruptedMessages(closed.unsentMessages).messages).toEqual({});
  });

  it('can be retried after the app closed during the upload', () => {
    const saved = failInterruptedMessages({
      messages: { 'local-1': unsent({ status: MESSAGE_STATUS.PROGRESS }) },
    });
    expect(saved.messages['local-1']).toMatchObject({
      status: MESSAGE_STATUS.FAILED,
      mayHaveBeenSent: true,
    });

    const stale = conversationReducer(
      conversationReducer(undefined, addConversation(conversation())),
      addOrUpdateMessage(unsent({ status: MESSAGE_STATUS.PROGRESS })),
    );
    const state = restoreUnsentMessages({
      ...initial,
      conversations: stale,
      unsentMessages: saved,
    });
    expect(
      state.conversations.entities[7].messages.find(({ id }) => `${id}` === 'local-1'),
    ).toMatchObject({ status: MESSAGE_STATUS.FAILED });
  });
});
