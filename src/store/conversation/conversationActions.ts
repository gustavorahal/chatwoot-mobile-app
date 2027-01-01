import { createAsyncThunk } from '@reduxjs/toolkit';
import { ConversationService } from './conversationService';
import type {
  ConversationResponse,
  ConversationPayload,
  ApiErrorResponse,
  MessagesPayload,
  MessagesResponse,
  ConversationListResponse,
  ToggleConversationStatusPayload,
  BulkActionPayload,
  AssigneePayload,
  AssignTeamPayload,
  AssignTeamAPIResponse,
  AssigneeAPIResponse,
  MarkMessagesUnreadPayload,
  MarkMessageReadPayload,
  MarkMessageReadOrUnreadResponse,
  MuteOrUnmuteConversationPayload,
  ConversationLabelPayload,
  DeleteMessagePayload,
  DeleteMessageAPIResponse,
  TypingPayload,
  ToggleConversationStatusResponse,
  SendMessageAPIResponse,
  SendMessagePayload,
  TogglePriorityPayload,
  TranslateMessagePayload,
  TranslateMessageAPIResponse,
  PendingMessage,
  UpdateCustomAttributesPayload,
  UpdateCustomAttributesResponse,
} from './conversationTypes';
import { AxiosError } from 'axios';
import { File } from 'expo-file-system';
import { difference, min, range, uniqBy } from 'lodash';
import { MESSAGE_STATUS } from '@/constants';
import type { Message } from '@/types';
import {
  buildCreatePayload,
  createPendingMessage,
  hasMessageFailedWithExternalError,
  isUnsentMessage,
} from '@/utils/messageUtils';
import { transformMessage } from '@/utils/camelCaseKeys';
import { rebuildOggFile } from '@/utils/oggOpus';
import { fitPhoto } from '@/utils/photoFit';
import { Platform } from 'react-native';
import type { AppThunk, RootState } from '@/store';
import { selectCurrentUserAccountId, selectUserId } from '@/store/auth/authSelectors';
import type { AccountScopedRequestConfig } from '@/services/APIService';
import { openConversationIds } from './openChats';

// Without a limit, a message on a dead connection stays in progress and cannot be retried.
const UPLOAD_TIMEOUT_MS = 5 * 60 * 1000;
const TEXT_TIMEOUT_MS = 60 * 1000;

const getSendMessageConfig = ({ file, accountId }: PendingMessage): AccountScopedRequestConfig => ({
  accountId,
  timeout: file ? UPLOAD_TIMEOUT_MS : TEXT_TIMEOUT_MS,
  headers: { 'Content-Type': getSendMessageContentType(file) },
});

const getSendMessageContentType = (file?: SendMessagePayload['file']) => {
  if (!file) return 'application/json';
  return Platform.OS === 'ios' ? file.type : 'multipart/form-data';
};

const createMessage = async (pendingMessage: PendingMessage) => {
  const { conversationId, file } = pendingMessage;
  if (file?.isVoiceMessage && file.type === 'audio/ogg') await rebuildOggFile(file.uri);
  const message = { ...pendingMessage, file: file && (await fitPhoto(file)) };
  try {
    return await ConversationService.sendMessage(
      conversationId,
      buildCreatePayload(message),
      getSendMessageConfig(message),
    );
  } finally {
    // A retry starts again from the original, which stays.
    if (message.file && message.file.uri !== file?.uri) deleteQuietly(message.file.uri);
  }
};

const deleteQuietly = (uri: string) => {
  try {
    new File(uri).delete();
  } catch {
    // The system can clear the cache first.
  }
};

/** The server can confirm a message over the socket while its own answer gets lost. */
const isConfirmed = (state: RootState, message: PendingMessage | Message) =>
  isUnsentMessage(message) && !state.unsentMessages.messages[message.id];

const isBeingSent = (state: RootState, { conversationId, id }: Message) =>
  state.conversations.entities[conversationId]?.messages.find(message => message.id === id)
    ?.status === MESSAGE_STATUS.PROGRESS;

/** Android reports a file that it cannot open in the same way as a lost connection. */
const isReadable = (file: PendingMessage['file']) => !file || new File(file.uri).exists;

const hasTimedOut = (error: unknown) => (error as AxiosError).code === AxiosError.ECONNABORTED;

const CONVERSATIONS_PAGE_SIZE = 20;

const isLastPage = ({ conversations }: ConversationListResponse) =>
  conversations.length < CONVERSATIONS_PAGE_SIZE;

const refreshConversationList = async (
  { page: lastPage, ...payload }: ConversationPayload,
  getState: () => RootState,
): Promise<ConversationListResponse> => {
  const heldIds = getState().conversations.ids;
  const pages = await Promise.all(
    range(1, lastPage + 1).map(page => ConversationService.getConversations({ ...payload, page })),
  );
  const conversations = uniqBy(
    pages.flatMap(page => page.conversations),
    'id',
  );
  const openIds = openConversationIds();
  const fetchedIds = conversations.map(({ id }) => id);
  return {
    conversations,
    meta: pages[0].meta,
    openIds,
    goneIds: difference(heldIds, fetchedIds, openIds),
    isLastPage: isLastPage(pages[lastPage - 1]),
  };
};

const LATEST_PAGE_SIZE = 20;
const RANGE_PAGE_SIZE = 1000;

/**
 * Fetches the latest messages and everything from the oldest loaded one, so no hole is left. When
 * that is too much, only the latest messages stay.
 */
const refreshMessages = async (
  conversationId: number,
  getState: () => RootState,
): Promise<MessagesResponse> => {
  const getHeld = () =>
    (getState().conversations.entities[conversationId]?.messages ?? []).filter(
      message => !isUnsentMessage(message),
    );
  const getIds = (messages: Message[]) => messages.map(({ id }) => id);

  const heldBefore = new Set(getHeld());
  const latest = await ConversationService.fetchPreviousMessages({ conversationId });
  const beforeId = min(getIds(latest.messages)) ?? 0;
  const afterId = min(getIds(getHeld())) ?? beforeId;
  const older =
    afterId < beforeId
      ? await ConversationService.fetchPreviousMessages({ conversationId, afterId, beforeId })
      : undefined;
  const isTooMuch = !!older && older.messages.length >= RANGE_PAGE_SIZE;
  const messages = older && !isTooMuch ? [...older.messages, ...latest.messages] : latest.messages;

  // What the socket brought during the requests is newer than their answers.
  const updatedMeanwhile = new Set(getIds(getHeld().filter(message => !heldBefore.has(message))));
  return {
    ...latest,
    messages: messages.filter(({ id }) => !updatedMeanwhile.has(id)),
    hasOlderMessages: latest.messages.length >= LATEST_PAGE_SIZE,
    dropsBeforeId: isTooMuch ? beforeId : undefined,
  };
};

export const conversationActions = {
  fetchConversations: createAsyncThunk<ConversationListResponse, ConversationPayload>(
    'conversations/fetchConversations',
    async ({ refresh, ...payload }, { getState, rejectWithValue }) => {
      try {
        if (refresh) return await refreshConversationList(payload, getState as () => RootState);
        const response = await ConversationService.getConversations(payload);
        return { ...response, openIds: openConversationIds(), isLastPage: isLastPage(response) };
      } catch (error) {
        const { response } = error as AxiosError<ApiErrorResponse>;
        if (!response) {
          throw error;
        }
        return rejectWithValue(response.data);
      }
    },
  ),
  fetchConversation: createAsyncThunk<ConversationResponse, number>(
    'conversations/fetchConversation',
    async (conversationId, { rejectWithValue }) => {
      try {
        return await ConversationService.fetchConversation(conversationId);
      } catch (error) {
        const { response } = error as AxiosError<ApiErrorResponse>;
        if (!response) {
          throw error;
        }
        return rejectWithValue(response.data);
      }
    },
  ),
  fetchPreviousMessages: createAsyncThunk<MessagesResponse, MessagesPayload>(
    'conversations/fetchPreviousMessages',
    async (payload, { getState, rejectWithValue }) => {
      try {
        if (payload.beforeId == null && payload.afterId == null) {
          return await refreshMessages(payload.conversationId, getState as () => RootState);
        }
        return await ConversationService.fetchPreviousMessages(payload);
      } catch (error) {
        const { response } = error as AxiosError<ApiErrorResponse>;
        if (!response) {
          throw error;
        }
        return rejectWithValue(response.data);
      }
    },
  ),
  sendMessage: createAsyncThunk<SendMessageAPIResponse, SendMessagePayload | PendingMessage>(
    'conversations/sendMessage',
    async (message, { dispatch, getState, rejectWithValue }) => {
      const pendingMessage =
        'echoId' in message
          ? message
          : createPendingMessage({
              accountId: selectCurrentUserAccountId(getState() as RootState),
              ...message,
            });

      try {
        dispatch({
          type: 'conversation/addOrUpdateMessage',
          payload: {
            ...pendingMessage,
            status: MESSAGE_STATUS.PROGRESS,
          },
        });
        const response = await createMessage(pendingMessage);

        const camelCaseMessage = transformMessage(response);

        dispatch({
          type: 'conversation/addOrUpdateMessage',
          payload: {
            ...camelCaseMessage,
            accountId: pendingMessage.accountId,
            status: MESSAGE_STATUS.SENT,
          },
        });
        return response;
      } catch (error) {
        const { response } = error as AxiosError<ApiErrorResponse>;
        const errorMessage = response?.data?.errors?.[0];
        if (!isConfirmed(getState() as RootState, pendingMessage)) {
          dispatch({
            type: 'conversation/addOrUpdateMessage',
            payload: {
              ...pendingMessage,
              meta: {
                error: errorMessage,
              },
              mayHaveBeenSent: hasTimedOut(error),
              status: MESSAGE_STATUS.FAILED,
            },
          });
        }
        if (!response) {
          throw error;
        }
        return rejectWithValue(response.data);
      }
    },
  ),
  /**
   * Sends one message at a time, so that the server keeps their order. Without an answer from the
   * server the others would fail too, so they are left ready to be retried.
   */
  sendMessages:
    (payloads: SendMessagePayload[]): AppThunk<Promise<void>> =>
    async (dispatch, getState) => {
      const accountId = selectCurrentUserAccountId(getState());
      const queue = payloads.map(payload => createPendingMessage({ accountId, ...payload }));
      for (let index = 0; index < queue.length; index += 1) {
        const wasForgottenOnLogout = index > 0 && isConfirmed(getState(), queue[index]);
        if (wasForgottenOnLogout) return;
        // Stored while they wait, so that none is lost if the app closes. The new time keeps them
        // below the ones already sent.
        const createdAt = Math.floor(Date.now() / 1000);
        queue.slice(index).forEach(message =>
          dispatch({
            type: 'conversation/addOrUpdateMessage',
            payload: { ...message, createdAt, isQueued: true },
          }),
        );
        const result = await dispatch(
          conversationActions.sendMessage({ ...queue[index], createdAt }),
        );
        const gotNoAnswer =
          conversationActions.sendMessage.rejected.match(result) &&
          result.error.name === 'AxiosError' &&
          isReadable(queue[index].file);
        if (gotNoAnswer) {
          queue
            .slice(index + 1)
            .filter(message => !isConfirmed(getState(), message))
            .forEach(message =>
              dispatch({
                type: 'conversation/addOrUpdateMessage',
                payload: { ...message, createdAt, status: MESSAGE_STATUS.FAILED },
              }),
            );
          return;
        }
      }
    },
  /** Keeps a message in its conversation, ready to be sent with a retry. */
  saveUnsentMessage:
    (payload: SendMessagePayload): AppThunk =>
    (dispatch, getState) => {
      const isSignedIn = !!selectUserId(getState());
      if (!isSignedIn) return;
      dispatch({
        type: 'conversation/addOrUpdateMessage',
        payload: { ...createPendingMessage(payload), status: MESSAGE_STATUS.FAILED },
      });
    },
  retryMessage: createAsyncThunk<SendMessageAPIResponse, Message>(
    'conversations/retryMessage',
    async (failedMessage, { dispatch, getState, rejectWithValue }) => {
      const { conversationId, id } = failedMessage;

      try {
        dispatch({
          type: 'conversation/addOrUpdateMessage',
          payload: {
            ...failedMessage,
            status: MESSAGE_STATUS.PROGRESS,
          },
        });

        // A message that reached the server and failed to deliver is retried through the retry
        // endpoint. One that never left the app is created again from the stored pending message.
        let response: SendMessageAPIResponse;
        if (hasMessageFailedWithExternalError(failedMessage)) {
          response = await ConversationService.retryMessage({ conversationId, messageId: id });
        } else {
          response = await createMessage(failedMessage as unknown as PendingMessage);
        }

        const camelCaseMessage = transformMessage(response);

        dispatch({
          type: 'conversation/addOrUpdateMessage',
          payload: {
            ...camelCaseMessage,
            accountId: failedMessage.accountId,
            status: MESSAGE_STATUS.SENT,
          },
        });
        return response;
      } catch (error) {
        const { response } = error as AxiosError<ApiErrorResponse>;
        const errorMessage = response?.data?.errors?.[0];
        if (!isConfirmed(getState() as RootState, failedMessage)) {
          dispatch({
            type: 'conversation/addOrUpdateMessage',
            payload: {
              ...failedMessage,
              meta: {
                error: errorMessage,
              },
              mayHaveBeenSent: failedMessage.mayHaveBeenSent || hasTimedOut(error),
              status: MESSAGE_STATUS.FAILED,
            },
          });
        }
        if (!response) {
          throw error;
        }
        return rejectWithValue(response.data);
      }
    },
    // A second tap must not send the message twice.
    { condition: (message, { getState }) => !isBeingSent(getState() as RootState, message) },
  ),
  toggleConversationStatus: createAsyncThunk<
    ToggleConversationStatusResponse,
    ToggleConversationStatusPayload
  >('conversations/toggleConversationStatus', async (payload, { rejectWithValue }) => {
    try {
      return await ConversationService.toggleConversationStatus(payload);
    } catch (error) {
      const { response } = error as AxiosError<ApiErrorResponse>;
      if (!response) {
        throw error;
      }
      return rejectWithValue(response.data);
    }
  }),
  updateCustomAttributes: createAsyncThunk<
    UpdateCustomAttributesResponse,
    UpdateCustomAttributesPayload
  >('conversations/updateCustomAttributes', async (payload, { rejectWithValue }) => {
    try {
      return await ConversationService.updateCustomAttributes(payload);
    } catch (error) {
      const { response } = error as AxiosError<ApiErrorResponse>;
      if (!response) {
        throw error;
      }
      return rejectWithValue(response.data);
    }
  }),
  bulkAction: createAsyncThunk<void, BulkActionPayload>(
    'conversations/bulkAction',
    async (payload, { rejectWithValue }) => {
      await ConversationService.bulkAction(payload);
    },
  ),
  assignConversation: createAsyncThunk<AssigneeAPIResponse, AssigneePayload>(
    'conversations/assignConversation',
    async (payload, { rejectWithValue }) => {
      try {
        return await ConversationService.assignConversation(payload);
      } catch (error) {
        const { response } = error as AxiosError<ApiErrorResponse>;
        if (!response) {
          throw error;
        }
        return rejectWithValue(response.data);
      }
    },
  ),
  assignTeam: createAsyncThunk<AssignTeamAPIResponse, AssignTeamPayload>(
    'conversations/assignTeam',
    async (payload, { rejectWithValue }) => {
      try {
        return await ConversationService.assignTeam(payload);
      } catch (error) {
        const { response } = error as AxiosError<ApiErrorResponse>;
        if (!response) {
          throw error;
        }
        return rejectWithValue(response.data);
      }
    },
  ),
  markMessagesUnread: createAsyncThunk<
    MarkMessageReadOrUnreadResponse,
    MarkMessagesUnreadPayload,
    { rejectValue: ApiErrorResponse }
  >('conversations/markMessagesUnread', async (payload, { rejectWithValue }) => {
    try {
      return await ConversationService.markMessagesUnread(payload);
    } catch (error) {
      const { response } = error as AxiosError<ApiErrorResponse>;
      if (!response) {
        throw error;
      }
      return rejectWithValue(response.data);
    }
  }),
  markMessageRead: createAsyncThunk<
    MarkMessageReadOrUnreadResponse,
    MarkMessageReadPayload,
    { rejectValue: ApiErrorResponse }
  >('conversations/markMessageRead', async (payload, { rejectWithValue }) => {
    try {
      return await ConversationService.markMessageRead(payload);
    } catch (error) {
      const { response } = error as AxiosError<ApiErrorResponse>;
      if (!response) {
        throw error;
      }
      return rejectWithValue(response.data);
    }
  }),
  muteConversation: createAsyncThunk<
    {
      conversationId: number;
    },
    MuteOrUnmuteConversationPayload
  >('conversations/muteConversation', async (payload, { rejectWithValue }) => {
    await ConversationService.muteConversation(payload);
    return { conversationId: payload.conversationId };
  }),
  unmuteConversation: createAsyncThunk<
    {
      conversationId: number;
    },
    MuteOrUnmuteConversationPayload
  >('conversations/unmuteConversation', async (payload, { rejectWithValue }) => {
    await ConversationService.unmuteConversation(payload);
    return { conversationId: payload.conversationId };
  }),
  addOrUpdateConversationLabels: createAsyncThunk<void, ConversationLabelPayload>(
    'conversations/addOrUpdateConversationLabels',
    async (payload, { rejectWithValue }) => {
      await ConversationService.addOrUpdateConversationLabels(payload);
    },
  ),
  deleteMessage: createAsyncThunk<DeleteMessageAPIResponse, DeleteMessagePayload>(
    'conversations/deleteMessage',
    async (payload, { rejectWithValue }) => {
      return await ConversationService.deleteMessage(payload);
    },
  ),
  toggleTyping: createAsyncThunk<void, TypingPayload>(
    'conversations/toggleTyping',
    async (payload, { rejectWithValue }) => {
      return await ConversationService.toggleTyping(payload);
    },
  ),
  togglePriority: createAsyncThunk<void, TogglePriorityPayload>(
    'conversations/togglePriority',
    async (payload, { rejectWithValue }) => {
      return await ConversationService.togglePriority(payload);
    },
  ),
  translateMessage: createAsyncThunk<
    TranslateMessageAPIResponse & {
      conversationId: number;
      messageId: number;
      targetLanguage: string;
    },
    TranslateMessagePayload
  >('conversations/translateMessage', async (payload, { rejectWithValue }) => {
    try {
      const response = await ConversationService.translateMessage(payload);
      return {
        ...response,
        conversationId: payload.conversationId,
        messageId: payload.messageId,
        targetLanguage: payload.targetLanguage,
      };
    } catch (error) {
      const { response } = error as AxiosError<ApiErrorResponse>;
      if (!response) {
        throw error;
      }
      return rejectWithValue(response.data);
    }
  }),
};
