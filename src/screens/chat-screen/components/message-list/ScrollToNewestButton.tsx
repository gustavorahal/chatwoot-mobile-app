import React from 'react';
import { StyleSheet, View } from 'react-native';

import { GlassCircleButton } from '@/components-next/side-toolbar/GlassCircleButton';
import { CaretBottomSmall } from '@/svg-icons';
import { useTailwind } from '@/theme/useTailwind';
import i18n from '@/i18n';

type ScrollToNewestButtonProps = {
  hasUnseen: boolean;
  onPress: () => void;
};

export const ScrollToNewestButton = ({ hasUnseen, onPress }: ScrollToNewestButtonProps) => {
  const tailwind = useTailwind();
  return (
    <View style={[tailwind.style('rounded-full bg-white'), styles.shadow]}>
      <GlassCircleButton
        icon={<CaretBottomSmall fill={tailwind.color('text-gray-950')} />}
        iconSize={14}
        onPress={onPress}
        accessibilityLabel={i18n.t(
          hasUnseen ? 'CONVERSATION.GO_TO_NEW_MESSAGES' : 'CONVERSATION.GO_TO_NEWEST',
        )}
      />
      {hasUnseen ? (
        <View
          pointerEvents="none"
          style={tailwind.style(
            'absolute right-0 top-0 h-3 w-3 rounded-full border-2 border-white bg-blue-800',
          )}
        />
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  shadow: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 3,
    shadowOpacity: 0.2,
    elevation: 4,
  },
});
