import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { configureStore } from '@reduxjs/toolkit';
import { range } from 'lodash';

import type { RootState } from '@/store';
import type { Conversation, Message } from '@/types';
import { showToast } from '@/utils/toastUtils';
import { catchUp, refreshConversations, refreshCurrentChat } from '../catchUp';
import { conversationActions } from '../conversationActions';
import filterReducer, { setFilters } from '../conversationFilterSlice';
import { ConversationService } from '../conversationService';
import conversationReducer, {
  addConversation,
  addOrUpdateMessage,
  clearAllConversations,
} from '../conversationSlice';
import type { ConversationPayload, MessagesPayload } from '../conversationTypes';
import { openChat, showChat, type OpenChat } from '../openChats';

jest.mock('@sentry/react-native', () => ({ captureException: jest.fn() }));
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@/utils/toastUtils', () => ({ showToast: jest.fn() }));
jest.mock('@/utils/oggOpus', () => ({ rebuildOggFile: jest.fn() }));
jest.mock('../conversationService', () => ({
  ConversationService: {
    getConversations: jest.fn(),
    fetchConversation: jest.fn(),
    fetchPreviousMessages: jest.fn(),
    markMessageRead: jest.fn(),
  },
}));

const service = jest.mocked(ConversationService);

const message = (id: number, overrides = {}) =>
  ({ id, conversationId: 7, createdAt: id, status: 'sent', ...overrides }) as Message;
const messages = (from: number, to: number) => range(from, to + 1).map(id => message(id));
const conversation = (id: number, overrides = {}) =>
  ({ id, status: 'open', messages: [], unreadCount: 0, ...overrides }) as unknown as Conversation;

const build = () =>
  configureStore({
    reducer: {
      auth: (state = { user: { id: 1, account_id: 1 } }) => state,
      conversationFilter: filterReducer,
      conversations: conversationReducer,
    },
  });

let store: ReturnType<typeof build>;
let onServer: Message[];
let listed: Conversation[];
let chat: OpenChat;
let leaveChats: (() => void)[];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const dispatch = (action: any) => store.dispatch(action);
const conversations = () => (store.getState() as unknown as RootState).conversations;
const heldIds = (id = 7) => conversations().entities[id]?.messages.map(m => m.id);
const settle = () => jest.advanceTimersByTimeAsync(1000);
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => (resolve = done));
  return { promise, resolve };
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  AppState.currentState = 'active';
  store = build();
  onServer = [];
  listed = [];
  chat = { conversationId: 7, isSearch: false };
  leaveChats = [];
  service.getConversations.mockImplementation(
    async ({ page }: ConversationPayload) =>
      ({ conversations: page === 1 ? listed : [], meta: {} }) as never,
  );
  service.fetchConversation.mockImplementation(async id => ({ conversation: conversation(id) }));
  service.markMessageRead.mockImplementation(
    async ({ conversationId }) => ({ conversationId, unreadCount: 0 }) as never,
  );
  // Answers like the MessageFinder of the server.
  service.fetchPreviousMessages.mockImplementation(
    async ({ conversationId, afterId, beforeId }: MessagesPayload) => {
      const found = onServer.filter(
        ({ id }) => id >= (afterId ?? 0) && id < (beforeId ?? Infinity),
      );
      const page = afterId == null ? found.slice(-20) : found.slice(0, 1000);
      return { conversationId, messages: page, meta: {} } as never;
    },
  );
});

afterEach(() => {
  leaveChats.forEach(leave => leave());
  jest.useRealTimers();
});

const enter = (entered: OpenChat) => leaveChats.push(openChat(entered), showChat(entered));
const openChatWith = (held: Message[], overrides = {}) => {
  dispatch(addConversation(conversation(7, { messages: held, ...overrides })));
  enter(chat);
};

describe('catchUp', () => {
  it('runs once for calls that come together', async () => {
    openChatWith([]);
    dispatch(catchUp());
    dispatch(catchUp());
    dispatch(catchUp({ hasNetworkChanged: false }));
    await settle();

    expect(service.getConversations).toHaveBeenCalledTimes(1);
    expect(service.fetchConversation).toHaveBeenCalledTimes(1);
    expect(service.fetchPreviousMessages).toHaveBeenCalledTimes(1);
  });

  it('runs once more for calls that come while it runs', async () => {
    const first = deferred<never>();
    service.getConversations.mockReturnValueOnce(first.promise);
    dispatch(catchUp());
    await settle();
    dispatch(catchUp());
    dispatch(catchUp());
    await settle();
    expect(service.getConversations).toHaveBeenCalledTimes(1);

    first.resolve({ conversations: [], meta: {} } as never);
    await settle();
    expect(service.getConversations).toHaveBeenCalledTimes(2);
  });

  it('does not wait for requests of the previous network', async () => {
    service.getConversations.mockReturnValueOnce(new Promise(() => {}));
    dispatch(catchUp());
    await settle();
    listed = [conversation(1)];
    dispatch(catchUp({ hasNetworkChanged: true }));
    await settle();

    expect(conversations().ids).toEqual([1]);
  });

  it('does nothing in the background, where a fetched message would count as read', async () => {
    openChatWith([]);
    AppState.currentState = 'background';
    dispatch(catchUp());
    await settle();

    expect(service.getConversations).not.toHaveBeenCalled();
    expect(service.fetchConversation).not.toHaveBeenCalled();
  });
});

describe('the open chat', () => {
  it('gets every missed message, even when they do not fit in a page', async () => {
    openChatWith(messages(1, 5));
    // The socket delivered the last one after it came back.
    dispatch(addOrUpdateMessage(message(60)));
    onServer = messages(1, 60);
    dispatch(catchUp());
    await settle();

    expect(heldIds()).toEqual(range(1, 61));
  });

  it('starts again from the latest messages when too much was missed', async () => {
    const unsent = { id: 'local', echoId: 'local', status: 'failed' };
    openChatWith([message(1), message(2, { status: 'progress' }), message(3, unsent)]);
    dispatch(addOrUpdateMessage(message(5001)));
    onServer = messages(1, 5000);
    dispatch(catchUp());
    await settle();

    expect(heldIds()).toEqual([2, 'local', ...range(4981, 5002)]);
    expect(conversations()).toMatchObject({
      isAllMessagesFetched: false,
      isAllNewerMessagesFetched: true,
    });
  });

  it('ignores an older page of messages that were replaced meanwhile', async () => {
    openChatWith([message(50)]);
    onServer = messages(1, 5000);
    const page = deferred<never>();
    service.fetchPreviousMessages.mockReturnValueOnce(page.promise);
    dispatch(conversationActions.fetchPreviousMessages({ conversationId: 7, beforeId: 50 }));
    dispatch(catchUp());
    await settle();
    page.resolve({ conversationId: 7, messages: messages(30, 49), meta: {} } as never);
    await settle();

    expect(heldIds()).toEqual(range(4981, 5001));
  });

  it('still knows that the whole history is loaded after a refresh', async () => {
    openChatWith([]);
    onServer = messages(1, 30);
    dispatch(refreshCurrentChat());
    await settle();
    expect(conversations().isAllMessagesFetched).toBe(false);
    await dispatch(conversationActions.fetchPreviousMessages({ conversationId: 7, beforeId: 11 }));
    expect(conversations().isAllMessagesFetched).toBe(true);

    dispatch(catchUp());
    await settle();
    expect(conversations().isAllMessagesFetched).toBe(true);

    // The list can drop the messages of a closed chat, so an opened one starts over.
    leaveChats.forEach(leave => leave());
    enter({ conversationId: 7, isSearch: false });
    dispatch(refreshCurrentChat());
    await settle();
    expect(conversations().isAllMessagesFetched).toBe(false);
  });

  it('is not affected by a late answer for the chat before it', async () => {
    openChatWith([]);
    const late = deferred<never>();
    service.fetchPreviousMessages.mockReturnValueOnce(late.promise);
    dispatch(refreshCurrentChat());
    await settle();

    dispatch(addConversation(conversation(8, { messages: [] })));
    enter({ conversationId: 8, isSearch: false });
    service.fetchPreviousMessages.mockReturnValueOnce(new Promise(() => {}));
    dispatch(refreshCurrentChat());
    await settle();
    late.resolve({ conversationId: 7, messages: messages(1, 3), meta: {} } as never);
    await settle();

    expect(heldIds(7)).toEqual([1, 2, 3]);
    expect(conversations()).toMatchObject({ isAllMessagesFetched: false, isLoadingMessages: true });
  });

  it('updates old messages, including failed and deleted ones', async () => {
    openChatWith(messages(1, 40));
    onServer = messages(1, 40);
    onServer[2] = message(3, { status: 'failed', contentAttributes: { externalError: 'no' } });
    onServer[4] = message(5, { content: '', contentAttributes: { deleted: true } });
    onServer[39] = message(40, { status: 'read' });
    dispatch(catchUp());
    await settle();

    const held = conversations().entities[7].messages;
    expect([held[2], held[4], held[39]]).toEqual([onServer[2], onServer[4], onServer[39]]);
  });

  it('keeps what the socket brought during the request', async () => {
    openChatWith([message(1)]);
    const answer = deferred<never>();
    service.fetchPreviousMessages.mockReturnValueOnce(answer.promise);
    dispatch(catchUp());
    await settle();
    dispatch(addOrUpdateMessage(message(1, { status: 'read' })));
    answer.resolve({ conversationId: 7, messages: [message(1)], meta: {} } as never);
    await settle();

    expect(conversations().entities[7].messages[0].status).toBe('read');
  });

  it('refreshes canReply and marks the missed messages as read', async () => {
    openChatWith([], { canReply: false });
    service.fetchConversation.mockResolvedValueOnce({
      conversation: conversation(7, { canReply: true, unreadCount: 2 }),
    });
    dispatch(catchUp());
    await settle();

    expect(conversations().entities[7]).toMatchObject({ canReply: true, unreadCount: 0 });
  });

  it('marks nothing as read while another screen covers it', async () => {
    dispatch(addConversation(conversation(7)));
    leaveChats.push(openChat(chat));
    service.fetchConversation.mockResolvedValue({
      conversation: conversation(7, { unreadCount: 2 }),
    });
    dispatch(catchUp());
    await settle();
    expect(conversations().entities[7].unreadCount).toBe(2);
    expect(service.markMessageRead).not.toHaveBeenCalled();

    leaveChats.push(showChat(chat));
    dispatch(refreshCurrentChat());
    await settle();
    expect(service.markMessageRead).toHaveBeenCalledTimes(1);
  });

  it('loads in the background, and is marked as read once the app is active', async () => {
    openChatWith([]);
    onServer = messages(1, 3);
    service.fetchConversation.mockResolvedValue({
      conversation: conversation(7, { unreadCount: 2 }),
    });
    AppState.currentState = 'background';
    dispatch(refreshCurrentChat());
    await settle();
    expect(heldIds()).toEqual([1, 2, 3]);
    expect(service.markMessageRead).not.toHaveBeenCalled();

    AppState.currentState = 'active';
    dispatch(catchUp());
    await settle();
    expect(service.markMessageRead).toHaveBeenCalledTimes(1);
  });

  it('refreshes alone when it opens', async () => {
    openChatWith([]);
    dispatch(refreshCurrentChat());
    await settle();

    expect(service.fetchConversation).toHaveBeenCalledTimes(1);
    expect(service.getConversations).not.toHaveBeenCalled();
  });

  it('stays loaded when it no longer matches the list', async () => {
    openChatWith(messages(1, 3));
    onServer = messages(1, 3);
    dispatch(addConversation(conversation(8)));
    dispatch(catchUp());
    await settle();

    expect(conversations().ids).toEqual([7]);
    expect(heldIds()).toEqual([1, 2, 3]);
  });

  it('does not load the latest messages into a search window', async () => {
    chat = { conversationId: 7, isSearch: true };
    openChatWith(messages(1, 5));
    const search = { conversationId: 7, beforeId: 6, resetMessages: true };
    onServer = messages(1, 90);
    await dispatch(conversationActions.fetchPreviousMessages(search));
    dispatch(catchUp());
    await settle();

    expect(heldIds()).toEqual([5, 4, 3, 2, 1]);
    expect(service.fetchConversation).toHaveBeenCalledTimes(1);
  });
});

describe('the list', () => {
  it('refreshes every loaded page', async () => {
    dispatch(refreshConversations(2));
    await settle();
    service.getConversations.mockClear();
    dispatch(catchUp());
    await settle();

    expect(service.getConversations.mock.calls.map(([{ page }]) => page)).toEqual([1, 2]);
  });

  it('stays when a refresh fails, and only says so when the bar does not', async () => {
    dispatch(addConversation(conversation(1)));
    service.getConversations.mockRejectedValue(new Error('Network Error'));
    jest.mocked(NetInfo.fetch).mockResolvedValueOnce({ isConnected: false } as never);
    dispatch(refreshConversations());
    await settle();
    expect(showToast).not.toHaveBeenCalled();

    dispatch(refreshConversations());
    await settle();
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(conversations().ids).toEqual([1]);
  });

  it('decides from the last page whether there are more', async () => {
    const page = (from: number, size: number) =>
      ({ conversations: range(from, from + size).map(id => conversation(id)), meta: {} }) as never;
    // One conversation moved from the first page to the second between the requests.
    service.getConversations.mockResolvedValueOnce(page(1, 20)).mockResolvedValueOnce(page(20, 20));
    dispatch(refreshConversations(2));
    await settle();
    expect(conversations().ids).toHaveLength(39);
    expect(conversations().isAllConversationsFetched).toBe(false);

    service.getConversations.mockResolvedValueOnce(page(1, 20)).mockResolvedValueOnce(page(21, 5));
    dispatch(refreshConversations(2));
    await settle();
    expect(conversations().isAllConversationsFetched).toBe(true);
  });

  it('forgets the pages of the previous filter', async () => {
    dispatch(refreshConversations(3));
    await settle();
    dispatch(clearAllConversations());

    expect(conversations().loadedPages).toBeUndefined();
    expect(conversations().isAllConversationsFetched).toBe(false);
  });

  it('keeps a conversation that arrived during the request', async () => {
    const answer = deferred<never>();
    service.getConversations.mockReturnValueOnce(answer.promise);
    dispatch(addConversation(conversation(1)));
    dispatch(refreshConversations());
    dispatch(addConversation(conversation(2)));
    answer.resolve({ conversations: [], meta: {} } as never);
    await settle();

    expect(conversations().ids).toEqual([2]);
  });

  it('never takes the answer of the previous account or filter', async () => {
    const answer = deferred<never>();
    service.getConversations.mockReturnValueOnce(answer.promise);
    dispatch(refreshConversations());
    dispatch(setFilters({ key: 'status', value: 'all' }));
    dispatch(clearAllConversations());
    listed = [conversation(2)];
    dispatch(refreshConversations());
    await settle();
    answer.resolve({ conversations: [conversation(1)], meta: {} } as never);
    await settle();

    expect(conversations().ids).toEqual([2]);
  });
});
