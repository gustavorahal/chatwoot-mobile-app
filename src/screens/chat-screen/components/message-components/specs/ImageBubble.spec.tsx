import React from 'react';
import { Image as RNImage } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

import { ImageBubbleContainer, ImageThumbnail } from '../ImageBubble';

const mockReload = jest.fn(() => Promise.resolve());

jest.mock('expo-image', () => {
  const { Component } = jest.requireActual<typeof import('react')>('react');
  return {
    Image: class Image extends Component {
      reloadAsync = mockReload;
      render() {
        return null;
      }
    },
  };
});
jest.mock('@nandorojo/galeria', () => {
  const Galeria = ({ children }: React.PropsWithChildren) => children;
  return { Galeria: Object.assign(Galeria, { Image: Galeria }) };
});
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@/utils/receivedMedia', () => ({}));
jest.mock('@/theme/useTailwind', () => ({ useTailwind: () => ({ style: () => ({}) }) }));

const LOCAL = 'file:///photo.jpg';
let getSize: jest.SpyInstance;
let renderer: TestRenderer.ReactTestRenderer;

const open = (element: React.ReactElement) =>
  act(() => {
    renderer = TestRenderer.create(element);
  });
const findImages = () => renderer.root.findAll(node => !!node.props.source);
const findImage = (uri: string) => findImages().find(node => node.props.source.uri === uri)!;
const wait = (milliseconds: number) => act(() => jest.advanceTimersByTime(milliseconds));

/** Only the given addresses have a photo, of 600 x 300. */
const setAvailable = (...uris: string[]) =>
  getSize.mockImplementation((uri, onSuccess, onFailure) =>
    uris.includes(uri) ? onSuccess(600, 300) : onFailure(new Error('404')),
  );

beforeEach(() => {
  jest.useFakeTimers();
  mockReload.mockClear();
  getSize = jest.spyOn(RNImage, 'getSize');
  setAvailable();
});
afterEach(() => {
  act(() => renderer.unmount());
  jest.useRealTimers();
});

describe.each([
  ['ImageBubbleContainer', ImageBubbleContainer],
  ['ImageThumbnail', ImageThumbnail],
])('%s', (_, Photo) => {
  it('loads the photo again after it fails', () => {
    open(<Photo imageSrc="https://server/a.jpg" />);
    act(() => findImage('https://server/a.jpg').props.onError());
    wait(999);
    expect(mockReload).not.toHaveBeenCalled();
    wait(1);
    expect(mockReload).toHaveBeenCalledTimes(1);
  });

  it('does not load again for the next message in the same row', () => {
    open(<Photo imageSrc="https://server/a.jpg" />);
    act(() => findImage('https://server/a.jpg').props.onError());
    act(() => renderer.update(<Photo imageSrc="https://server/b.jpg" />));
    wait(60_000);

    expect(mockReload).not.toHaveBeenCalled();
  });

  it('shows the photo of this phone below the one of the server', () => {
    open(<Photo imageSrc="https://server/a.jpg" localSrc={LOCAL} />);

    expect(findImages().map(node => node.props.source.uri)).toEqual([
      LOCAL,
      'https://server/a.jpg',
    ]);
  });

  it('removes the photo of this phone once the one of the server shows', () => {
    const first = <Photo imageSrc="https://server/a.jpg" localSrc={LOCAL} />;
    const next = <Photo imageSrc="https://server/b.jpg" localSrc="file:///next.jpg" />;
    open(first);
    act(() => findImage('https://server/a.jpg').props.onDisplay());
    expect(findImage(LOCAL)).toBeUndefined();

    // Another message in the same row, and then the first one again.
    act(() => renderer.update(next));
    expect(findImage('file:///next.jpg')).toBeDefined();
    act(() => renderer.update(first));
    expect(findImage(LOCAL)).toBeDefined();
  });
});

describe('the size of a photo', () => {
  const getSizeOf = (uri: string) => findImage(uri).props.style;

  it('is found once the server has the photo', () => {
    const uri = 'https://server/late.jpg';
    open(<ImageBubbleContainer imageSrc={uri} />);
    wait(1000);
    expect(getSizeOf(uri)).toEqual({ width: 300, height: 225 });

    setAvailable(uri);
    wait(2000);
    expect(getSizeOf(uri)).toEqual({ width: 300, height: 150 });
  });

  it('comes from this phone at once', () => {
    const uri = 'https://server/sent.jpg';
    setAvailable(LOCAL);
    open(<ImageBubbleContainer imageSrc={uri} localSrc={LOCAL} />);

    expect(getSizeOf(uri)).toEqual({ width: 300, height: 150 });
  });

  it('comes from the server when this phone no longer has the photo', () => {
    const uri = 'https://server/deleted-here.jpg';
    setAvailable(uri);
    open(<ImageBubbleContainer imageSrc={uri} localSrc={LOCAL} />);

    expect(getSizeOf(uri)).toEqual({ width: 300, height: 150 });
  });
});
