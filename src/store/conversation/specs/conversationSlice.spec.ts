import type { UnknownAction } from '@reduxjs/toolkit';
import conversationReducer, {
  addConversation,
  addOrUpdateMessage,
  updateConversation,
} from '../conversationSlice';
import type { Message } from '@/types/Message';
import { conversation } from './conversationMockData';
import { conversationActions } from '../conversationActions';
import type { ConversationListResponse, ConversationPayload } from '../conversationTypes';

const INIT = { type: '@@INIT' };
type State = ReturnType<typeof conversationReducer>;

const listArg: ConversationPayload = {
  status: 'open',
  assigneeType: 'all',
  page: 1,
  sortBy: 'latest',
};
const requestList = (state: State, requestId = 'request-id', arg = listArg) =>
  conversationReducer(state, conversationActions.fetchConversations.pending(requestId, arg));
const receiveList = (state: State, response: Partial<ConversationListResponse>, arg = listArg) =>
  conversationReducer(
    requestList(state, 'request-id', arg),
    conversationActions.fetchConversations.fulfilled(
      { conversations: [], meta: {} as never, ...response },
      'request-id',
      arg,
    ),
  );

describe('conversation reducer', () => {
  it('ignores outdated conversation updates', () => {
    const initialConversation = {
      ...conversation,
      status: 'resolved' as const,
      updatedAt: 200,
    };

    const outdatedConversation = {
      ...conversation,
      status: 'open' as const,
      updatedAt: 100,
    };

    let state = conversationReducer(undefined, addConversation(initialConversation));
    state = conversationReducer(state, updateConversation(outdatedConversation));

    expect(state.entities[conversation.id]?.status).toBe('resolved');
    expect(state.entities[conversation.id]?.updatedAt).toBe(200);
  });

  it('keeps resolved status while merging same-second updates after status toggle', () => {
    const initialConversation = {
      ...conversation,
      status: 'open' as const,
      updatedAt: 100,
    };

    const staleConversation = {
      ...conversation,
      status: 'open' as const,
      updatedAt: 100,
      labels: ['billing'],
      priority: 'high' as const,
    };

    let state = conversationReducer(undefined, addConversation(initialConversation));
    state = conversationReducer(
      state,
      conversationActions.toggleConversationStatus.fulfilled(
        {
          conversationId: conversation.id,
          currentStatus: 'resolved',
          snoozedUntil: null,
        },
        'request-id',
        {
          conversationId: conversation.id,
          payload: { status: 'resolved', snoozed_until: null },
        },
      ),
    );
    state = conversationReducer(state, updateConversation(staleConversation));

    expect(state.entities[conversation.id]?.status).toBe('resolved');
    expect(state.entities[conversation.id]?.updatedAt).toBe(100);
    expect(state.entities[conversation.id]?.localStatusUpdatedAt).toBe(100);
    expect(state.entities[conversation.id]?.labels).toEqual(['billing']);
    expect(state.entities[conversation.id]?.priority).toBe('high');
  });

  it('keeps the status guard after same-second server confirmation', () => {
    const initialConversation = {
      ...conversation,
      status: 'open' as const,
      updatedAt: 100,
    };

    const serverConfirmation = {
      ...conversation,
      status: 'resolved' as const,
      updatedAt: 100,
      labels: ['confirmed'],
    };

    const staleConversation = {
      ...conversation,
      status: 'open' as const,
      updatedAt: 100,
      labels: ['stale'],
    };

    let state = conversationReducer(undefined, addConversation(initialConversation));
    state = conversationReducer(
      state,
      conversationActions.toggleConversationStatus.fulfilled(
        {
          conversationId: conversation.id,
          currentStatus: 'resolved',
          snoozedUntil: null,
        },
        'request-id',
        {
          conversationId: conversation.id,
          payload: { status: 'resolved', snoozed_until: null },
        },
      ),
    );

    state = conversationReducer(state, updateConversation(serverConfirmation));

    expect(state.entities[conversation.id]?.status).toBe('resolved');
    expect(state.entities[conversation.id]?.localStatusUpdatedAt).toBe(100);
    expect(state.entities[conversation.id]?.localStatusPreviousStatus).toBe('open');
    expect(state.entities[conversation.id]?.labels).toEqual(['confirmed']);

    state = conversationReducer(state, updateConversation(staleConversation));

    expect(state.entities[conversation.id]?.status).toBe('resolved');
    expect(state.entities[conversation.id]?.localStatusUpdatedAt).toBe(100);
    expect(state.entities[conversation.id]?.localStatusPreviousStatus).toBe('open');
    expect(state.entities[conversation.id]?.labels).toEqual(['stale']);
  });

  it('accepts equal-timestamp status updates that are not stale pre-toggle echoes', () => {
    const initialConversation = {
      ...conversation,
      status: 'open' as const,
      updatedAt: 100,
    };

    const serverConversation = {
      ...conversation,
      status: 'pending' as const,
      updatedAt: 100,
    };

    let state = conversationReducer(undefined, addConversation(initialConversation));
    state = conversationReducer(
      state,
      conversationActions.toggleConversationStatus.fulfilled(
        {
          conversationId: conversation.id,
          currentStatus: 'resolved',
          snoozedUntil: null,
        },
        'request-id',
        {
          conversationId: conversation.id,
          payload: { status: 'resolved', snoozed_until: null },
        },
      ),
    );

    state = conversationReducer(state, updateConversation(serverConversation));

    expect(state.entities[conversation.id]?.status).toBe('pending');
    expect(state.entities[conversation.id]?.updatedAt).toBe(100);
    expect(state.entities[conversation.id]?.localStatusUpdatedAt).toBe(100);
    expect(state.entities[conversation.id]?.localStatusPreviousStatus).toBe('open');
  });

  it('accepts newer server status updates after a local status toggle', () => {
    const initialConversation = {
      ...conversation,
      status: 'open' as const,
      updatedAt: 100,
    };

    const newerConversation = {
      ...conversation,
      status: 'open' as const,
      updatedAt: 201,
    };

    let state = conversationReducer(undefined, addConversation(initialConversation));
    state = conversationReducer(
      state,
      conversationActions.toggleConversationStatus.fulfilled(
        {
          conversationId: conversation.id,
          currentStatus: 'resolved',
          snoozedUntil: null,
        },
        'request-id',
        {
          conversationId: conversation.id,
          payload: { status: 'resolved', snoozed_until: null },
        },
      ),
    );
    state = conversationReducer(state, updateConversation(newerConversation));

    expect(state.entities[conversation.id]?.status).toBe('open');
    expect(state.entities[conversation.id]?.updatedAt).toBe(201);
    expect(state.entities[conversation.id]?.localStatusUpdatedAt).toBeUndefined();
    expect(state.entities[conversation.id]?.localStatusPreviousStatus).toBeUndefined();
  });

  it('does not let client-clock local markers block server status updates', () => {
    const initialConversation = {
      ...conversation,
      status: 'resolved' as const,
      updatedAt: 100,
      localStatusUpdatedAt: Date.now(),
    };

    const serverConversation = {
      ...conversation,
      status: 'open' as const,
      updatedAt: 101,
    };

    let state = conversationReducer(undefined, addConversation(initialConversation));
    state = conversationReducer(state, updateConversation(serverConversation));

    expect(state.entities[conversation.id]?.status).toBe('open');
    expect(state.entities[conversation.id]?.updatedAt).toBe(101);
    expect(state.entities[conversation.id]?.localStatusUpdatedAt).toBeUndefined();
    expect(state.entities[conversation.id]?.localStatusPreviousStatus).toBeUndefined();
  });

  it('ignores outdated conversations from list fetches', () => {
    const initialConversation = {
      ...conversation,
      status: 'resolved' as const,
      updatedAt: 200,
    };

    const staleConversation = {
      ...conversation,
      status: 'open' as const,
      updatedAt: 100,
    };

    let state = conversationReducer(undefined, addConversation(initialConversation));
    state = receiveList(state, { conversations: [staleConversation] });

    expect(state.entities[conversation.id]?.status).toBe('resolved');
    expect(state.entities[conversation.id]?.updatedAt).toBe(200);
  });
});

describe('conversation list refresh', () => {
  const held = (id: number, overrides = {}) => ({ ...conversation, id, ...overrides });
  const withConversations = (...conversations: (typeof conversation)[]) =>
    conversations.reduce(
      (state, item) => conversationReducer(state, addConversation(item)),
      conversationReducer(undefined, INIT),
    );

  it('keeps the list while it loads and when it fails', () => {
    const before = withConversations(held(1), held(2));
    const loading = requestList(before);
    const failed = conversationReducer(
      loading,
      conversationActions.fetchConversations.rejected(new Error(), 'request-id', listArg),
    );

    expect(loading.ids).toEqual([1, 2]);
    expect(failed.ids).toEqual([1, 2]);
    expect(failed.isLoadingConversations).toBe(false);
  });

  it('removes the conversations that are gone', () => {
    const state = receiveList(withConversations(held(1), held(2)), {
      conversations: [held(1), held(3)],
      goneIds: [2],
    });

    expect(state.ids).toEqual([1, 3]);
  });

  it('ignores the answer to an older request, such as that of another filter', () => {
    let state = requestList(withConversations(held(1)), 'old');
    state = requestList(state, 'new');
    state = conversationReducer(
      state,
      conversationActions.fetchConversations.fulfilled(
        { conversations: [held(9)], meta: {} as never, goneIds: [1] },
        'old',
        listArg,
      ),
    );

    expect(state.ids).toEqual([1]);
    expect(state.isLoadingConversations).toBe(true);
  });

  it('leaves an open chat alone, because the list carries only its last message', () => {
    const messages = [{ id: 1 }, { id: 2 }] as Message[];
    const state = receiveList(withConversations(held(1, { messages, unreadCount: 0 })), {
      conversations: [held(1, { messages: [{ id: 2 }], unreadCount: 3 })],
      openIds: [1],
    });

    expect(state.entities[1]).toMatchObject({ messages, unreadCount: 0 });
  });

  it('does not undo a message that the socket brought during the request', () => {
    const state = receiveList(withConversations(held(1, { lastActivityAt: 20, canReply: true })), {
      conversations: [held(1, { lastActivityAt: 10, canReply: false })],
    });

    expect(state.entities[1]).toMatchObject({ lastActivityAt: 20, canReply: true });
  });
});

describe('unread count', () => {
  const unreadAfter = (message: object) => {
    const state = conversationReducer(
      undefined,
      addConversation({ ...conversation, unreadCount: 3 }),
    );
    const payload = { id: 9, conversationId: conversation.id, ...message };
    return conversationReducer(state, addOrUpdateMessage(payload)).entities[conversation.id]
      ?.unreadCount;
  };

  it('stays when this app sends a message, which does not carry it', () => {
    expect(unreadAfter({ id: 'local', echoId: 'local' })).toBe(3);
  });

  it('follows the messages of the socket', () => {
    expect(unreadAfter({ conversation: { unreadCount: 4 } })).toBe(4);
    expect(unreadAfter({ conversation: { unreadCount: 0 } })).toBe(0);
  });
});

describe('fetchConversation', () => {
  const fetchConversation = (state: State, fetched: typeof conversation) =>
    conversationReducer(
      state,
      conversationActions.fetchConversation.fulfilled(
        { conversation: fetched },
        'request-id',
        fetched.id,
      ),
    );

  it('refreshes the attributes and keeps the loaded messages', () => {
    const messages = [{ id: 1 }, { id: 2 }] as Message[];
    const held = { ...conversation, messages, canReply: false };
    let state = conversationReducer(undefined, addConversation(held));
    state = { ...state, isAllMessagesFetched: true };
    state = fetchConversation(state, {
      ...conversation,
      messages: [{ id: 2 }] as Message[],
      canReply: true,
      status: 'resolved',
      labels: ['paid'],
      unreadCount: 4,
    });

    expect(state.entities[conversation.id]).toMatchObject({
      messages,
      canReply: true,
      status: 'resolved',
      labels: ['paid'],
      unreadCount: 4,
    });
    expect(state.isAllMessagesFetched).toBe(true);
  });
});

describe('fetchPreviousMessages first load', () => {
  const message = (id: number, content: string, contentType = 'text') =>
    ({ id, content, contentType, createdAt: id * 100 }) as unknown as Message;

  const load = (held: Message[], fetched: Message[]) => {
    let state = conversationReducer(
      undefined,
      addConversation({ ...conversation, messages: held }),
    );
    state = conversationReducer(
      state,
      conversationActions.fetchPreviousMessages.fulfilled(
        { messages: fetched, conversationId: conversation.id, meta: {} } as never,
        'request-id',
        { conversationId: conversation.id } as never,
      ),
    );
    return state.entities[conversation.id]?.messages ?? [];
  };

  it('adds unseen messages in order and updates the held ones', () => {
    const messages = load(
      [message(3, 'held three'), message(4, 'held four')],
      [message(1, 'one'), message(3, 'fetched three')],
    );

    expect(messages.map(m => m.id)).toEqual([1, 3, 4]);
    expect(messages[1].content).toBe('fetched three');
  });

  it('takes the fetched copy of a call message whose status moved on', () => {
    const messages = load(
      [message(5, 'ringing', 'voice_call')],
      [message(5, 'ended', 'voice_call')],
    );

    expect(messages.map(m => m.content)).toEqual(['ended']);
  });

  it('keeps messages that are still being sent', () => {
    const pending = { ...message(3, 'hi'), id: 'local', echoId: 'local', status: 'progress' };
    const retried = { ...message(2, 'again'), status: 'progress' };
    const messages = load([retried, pending] as unknown as Message[], [
      message(2, 'failed'),
      message(4, 'new'),
    ]);

    expect(messages.map(({ id }) => id)).toEqual([2, 'local', 4]);
    expect(messages[0].content).toBe('again');
  });

  it('leaves one copy when the refresh brings a message before its sending is confirmed', () => {
    const pending = { ...message(3, 'hi'), id: 'local', echoId: 'local' } as unknown as Message;
    const sent = { ...message(3, 'hi'), conversationId: conversation.id };
    let state = conversationReducer(
      undefined,
      addConversation({ ...conversation, messages: [pending, sent] }),
    );
    state = conversationReducer(state, addOrUpdateMessage({ ...sent, echoId: 'local' }));

    expect(state.entities[conversation.id]?.messages.map(({ id }) => id)).toEqual([3]);
  });

  it('adds nothing to a search window that opened meanwhile', () => {
    const arg = { conversationId: conversation.id };
    const response = (messages: Message[]) => ({ ...arg, messages, meta: {} }) as never;
    const search = { ...arg, beforeId: 6, resetMessages: true };
    const { fetchPreviousMessages } = conversationActions;
    const state = [
      addConversation({ ...conversation, messages: [message(90, 'last')] }),
      fetchPreviousMessages.pending('refresh', arg),
      fetchPreviousMessages.pending('search', search),
      fetchPreviousMessages.fulfilled(response([message(5, 'target')]), 'search', search),
      fetchPreviousMessages.fulfilled(response([message(90, 'last')]), 'refresh', arg),
    ].reduce<State | undefined>(conversationReducer, undefined);

    expect(state?.entities[conversation.id]?.messages.map(({ id }) => id)).toEqual([5]);
    expect(state?.isAllNewerMessagesFetched).toBe(false);
  });
});

describe('fetchPreviousMessages back to the newest messages', () => {
  const { fetchPreviousMessages } = conversationActions;
  const arg = { conversationId: conversation.id };
  const otherArg = { conversationId: conversation.id + 1, isFirstLoad: true };
  const response = { ...arg, messages: [], meta: {} } as never;
  const search = { ...arg, beforeId: 6, resetMessages: true };
  const showSearch = [
    addConversation({ ...conversation, messages: [] }),
    fetchPreviousMessages.pending('search', search),
    fetchPreviousMessages.fulfilled(response, 'search', search),
  ];
  const fail = (requestId: string, failedArg = arg) =>
    fetchPreviousMessages.rejected(new Error('Network Error'), requestId, failedArg);

  const hasNewest = (actions: UnknownAction[]) =>
    actions.reduce<State | undefined>(conversationReducer, undefined)?.isAllNewerMessagesFetched;

  it('still lacks them after a failed request', () => {
    const start = [...showSearch, fetchPreviousMessages.pending('newest', arg)];

    expect(hasNewest(start)).toBe(true);
    expect(hasNewest([...start, fail('newest')])).toBe(false);
  });

  it('keeps them when an ordinary refresh fails', () => {
    expect(hasNewest([fetchPreviousMessages.pending('refresh', arg), fail('refresh')])).toBe(true);
  });

  it('waits for the last of two requests', () => {
    const start = [
      ...showSearch,
      fetchPreviousMessages.pending('first', arg),
      fetchPreviousMessages.pending('second', arg),
    ];

    expect(hasNewest([...start, fail('first')])).toBe(true);
    expect(hasNewest([...start, fail('first'), fail('second')])).toBe(false);
    expect(
      hasNewest([
        ...start,
        fetchPreviousMessages.fulfilled(response, 'first', arg),
        fail('second'),
      ]),
    ).toBe(true);
  });

  it('does not mix up two chats', () => {
    const openOther = fetchPreviousMessages.pending('other', otherArg);
    const start = [...showSearch, fetchPreviousMessages.pending('newest', arg), openOther];

    expect(hasNewest([...start, fail('newest')])).toBe(true);
    expect(hasNewest([...start, fail('other', otherArg)])).toBe(true);
    expect(hasNewest([...showSearch, openOther, fail('other', otherArg)])).toBe(true);
  });

  it('still lacks them after going back from a search in another chat', () => {
    const otherSearch = { ...search, conversationId: otherArg.conversationId };
    const start = [...showSearch, fetchPreviousMessages.pending('other', otherSearch)];
    const older = fetchPreviousMessages.pending('older', { ...arg, beforeId: 5 });

    expect(hasNewest([...start, older])).toBe(false);
    expect(
      hasNewest([...start, fetchPreviousMessages.pending('newest', arg), fail('newest')]),
    ).toBe(false);
  });
});

describe('the photo of a sent message', () => {
  const pending = {
    id: 'local',
    echoId: 'local',
    conversationId: conversation.id,
    file: { uri: 'file:///photo.jpg', type: 'image/jpeg' },
  };
  const sent = { id: 9, conversationId: conversation.id, createdAt: 900 };
  const send = (file = pending.file) => [
    addConversation({ ...conversation, messages: [] }),
    addOrUpdateMessage({ ...pending, file }),
    addOrUpdateMessage({ ...sent, echoId: 'local' }),
  ];
  const getPhoto = (actions: UnknownAction[]) =>
    actions.reduce<State | undefined>(conversationReducer, undefined)?.entities[conversation.id]
      .messages[0].localPhotoSrc;

  it('stays known while the server updates the message', () => {
    expect(getPhoto(send())).toBe('file:///photo.jpg');
    expect(getPhoto([...send(), addOrUpdateMessage(sent)])).toBe('file:///photo.jpg');
  });

  it('is forgotten when the chat is refreshed', () => {
    const arg = { conversationId: conversation.id };
    const response = { ...arg, messages: [sent], meta: {} } as never;
    const refresh = conversationActions.fetchPreviousMessages.fulfilled(response, 'refresh', arg);

    expect(getPhoto([...send(), refresh])).toBeUndefined();
  });

  it('is only kept for photos', () => {
    expect(getPhoto(send({ uri: 'file:///a.ogg', type: 'audio/ogg' }))).toBeUndefined();
  });
});
