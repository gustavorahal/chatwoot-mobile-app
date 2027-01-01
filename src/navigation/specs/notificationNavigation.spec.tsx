import React from 'react';
import { Linking, View } from 'react-native';
import {
  createNavigatorFactory,
  StackActions,
  StackRouter,
  useNavigationBuilder,
} from '@react-navigation/native';
import { getInitialNotification, onNotificationOpenedApp } from '@react-native-firebase/messaging';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { navigationRef } from '@/utils/navigationUtils';
import { resolveAccountSwitch } from '@/utils/accountUtils';
import { AppNavigationContainer } from '..';

const INSTALLATION_URL = 'https://example.invalid';

jest.mock('@react-native-firebase/messaging', () => ({
  getMessaging: jest.fn(),
  getInitialNotification: jest.fn(),
  onNotificationOpenedApp: jest.fn(() => jest.fn()),
  setBackgroundMessageHandler: jest.fn(),
}));
jest.mock('expo-font', () => ({ useFonts: () => [true] }));
jest.mock('expo-splash-screen', () => ({ hideAsync: jest.fn() }));
jest.mock('i18n', () => ({}));
jest.mock('@/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: () => unknown) => selector(),
}));
jest.mock('@/store/settings/settingsSelectors', () => ({
  selectInstallationUrl: () => 'https://example.invalid',
  selectLocale: () => 'en',
}));
jest.mock('@/store/auth/authSelectors', () => ({ selectCurrentUserAccountId: () => 1 }));
jest.mock('@/utils/accountUtils', () => ({
  resolveAccountSwitch: jest.fn(() => null),
  switchAccount: jest.fn(),
}));
jest.mock('@/utils/ssoUtils', () => ({ SsoUtils: {} }));
jest.mock('@/utils/callNotifications', () => ({ isCallPush: () => false }));
jest.mock('@/theme/useTailwind', () => ({ useTailwind: () => ({ color: () => '#fff' }) }));
jest.mock('@/theme/fonts', () => ({ APP_FONTS: {} }));
jest.mock('@/context', () => ({}));
jest.mock('@/screens/call', () => ({}));
jest.mock('react-native-keyboard-controller', () => ({}));
jest.mock('react-native-gesture-handler', () => ({}));
jest.mock('../tabs/AppTabs', () => ({ AppTabs: () => <MockAppTabs /> }));

// The real router without the native views.
const Stack = createNavigatorFactory(({ children }: React.PropsWithChildren) => {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, { children });
  return (
    <NavigationContent>
      {state.routes.map(route => (
        <View key={route.key}>{descriptors[route.key].render()}</View>
      ))}
    </NavigationContent>
  );
})();
const Screen = () => null;
const MockAppTabs = () => (
  <Stack.Navigator>
    <Stack.Screen name="Tab" component={Screen} />
    <Stack.Screen name="ChatScreen" component={Screen} />
    <Stack.Screen name="ContactDetails" component={Screen} />
  </Stack.Navigator>
);

const push = (conversationId: number) => ({
  data: {
    payload: JSON.stringify({
      data: {
        notification: {
          notification_type: 'assigned_conversation_new_message',
          account_id: 3,
          primary_actor_id: 90,
          primary_actor_type: 'Conversation',
          primary_actor: { id: conversationId },
        },
      },
    }),
  },
});

const routes = () =>
  navigationRef.current?.getRootState().routes.map(({ name, params }) => [name, params]);
const chat = (conversationId: number) => [
  'ChatScreen',
  { conversationId, primaryActorId: 90, primaryActorType: 'Conversation' },
];

let renderer: ReactTestRenderer;
const start = async () => {
  await act(async () => {
    renderer = create(<AppNavigationContainer />);
  });
};
const tap = (conversationId: number) =>
  act(() => {
    const [, onOpened] = jest.mocked(onNotificationOpenedApp).mock.lastCall!;
    onOpened(push(conversationId) as never);
  });

beforeEach(() => {
  jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
  jest.mocked(getInitialNotification).mockResolvedValue(null);
  jest.mocked(resolveAccountSwitch).mockClear();
});

afterEach(() => act(() => renderer.unmount()));

it('opens the chat above the tabs when a notification starts the app', async () => {
  jest.mocked(getInitialNotification).mockResolvedValue(push(7) as never);
  await start();

  expect(routes()).toEqual([['Tab', undefined], chat(7)]);
  // The parsed state starts with the tabs, so the account must come from the chat.
  expect(resolveAccountSwitch).toHaveBeenCalledWith(3);
});

it('opens the chat above the running tabs, without starting them again', async () => {
  await start();
  const tabKey = navigationRef.current?.getRootState().routes[0].key;
  tap(7);

  expect(routes()).toEqual([['Tab', undefined], chat(7)]);
  expect(navigationRef.current?.getRootState().routes[0].key).toBe(tabKey);
});

it('changes the chat on screen when a notification of another one is tapped', async () => {
  await start();
  tap(7);
  tap(8);
  expect(routes()).toEqual([['Tab', undefined], chat(8)]);

  act(() => navigationRef.current?.dispatch(StackActions.push('ContactDetails')));
  tap(9);
  expect(routes()).toEqual([['Tab', undefined], chat(9)]);
});

it('opens the tabs for a link that is not a conversation', async () => {
  jest.mocked(Linking.getInitialURL).mockResolvedValue(`${INSTALLATION_URL}/app/login`);
  await start();
  expect(routes()).toEqual([['Tab', undefined]]);
});
