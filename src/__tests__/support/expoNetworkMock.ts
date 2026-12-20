// ABU-34 — the phone's connection watcher is native: keep the listener the app installs so a test
// can say when the signal drops or returns. Dependency-free, because jest.setup.js requires it
// from inside the expo-network mock.
type NetworkListener = (state: { isConnected: boolean }) => void;

let networkListener: NetworkListener | undefined;

export function expoNetworkMockModule() {
  return {
    addNetworkStateListener: (listener: NetworkListener) => {
      networkListener = listener;
      return { remove: () => { if (networkListener === listener) networkListener = undefined; } };
    },
    getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }),
  };
}

export const notifyConnected = (isConnected: boolean) => networkListener?.({ isConnected });
