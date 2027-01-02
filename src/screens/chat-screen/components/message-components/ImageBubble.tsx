import { useTailwind } from '@/theme/useTailwind';
import React from 'react';
import type { NativeSyntheticEvent } from 'react-native';
import { Image } from 'expo-image';
import { Galeria } from '@nandorojo/galeria';
import i18n from '@/i18n';
import { saveToGallery, shareFile } from '@/utils/receivedMedia';
import { useImageDimensions } from '@/hooks/useImageDimensions';
import type { ImageCellProps, ImageContainerProps } from '@/hooks/useImageDimensions';

/** Buttons over the full-screen photo. A photo that is still being sent is already on the phone. */
const getViewerActions = (imageSrc: string) => {
  // Galeria keeps the buttons of the previous photo unless it gets an empty list.
  if (!imageSrc.startsWith('http')) return { overlayActions: [] };
  const actions = [
    { key: 'SAVE_TO_GALLERY', run: () => saveToGallery([imageSrc]) },
    { key: 'SHARE', run: () => shareFile(imageSrc) },
  ];
  return {
    overlayActions: actions.map(({ key }) => i18n.t(`CONVERSATION.LONG_PRESS_ACTIONS.${key}`)),
    onPressOverlayAction: ({ nativeEvent }: NativeSyntheticEvent<{ index: number }>) =>
      actions[nativeEvent.index].run(),
  };
};

export const ImageBubbleContainer = (props: ImageContainerProps) => {
  const tailwind = useTailwind();
  const { imageSrc, maxWidth = 300, maxHeight = 360 } = props;
  const imageStyle = useImageDimensions(imageSrc, maxWidth, maxHeight);

  return (
    <Galeria urls={[imageSrc]}>
      <Galeria.Image {...getViewerActions(imageSrc)}>
        <Image
          testID="message-photo"
          source={{ uri: imageSrc }}
          contentFit="contain"
          style={[tailwind.style('bg-gray-100 overflow-hidden'), imageStyle]}
        />
      </Galeria.Image>
    </Galeria>
  );
};

// Fixed-size media thumbnail.
export const ImageThumbnail = (props: ImageCellProps) => {
  const tailwind = useTailwind();
  const { imageSrc } = props;

  return (
    <Galeria urls={[imageSrc]}>
      <Galeria.Image {...getViewerActions(imageSrc)}>
        <Image
          source={{ uri: imageSrc }}
          contentFit="cover"
          style={tailwind.style('h-[72px] w-[72px] rounded-xl bg-gray-100 overflow-hidden')}
        />
      </Galeria.Image>
    </Galeria>
  );
};

export const ImageBubble = (props: ImageCellProps) => {
  const { imageSrc } = props;

  return (
    <React.Fragment>
      <ImageBubbleContainer {...{ imageSrc }} />
    </React.Fragment>
  );
};
