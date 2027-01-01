import { useTailwind } from '@/theme/useTailwind';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, StatusBar } from 'react-native';
import Animated, { LinearTransition, SharedValue } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SplitView } from '@/navigation/split/SplitView';
import { SplitEmptyState } from '@/navigation/split/SplitEmptyState';
import {
  HeaderSpacer,
  PullToRefreshIndicator,
  ScrollEdgeHeader,
  useScrollEdge,
} from '@/components-next/side-toolbar';
import { FlashList } from '@shopify/flash-list';

import {
  ConversationItemContainer,
  ConversationHeader,
  StatusFilters,
  SortByFilters,
  InboxFilters,
  AssigneeTypeFilters,
} from './components';

import { ActionTabs, NoNetworkBar } from '@/components-next';
import { Sheet } from '@/components-next/common/sheet/Sheet';

import { EmptyStateIcon } from '@/svg-icons';
import {
  ConversationListStateProvider,
  useConversationListStateContext,
  useRefsContext,
} from '@/context';

import { Conversation } from '@/types';
import { useAppDispatch, useAppSelector } from '@/hooks';
import {
  selectBottomSheetState,
  setBottomSheetState,
} from '@/store/conversation/conversationHeaderSlice';
import { resetActionState } from '@/store/conversation/conversationActionSlice';
import {
  selectConversationsLoading,
  selectIsAllConversationsFetched,
  getFilteredConversations,
} from '@/store/conversation/conversationSelectors';
import { selectFilters } from '@/store/conversation/conversationFilterSlice';
import { loadMoreConversations, refreshConversations } from '@/store/conversation/catchUp';
import { clearAllConversations } from '@/store/conversation/conversationSlice';
import { selectUserId, selectCurrentUserAccountId } from '@/store/auth/authSelectors';
import { clearAllContacts } from '@/store/contact/contactSlice';
import { clearAssignableAgents } from '@/store/assignable-agent/assignableAgentSlice';

import i18n from '@/i18n';
import ActionBottomSheet from '@/navigation/tabs/ActionBottomSheet';
import { IOS_DESIGN, useTabBarHeight, useIsSplitLayout, useSideTabBarLayout } from '@/utils';

const AnimatedFlashList = Animated.createAnimatedComponent(FlashList);

type FlashListRenderItemType = {
  item: Conversation;
  index: number;
};

type OverlayListProps = {
  overlayHeaderHeight?: number;
  splitEmpty?: boolean;
  scrollY?: SharedValue<number>;
  isDragging?: SharedValue<number>;
  onScroll?: ReturnType<typeof useScrollEdge>['onScroll'];
};
const ConversationList = ({
  overlayHeaderHeight = 0,
  splitEmpty = false,
  onScroll,
  scrollY,
  isDragging,
}: OverlayListProps) => {
  const tailwind = useTailwind();
  const dispatch = useAppDispatch();
  const tabBarHeight = useTabBarHeight();

  // This is used to prevent the infinite scrolling before the list is ready
  const [isFlashListReady, setFlashListReady] = useState(false);
  // This is used for pull to refresh
  const [isRefreshing, setIsRefreshing] = useState(false);
  const userId = useAppSelector(selectUserId);
  const accountId = useAppSelector(selectCurrentUserAccountId);

  // This is used to store the index of the item that is currently selected
  const { openedRowIndex } = useConversationListStateContext();

  // This is used to check if the conversations are still loading
  const isConversationsLoading = useAppSelector(selectConversationsLoading);
  // This is used to check if all the conversations are fetched
  const isAllConversationsFetched = useAppSelector(selectIsAllConversationsFetched);

  const filters = useAppSelector(selectFilters);

  const allConversations = useAppSelector(state =>
    getFilteredConversations(state, filters, userId),
  );

  const handleRender = useCallback(
    ({ item, index }: FlashListRenderItemType) => {
      return (
        <ConversationItemContainer
          index={index}
          conversationItem={item}
          nextConversationId={allConversations[index + 1]?.id}
          openedRowIndex={openedRowIndex as SharedValue<number | null>}
        />
      );
    },
    [allConversations, openedRowIndex],
  );

  // Saved conversations stay on screen while the first refresh runs. Those of another account or
  // filter must not.
  const isFirstFetch = useRef(true);
  useEffect(() => {
    if (!isFirstFetch.current) dispatch(clearAllConversations());
    isFirstFetch.current = false;
    dispatch(clearAllContacts());
    dispatch(clearAssignableAgents());
    dispatch(refreshConversations());
  }, [accountId, filters, dispatch]);

  const ListFooterComponent = () => {
    if (isAllConversationsFetched || !isFlashListReady) return null;
    return (
      <Animated.View
        style={tailwind.style('flex-1 items-center justify-center pt-8', `pb-[${tabBarHeight}px]`)}>
        <ActivityIndicator size="small" />
      </Animated.View>
    );
  };

  const handleRefresh = useCallback(async () => {
    setFlashListReady(false);
    setIsRefreshing(true);
    await dispatch(refreshConversations());
    setIsRefreshing(false);
  }, [dispatch]);

  const handleOnEndReached = () => {
    const shouldLoadMoreConversations =
      isFlashListReady && !isAllConversationsFetched && !isConversationsLoading;
    if (shouldLoadMoreConversations) {
      dispatch(loadMoreConversations());
    }
  };

  const handleScrollBeginDrag = useCallback(() => {
    openedRowIndex.value = -1;
    if (!isFlashListReady) {
      setFlashListReady(true);
    }
  }, [isFlashListReady, openedRowIndex]);

  const shouldShowEmptyLoader = isConversationsLoading && allConversations.length === 0;

  return shouldShowEmptyLoader ? (
    <Animated.View
      style={tailwind.style('flex-1 items-center justify-center', `pb-[${tabBarHeight}px]`)}>
      <ActivityIndicator />
    </Animated.View>
  ) : allConversations.length === 0 ? (
    <Animated.View style={tailwind.style('flex-1')}>
      <Animated.ScrollView
        onScroll={onScroll}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            tintColor={overlayHeaderHeight ? 'transparent' : undefined}
          />
        }
        contentContainerStyle={tailwind.style(
          'flex-1 items-center justify-center',
          `pb-[${tabBarHeight}px]`,
        )}>
        {splitEmpty ? (
          <SplitEmptyState message={i18n.t('CONVERSATION.EMPTY')} />
        ) : (
          <>
            <EmptyStateIcon />
            <Animated.Text style={tailwind.style('pt-6 text-md  tracking-[0.32px] text-gray-800')}>
              {i18n.t('CONVERSATION.EMPTY')}
            </Animated.Text>
          </>
        )}
      </Animated.ScrollView>
      {overlayHeaderHeight && scrollY && isDragging ? (
        <PullToRefreshIndicator
          scrollY={scrollY}
          isDragging={isDragging}
          top={overlayHeaderHeight}
          refreshing={isRefreshing}
        />
      ) : null}
    </Animated.View>
  ) : (
    <Animated.View style={tailwind.style('flex-1')}>
      <AnimatedFlashList
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            tintColor={overlayHeaderHeight ? 'transparent' : undefined}
          />
        }
        onScroll={onScroll}
        scrollEventThrottle={16}
        ListHeaderComponent={
          overlayHeaderHeight ? <HeaderSpacer height={overlayHeaderHeight} /> : null
        }
        scrollIndicatorInsets={overlayHeaderHeight ? { top: overlayHeaderHeight } : undefined}
        showsVerticalScrollIndicator={false}
        data={allConversations}
        onScrollBeginDrag={handleScrollBeginDrag}
        onEndReached={handleOnEndReached}
        onEndReachedThreshold={0.5}
        ListFooterComponent={ListFooterComponent}
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore
        renderItem={handleRender}
        contentContainerStyle={tailwind.style(`pb-[${tabBarHeight - 1}px]`)}
      />
      {overlayHeaderHeight && scrollY && isDragging ? (
        <PullToRefreshIndicator
          scrollY={scrollY}
          isDragging={isDragging}
          top={overlayHeaderHeight}
          refreshing={isRefreshing}
        />
      ) : null}
    </Animated.View>
  );
};

const ConversationScreen = () => {
  const tailwind = useTailwind();
  const isSplit = useIsSplitLayout();
  const [headerHeight, setHeaderHeight] = useState(0);
  const sideTabBar = useSideTabBarLayout();
  const hasOverlayHeader = IOS_DESIGN || sideTabBar !== null;
  const scrollEdge = useScrollEdge();
  const filters = useAppSelector(selectFilters);
  const currentBottomSheet = useAppSelector(selectBottomSheetState);
  const dispatch = useAppDispatch();

  const { filtersModalSheetRef } = useRefsContext();

  const handleOnDismiss = () => {
    /**
     * Resetting the bottoms sheet state to none with a timeout
     * to avoid flickering of bottom sheet
     */
    dispatch(setBottomSheetState('none'));
    dispatch(resetActionState());
  };

  const isInbox = currentBottomSheet === 'inbox_id';

  const filterHeight = (() => {
    switch (currentBottomSheet) {
      case 'status':
        return 290;
      case 'sort_by':
        return 200;
      case 'assignee_type':
        return 200;
      default:
        return 250;
    }
  })();

  return (
    <SplitView resetKey={filters}>
      <SafeAreaView
        edges={
          hasOverlayHeader
            ? isSplit
              ? ['left']
              : ['left', 'right']
            : isSplit
              ? ['top', 'left']
              : ['top', 'left', 'right']
        }
        style={tailwind.style('flex-1 bg-white')}>
        <StatusBar
          translucent
          backgroundColor={tailwind.color('bg-white')}
          barStyle={tailwind.isDark ? 'light-content' : 'dark-content'}
        />
        <ConversationListStateProvider>
          {hasOverlayHeader ? (
            <>
              <Animated.View style={tailwind.style('flex-1')}>
                {headerHeight ? (
                  <ConversationList
                    overlayHeaderHeight={headerHeight}
                    splitEmpty={isSplit}
                    onScroll={scrollEdge.onScroll}
                    scrollY={scrollEdge.scrollY}
                    isDragging={scrollEdge.isDragging}
                  />
                ) : null}
              </Animated.View>
              <ScrollEdgeHeader
                scrollY={scrollEdge.scrollY}
                onHeightChange={setHeaderHeight}
                insetSides={!isSplit}>
                <ConversationHeader />
                <NoNetworkBar />
              </ScrollEdgeHeader>
            </>
          ) : (
            <>
              <ConversationHeader />
              <NoNetworkBar />
              <Animated.View
                style={tailwind.style('flex-1')}
                layout={LinearTransition.springify().damping(22).stiffness(180)}>
                <ConversationList />
              </Animated.View>
            </>
          )}
          <Sheet
            ref={filtersModalSheetRef}
            height={isInbox ? undefined : filterHeight}
            detents={isInbox ? [0.7] : undefined}
            scrollable={isInbox}
            onDismiss={handleOnDismiss}>
            {isInbox ? (
              <InboxFilters />
            ) : (
              <>
                {currentBottomSheet === 'status' ? <StatusFilters /> : null}
                {currentBottomSheet === 'sort_by' ? <SortByFilters /> : null}
                {currentBottomSheet === 'assignee_type' ? <AssigneeTypeFilters /> : null}
              </>
            )}
          </Sheet>
          <ActionBottomSheet />
          <ActionTabs />
        </ConversationListStateProvider>
      </SafeAreaView>
    </SplitView>
  );
};

export default ConversationScreen;
