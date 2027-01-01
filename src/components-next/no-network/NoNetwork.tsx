import { useTailwind } from '@/theme/useTailwind';
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import i18n from '@/i18n';
import { isOffline } from '@/utils/networkUtils';

// Changing from Wi-Fi to mobile data drops the connection for a moment.
const SHOW_DELAY_MS = 3000;

export const NoNetworkBar = () => {
  const tailwind = useTailwind();
  const [isDisconnected, setDisconnected] = useState(false);
  const [isVisible, setVisible] = useState(false);

  useEffect(() => NetInfo.addEventListener(state => setDisconnected(isOffline(state))), []);

  useEffect(() => {
    if (!isDisconnected) return;
    const timer = setTimeout(() => setVisible(true), SHOW_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setVisible(false);
    };
  }, [isDisconnected]);

  return isVisible ? (
    <View accessibilityLiveRegion="polite" style={tailwind.style('px-4 py-1 bg-amber-100')}>
      <Text style={tailwind.style('text-cxs font-inter-420-20 text-center text-amber-950')}>
        {i18n.t('ERRORS.OfFLINE')}
      </Text>
    </View>
  ) : null;
};
