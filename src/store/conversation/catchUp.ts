import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';

import i18n from '@/i18n';
import type { AppThunk } from '@/store';
import { selectUserId } from '@/store/auth/authSelectors';
import { isOffline } from '@/utils/networkUtils';
import { showToast } from '@/utils/toastUtils';
import { conversationActions } from './conversationActions';
import { selectFilters, type FilterState } from './conversationFilterSlice';
import { selectConversationById } from './conversationSelectors';
import type { ConversationPayload } from './conversationTypes';
import { currentChat, isChatVisible, type OpenChat } from './openChats';

const COLLAPSE_MS = 50;

const runs = new Map<unknown, { isStale: boolean }>();

/**
 * Calls made together share one run. A call made during a run starts one more after it, because
 * the server may have answered the first before the reason for the call.
 */
const runOnce = async (key: unknown, task: () => Promise<unknown>) => {
  const current = runs.get(key);
  if (current) {
    current.isStale = true;
    return;
  }
  const run = { isStale: true };
  const isCurrent = () => runs.get(key) === run;
  runs.set(key, run);
  await new Promise(resolve => setTimeout(resolve, COLLAPSE_MS));
  try {
    while (run.isStale && isCurrent()) {
      run.isStale = false;
      await task();
    }
  } finally {
    if (isCurrent()) runs.delete(key);
  }
};

const toPayload = (filters: FilterState, page: number) =>
  ({
    status: filters.status,
    assigneeType: filters.assignee_type,
    sortBy: filters.sort_by,
    inboxId: parseInt(filters.inbox_id),
    page,
  }) as ConversationPayload;

/** Replaces the list with the given number of pages once they arrive. */
export const refreshConversations =
  (page = 1): AppThunk<Promise<void>> =>
  async (dispatch, getState) => {
    const result = await dispatch(
      conversationActions.fetchConversations({
        ...toPayload(selectFilters(getState()), page),
        refresh: true,
      }),
    );
    const isLatest = getState().conversations.listRequestId === result.meta.requestId;
    const hasNoAnswer =
      conversationActions.fetchConversations.rejected.match(result) &&
      !result.meta.rejectedWithValue;
    // The offline bar tells when the phone has no connection, but not when the server is down.
    if (isLatest && hasNoAnswer && !isOffline(await NetInfo.fetch())) {
      showToast({ message: i18n.t('ERRORS.COMMON_ERROR') });
    }
  };

export const loadMoreConversations = (): AppThunk => (dispatch, getState) => {
  const { loadedPages = 0 } = getState().conversations;
  dispatch(
    conversationActions.fetchConversations(toPayload(selectFilters(getState()), loadedPages + 1)),
  );
};

const isInBackground = () => AppState.currentState === 'background';

let lastRefreshedChat: OpenChat | undefined;

const refreshChat =
  (chat: OpenChat): AppThunk<Promise<void>> =>
  async (dispatch, getState) => {
    if (currentChat() !== chat) return;
    const { conversationId, isSearch } = chat;
    const isFirstLoad = lastRefreshedChat !== chat;
    lastRefreshedChat = chat;
    // A search shows old messages. Adding the latest ones would leave a hole between them.
    const isAtNewest = !isSearch || getState().conversations.isAllNewerMessagesFetched;
    await Promise.all([
      dispatch(conversationActions.fetchConversation(conversationId)),
      isAtNewest &&
        dispatch(conversationActions.fetchPreviousMessages({ conversationId, isFirstLoad })),
    ]);
    const isSeen = isChatVisible(chat) && !isInBackground();
    if (isSeen && selectConversationById(getState(), conversationId)?.unreadCount) {
      dispatch(conversationActions.markMessageRead({ conversationId }));
    }
  };

/** Also runs in the background: a push can start the app, and its tap opens the chat. */
export const refreshCurrentChat = (): AppThunk => dispatch => {
  const chat = currentChat();
  if (chat) runOnce(chat, () => dispatch(refreshChat(chat)));
};

/** Fetches what the socket may have missed: the list and, if there is one, the open chat. */
export const catchUp =
  ({ hasNetworkChanged = false } = {}): AppThunk =>
  (dispatch, getState) => {
    if (isInBackground() || !selectUserId(getState())) return;
    // Requests made on the previous network may hang until they time out.
    if (hasNetworkChanged) runs.clear();
    runOnce('list', () => dispatch(refreshConversations(getState().conversations.loadedPages)));
    dispatch(refreshCurrentChat());
  };
