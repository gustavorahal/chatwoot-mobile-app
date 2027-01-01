import {
  createSelector,
  createSlice,
  type EntityState,
  type PayloadAction,
} from '@reduxjs/toolkit';
import { findLastIndex } from 'lodash';

import { MESSAGE_STATUS } from '@/constants';
import type { RootState } from '@/store';
import type { AuthState } from '@/store/auth/authSlice';
import type { Message } from '@/types';
import type { Conversation } from '@/types/Conversation';
import type { PendingMessage } from './conversationTypes';
import { addOrUpdateMessage, removeUnsentMessage } from './conversationSlice';

/**
 * Messages that the server has not confirmed. Every refresh clears the conversations, so without
 * this copy a failed message and its recording would disappear with no way to retry.
 */
export interface UnsentMessagesState {
  messages: Record<string, PendingMessage>;
  /** The recording in progress, kept in case the app closes before the user sends it. */
  recordingDraft?: PendingMessage;
}

const initialState: UnsentMessagesState = { messages: {} };

const unsentMessagesSlice = createSlice({
  name: 'unsentMessages',
  initialState,
  reducers: {
    saveRecordingDraft: (state, { payload }: PayloadAction<PendingMessage>) => {
      state.recordingDraft = payload;
    },
    clearRecordingDraft: state => {
      delete state.recordingDraft;
    },
  },
  extraReducers: builder => {
    builder
      .addCase(
        addOrUpdateMessage,
        (state, { payload }: PayloadAction<PendingMessage | Message>) => {
          const { id, echoId } = payload;
          if (typeof id === 'string' && id === echoId) {
            state.messages[id] = payload as PendingMessage;
          } else if (echoId) {
            delete state.messages[echoId];
          }
        },
      )
      .addCase(removeUnsentMessage, (state, { payload }) => {
        delete state.messages[payload.id];
      })
      .addCase('auth/logout', () => initialState);
  },
});

export const { saveRecordingDraft, clearRecordingDraft } = unsentMessagesSlice.actions;

/** Uploads and recordings do not survive the app closing. Both become messages to retry. */
export const failInterruptedMessages = ({
  recordingDraft,
  ...state
}: UnsentMessagesState): UnsentMessagesState => {
  const messages = Object.values(state.messages ?? {}).map(message => ({
    ...message,
    isQueued: false,
    mayHaveBeenSent:
      message.mayHaveBeenSent || (message.status === MESSAGE_STATUS.PROGRESS && !message.isQueued),
  }));
  if (recordingDraft) messages.push({ ...recordingDraft, isQueued: false, mayHaveBeenSent: false });
  return {
    ...state,
    messages: Object.fromEntries(
      messages.map(message => [message.id, { ...message, status: MESSAGE_STATUS.FAILED }]),
    ),
  };
};

const withMessage = (conversation: Conversation, unsent: Message): Conversation => {
  const { messages } = conversation;
  const index = messages.findIndex(({ id, echoId }) => id === unsent.id || echoId === unsent.id);
  if (index !== -1) {
    const held = messages[index];
    if (held.id !== unsent.id || held.status === unsent.status) return conversation;
    return { ...conversation, messages: messages.with(index, unsent) };
  }
  const position = findLastIndex(messages, ({ createdAt }) => createdAt <= unsent.createdAt) + 1;
  return { ...conversation, messages: messages.toSpliced(position, 0, unsent) };
};

// Spelled out because the root state type depends on this function.
interface StateWithMessages {
  auth: Pick<AuthState, 'user'>;
  conversations: Pick<EntityState<Conversation, number>, 'entities'>;
  unsentMessages: UnsentMessagesState;
}

/** Puts unsent messages back into their conversations, whatever replaced or cleared those. */
export const restoreUnsentMessages = <T extends StateWithMessages>(state: T): T => {
  const accountId = state.auth.user?.account_id;
  let { entities } = state.conversations;
  Object.values(state.unsentMessages.messages).forEach(unsent => {
    const conversation = entities[unsent.conversationId];
    if (!conversation || unsent.accountId !== accountId) return;
    const restored = withMessage(conversation, unsent as unknown as Message);
    if (restored !== conversation) entities = { ...entities, [conversation.id]: restored };
  });
  if (entities === state.conversations.entities) return state;
  return { ...state, conversations: { ...state.conversations, entities } };
};

export const selectUnsentFilePaths = createSelector(
  (state: RootState) => state.unsentMessages.messages,
  messages => Object.values(messages).flatMap(({ file }) => file?.originalPath ?? []),
);

export default unsentMessagesSlice.reducer;
