import React from 'react';
import { Alert } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

import { FileBubblePreview } from '../FileBubble';

const mockFetch = jest.fn();
const mockUnlink = jest.fn(() => Promise.resolve());

jest.mock('react-native-blob-util', () => ({
  __esModule: true,
  default: {
    fs: {
      dirs: { DocumentDir: '/documents' },
      exists: () => Promise.resolve(false),
      unlink: () => mockUnlink(),
    },
    config: () => ({ fetch: mockFetch }),
  },
}));
jest.mock('react-native-file-viewer', () => ({ open: jest.fn() }));
jest.mock('react-native-reanimated', () => {
  const { Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { __esModule: true, default: { View, Text } };
});
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@/theme/useTailwind', () => ({
  useTailwind: () => ({ style: () => ({}), color: () => '' }),
}));
jest.mock('@/components-next/common', () => ({ Icon: () => null }));
jest.mock('@/components-next/spinner', () => ({ Spinner: 'Spinner' }));
jest.mock('@/svg-icons', () => ({ FileIcon: () => null }));

const answer = (status: number) => Promise.resolve({ info: () => ({ status }) });
const wait = (milliseconds: number) => act(() => jest.advanceTimersByTimeAsync(milliseconds));

describe('FileBubblePreview', () => {
  let renderer: TestRenderer.ReactTestRenderer;
  const open = () =>
    act(async () => {
      renderer = TestRenderer.create(
        <FileBubblePreview fileSrc="https://server/a.pdf" variant="user" />,
      );
    });
  const isSpinning = () =>
    renderer.root.findAll(node => String(node.type) === 'Spinner').length > 0;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => jest.useRealTimers());

  it('downloads again when the server does not have the file yet', async () => {
    mockFetch.mockReturnValueOnce(answer(404)).mockReturnValueOnce(answer(200));
    await open();
    expect(mockUnlink).toHaveBeenCalledTimes(1);
    expect(isSpinning()).toBe(true);

    await wait(1000);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(isSpinning()).toBe(false);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('tells once when the file does not arrive', async () => {
    mockFetch.mockImplementation(() => answer(404));
    await open();
    for (const delay of [1000, 2000, 4000, 8000, 15000]) await wait(delay);

    expect(mockFetch).toHaveBeenCalledTimes(6);
    expect(isSpinning()).toBe(false);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  it('stops when the chat closes', async () => {
    mockFetch.mockImplementation(() => answer(404));
    await open();
    act(() => renderer.unmount());
    await wait(60_000);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});
