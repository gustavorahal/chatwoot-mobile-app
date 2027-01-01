import React from 'react';
import { Alert, BackHandler, View } from 'react-native';
import {
  createNavigatorFactory,
  NavigationContainer,
  StackRouter,
  UNSTABLE_usePreventRemove as usePreventRemove,
  useNavigation,
  useNavigationBuilder,
  type InitialState,
  type NavigationAction,
} from '@react-navigation/native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import Chatwoot from '../app';
import { navigationRef } from '@/utils/navigationUtils';

let mockInitialState: InitialState;
let mockIsRecording = false;
let mockOnBlocked: jest.Mock;

jest.mock('../store', () => ({ store: {}, persistor: {} }));
jest.mock('react-redux', () => ({ Provider: ({ children }: React.PropsWithChildren) => children }));
jest.mock('redux-persist/integration/react', () => ({
  PersistGate: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('@/theme/appearance', () => ({
  AppearanceProvider: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('@/components-next/error-boundary', () => ({
  AppErrorBoundary: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@/navigation', () => ({ AppNavigator: () => <MockNavigator /> }));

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

const List = () => null;
const Chat = () => {
  const navigation = useNavigation();
  usePreventRemove(mockIsRecording, ({ data }) =>
    mockOnBlocked(() => navigation.dispatch(data.action as NavigationAction)),
  );
  return null;
};

const MockNavigator = () => (
  <NavigationContainer ref={navigationRef} initialState={mockInitialState}>
    <Stack.Navigator>
      <Stack.Screen name="Tab" component={List} />
      <Stack.Screen name="ChatScreen" component={Chat} />
    </Stack.Navigator>
  </NavigationContainer>
);

const routeNames = () => navigationRef.current?.getRootState().routes.map(route => route.name);

describe('Android back button', () => {
  let renderer: ReactTestRenderer;
  let listeners: (() => boolean | null | undefined)[];

  // Android asks the newest listener first and stops at the first one that handles the press.
  const pressBack = () =>
    act(() => {
      [...listeners].reverse().some(listener => listener());
    });

  const open = async (...names: string[]) => {
    mockInitialState = { index: names.length - 1, routes: names.map(name => ({ name })) };
    await act(async () => {
      renderer = create(<Chatwoot />);
    });
  };

  beforeEach(() => {
    mockIsRecording = false;
    mockOnBlocked = jest.fn();
    listeners = [];
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      const listener = () => handler({ type: 'hardwareBackPress', timeStamp: 0 } as never);
      listeners.push(listener);
      return { remove: () => listeners.splice(listeners.indexOf(listener), 1) };
    });
  });

  afterEach(() => {
    act(() => renderer.unmount());
    jest.restoreAllMocks();
  });

  it('returns from a chat to the list beneath it', async () => {
    await open('Tab', 'ChatScreen');
    pressBack();
    expect(routeNames()).toEqual(['Tab']);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('opens the list when a notification opened the chat with nothing beneath it', async () => {
    await open('ChatScreen');
    pressBack();
    expect(routeNames()).toEqual(['Tab']);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('asks to exit only from the list', async () => {
    await open('Tab');
    pressBack();
    expect(routeNames()).toEqual(['Tab']);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  it('lets a voice recording confirm before it is discarded, with nothing beneath the chat', async () => {
    mockIsRecording = true;
    await open('ChatScreen');
    pressBack();
    expect(routeNames()).toEqual(['ChatScreen']);
    expect(mockOnBlocked).toHaveBeenCalledTimes(1);

    const [discard] = mockOnBlocked.mock.calls[0];
    act(() => discard());
    expect(routeNames()).toEqual(['Tab']);
  });
});
