import { useTailwind } from '@/theme/useTailwind';
import React, { useEffect, useRef, useState } from 'react';
import { View, type NativeSyntheticEvent } from 'react-native';
import { Image, type ImageStyle } from 'expo-image';
import { Galeria } from '@nandorojo/galeria';
import i18n from '@/i18n';
import { saveToGallery, shareFile } from '@/utils/receivedMedia';
import { useImageDimensions } from '@/hooks/useImageDimensions';
import { useRetry } from '@/hooks/useRetry';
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

type PhotoProps = ImageCellProps & {
  contentFit: 'contain' | 'cover';
  style: ImageStyle;
  frameStyle?: string;
  testID?: string;
};

const Photo = ({ imageSrc, localSrc, contentFit, style, frameStyle = '', testID }: PhotoProps) => {
  const tailwind = useTailwind();
  const imageRef = useRef<Image>(null);
  const retry = useRetry(imageSrc);
  const [shownSrc, setShownSrc] = useState<string>();

  // The list reuses this view for other messages.
  useEffect(() => () => setShownSrc(undefined), [imageSrc]);

  return (
    <View style={tailwind.style('bg-gray-100 overflow-hidden', frameStyle)}>
      {/* Not a placeholder of the image below: Android would decode that one in full size. */}
      {localSrc && shownSrc !== imageSrc ? (
        <Image
          source={{ uri: localSrc }}
          recyclingKey={localSrc}
          contentFit={contentFit}
          style={tailwind.style('absolute inset-0')}
        />
      ) : null}
      <Galeria urls={[imageSrc]}>
        <Galeria.Image {...getViewerActions(imageSrc)}>
          <Image
            ref={imageRef}
            testID={testID}
            source={{ uri: imageSrc }}
            recyclingKey={imageSrc}
            onDisplay={() => setShownSrc(imageSrc)}
            onError={() => retry(() => imageRef.current?.reloadAsync().catch(() => {}))}
            contentFit={contentFit}
            style={style}
          />
        </Galeria.Image>
      </Galeria>
    </View>
  );
};

export const ImageBubbleContainer = (props: ImageContainerProps) => {
  const { imageSrc, localSrc, maxWidth = 300, maxHeight = 360 } = props;
  const imageStyle = useImageDimensions(imageSrc, maxWidth, maxHeight, localSrc);

  return (
    <Photo
      testID="message-photo"
      imageSrc={imageSrc}
      localSrc={localSrc}
      contentFit="contain"
      style={imageStyle}
    />
  );
};

// Fixed-size media thumbnail.
export const ImageThumbnail = (props: ImageCellProps) => {
  const tailwind = useTailwind();

  return (
    <Photo
      {...props}
      contentFit="cover"
      style={tailwind.style('h-[72px] w-[72px]')}
      frameStyle="rounded-xl"
    />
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
