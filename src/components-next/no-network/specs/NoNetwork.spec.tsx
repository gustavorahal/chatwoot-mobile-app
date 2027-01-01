import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import NetInfo from '@react-native-community/netinfo';
import { NoNetworkBar } from '../NoNetwork';

jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@/theme/useTailwind', () => ({ useTailwind: () => ({ style: () => ({}) }) }));

let bar: ReactTestRenderer;
let changeNetwork: (state: { isConnected: boolean | null; isInternetReachable: boolean }) => void;

const wait = (ms: number) => act(() => jest.advanceTimersByTime(ms));
const goOffline = () => act(() => changeNetwork({ isConnected: true, isInternetReachable: false }));
const goOnline = () => act(() => changeNetwork({ isConnected: true, isInternetReachable: true }));

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(NetInfo.addEventListener).mockImplementation(listener => {
    changeNetwork = listener as unknown as typeof changeNetwork;
    return jest.fn();
  });
  act(() => {
    bar = create(<NoNetworkBar />);
  });
});

afterEach(() => {
  act(() => bar.unmount());
  jest.useRealTimers();
});

it('shows while offline and goes away when the connection returns', () => {
  goOffline();
  wait(3000);
  expect(bar.toJSON()).not.toBeNull();
  goOnline();
  expect(bar.toJSON()).toBeNull();
});

it('does not show for a short drop', () => {
  goOffline();
  wait(2000);
  goOnline();
  wait(5000);
  expect(bar.toJSON()).toBeNull();
});
