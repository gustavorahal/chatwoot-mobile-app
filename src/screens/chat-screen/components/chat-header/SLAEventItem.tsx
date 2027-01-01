import { useTailwind } from '@/theme/useTailwind';
import React from 'react';
import { Text, Animated } from 'react-native';
import { SLAEvent } from '@/types/common/SLA';
import { fromUnixTime } from 'date-fns';
import { formatInAppLanguage } from '@/utils/dateLocale';

interface SlaEventsProps {
  label: string;
  items: SLAEvent[];
}

export const SlaEvents = ({ label, items }: SlaEventsProps) => {
  const tailwind = useTailwind();
  const formatDate = (timestamp: number) =>
    formatInAppLanguage(fromUnixTime(timestamp), 'MMM dd, yyyy, hh:mm a', 'PP, p');

  return (
    <Animated.View style={tailwind.style('flex flex-row justify-between')}>
      <Text
        style={tailwind.style(
          'text-sm  text-gray-950 font-inter-medium-24 leading-[21px] tracking-[0.16px]',
        )}>
        {label}
      </Text>
      <Animated.View style={tailwind.style('flex flex-col gap-2')}>
        {items.map(item => (
          <Text
            key={item.id}
            style={tailwind.style(
              'text-sm  text-gray-950 font-inter-420-20 leading-[21px] tracking-[0.16px]',
            )}>
            {formatDate(item.createdAt)}
          </Text>
        ))}
      </Animated.View>
    </Animated.View>
  );
};
