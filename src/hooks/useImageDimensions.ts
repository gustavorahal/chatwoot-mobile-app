import { useEffect, useMemo, useState } from 'react';
import { Image as RNImage } from 'react-native';

import { useRetry } from './useRetry';

export type ImageCellProps = {
  imageSrc: string;
  /** The same photo on this phone, when it was sent from here. */
  localSrc?: string;
};

export type ImageContainerProps = ImageCellProps & {
  maxWidth?: number;
  maxHeight?: number;
};

const imageDimensionsCache = new Map<string, { width: number; height: number }>();

export const useImageDimensions = (
  imageSrc: string,
  maxWidth = 300,
  maxHeight = 360,
  localSrc?: string,
) => {
  const retry = useRetry(imageSrc);
  const [imageDimensions, setImageDimensions] = useState<{ width: number; height: number } | null>(
    null,
  );

  useEffect(() => {
    let isMounted = true;
    const cachedImageDimensions = imageDimensionsCache.get(imageSrc);

    if (cachedImageDimensions) {
      setImageDimensions(cachedImageDimensions);
      return () => {
        isMounted = false;
      };
    }

    const load = (source: string) =>
      RNImage.getSize(
        source,
        (width, height) => {
          if (!isMounted || width <= 0 || height <= 0) {
            return;
          }
          const dimensions = { width, height };
          imageDimensionsCache.set(imageSrc, dimensions);
          setImageDimensions(dimensions);
        },
        () => {
          if (!isMounted) {
            return;
          }
          // The system can have deleted the photo on the phone.
          if (source !== imageSrc) {
            load(imageSrc);
            return;
          }
          setImageDimensions(null);
          retry(() => load(imageSrc));
        },
      );
    load(localSrc ?? imageSrc);

    return () => {
      isMounted = false;
    };
  }, [imageSrc, localSrc, retry]);

  const imageStyle = useMemo(() => {
    const fallbackHeight = Math.round(maxWidth * 0.75);
    if (!imageDimensions) {
      return { width: maxWidth, height: fallbackHeight };
    }
    const imageRatio = imageDimensions.width / imageDimensions.height;
    let width = Math.min(maxWidth, imageDimensions.width);
    let height = Math.round(width / imageRatio);

    if (height > maxHeight) {
      const scale = maxHeight / height;
      width = Math.round(width * scale);
      height = maxHeight;
    }

    return { width, height };
  }, [imageDimensions, maxHeight, maxWidth]);

  return imageStyle;
};
