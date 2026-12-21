// Global test setup. Mocks native modules that have no JS-only implementation so
// component tests can render without a device/simulator.
/* eslint-disable @typescript-eslint/no-var-requires */

// WHIT-433 / WHIT-567: raise the per-test ceiling to 15s for the SCREEN project only.
// This file is the screen project's setupFilesAfterEnv (jest.config.js), so jest.setTimeout here
// scopes the ceiling to screen tests while the fast `logic` project stays at Jest's 5s default.
// A project-level `testTimeout` is silently ignored under Jest 30 (the old jest.config.js home);
// jest.setTimeout in setupFilesAfterEnv is honoured. Drop or lower this and the heavy full-provider
// screen suites red under the sharded coverage run.
jest.setTimeout(15000);

// WHIT-842: RNTL's 1s default for waitFor/findBy* is too short under a full parallel screen run
// (a late fetch → redraw failed a random suite). 5s stays well below the 15s ceiling, so a real
// hang still fails.
require('@testing-library/react-native').configure({ asyncUtilTimeout: 5000 });

// ABU-114: React Query hands results to the screen on a 0ms timer by default, so whether a reply
// lands inside RNTL 14's awaited render depended on machine speed (flaky on CI). Hand them over
// at once instead, so every run behaves the same: a test that needs a loading state holds its read.
require('@tanstack/react-query').notifyManager.setScheduler((callback) => callback());

// The date picker is a native view; render a lightweight stand-in that still fires
// onChange, so the pay-cycle sheet can be tested headlessly. Every tap picks a fixed past date.
jest.mock('@react-native-community/datetimepicker', () =>
  require('./src/__tests__/support/mockDatePicker').mockDatePickerModule(new Date(2026, 5, 20)));

// safe-area insets: return zero insets so components that read
// useSafeAreaInsets render without a SafeAreaProvider wrapper.
jest.mock('react-native-safe-area-context', () =>
  require('./src/__tests__/support/safeAreaMock').safeAreaMockModule());

// react-native-svg draws the category glyphs. It has no JS-only impl, so render
// its exports as plain Views/no-ops — the tests assert on labels/roles, not paths.
jest.mock('react-native-svg', () => {
  const React = require('react');
  const { View } = require('react-native');
  const Passthrough = (props) => React.createElement(View, props, props.children);
  return new Proxy(
    { __esModule: true, default: Passthrough, SvgXml: Passthrough, Svg: Passthrough },
    { get: (target, key) => target[key] ?? Passthrough },
  );
});

// AsyncStorage (the Ask Abundo consent, card 609) is a native module; use the package's own
// in-memory stand-in so the chat provider renders headlessly.
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest'));

// expo-font: pretend fonts are always loaded so screens don't block on useFonts.
jest.mock('expo-font', () => ({
  useFonts: () => [true, null],
  isLoaded: () => true,
  loadAsync: jest.fn(),
}));

// expo-constants reads the app config through expo's native layer, which this preset can't load.
// Settings shows the app version from it (ABU-142).
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.0.0' } } }));

// expo-haptics (card 610): the chat's send buzz is a native call; no-op it headlessly.
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
}));

// The Insights export (WHIT-700; an Excel file since WHIT-703) writes a file and opens the share menu — both native.
// Stub them so every screen that loads Insights renders headlessly; the export's own screen
// test mocks src/cycleShare directly.
jest.mock('expo-file-system', () => ({
  Paths: { cache: {} },
  File: class {
    uri = 'file:///cache/export.xlsx';
    create() {}
    write() {}
  },
}));
jest.mock('expo-sharing', () => ({
  shareAsync: jest.fn(async () => undefined),
  isAvailableAsync: jest.fn(async () => true),
}));

// expo-network (ABU-34): the connection watcher is native. Tests drive it with support/appForeground.
jest.mock('expo-network', () => require('./src/__tests__/support/expoNetworkMock').expoNetworkMockModule());

// Auth native modules (WHIT-160) have no JS-only impl; stub them so any screen that
// transitively imports src/auth (via app/index or the auth gate) renders headlessly.
// Tests that exercise the auth flow itself mock these per-case with real behaviour.
jest.mock('expo-web-browser', () => ({
  maybeCompleteAuthSession: jest.fn(),
  openAuthSessionAsync: jest.fn(async () => ({ type: 'dismiss' })),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
  // WHIT-161: biometric-lock API. Default: device can't use biometrics, so screen
  // tests store unguarded and never enter the locked path unless a test opts in.
  canUseBiometricAuthentication: jest.fn(() => false),
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
}));
jest.mock('expo-auth-session', () => ({
  makeRedirectUri: jest.fn(() => 'acme://oauthredirect'),
  exchangeCodeAsync: jest.fn(),
  refreshAsync: jest.fn(),
  ResponseType: { Code: 'code' },
  AuthRequest: class {
    promptAsync = jest.fn(async () => ({ type: 'dismiss' }));
    codeVerifier = 'verifier';
  },
}));

// The React Native test setup reports fontScale 2, which would put every screen in its large-text
// layout (WHIT-743). Default to normal text; a test that needs large text mocks the hook itself.
jest.mock('./src/hooks/useLargeText', () =>
  require('./src/__tests__/support/largeTextMock').largeTextMockModule(() => false));

// Screens render their phone (narrow) layout; a test that needs the two-pane layout mocks the hook itself (ABU-110).
jest.mock('./src/hooks/useWideLayout', () =>
  require('./src/__tests__/support/wideLayoutMock').wideLayoutMockModule(() => false));

// Silence the act(...) / animation warnings that RN emits in the test renderer and
// add nothing to signal.
jest.spyOn(console, 'warn').mockImplementation(() => {});
// Re-install per test: a suite's restoreAllMocks must not turn warnings back on for later tests.
beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
