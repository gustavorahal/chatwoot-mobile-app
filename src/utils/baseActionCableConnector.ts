import { AppState, type NativeEventSubscription } from 'react-native';
import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { ActionCable, Cable } from '@kesha-antonov/react-native-action-cable';
import { isOffline } from './networkUtils';

const cable = new Cable({});
const channelName = 'RoomChannel';
const PRESENCE_INTERVAL = 20000;

export interface ActionCableEvent<T = unknown> {
  event: string;
  data: T;
}

abstract class BaseActionCableConnector {
  protected events: { [key: string]: (data: unknown) => void };
  protected accountId: number;
  private consumer: ReturnType<typeof ActionCable.createConsumer>;
  private presenceInterval: ReturnType<typeof setInterval>;
  private appStateSubscription: NativeEventSubscription;
  private unsubscribeFromNetwork: () => void;
  // The type of network in use, or null when offline
  private network?: string | null;

  constructor(pubSubToken: string, webSocketUrl: string, accountId: number, userId: number) {
    const connectActionCable = ActionCable.createConsumer(webSocketUrl);
    this.consumer = connectActionCable;

    const channel = cable.setChannel(
      channelName,
      connectActionCable.subscriptions.create(
        {
          channel: channelName,
          pubsub_token: pubSubToken,
          account_id: accountId,
          user_id: userId,
        },
        {
          updatePresence(): void {
            this.perform('update_presence');
          },
        },
      ),
    );

    channel.on('received', this.onReceived);
    channel.on('connected', this.handleConnected);
    channel.on('disconnect', this.handleDisconnected);

    this.events = {};
    this.accountId = accountId;

    this.presenceInterval = setInterval(() => {
      cable.channel(channelName).perform('update_presence');
    }, PRESENCE_INTERVAL);

    this.appStateSubscription = AppState.addEventListener('change', state => {
      if (state === 'active') this.onEventsMissed();
    });
    this.unsubscribeFromNetwork = NetInfo.addEventListener(this.handleNetworkChange);
  }

  /** Called when events may have been lost, because the socket does not send them again. */
  protected abstract onEventsMissed(reason?: { hasNetworkChanged: boolean }): void;

  disconnect = (): void => {
    clearInterval(this.presenceInterval);
    this.appStateSubscription.remove();
    this.unsubscribeFromNetwork();
    this.consumer.disconnect();
  };

  ensureConnected = (): void => {
    this.consumer.ensureActiveConnection();
  };

  protected isAValidEvent = (data: unknown): boolean => {
    const { account_id } = data as { account_id: number };
    return this.accountId === account_id;
  };

  private onReceived = ({ event, data }: ActionCableEvent = { event: '', data: null }): void => {
    if (this.isAValidEvent(data)) {
      if (this.events[event] && typeof this.events[event] === 'function') {
        this.events[event](data);
      }
    }
  };

  private handleConnected = (): void => {
    console.log('Connected to ActionCable');
    this.onEventsMissed();
  };

  private handleNetworkChange = (state: NetInfoState): void => {
    const network = isOffline(state) ? null : state.type;
    const hasNetworkChanged =
      this.network !== undefined && network !== null && network !== this.network;
    this.network = network;
    if (!hasNetworkChanged) return;
    // The socket of the previous network still looks open, and noticing takes up to 30 seconds.
    this.consumer.connection.reopen();
    this.onEventsMissed({ hasNetworkChanged });
  };

  private handleDisconnected = (): void => {
    console.log('Disconnected from ActionCable');
  };
}

export default BaseActionCableConnector;
