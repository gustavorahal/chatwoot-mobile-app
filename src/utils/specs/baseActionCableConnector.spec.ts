import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { ActionCable } from '@kesha-antonov/react-native-action-cable';
import BaseActionCableConnector from '../baseActionCableConnector';

const sockets: FakeSocket[] = [];

class FakeSocket {
  readyState = 1;
  protocol = 'actioncable-v1-json';
  onmessage?: (event: { data: string }) => void;
  sent: { command: string; identifier: string }[] = [];
  constructor() {
    sockets.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 2;
  }
  /** The server greets, the client subscribes and the server confirms. */
  connect() {
    this.onmessage?.({ data: JSON.stringify({ type: 'welcome' }) });
    const { identifier } = this.sent.find(({ command }) => command === 'subscribe')!;
    this.onmessage?.({ data: JSON.stringify({ type: 'confirm_subscription', identifier }) });
  }
}

const onEventsMissed = jest.fn();
class Connector extends BaseActionCableConnector {
  protected onEventsMissed(reason?: { hasNetworkChanged: boolean }) {
    onEventsMissed(reason);
  }
}

let connector: Connector;
let changeNetwork: (type: string, isConnected?: boolean) => void;
let changeAppState: (state: string) => void;

beforeEach(() => {
  jest.useFakeTimers();
  onEventsMissed.mockClear();
  sockets.length = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (ActionCable as any).WebSocket = FakeSocket;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    changeAppState = listener as typeof changeAppState;
    return { remove: jest.fn() } as never;
  });
  jest.mocked(NetInfo.addEventListener).mockImplementation(listener => {
    changeNetwork = (type, isConnected = true) =>
      listener({ type, isConnected, isInternetReachable: isConnected } as never);
    return jest.fn();
  });
  connector = new Connector('token', 'wss://example.invalid', 1, 1);
  changeNetwork('wifi');
});

afterEach(() => {
  connector.disconnect();
  jest.useRealTimers();
});

it('reports every connection of the socket', () => {
  sockets[0].connect();
  expect(onEventsMissed).toHaveBeenCalledTimes(1);
  sockets[0].connect();
  expect(onEventsMissed).toHaveBeenCalledTimes(2);
});

it('replaces a socket that still looks open when Wi-Fi changes to mobile data', () => {
  sockets[0].connect();
  onEventsMissed.mockClear();
  changeNetwork('cellular');
  expect(onEventsMissed).toHaveBeenCalledWith({ hasNetworkChanged: true });

  jest.advanceTimersByTime(500);
  expect(sockets).toHaveLength(2);
  sockets[1].connect();
  expect(onEventsMissed).toHaveBeenCalledTimes(2);
});

it('reports the return of the same network, but not its loss', () => {
  changeNetwork('none', false);
  expect(onEventsMissed).not.toHaveBeenCalled();
  changeNetwork('wifi');
  expect(onEventsMissed).toHaveBeenCalledTimes(1);
  changeNetwork('wifi');
  expect(onEventsMissed).toHaveBeenCalledTimes(1);
});

it('reports the return to the foreground', () => {
  changeAppState('background');
  expect(onEventsMissed).not.toHaveBeenCalled();
  changeAppState('active');
  expect(onEventsMissed).toHaveBeenCalledTimes(1);
});
