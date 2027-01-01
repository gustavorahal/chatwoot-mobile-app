import { configureStore } from '@reduxjs/toolkit';
import type { Asset } from 'react-native-image-picker';
import type { AppDispatch } from '@/store';
import sendMessageReducer from '@/store/conversation/sendMessageSlice';
import { showToast } from '@/utils/toastUtils';
import { validateFilesAndSetAttachments } from '../CommandOptionsMenu';

jest.mock('react-native-reanimated', () => ({ SlideInDown: {}, SlideOutDown: {} }));
jest.mock('react-native-image-picker', () => ({}));
jest.mock('react-native-permissions', () => ({}));
jest.mock('react-native-safe-area-context', () => ({}));
jest.mock('@react-native-documents/picker', () => ({ types: {}, errorCodes: {} }));
jest.mock('@/hooks', () => ({}));
jest.mock('@/context', () => ({}));
jest.mock('@/theme/useTailwind', () => ({}));
jest.mock('@/navigation/split/SplitViewContext', () => ({}));
jest.mock('@/svg-icons', () => ({
  AttachFileIcon: () => null,
  CameraIcon: () => null,
  MacrosIcon: () => null,
  PhotosIcon: () => null,
  WhatsAppMonochromeIcon: () => null,
}));
jest.mock('@/utils', () => ({}));
jest.mock('@/components-next/common', () => ({}));
jest.mock('@/store/conversation/conversationSelectors', () => ({}));
jest.mock('@/store/inbox/inboxSelectors', () => ({}));
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@/utils/toastUtils', () => ({ showToast: jest.fn() }));

const MB = 1024 * 1024;

const files = (count: number, overrides: Partial<Asset> = {}) =>
  Array.from({ length: count }, (_, index) => ({
    uri: `file:///${index}.jpg`,
    type: 'image/jpeg',
    fileSize: MB,
    ...overrides,
  }));

const createPicker = () => {
  const store = configureStore({ reducer: { sendMessage: sendMessageReducer } });
  return {
    pick: (assets: Asset[]) =>
      validateFilesAndSetAttachments(store.dispatch as unknown as AppDispatch, assets),
    count: () => store.getState().sendMessage.attachments.length,
  };
};

beforeEach(() => jest.clearAllMocks());

describe('picking files', () => {
  it('accepts 10 files over several picks without a warning', () => {
    const { pick, count } = createPicker();
    pick(files(6));
    pick(files(4));
    expect(count()).toBe(10);
    expect(showToast).not.toHaveBeenCalled();
  });

  it('keeps the first 10 files and says that some were left out', () => {
    const { pick, count } = createPicker();
    pick(files(6));
    pick(files(6));
    expect(count()).toBe(10);
    expect(showToast).toHaveBeenCalledWith({ message: 'CONVERSATION.ATTACHMENT_LIMIT' });
  });

  it('does not count a file that is too large', () => {
    const { pick, count } = createPicker();
    pick([...files(1, { type: 'video/mp4', fileSize: 30 * MB }), ...files(10)]);
    expect(count()).toBe(10);
    expect(showToast).toHaveBeenCalledWith({ message: 'CONVERSATION.FILE_SIZE_LIMIT' });
  });
});
