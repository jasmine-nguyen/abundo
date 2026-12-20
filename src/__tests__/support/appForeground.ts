// ABU-34 — drive the app's "came back to the front" and "connection changed" events in screen tests.
import { AppState } from 'react-native';
import { act } from '@testing-library/react-native';
import { beforeEach, afterEach, jest } from '@jest/globals';
import { queryClient } from '../../queryClient';
import { notifyConnected } from './expoNetworkMock';

/** Every read is stale at once, as it is after the app sat in the background past 45s. Call at describe scope. */
export function staleAtOnce() {
  let savedStaleTime: number | undefined;
  const setStaleTime = (staleTime: number | undefined) => {
    const defaults = queryClient.getDefaultOptions();
    queryClient.setDefaultOptions({ ...defaults, queries: { ...defaults.queries, staleTime } });
  };
  beforeEach(() => {
    savedStaleTime = queryClient.getDefaultOptions().queries?.staleTime as number | undefined;
    setStaleTime(0);
  });
  afterEach(() => setStaleTime(savedStaleTime));
  return setStaleTime;
}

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
