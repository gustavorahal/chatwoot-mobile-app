import { createSlice, createEntityAdapter, type PayloadAction } from '@reduxjs/toolkit';
import { Conversation } from '@/types/Conversation';
import { conversationActions } from './conversationActions';
import { findPendingMessageIndex } from '@/utils/conversationUtils';
import { isUnsentMessage } from '@/utils/messageUtils';

import { MESSAGE_STATUS, MESSAGE_TYPES } from '@/constants';
import { Message } from '@/types/Message';
import { PendingMessage } from './conversationTypes';

export interface ConversationState {
  meta: {
    mineCount: number;
    unassignedCount: number;
    allCount: number;
  };
  error: string | null;
  isLoadingConversations: boolean;
  isLoadingMessages: boolean;
  isAllConversationsFetched: boolean;
  // Absent until the first page loads, and in states saved by older versions
  loadedPages?: number;
  // Answers to older list requests, such as those of another filter, are ignored.
  listRequestId?: string;
  // The chat that the flags about messages describe. Late answers for another one leave them alone.
  messagesConversationId?: number;
  isAllMessagesFetched: boolean;
  // Whether all messages newer than the loaded set are fetched. False only after
  // a search jump, which loads a window that may sit before the latest messages.
  isAllNewerMessagesFetched: boolean;
  // The last request that leads from a search to the newest messages. If it fails, they are missing.
  newestRequestId?: string;
  isConversationFetching: boolean;
  isChangingConversationStatus: boolean;
}

export const conversationAdapter = createEntityAdapter<Conversation>();

const initialState = conversationAdapter.getInitialState<ConversationState>({
  meta: {
    mineCount: 0,
    unassignedCount: 0,
    allCount: 0,
  },
  error: null,
  isLoadingConversations: false,
  isAllConversationsFetched: false,
  isLoadingMessages: false,
  isAllMessagesFetched: false,
  isAllNewerMessagesFetched: true,
  isConversationFetching: false,
  isChangingConversationStatus: false,
});

const isOutdatedConversationUpdate = (
  existingConversation: Conversation | undefined,
  incomingConversation: Conversation,
) => {
  const existingUpdatedAt = existingConversation?.updatedAt;
  const incomingUpdatedAt = incomingConversation.updatedAt;

  return (
    typeof existingUpdatedAt === 'number' &&
    typeof incomingUpdatedAt === 'number' &&
    incomingUpdatedAt < existingUpdatedAt
  );
};

/** The socket can bring a message while a request is on its way. */
const isOutdatedResponse = (existing: Conversation | undefined, incoming: Conversation) =>
  isOutdatedConversationUpdate(existing, incoming) ||
  (!!existing && incoming.lastActivityAt < existing.lastActivityAt);

/** The server announces a sent photo before its own copy can be loaded. */
const keepLocalPhoto = (held: Message | PendingMessage, message: Message | PendingMessage) => {
  if (isUnsentMessage(message)) return message as Message;
  const file = 'file' in held ? held.file : undefined;
  const sentPhoto = file?.type?.startsWith('image/') ? file.uri : undefined;
  const localPhotoSrc = sentPhoto ?? (held as Message).localPhotoSrc;
  return (localPhotoSrc ? { ...message, localPhotoSrc } : message) as Message;
};

const isBeingSent = ({ status }: Message) => status === MESSAGE_STATUS.PROGRESS;

/** Takes the server's version of the loaded messages and adds the missing ones in order. */
const mergeMessages = (held: Message[], fetched: Message[]) => {
  const unseen = new Map(fetched.map(message => [message.id, message]));
  const merged = held.map(message => {
    const update = unseen.get(message.id);
    unseen.delete(message.id);
    return update && !isBeingSent(message) ? update : message;
  });
  // Timestamps are in seconds, so the id breaks ties.
  return [...unseen.values(), ...merged].sort((a, b) => a.createdAt - b.createdAt || a.id - b.id);
};

const shouldKeepLocalStatusMarker = (
  existingConversation: Conversation | undefined,
  incomingConversation: Conversation,
): existingConversation is Conversation => {
  const localStatusUpdatedAt = existingConversation?.localStatusUpdatedAt;
  const existingUpdatedAt = existingConversation?.updatedAt;
  const incomingUpdatedAt = incomingConversation.updatedAt;

  return (
    typeof localStatusUpdatedAt === 'number' &&
    typeof existingUpdatedAt === 'number' &&
    typeof incomingUpdatedAt === 'number' &&
    localStatusUpdatedAt === existingUpdatedAt &&
    incomingUpdatedAt <= localStatusUpdatedAt
  );
};

const shouldPreserveLocalStatus = (
  existingConversation: Conversation | undefined,
  incomingConversation: Conversation,
) => {
  return (
    shouldKeepLocalStatusMarker(existingConversation, incomingConversation) &&
    existingConversation?.status !== incomingConversation.status &&
    existingConversation?.localStatusPreviousStatus === incomingConversation.status
  );
};

const preserveLocalStatus = (
  existingConversation: Conversation | undefined,
  incomingConversation: Conversation,
) => {
  if (!shouldKeepLocalStatusMarker(existingConversation, incomingConversation)) {
    return {
      ...incomingConversation,
      localStatusUpdatedAt: undefined,
      localStatusPreviousStatus: undefined,
    };
  }

  if (!shouldPreserveLocalStatus(existingConversation, incomingConversation)) {
    return {
      ...incomingConversation,
      localStatusUpdatedAt: existingConversation?.localStatusUpdatedAt,
      localStatusPreviousStatus: existingConversation?.localStatusPreviousStatus,
    };
  }

  return {
    ...incomingConversation,
    status: existingConversation.status,
    snoozedUntil: existingConversation.snoozedUntil,
    localStatusUpdatedAt: existingConversation.localStatusUpdatedAt,
    localStatusPreviousStatus: existingConversation.localStatusPreviousStatus,
  };
};

const conversationSlice = createSlice({
  name: 'conversation',
  initialState,
  reducers: {
    clearAllConversations: state => {
      conversationAdapter.removeAll(state);
      state.loadedPages = undefined;
      state.isAllConversationsFetched = false;
    },
    addConversation: (state, action) => {
      const conversation = action.payload;
      conversationAdapter.addOne(state, conversation);
    },
    updateConversation: (state, action) => {
      const conversation = action.payload as Conversation;
      const conversationIds = conversationAdapter.getSelectors().selectIds(state);
      if (conversationIds.includes(conversation.id)) {
        const existingConversation = state.entities[conversation.id];
        if (isOutdatedConversationUpdate(existingConversation, conversation)) {
          return;
        }

        const { messages, ...conversationAttributes } = preserveLocalStatus(
          existingConversation,
          conversation,
        );
        conversationAdapter.updateOne(state, {
          id: conversation.id,
          changes: conversationAttributes,
        });
      } else {
        conversationAdapter.addOne(state, conversation);
      }
    },
    addOrUpdateMessage: (state, action) => {
      const message = action.payload as PendingMessage | Message;

      const { conversationId } = message;
      if (!conversationId) {
        return;
      }

      const conversation = state.entities[conversationId];

      // If the conversation is not present in the store, we don't need to add the message
      if (!conversation) {
        return;
      }
      // Accounts number their conversations separately, and an upload can end after a switch
      const isFromAnotherAccount =
        !!message.accountId &&
        !!conversation.accountId &&
        message.accountId !== conversation.accountId;
      if (isFromAnotherAccount) {
        return;
      }
      // If the message type is incoming, set the can reply to true
      if (message.messageType === MESSAGE_TYPES.INCOMING) {
        conversation.canReply = true;
      }
      // Check message is already present in the conversation
      const pendingMessageIndex = findPendingMessageIndex(conversation, message);
      if (pendingMessageIndex !== -1) {
        conversation.messages[pendingMessageIndex] = keepLocalPhoto(
          conversation.messages[pendingMessageIndex],
          message,
        );
        // A refresh can bring a message before its sending is confirmed, which leaves two copies.
        conversation.messages = conversation.messages.filter(
          ({ id }, index) =>
            index === pendingMessageIndex || (id !== message.id && id !== message.echoId),
        );
      }
      // If the message is not present in the conversation, add it
      else {
        conversation.messages.push(message as Message);
      }
      conversation.timestamp = message.createdAt;
      // Messages written in this app do not carry it.
      const unreadCount = (message as Message).conversation?.unreadCount;
      if (unreadCount != null) {
        conversation.unreadCount = unreadCount;
      }
    },
    removeUnsentMessage: (
      state,
      { payload }: PayloadAction<{ conversationId: number; id: string }>,
    ) => {
      const conversation = state.entities[payload.conversationId];
      if (!conversation) {
        return;
      }
      conversation.messages = conversation.messages.filter(({ id }) => String(id) !== payload.id);
    },
    updateConversationLastActivity: (state, action) => {
      const { conversationId, lastActivityAt } = action.payload;
      const conversation = state.entities[conversationId];
      if (!conversation) {
        return;
      }
      conversation.lastActivityAt = lastActivityAt;
    },
  },
  extraReducers: builder => {
    builder
      .addCase(conversationActions.fetchConversations.pending, (state, { meta }) => {
        state.error = null;
        state.listRequestId = meta.requestId;
        state.isLoadingConversations = true;
      })
      .addCase(conversationActions.fetchConversations.fulfilled, (state, action) => {
        if (state.listRequestId !== action.meta.requestId) return;
        const { conversations, meta, openIds = [], goneIds = [], isLastPage } = action.payload;
        conversationAdapter.removeMany(state, goneIds);
        const conversationsToUpsert = conversations.filter(conversation => {
          const existing = state.entities[conversation.id];
          const isOpen = !!existing && openIds.includes(conversation.id);
          return !isOpen && !isOutdatedResponse(existing, conversation);
        });
        conversationAdapter.upsertMany(
          state,
          conversationsToUpsert.map(conversation =>
            preserveLocalStatus(state.entities[conversation.id], conversation),
          ),
        );
        state.isLoadingConversations = false;
        state.isAllConversationsFetched = !!isLastPage;
        state.loadedPages = action.meta.arg.page;
        state.meta = meta;
      })
      .addCase(conversationActions.fetchConversations.rejected, (state, { meta }) => {
        if (state.listRequestId !== meta.requestId) return;
        state.isLoadingConversations = false;
      })
      .addCase(conversationActions.fetchConversation.pending, state => {
        state.error = null;
        state.isConversationFetching = true;
      })
      .addCase(conversationActions.fetchConversation.fulfilled, (state, { payload }) => {
        const { conversation } = payload;
        const existing = state.entities[conversation.id];
        state.isConversationFetching = false;
        if (isOutdatedResponse(existing, conversation)) {
          return;
        }

        // The answer carries only the last message.
        const messages = existing?.messages ?? conversation.messages;
        conversationAdapter.upsertOne(
          state,
          preserveLocalStatus(existing, { ...conversation, messages }),
        );
        if (!existing) {
          state.isAllMessagesFetched = false;
        }
      })
      .addCase(conversationActions.fetchConversation.rejected, (state, action) => {
        // Ignore responses fenced during an account switch; a fresh fetch is already running.
        if (action.error?.name === 'CanceledError') {
          return;
        }
        state.isConversationFetching = false;
        state.error = state.error || 'Unable to load conversation';
      })
      .addCase(conversationActions.fetchPreviousMessages.pending, (state, { meta }) => {
        const { conversationId, beforeId, afterId, resetMessages, isFirstLoad } = meta.arg;
        if (isFirstLoad && state.messagesConversationId !== conversationId) {
          // The search was in another chat.
          state.isAllNewerMessagesFetched = true;
          state.newestRequestId = undefined;
        }
        state.messagesConversationId = conversationId;
        state.isLoadingMessages = true;
        if (isFirstLoad) {
          state.isAllMessagesFetched = false;
        }
        if (resetMessages) {
          state.isAllNewerMessagesFetched = false;
          state.newestRequestId = undefined;
        } else if (beforeId == null && afterId == null) {
          if (!state.isAllNewerMessagesFetched || state.newestRequestId) {
            state.newestRequestId = meta.requestId;
          }
          state.isAllNewerMessagesFetched = true;
        }
      })
      .addCase(conversationActions.fetchPreviousMessages.fulfilled, (state, action) => {
        const { messages, conversationId, meta: responseMeta } = action.payload;
        const { hasOlderMessages, dropsBeforeId = 0 } = action.payload;
        const { afterId, beforeId, resetMessages } = action.meta.arg;
        const isCurrent = state.messagesConversationId === conversationId;
        if (isCurrent) {
          state.isLoadingMessages = false;
        }
        const conversation = state.entities[conversationId];
        if (!conversation) {
          return;
        }

        if (resetMessages) {
          // Search navigation: replace the list with the target + older window so
          // there is no gap with previously loaded messages. Newer messages are
          // fetched separately and paged in on scroll-down.
          conversation.messages = [...messages].sort((a, b) => b.createdAt - a.createdAt);
          if (isCurrent) {
            state.isAllMessagesFetched = messages.length < 20;
            state.isAllNewerMessagesFetched = false;
          }
        } else if (afterId != null) {
          // Load newer: merge, dedupe, sort newest-first.
          const existingIds = new Set(conversation.messages.map(m => m.id));
          const newMessages = messages.filter(m => !existingIds.has(m.id));
          conversation.messages.push(...newMessages);
          conversation.messages.sort((a, b) => b.createdAt - a.createdAt);
          if (isCurrent) {
            state.isAllNewerMessagesFetched = messages.length < 20;
            state.newestRequestId = undefined;
          }
        } else if (beforeId != null) {
          // A refresh or a search can replace the messages that this page continues.
          if (!conversation.messages.some(({ id }) => id === beforeId)) return;
          conversation.messages = mergeMessages(conversation.messages, messages);
          if (isCurrent) {
            state.isAllMessagesFetched = messages.length < 20;
          }
        } else {
          // A search opened meanwhile shows old messages, which these would not connect to.
          if (!state.isAllNewerMessagesFetched) return;
          if (isCurrent) {
            state.newestRequestId = undefined;
          }
          const held = conversation.messages.filter(
            message =>
              isUnsentMessage(message) || isBeingSent(message) || message.id >= dropsBeforeId,
          );
          conversation.messages = mergeMessages(held, messages);
          if (isCurrent && (dropsBeforeId || !hasOlderMessages)) {
            state.isAllMessagesFetched = !hasOlderMessages;
          }
        }

        conversation.meta = {
          ...conversation.meta,
          ...responseMeta,
        };
      })
      .addCase(conversationActions.fetchPreviousMessages.rejected, (state, { meta }) => {
        if (state.messagesConversationId === meta.arg.conversationId) {
          state.isLoadingMessages = false;
          if (state.newestRequestId === meta.requestId) {
            state.isAllNewerMessagesFetched = false;
            state.newestRequestId = undefined;
          }
        }
      })
      .addCase(conversationActions.toggleConversationStatus.pending, (state, action) => {
        state.isChangingConversationStatus = true;
      })
      .addCase(conversationActions.toggleConversationStatus.fulfilled, (state, { payload }) => {
        const { conversationId, currentStatus, snoozedUntil } = payload;
        const conversation = state.entities[conversationId];
        if (!conversation) {
          return;
        }
        conversation.localStatusPreviousStatus = conversation.status;
        conversation.status = currentStatus;
        conversation.snoozedUntil = snoozedUntil;
        conversation.localStatusUpdatedAt = conversation.updatedAt;
        state.isChangingConversationStatus = false;
      })
      .addCase(conversationActions.toggleConversationStatus.rejected, state => {
        state.isChangingConversationStatus = false;
      })
      .addCase(conversationActions.updateCustomAttributes.fulfilled, (state, { payload }) => {
        const conversation = state.entities[payload.conversationId];
        if (conversation) {
          conversation.customAttributes = payload.customAttributes;
        }
      })
      .addCase(conversationActions.muteConversation.fulfilled, (state, action) => {
        const { conversationId } = action.payload;
        const conversation = state.entities[conversationId];
        if (!conversation) {
          return;
        }
        conversation.muted = true;
      })
      .addCase(conversationActions.unmuteConversation.fulfilled, (state, action) => {
        const { conversationId } = action.payload;
        const conversation = state.entities[conversationId];
        if (!conversation) {
          return;
        }
        conversation.muted = false;
      })
      .addCase(conversationActions.markMessagesUnread.fulfilled, (state, action) => {
        const { conversationId, unreadCount, agentLastSeenAt } = action.payload;
        const conversation = state.entities[conversationId];
        if (!conversation) {
          return;
        }
        conversation.unreadCount = unreadCount;
        conversation.agentLastSeenAt = agentLastSeenAt;
      })
      .addCase(conversationActions.markMessageRead.fulfilled, (state, action) => {
        const { conversationId, agentLastSeenAt, unreadCount } = action.payload;
        const conversation = state.entities[conversationId];
        if (!conversation) {
          return;
        }
        conversation.unreadCount = unreadCount;
        conversation.agentLastSeenAt = agentLastSeenAt;
      })
      .addCase(conversationActions.translateMessage.fulfilled, (state, action) => {
        const { conversationId, messageId, targetLanguage, content } = action.payload;
        if (!content) {
          return;
        }
        const conversation = state.entities[conversationId];
        if (!conversation) {
          return;
        }
        const messageIndex = conversation.messages.findIndex(m => m.id === messageId);
        if (messageIndex !== -1) {
          const message = conversation.messages[messageIndex];
          const existing =
            message.contentAttributes ?? ({} as NonNullable<Message['contentAttributes']>);
          conversation.messages[messageIndex] = {
            ...message,
            contentAttributes: {
              ...existing,
              translations: {
                ...existing.translations,
                [targetLanguage]: content,
              },
            },
          };
        }
      });
  },
});

export const {
  clearAllConversations,
  updateConversation,
  updateConversationLastActivity,
  addOrUpdateMessage,
  removeUnsentMessage,
  addConversation,
} = conversationSlice.actions;

export default conversationSlice.reducer;
