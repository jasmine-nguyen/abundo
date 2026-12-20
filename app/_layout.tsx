// WHIT-178 / WHIT-758: MUST be the first import. The Cognito SDK's SRP sign-in needs
// crypto.getRandomValues, which React Native/Hermes does not provide. This gives it
// expo-crypto's before anything that reaches src/auth loads — Cognito captures it at
// load time, so a later assignment would be too late. No effect in the jest node env.
import '../src/cryptoPolyfill';
import { useEffect } from 'react';
import { Platform, View, StyleSheet } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClientProvider } from '@tanstack/react-query';
import * as SplashScreen from 'expo-splash-screen';
import { C } from '../src/theme';
import { queryClient } from '../src/queryClient';
import { refreshOnReturn } from '../src/refreshOnReturn';
import { AppProvider } from '../src/context';
import { Overlays } from '../src/components/Overlays';
import { ChatProvider } from '../src/chat/ChatContext';
import { ChatSheet } from '../src/chat/ChatSheet';
import { registerForPushNotificationsAsync, registerPushTokenRotation } from '../src/push';
import { AuthGate } from '../src/AuthGate';
import { NotificationRouter } from '../src/components/NotificationRouter';
import { WidgetSync } from '../src/hooks/useWidgetSync';
import { useReduceMotion } from '../src/motion/useReduceMotion';
import { useIsAuthed } from '../src/queries';
import { stackScreenLayout } from '../src/components/ReadableColumn';

SplashScreen.preventAutoHideAsync().catch(() => {});

const GOOGLE_FONTS_HREF =
  'https://fonts.googleapis.com/css2?family=Inter+Tight:wght@400;500;600;700;800&family=Inter:wght@400;450;500;600;700&display=swap';

function useAppFonts(): boolean {
  // Web: rely on the Google Fonts stylesheet so fontWeight maps to real faces.
  if (Platform.OS === 'web') {
    useEffect(() => {
      if (typeof document === 'undefined') return;
      if (document.querySelector('link[data-abundo-fonts]')) return;
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = GOOGLE_FONTS_HREF;
      link.setAttribute('data-abundo-fonts', '1');
      document.head.appendChild(link);
    }, []);
    return true;
  }
  // Native: register a representative weight per family via expo-font.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useFonts, Inter_500Medium, Inter_700Bold } = require('@expo-google-fonts/inter');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { InterTight_800ExtraBold } = require('@expo-google-fonts/inter-tight');
  const [loaded] = useFonts({
    Inter: Inter_500Medium,
    'Inter-Bold': Inter_700Bold,
    'Inter Tight': InterTight_800ExtraBold,
  });
  return loaded;
}

export default function RootLayout() {
  const ready = useAppFonts();
  const reduceMotion = useReduceMotion();
  const authed = useIsAuthed();

  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);

  // Rotation listener (WHIT-145): a token that rotates mid-session re-registers without
  // waiting for the next launch. Installed once, removed on unmount (it's additive).
  useEffect(() => {
    const rotationSub = registerPushTokenRotation();
    return () => rotationSub?.remove();
  }, []);

  // Reload stale reads when the app comes back to the front or the connection returns (ABU-34).
  useEffect(() => {
    refreshOnReturn();
  }, []);

  // Register this device's push token on every sign-in (login, unlock or restore):
  // registration needs the login token, so a pre-login attempt fails (ABU-38).
  // Idempotent on the server. Best-effort (never throws); a no-op on web/simulator/denial.
  useEffect(() => {
    if (!authed) return;
    registerForPushNotificationsAsync();
  }, [authed]);

  if (!ready) return <View style={{ flex: 1, backgroundColor: C.bg }} />;

  const isWeb = Platform.OS === 'web';

  const app = (
    <View style={isWeb ? styles.deviceWeb : styles.deviceNative}>
      <AuthGate>
        <Stack
          screenLayout={stackScreenLayout}
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: C.bg },
            // Push transition (WHIT-184): native slide, off under OS reduce-motion.
            animation: reduceMotion ? 'none' : 'slide_from_right',
          }}
        >
          <Stack.Screen name="index" />
          <Stack.Screen name="(tabs)" />
        </Stack>
      </AuthGate>
      <Overlays />
      {/* Ask Abundo chat sheet (card 609). Next to the overlays, with the same signed-in gate. */}
      <ChatSheet />
      {/* Deep-links a notification tap to its screen (WHIT-321). Inside the router tree
          so useRouter/useRootNavigationState resolve; renders nothing. */}
      <NotificationRouter />
      {/* Keeps the iOS Home Screen and Lock Screen widgets in step with the Budgets data (ABU-138). Renders nothing. */}
      <WidgetSync />
    </View>
  );

  return (
    <SafeAreaProvider>
      {/* QueryClientProvider wraps OUTSIDE AppProvider (WHIT-188): later cards drain the
          context store without disturbing the query cache. Queries stay auth-gated by
          `enabled`, not DOM position, so sitting above AuthGate is fine — nothing fetches
          until status is 'authed'. */}
      <QueryClientProvider client={queryClient}>
        <AppProvider>
          <ChatProvider>
            <StatusBar style="light" />
            {isWeb ? <View style={styles.backdrop}>{app}</View> : app}
          </ChatProvider>
        </AppProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  // On web, frame the app at phone width and center it against a darker backdrop.
  backdrop: { flex: 1, backgroundColor: C.bgDeep, alignItems: 'center' },
  deviceWeb: {
    flex: 1,
    width: '100%',
    maxWidth: 440,
    backgroundColor: C.bg,
    overflow: 'hidden',
    ...(Platform.OS === 'web' ? { boxShadow: '0 0 60px rgba(0,0,0,0.6)' } : null),
  },
  deviceNative: { flex: 1, backgroundColor: C.bg },
});
