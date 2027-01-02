import { useTailwind } from '@/theme/useTailwind';
import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import Animated, {
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSlaPillVisibility } from '../../SlaPillVisibility';
import { FlashList, FlashListRef } from '@shopify/flash-list';
import { useAppKeyboardAnimation } from '@/utils';
import { Message } from '@/types';
import { MessageComponent } from '../message-item/Message';
import { useRefsContext } from '@/context';
import { MESSAGE_TYPES } from '@/constants';
import { isUnsentMessage } from '@/utils/messageUtils';
import { scheduleOnRN } from 'react-native-worklets';
import { ScrollToNewestButton } from './ScrollToNewestButton';

export type FlashListRenderProps = {
  item: { date: string } | Message;
  index: number;
};

const AnimatedFlashlist = Animated.createAnimatedComponent(FlashList<Message | { date: string }>);

// The list is inverted, so at offset 0 the newest message shows without any scrolling.
const SHOW_NEWEST = { disabled: true };

type DateSectionProps = { item: { date: string } };

const DateSection = ({ item }: DateSectionProps) => {
  const tailwind = useTailwind();
  return (
    <Animated.View style={tailwind.style('flex flex-row justify-center items-center py-4')}>
      <Animated.View style={tailwind.style('rounded-lg py-1 px-[7px] bg-blackA-A3')}>
        <Animated.Text
          style={tailwind.style(
            'text-cxs font-inter-420-20 tracking-[0.32px] text-blackA-A11 leading-[15px]',
          )}>
          {item.date}
        </Animated.Text>
      </Animated.View>
    </Animated.View>
  );
};

type MessagesListPresentationProps = {
  messages: (Message | { date: string })[];
  isFlashListReady: boolean;
  setFlashListReady: (ready: boolean) => void;
  onEndReached: () => void;
  onStartReached: () => void;
  /** False while a search shows older messages. */
  hasNewest?: boolean;
  onLoadNewest?: () => void;
  isEmailInbox: boolean;
  currentUserId: number;
  isSearchNavigation?: boolean;
  highlightedMessageId?: number;
};

export const MessagesList = ({
  messages,
  isFlashListReady,
  setFlashListReady,
  onEndReached,
  onStartReached,
  hasNewest = true,
  onLoadNewest,
  isEmailInbox,
  currentUserId,
  isSearchNavigation = false,
  highlightedMessageId,
}: MessagesListPresentationProps) => {
  const tailwind = useTailwind();
  const { progress, height } = useAppKeyboardAnimation();
  const { messageListRef } = useRefsContext();
  const slaPill = useSlaPillVisibility();
  const [isAtNewest, setIsAtNewest] = useState(true);
  const [hasUnseen, setHasUnseen] = useState(false);
  const isScrolledToNewest = useSharedValue(true);
  const isGoingToNewest = useSharedValue(false);
  const onScroll = useAnimatedScrollHandler({
    onScroll: event => {
      const isNow = event.contentOffset.y < 8;
      if (isNow) isGoingToNewest.value = false;
      if (isGoingToNewest.value || isNow === isScrolledToNewest.value) return;
      isScrolledToNewest.value = isNow;
      scheduleOnRN(setIsAtNewest, isNow);
      if (slaPill) slaPill.value = withTiming(isNow ? 1 : 0, { duration: 180 });
    },
  });
  const typedMessageListRef = messageListRef as React.RefObject<
    FlashListRef<Message | { date: string }>
  >;

  // A page that completes a search arrives together with hasNewest and must not move the list.
  const hadNewest = useRef(hasNewest);
  const showsNewest = isAtNewest && hasNewest && hadNewest.current;

  const goToNewest = () => {
    if (!hasNewest) onLoadNewest?.();
    if (!isAtNewest) isGoingToNewest.value = true;
    setIsAtNewest(true);
    // After FlashList has adjusted the position to a new message.
    requestAnimationFrame(() => {
      typedMessageListRef.current?.scrollToOffset({ offset: 0, animated: true });
    });
  };

  const newest = messages[0];
  const newestId = newest && !('date' in newest) ? newest.id : null;
  const lastNewestId = useRef(newestId);
  useEffect(() => {
    const isFirstLoad = lastNewestId.current === null;
    if (newestId === lastNewestId.current) return;
    lastNewestId.current = newestId;
    if (isFirstLoad || !newest || 'date' in newest) return;
    const senderId = newest.sender?.id ?? newest.senderId;
    const isOwn = newest.messageType === MESSAGE_TYPES.OUTGOING && senderId === currentUserId;
    if (isUnsentMessage(newest)) goToNewest();
    else if (!isOwn && !isAtNewest && hadNewest.current) setHasUnseen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newestId]);

  useEffect(() => {
    hadNewest.current = hasNewest;
  }, [hasNewest]);

  useEffect(() => {
    if (showsNewest) setHasUnseen(false);
  }, [showsNewest]);

  const handleRender = ({ item, index }: { item: Message | { date: string }; index: number }) => {
    if ('date' in item) {
      return <DateSection item={item} />;
    }

    const isTarget = highlightedMessageId !== undefined && highlightedMessageId === item.id;

    return (
      <MessageComponent
        item={item}
        index={index}
        isEmailInbox={isEmailInbox}
        currentUserId={currentUserId}
        isTargetMessage={isTarget}
      />
    );
  };

  const animatedFlashlistStyle = useAnimatedStyle(() => {
    return {
      marginBottom: withSpring(interpolate(progress.value, [0, 1], [0, height.value]), {
        stiffness: 240,
        damping: 38,
      }),
    };
  });

  return (
    <Animated.View style={[tailwind.style('flex-1 min-h-10'), animatedFlashlistStyle]}>
      <AnimatedFlashlist
        onLoad={() => {
          // Search navigation positions once items are drawn (measured), so
          // scroll-to-target lands accurately.
          if (isSearchNavigation && !isFlashListReady) {
            setFlashListReady(true);
          }
        }}
        onScrollBeginDrag={() => {
          isGoingToNewest.value = false;
          setIsAtNewest(isScrolledToNewest.value);
          // Normal chat becomes ready on the first user drag, which gates pagination.
          if (!isSearchNavigation && !isFlashListReady) {
            setFlashListReady(true);
          }
        }}
        ref={typedMessageListRef}
        // Data is newest-first, so inverted renders index 0 at the visual bottom.
        // Older history loads via onEndReached, newer via onStartReached.
        inverted
        maintainVisibleContentPosition={showsNewest ? SHOW_NEWEST : undefined}
        onScroll={onScroll}
        scrollEventThrottle={16}
        getItemType={item => ('date' in item ? 'date' : 'message')}
        drawDistance={500}
        showsVerticalScrollIndicator={false}
        renderItem={handleRender}
        onEndReached={onEndReached}
        onEndReachedThreshold={0.2}
        onStartReached={onStartReached}
        onStartReachedThreshold={0.1}
        data={messages}
        contentContainerStyle={tailwind.style('px-3')}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(item: { date: string } | Message) => {
          if ('date' in item) {
            return item.date.toString();
          }
          return item.id.toString();
        }}
      />
      {isAtNewest && hasNewest ? null : (
        <View style={tailwind.style('absolute right-3 bottom-3')}>
          <ScrollToNewestButton hasUnseen={hasUnseen} onPress={goToNewest} />
        </View>
      )}
    </Animated.View>
  );
};
