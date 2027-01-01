import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { UnknownAction } from '@reduxjs/toolkit';

import { useAppSelector } from '@/hooks';
import reducer, { addConversation } from '@/store/conversation/conversationSlice';
import { refreshConversations } from '@/store/conversation/catchUp';
import { selectFilters } from '@/store/conversation/conversationFilterSlice';
import type { Conversation } from '@/types';
import ConversationScreen from '../ConversationScreen';

let mockState = reducer(undefined, { type: 'init' });
const mockDispatch = (action: UnknownAction) => {
  mockState = reducer(mockState, action);
};

jest.mock('@/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: jest.fn(),
}));
jest.mock('@/store/conversation/catchUp', () => ({
  refreshConversations: jest.fn(() => ({ type: 'refresh' })),
  loadMoreConversations: jest.fn(),
}));
jest.mock('@/theme/useTailwind', () => ({
  useTailwind: () => ({ style: () => ({}), color: () => '#000' }),
}));
jest.mock('@/utils', () => ({
  useTabBarHeight: () => 0,
  useIsSplitLayout: () => false,
  useSideTabBarLayout: () => null,
}));
jest.mock('@/context', () => ({
  ConversationListStateProvider: ({ children }: React.PropsWithChildren) => children,
  useConversationListStateContext: () => ({ openedRowIndex: { value: null } }),
  useRefsContext: () => ({}),
}));
jest.mock('@/navigation/split/SplitView', () => ({
  SplitView: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('@/navigation/split/SplitEmptyState', () => ({}));
jest.mock('@/navigation/tabs/ActionBottomSheet', () => () => null);
jest.mock('@/components-next/side-toolbar', () => ({ useScrollEdge: () => ({}) }));
jest.mock('@/components-next/common/sheet/Sheet', () => ({ Sheet: () => null }));
jest.mock('@/components-next', () => ({ ActionTabs: () => null, NoNetworkBar: () => null }));
jest.mock('@/svg-icons', () => ({ EmptyStateIcon: () => null }));
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@shopify/flash-list', () => ({ FlashList: () => null }));
jest.mock('react-native-reanimated', () => {
  const { ScrollView, Text, View } = jest.requireActual('react-native');
  const transition = { damping: () => transition, stiffness: () => transition };
  return {
    __esModule: true,
    default: { ScrollView, Text, View, createAnimatedComponent: () => () => null },
    LinearTransition: { springify: () => transition },
  };
});
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('../components', () => ({ ConversationHeader: () => null }));

const nothing: never[] = [];
let filters = { status: 'open' };
let renderer: ReactTestRenderer;

beforeEach(() => {
  jest
    .mocked(useAppSelector)
    .mockImplementation(selector => (selector === selectFilters ? filters : nothing));
  // The chat that a notification opened, or that the last run saved.
  mockDispatch(addConversation({ id: 7, messages: [] } as unknown as Conversation));
  act(() => {
    renderer = create(<ConversationScreen />);
  });
});

afterEach(() => act(() => renderer.unmount()));

it('keeps the open chat when the list is first shown, and clears on a filter change', () => {
  expect(refreshConversations).toHaveBeenCalledTimes(1);
  expect(mockState.ids).toEqual([7]);

  filters = { status: 'resolved' };
  act(() => renderer.update(<ConversationScreen />));
  expect(refreshConversations).toHaveBeenCalledTimes(2);
  expect(mockState.ids).toEqual([]);
});
