// Launch wiring (Client: notification permission + device-token registration).
// Registration needs the login token, so it must run each time the auth status becomes
// 'authed' (login, Face ID unlock or a silent restore on launch), never while anon/locked
// (ABU-38: a new phone starts logged out, and a once-at-mount registration never retried).
// The native font path is driven too, so `ready` starts false: font loading must neither
// gate nor double the registration, and the WHIT-145 rotation listener stays once per mount.
import { it, expect, jest, beforeEach } from '@jest/globals';
import React from 'react';
import { act, render } from '@testing-library/react-native';
import { resetAuth, setAuthStatus, setAuthStatusQuietly } from './support/authMock';

const mockRegister = jest.fn();
const mockRemove = jest.fn();
const mockRotation = jest.fn((..._a: unknown[]) => ({ remove: mockRemove }));
jest.mock('../push', () => ({
  registerForPushNotificationsAsync: (...a: unknown[]) => mockRegister(...a),
  registerPushTokenRotation: (...a: unknown[]) => mockRotation(...a),
}));

// Control font readiness: useAppFonts (native path) reads `[loaded] = useFonts(...)`.
let mockFontsLoaded = false;
jest.mock('@expo-google-fonts/inter', () => require('./support/rootLayoutMock').interFontsMock(() => mockFontsLoaded));
jest.mock('@expo-google-fonts/inter-tight', () => require('./support/rootLayoutMock').interTightFontsMock());
jest.mock('expo-splash-screen', () => require('./support/rootLayoutMock').splashScreenMock());
jest.mock('expo-status-bar', () => require('./support/rootLayoutMock').statusBarMock());
jest.mock('expo-router', () => {
  const React = require('react');
  const Stack: any = ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children);
  Stack.Screen = () => null;
  return {
    Stack,
    Redirect: () => null,
    useSegments: () => [],
    useRootNavigationState: () => ({ key: 'root' }),
  };
});
jest.mock('../auth', () => require('./support/authMock').authMockModule());
jest.mock('../AuthGate', () => require('./support/rootLayoutMock').authGateMock());
jest.mock('../chat/ChatContext', () => require('./support/rootLayoutMock').chatProviderMock());
jest.mock('../chat/ChatSheet', () => require('./support/rootLayoutMock').chatSheetMock());
jest.mock('../context', () => require('./support/rootLayoutMock').appProviderMock());
jest.mock('../components/Overlays', () => require('./support/rootLayoutMock').overlaysMock());
jest.mock('../components/NotificationRouter', () => require('./support/rootLayoutMock').notificationRouterMock());
jest.mock('../hooks/useWidgetSync', () => require('./support/rootLayoutMock').widgetSyncMock());

import { Platform } from 'react-native';
import RootLayout from '../../app/_layout';

beforeEach(() => {
  jest.clearAllMocks();
  resetAuth();
  (Platform as unknown as { OS: string }).OS = 'ios'; // native path → `ready` derived from fonts
  mockFontsLoaded = false;
});

it('does not register while logged out, registers once on login, and font loading does not double it', async () => {
  setAuthStatusQuietly('anon');
  const { rerender } = await render(<RootLayout />);
  expect(mockRegister).not.toHaveBeenCalled();

  await act(() => setAuthStatus('authed'));
  expect(mockRegister).toHaveBeenCalledTimes(1);

  mockFontsLoaded = true;
  await rerender(<RootLayout />);
  expect(mockRegister).toHaveBeenCalledTimes(1);
});

it('registers once at mount when the session is already signed in (silent restore)', async () => {
  await render(<RootLayout />);
  expect(mockRegister).toHaveBeenCalledTimes(1);
});

// [A1] A cold launch mounts in 'loading' (restore in flight) or 'locked' (Face ID pending):
// no token yet, so nothing registers until the gate reaches 'authed'.
it.each(['loading', 'locked'] as const)('waits while %s at mount, then registers once on authed', async (start) => {
  setAuthStatusQuietly(start);
  await render(<RootLayout />);
  expect(mockRegister).not.toHaveBeenCalled();

  await act(() => setAuthStatus('authed'));
  expect(mockRegister).toHaveBeenCalledTimes(1);
});

it('registers again after a re-lock and unlock, but never while locked or anon', async () => {
  mockFontsLoaded = true;
  await render(<RootLayout />);
  expect(mockRegister).toHaveBeenCalledTimes(1);

  await act(() => setAuthStatus('locked'));
  expect(mockRegister).toHaveBeenCalledTimes(1);

  await act(() => setAuthStatus('authed'));
  expect(mockRegister).toHaveBeenCalledTimes(2);

  await act(() => setAuthStatus('authed'));
  expect(mockRegister).toHaveBeenCalledTimes(2);

  await act(() => setAuthStatus('anon'));
  expect(mockRegister).toHaveBeenCalledTimes(2);
});

it('installs the push-token rotation listener once and removes it on unmount, across auth changes (WHIT-145)', async () => {
  mockFontsLoaded = true;
  setAuthStatusQuietly('anon');
  const { unmount } = await render(<RootLayout />);
  await act(() => setAuthStatus('authed'));
  expect(mockRotation).toHaveBeenCalledTimes(1);
  expect(mockRemove).not.toHaveBeenCalled();
  await unmount();
  expect(mockRemove).toHaveBeenCalledTimes(1); // cleanup removes the additive listener
});
