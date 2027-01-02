import React from 'react';
import { View } from 'react-native';

import { useTailwind } from '@/theme/useTailwind';

const MIN_HEIGHT = 3;
const MAX_HEIGHT = 20;

type RecordingLevelsProps = {
  /** From 0 (silence) to 1, the newest last. */
  levels: number[];
  barStyle: string;
};

/** How loud the microphone was in the last seconds. The bars stay flat when it picks up nothing. */
export const RecordingLevels = ({ levels, barStyle }: RecordingLevelsProps) => {
  const tailwind = useTailwind();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={tailwind.style(
        'flex-1 flex-row items-center justify-end overflow-hidden mx-3',
        `h-[${MAX_HEIGHT}px]`,
      )}>
      {levels.map((level, index) => (
        <View
          key={index}
          style={[
            tailwind.style('w-[3px] ml-0.5 rounded-full', barStyle),
            { height: MIN_HEIGHT + level * (MAX_HEIGHT - MIN_HEIGHT) },
          ]}
        />
      ))}
    </View>
  );
};
