import { useState } from 'react';
import { View, Text, Pressable, StyleSheet, Animated, LayoutChangeEvent } from 'react-native';
import { Tabs } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/tabs';
import { C, FONT, PRESSED } from '../../src/theme';
import { Glyph } from '../../src/icons';
import { countUncategorized } from '../../src/context';
import { useRecentTransactionsScreenData, useKeepTransactionsFeedWarm, useUncategorizedCount } from '../../src/queries';
import { NavBarsProvider, useNavBars } from '../../src/motion/NavBarsContext';
import { NavBarsRouteReset } from '../../src/motion/NavBarsRouteReset';
import { useReduceMotion } from '../../src/motion/useReduceMotion';
import { HEADER_TOP_GAP } from '../../src/motion/ScrollChromeHeader';
import { AskButton, ASK_BUTTON_EDGE, ASK_BUTTON_SIZE } from '../../src/chat/AskButton';

// The visible space above the tab icons and below the labels matches the header's top gap, so all three
// look even. Each padding gives back the empty space the icon (top of its 24pt box) and the label (under
// its letters) already leave. The bottom ignores the home-indicator inset on purpose: a shorter bar shows more content.
const ICON_TOP_SPACE = 2;
const LABEL_BOTTOM_SPACE = 3;
const TAB_BAR_TOP_PADDING = HEADER_TOP_GAP - ICON_TOP_SPACE;
const TAB_BAR_BOTTOM_PADDING = HEADER_TOP_GAP - LABEL_BOTTOM_SPACE;

const TABS = [
  { name: 'budgets', label: 'Budgets', icon: 'navBudgets' },
  { name: 'transactions', label: 'Transactions', icon: 'navTx' },
  { name: 'accounts', label: 'Accounts', icon: 'navAccounts' },
  { name: 'insights', label: 'Insights', icon: 'navInsights' },
  { name: 'goals', label: 'Goals', icon: 'navGoals' },
] as const;

export function TabBar({ state, emitter, navigateToTab }: Pick<BottomTabBarProps, 'state' | 'emitter' | 'navigateToTab'>) {
  // WHIT-203: the tab bar is always mounted, so it owns its OWN transactions+categories
  // query for the uncategorized dot (the same keys the Transactions tab uses, so they
  // dedup — and this keeps them warm for the Picker/Confirm sheets too). Once the eager
  // store load is gone (WHIT-192) nothing else would keep the badge fed app-wide.
  // The dot reads the BOUNDED recent list (not the growing feed) so its count can't drift
  // with how deep the Transactions tab has paged back through history.
  const { transactions, category } = useRecentTransactionsScreenData();
  // Keep the feed's first page warm app-wide (the dot no longer does) so the Picker/Confirm
  // sheets resolve the tapped transaction even before the Transactions tab is visited.
  useKeepTransactionsFeedWarm();
  // WHIT-501: the dot reflects the WHOLE history via the server tally. While that's loading/errored
  // (undefined) it falls back to the bounded recent-window count — never to 0, so it can't wrongly
  // hide the dot when older history has an unfiled charge.
  const serverCount = useUncategorizedCount();
  const hasUncategorized = (serverCount ?? countUncategorized({ transactions, category })) > 0;
  // Scroll-to-hide (WHIT-184): the bar floats (position:absolute, so the scene fills
  // full height and content scrolls under it), and slides straight down out of view
  // when `visibility` → 0. Measure the bar's own height so the hidden state translates
  // it exactly off-screen regardless of safe-area inset. Reset-to-shown lives in
  // NavBarsRouteReset (one owner), so the bar isn't involved in that anymore.
  const { visibility } = useNavBars();
  const [barHeight, setBarHeight] = useState(90);
  const onLayout = (e: LayoutChangeEvent) => setBarHeight(e.nativeEvent.layout.height);
  const translateY = visibility.interpolate({ inputRange: [0, 1], outputRange: [barHeight, 0] });
  // Fully below the screen when hidden: the button's 16pt gap + its 48pt height, plus margin.
  const askTranslateY = visibility.interpolate({ inputRange: [0, 1], outputRange: [barHeight + 16 + ASK_BUTTON_SIZE + 16, 0] });

  return (
    <>
      <Animated.View testID="tab-bar" onLayout={onLayout} style={[styles.bar, { paddingTop: TAB_BAR_TOP_PADDING, paddingBottom: TAB_BAR_BOTTOM_PADDING, transform: [{ translateY }] }]}>
        {state.routes.map((route, idx) => {
          const meta = TABS.find((t) => t.name === route.name);
          if (!meta) return null;
          const focused = state.index === idx;
          const color = focused ? C.accent : C.textFaint;
          const showUncatDot = meta.name === 'transactions' && hasUncategorized;
          let a11yLabel: string = meta.label;
          if (showUncatDot) a11yLabel = `${meta.label}, has uncategorised transactions`;
          return (
            <Pressable
              key={route.key}
              // Press feedback (WHIT-184 taste): instant dim + slight shrink on tap so a
              // tab doesn't feel dead. Pure visual — no animation lib, no data path.
              style={({ pressed }) => [styles.item, pressed && PRESSED]}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={a11yLabel}
              onPress={() => {
                const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                if (!focused && !event.defaultPrevented) navigateToTab(route.key);
              }}
            >
              <View>
                <Glyph name={meta.icon} size={24} color={color} />
                {showUncatDot && <View testID="tab-uncat-dot" style={styles.dot} />}
              </View>
              {/* Like Apple's tab bar, labels barely grow with text size; a long one shrinks instead of clipping. */}
              <Text style={[styles.label, { color }]} numberOfLines={1} maxFontSizeMultiplier={1.2} adjustsFontSizeToFit minimumFontScale={0.8}>{meta.label}</Text>
            </Pressable>
          );
        })}
      </Animated.View>
      {/* The Ask button sits 16pt above the bar and slides off-screen with it on scroll (WHIT-730),
          so it doesn't cover row content mid-list. barHeight already includes the bottom safe area. */}
      <Animated.View testID="ask-button-slide" pointerEvents="box-none" style={[StyleSheet.absoluteFill, { transform: [{ translateY: askTranslateY }] }]}>
        <AskButton style={{ right: ASK_BUTTON_EDGE, bottom: barHeight + 16 }} />
      </Animated.View>
    </>
  );
}

export default function TabsLayout() {
  // reduce-motion owns two things here: the native tab-switch animation, and (passed
  // down) the scroll-to-hide nav-bars tween. Both fall back to instant when it's on.
  const reduceMotion = useReduceMotion();
  return (
    <NavBarsProvider reduceMotion={reduceMotion}>
      {/* Single owner of "reset bars to shown" — fires on any route change (tab switch
          or a detail push/pop). Must sit inside the provider AND the navigator. */}
      <NavBarsRouteReset />
      <Tabs
        // Blank-tab fix: with the cross-fade animation below, react-navigation's default
        // detach-inactive-screens behaviour races the fade — it natively detaches then
        // re-attaches each screen around the tab switch, and the incoming screen can settle
        // ATTACHED but with its faded-in opacity stuck at 0, so the whole scene (header +
        // list) shows blank while the tab bar stays fine. It's intermittent and clears once
        // you switch tabs a few more times — exactly the reported "Budgets → Transactions
        // goes blank, keep switching and it comes back". Keeping every tab attached
        // (detachInactiveScreens={false}) removes that native detach/attach cycle, so the
        // fade's opacity settles correctly. The cross-fade itself still runs — it comes from
        // the per-scene opacity style, not the detach. See react-navigation issue #12755.
        // Cost: all 5 lightweight tab scenes stay mounted (they already are, via the
        // always-mounted tab bar's own query) — negligible here, and tab switches keep their
        // scroll position as a bonus.
        detachInactiveScreens={false}
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: C.bg },
          // Tab-switch transition (WHIT-184): a light cross-fade instead of a hard cut,
          // off when the user asked for reduced motion.
          animation: reduceMotion ? 'none' : 'fade',
        }}
        tabBar={(props) => <TabBar {...props} />}
      >
        <Tabs.Screen name="budgets" />
        <Tabs.Screen name="transactions" />
        <Tabs.Screen name="accounts" />
        <Tabs.Screen name="insights" />
        <Tabs.Screen name="goals" />
      </Tabs>
    </NavBarsProvider>
  );
}

const styles = StyleSheet.create({
  // Floats over the scene (absolute) so the list reclaims the space when the bar hides.
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', paddingHorizontal: 8, backgroundColor: C.bg, borderTopWidth: 1, borderTopColor: C.hairline },
  // flex:1 (not a fixed width) so the five items share the row evenly (WHIT-495 dropped
  // Settings to a header gear); a fixed width overflowed narrow phones at six.
  item: { flex: 1, minWidth: 0, alignItems: 'center', gap: 3 },
  label: { fontFamily: FONT.body, fontSize: 11, fontWeight: '600' },
  dot: { position: 'absolute', top: -3, right: 4, width: 8, height: 8, borderRadius: 4, backgroundColor: C.bad, borderWidth: 2, borderColor: C.bg },
});
