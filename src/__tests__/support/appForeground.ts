// ABU-34 — drive the app's "came back to the front" and "connection changed" events in screen tests.
import { AppState } from 'react-native';
import { act } from '@testing-library/react-native';
import { jest } from '@jest/globals';
import { notifyConnected } from './expoNetworkMock';

/** Record the AppState listeners the app installs from now on. Call before the app installs them. */
export function recordAppState() {
  const listeners: ((state: string) => void)[] = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    listeners.push(listener as unknown as (state: string) => void);
    return { remove: () => undefined } as never;
  });
  const setAppState = (state: string) => act(() => listeners.forEach((listener) => listener(state)));
  return {
    setAppState,
    comeBack: async () => {
      await setAppState('background');
      await setAppState('active');
    },
  };
}

export const setConnected = (isConnected: boolean) => act(() => notifyConnected(isConnected));
