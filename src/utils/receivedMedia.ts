import { Platform, ToastAndroid } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';

import i18n from '@/i18n';
import { getUuid } from './messageUtils';
import { showToast } from './toastUtils';

// The full-screen photo viewer is a separate window that covers the app's own toasts.
const notify = (key: string) => {
  const message = i18n.t(`CONVERSATION.${key}`);
  if (Platform.OS === 'android') ToastAndroid.show(message, ToastAndroid.SHORT);
  else showToast({ message });
};

const getDownloads = () => new Directory(Paths.cache, 'received-media');

// Each file gets its own folder, because many are called just "image.jpg".
const createFolder = () => {
  const folder = new Directory(getDownloads(), getUuid());
  folder.create({ intermediates: true });
  return folder;
};

let isBusy = false;

const runOnce = async (action: () => Promise<void>, errorKey: string) => {
  if (isBusy) {
    notify('STILL_DOWNLOADING');
    return;
  }
  isBusy = true;
  try {
    await action();
  } catch {
    notify(errorKey);
  } finally {
    isBusy = false;
  }
};

export const saveToGallery = (urls: string[]) =>
  runOnce(async () => {
    const isWriteOnly = true;
    const { granted } = await MediaLibrary.requestPermissionsAsync(isWriteOnly);
    if (!granted) throw new Error('No permission to save to the gallery');
    for (const url of urls) {
      const folder = createFolder();
      try {
        const file = await File.downloadFileAsync(url, folder);
        await MediaLibrary.Asset.create(file.uri);
      } finally {
        folder.delete();
      }
    }
    notify('SAVE_TO_GALLERY_SUCCESS');
  }, 'SAVE_TO_GALLERY_ERROR');

export const shareFile = (url: string) =>
  runOnce(async () => {
    // The other app can still be reading a shared file, so it is only deleted before the next one.
    const downloads = getDownloads();
    if (downloads.exists) downloads.delete();
    const file = await File.downloadFileAsync(url, createFolder());
    await Sharing.shareAsync(file.uri);
  }, 'SHARE_ERROR');
