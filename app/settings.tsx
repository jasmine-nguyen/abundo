import { useCallback, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Image, ScrollView, Alert, RefreshControl } from 'react-native';
import Constants from 'expo-constants';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { C, FONT, tint } from '../src/theme';
import { Glyph } from '../src/icons';
import { useAppContext } from '../src/context';
import { useSettingsScreenData, useRulesScreenData, usePayCycle } from '../src/queries';
import { signOut, getCurrentUser } from '../src/auth';
import { SectionLabel, RetryButton } from '../src/components/ui';
import { Header } from '../src/components/Header';
import { useScrollEdge } from '../src/hooks/useScrollEdge';
import { usePageSidePadding } from '../src/hooks/useHeaderSidePadding';
import { useOpenDetail } from '../src/hooks/useOpenDetail';
import { usePullToRefresh } from '../src/hooks/usePullToRefresh';
import { TwoPane } from '../src/components/TwoPane';
import { EmptyState } from '../src/components/EmptyState';
import { CategoryListView } from '../src/screens/CategoryListView';
import { RulesView } from '../src/screens/RulesView';
import { LoanView } from '../src/screens/LoanView';

// WHIT-495: Settings is no longer a bottom-bar tab — it's reached from the header gear on every
// tab and opens as a root-stack pushed screen. It sits OUTSIDE NavBarsProvider, so it uses the
// shared <Header /> + a plain ScrollView (the milestone/mortgage/loan detail pattern)
// rather than the tab's ScrollChromeHeader. Route stays /settings so deep links resolve. The
// screen body is otherwise unchanged.
// ABU-112: on a wide screen Categories, Automation rules and Loan details open beside the list.

type SettingsPage = 'category' | 'rules' | 'loan';
const settingsHref = (page: SettingsPage) => `/${page}`;
const SETTINGS_PAGES = { category: CategoryListView, rules: RulesView, loan: LoanView };
const APP_VERSION = Constants.expoConfig?.version;
// A row's value as a screen reader should say it: "…" and "—" don't read well.
const SPOKEN_VALUES: Record<string, string> = { '…': 'loading', '—': "couldn't load" };

// WHIT-180: avatar initials from the real signed-in identity (name → first+last
// initial; else the first two letters of the email's local part). A whitespace-only
// name falls through to the email; `?` only when there's nothing usable. Exported for
// direct unit testing.
export function initialsFrom(u: { email?: string; name?: string } | null): string {
  const name = u?.name?.trim();
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean);
    const first = parts[0]?.[0] ?? '';
    const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
    return (first + last).toUpperCase() || '?';
  }
  if (u?.email) {
    const alnum = u.email.replace(/[^a-z0-9]/gi, ''); // drop @/dots so we never show "X@"
    if (alnum) return alnum.slice(0, 2).toUpperCase();
  }
  return '?';
}

export default function Settings() {
  const s = useAppContext(); // setSheet (client-state)
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const edge = useScrollEdge();
  const pagePadding = usePageSidePadding();

  // WHIT-191a: the two server-backed rows (categories count + loan-facts status) now come
  // from the cached query layer. "…" while first-loading so the count never flashes "0".
  const { categoriesCount, loanReady, categoriesError, loanReadyError, isLoading, refetch, refetchStale } = useSettingsScreenData();
  // WHIT-203: the rules count + pay-cycle name also come off the query layer now.
  // WHIT-198: gate the count on the rules read's own loading so a cold open shows "…" rather than
  // flashing a misleading "0", and show "—" (not "0") when the read has hard-failed — the same
  // honest-unknown treatment the categories/loan rows get.
  const { rules, isLoading: rulesLoading, rulesError, refetch: refetchRules } = useRulesScreenData();
  const { cycleName } = usePayCycle();
  useFocusEffect(useCallback(() => { refetchStale(); }, [refetchStale]));

  // The three query-backed SETUP rows (categories, rules, loan) share one "Couldn't load these"
  // affordance: it appears once none of them is still loading and at least one first-load-failed,
  // and its Retry re-reads all three (the two composites' refetches).
  const setupLoading = isLoading || rulesLoading;
  const setupHasError = categoriesError || loanReadyError || rulesError;
  const retrySetup = useCallback(() => Promise.all([refetch(), refetchRules()]), [refetch, refetchRules]);
  const { pulling, onRefresh } = usePullToRefresh(retrySetup);

  // WHIT-180: real identity from the Cognito ID token, not the "Jordan Diaz" mock.
  const user = getCurrentUser();
  const name = user?.name?.trim() || undefined; // ignore a whitespace-only name
  const displayName = name ?? user?.email ?? 'Signed in';
  const secondLine = name ? user?.email : undefined; // avoid repeating the email
  // Google photo, with a fallback to initials if the URL is blank or fails to load.
  const [photoFailed, setPhotoFailed] = useState(false);
  const photoUri = user?.picture?.trim() ? user.picture : undefined;
  const showPhoto = !!photoUri && !photoFailed;

  // WHIT-176: actually END the session, don't just navigate. signOut() drops the
  // in-memory session synchronously (→ status 'anon'), clears the stored refresh
  // token + sentinel, and best-effort clears the Hosted UI cookie. Without it, a
  // bare router.replace('/') left the session intact and the auth gate bounced the
  // still-authed user straight back into the tabs — i.e. no working log out.
  // ABU-142: ask first, so a stray tap can't sign the user out.
  const logOut = () => {
    Alert.alert('Log out?', 'You’ll need to sign in again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log out', style: 'destructive', onPress: () => { void signOut(); router.replace('/'); } },
    ]);
  };

  const pane = useOpenDetail(settingsHref);
  const paneId = pane.selected;
  const Page = paneId && SETTINGS_PAGES[paneId];

  const list = (
    <View style={{ flex: 1 }}>
      <Header title="Settings" divider={edge.scrolled} />
      <ScrollView {...edge.scrollProps} contentContainerStyle={{ ...pagePadding, paddingBottom: insets.bottom + 40 }} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onRefresh} tintColor={C.accentSoft} />}
      >
        {/* profile */}
        <View style={styles.profile}>
          {showPhoto ? (
            <Image source={{ uri: photoUri }} onError={() => setPhotoFailed(true)} style={styles.avatarImg} />
          ) : (
            <View style={styles.avatar}><Text style={styles.avatarText}>{initialsFrom(user)}</Text></View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={styles.profileName} numberOfLines={1}>{displayName}</Text>
            {secondLine ? <Text style={styles.profileEmail} numberOfLines={1}>{secondLine}</Text> : null}
          </View>
        </View>

        <SectionLabel>SETUP</SectionLabel>
        <View style={styles.group}>
          <Row icon="tag" label="Categories" value={isLoading ? '…' : categoriesError ? '—' : String(categoriesCount)} onPress={() => pane.open('category')} selected={pane.selected === 'category'} testID="settings-row-category" />
          <Row icon="sliders" label="Automation rules" value={rulesLoading ? '…' : rulesError ? '—' : String(rules.length)} onPress={() => pane.open('rules')} selected={pane.selected === 'rules'} testID="settings-row-rules" />
          <Row icon="calendar" label="Pay cycle" value={cycleName} onPress={() => s.setSheet({ mode: 'paycycle' })} />
          <Row icon="building" label="Loan details" value={isLoading ? '…' : loanReadyError ? '—' : loanReady ? 'Edit' : 'Set up'} onPress={() => pane.open('loan')} selected={pane.selected === 'loan'} testID="settings-row-loan" last />
        </View>
        {/* WHIT-198: a sustained categories/rules/loan read failure shows "—" on the rows above (not
            a misleading "0"/"Set up"); this inline retry carries the error meaning + re-reads all
            three. Gated on !setupLoading (like the rows) so a still-loading screen never shows "…"
            rows and a "couldn't load" card at the same time. */}
        {!setupLoading && setupHasError ? (
          <View testID="settings-setup-error" style={styles.setupError}>
            <Text style={styles.setupErrorText}>Couldn't load these.</Text>
            <RetryButton onPress={retrySetup} label="Retry loading your setup" testID="settings-setup-retry" />
          </View>
        ) : null}

        <SectionLabel>ACCOUNT</SectionLabel>
        <View style={styles.group}>
          <Pressable testID="settings-logout" onPress={logOut} accessibilityRole="button" style={[styles.rowBase, { borderBottomWidth: 0 }]}>
            <View style={[styles.rowIcon, { backgroundColor: 'rgba(255,107,107,.12)' }]}><Glyph name="logout" size={19} color={C.bad} /></View>
            <Text style={[styles.rowLabel, { color: C.bad }]}>Log out</Text>
          </Pressable>
        </View>

        <Text style={styles.version}>{APP_VERSION ? `Abundo · v${APP_VERSION}` : 'Abundo'}</Text>
      </ScrollView>
    </View>
  );

  return (
    <TwoPane
      list={list}
      detail={paneId && Page && <Page onClose={pane.close} />}
      empty={<EmptyState icon={<Glyph name="sliders" size={30} color={C.textDim} />} iconBackground={C.neutralWash} title="Choose a setting" sub="It opens here." />}
    />
  );
}

function Row({ icon, label, value, onPress, last, selected, testID }: {
  icon: string; label: string; value: string; onPress: () => void; last?: boolean; selected?: boolean; testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${SPOKEN_VALUES[value] ?? value}`}
      accessibilityState={{ selected: !!selected }}
      style={[styles.rowBase, last && { borderBottomWidth: 0 }, selected && { backgroundColor: tint(C.accentAlt, 0.1) }]}>
      <View style={[styles.rowIcon, { backgroundColor: tint(C.accentAlt, 0.14) }]}><Glyph name={icon} size={19} color={C.accentSoft} /></View>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
      <Glyph name="chevron" size={18} color={C.textFaint} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  profile: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: C.card, borderWidth: 1, borderColor: C.hairline, borderRadius: 20, padding: 16, marginBottom: 18 },
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  avatarImg: { width: 52, height: 52, borderRadius: 26, backgroundColor: C.accent },
  avatarText: { fontFamily: FONT.display, fontWeight: '800', fontSize: 19, color: C.accentInk },
  profileName: { fontFamily: FONT.body, fontSize: 16, fontWeight: '700', color: C.text },
  profileEmail: { fontFamily: FONT.body, fontSize: 13, color: C.textDim, marginTop: 1 },

  group: { backgroundColor: C.card, borderWidth: 1, borderColor: C.hairline, borderRadius: 18, overflow: 'hidden', marginBottom: 18 },
  rowBase: { flexDirection: 'row', alignItems: 'center', gap: 13, paddingVertical: 15, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: C.hairline },
  rowIcon: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  rowLabel: { flex: 1, fontFamily: FONT.body, fontSize: 15, fontWeight: '600', color: C.textBright },
  rowValue: { fontFamily: FONT.body, fontSize: 14, color: C.textDim },

  version: { textAlign: 'center', fontFamily: FONT.body, fontSize: 12, color: C.textFaintest, marginBottom: 6 },

  // WHIT-198: inline "couldn't load these" affordance under the SETUP group.
  setupError: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, marginTop: -10, marginBottom: 18 },
  setupErrorText: { fontFamily: FONT.body, fontSize: 14, color: C.textMid, textAlign: 'center' },
});
