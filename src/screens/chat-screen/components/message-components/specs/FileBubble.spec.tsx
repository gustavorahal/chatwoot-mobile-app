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
  const open = (fileSrc = 'https://server/a.pdf') =>
    act(async () => {
      renderer = TestRenderer.create(<FileBubblePreview fileSrc={fileSrc} variant="user" />);
    });
  const change = (fileSrc: string, fileSize?: number) =>
    act(async () =>
      renderer.update(<FileBubblePreview fileSrc={fileSrc} fileSize={fileSize} variant="user" />),
    );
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

  it('downloads a sent file once the server has it, and only once', async () => {
    mockFetch.mockImplementation(() => answer(200));
    await open('file:///a.pdf');
    expect(mockFetch).not.toHaveBeenCalled();

    await change('https://server/a.pdf');
    await change('https://server/a.pdf', 10);
    expect(mockFetch.mock.calls).toEqual([['GET', 'https://server/a.pdf']]);
  });

  it('does not mix up two files in the same row', async () => {
    let failFirst!: (error: Error) => void;
    mockFetch
      .mockReturnValueOnce(new Promise((_, reject) => (failFirst = reject)))
      .mockReturnValueOnce(new Promise(() => {}));
    await open();
    await change('https://server/b.pdf');
    await act(async () => failFirst(new Error('Connection lost')));
    await wait(60_000);

    expect(mockFetch.mock.calls.map(([, url]) => url)).toEqual([
      'https://server/a.pdf',
      'https://server/b.pdf',
    ]);
    expect(isSpinning()).toBe(true);
    expect(Alert.alert).not.toHaveBeenCalled();

    await change('file:///c.pdf');
    expect(isSpinning()).toBe(false);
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
