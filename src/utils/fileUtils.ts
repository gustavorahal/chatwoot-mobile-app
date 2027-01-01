import { MAXIMUM_FILE_UPLOAD_SIZE } from '@/constants';
import { expandTabs } from './expandTabs';

export const findFileSize = (bytes: number) => {
  if (bytes === 0) {
    return 0;
  }
  return bytes / (1024 * 1024);
};

export const canUpload = (bytes?: number) =>
  bytes !== undefined && findFileSize(bytes) <= MAXIMUM_FILE_UPLOAD_SIZE;

export const getDisplayFileName = (fileName: string) => {
  try {
    return expandTabs(decodeURIComponent(fileName));
  } catch {
    return expandTabs(fileName);
  }
};
