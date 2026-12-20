import { useCallback } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView, ActivityIndicator, RefreshControl } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { C, FONT, fmt, tint } from '../src/theme';
import { Glyph } from '../src/icons';
import { milestoneView } from '../src/context';
import { useGoalScreenData } from '../src/queries';
import { Bar, RetryButton, HeroGradientFill, MilestonesCardStatus, cardStyle } from '../src/components/ui';
import { Header } from '../src/components/Header';
import { useScrollEdge } from '../src/hooks/useScrollEdge';
import { usePageSidePadding } from '../src/hooks/useHeaderSidePadding';
import { EquityCard, EquityBody, EquitySetupTeaser } from '../src/components/EquityCard';
import { formatMonthYear } from '../src/dateutil';
import { BalanceFreshnessPill } from '../src/components/BalanceFreshnessPill';
import { usePullToRefresh } from '../src/hooks/usePullToRefresh';

export default function Milestone() {
  const insets = useSafeAreaInsets();
  const edge = useScrollEdge();
  const pagePadding = usePageSidePadding();
  const router = useRouter();

  // WHIT-197: the live balance + loan facts now come from the cached query layer.
  // Re-check on focus only when stale. `homeLoanError` is the balance read's OWN error
  // (not the aggregate) — a repayment/loanFacts failure must not show as a balance error.
  const { loanFacts, homeLoan, milestones, homeLoanError, loanFactsLoaded, milestonesLoaded, milestonesError, refetch, refetchMilestones, refetchStale } = useGoalScreenData();
  useFocusEffect(useCallback(() => { refetchStale(); }, [refetchStale]));
  // The milestones card shows its own loading state, so the pull spinner waits only for the balance reads.
  const { pulling, onRefresh } = usePullToRefresh(() => { refetchMilestones(); return refetch(); });
  const v = milestoneView({ loanFacts, homeLoan, milestones });

  const scheduleColor = !v.schedule
    ? C.textDim
    : v.schedule.onTrack || v.schedule.ahead
      ? C.good
      : C.warn;

  return (
    <View style={{ flex: 1 }}>
      <Header title="Home loan plan" divider={edge.scrolled} />
      <ScrollView {...edge.scrollProps} contentContainerStyle={{ ...pagePadding, paddingBottom: insets.bottom + 40 }} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onRefresh} tintColor={C.accent} />}
      >
        {/* hero: current balance + schedule verdict */}
        <View style={styles.hero}>
          <HeroGradientFill />
          <View style={styles.heroBlob} />
          <Text style={styles.heroEyebrow}>HOME LOAN · BALANCE OWING</Text>
          {v.hasBalance ? (
            <>
              <Text style={styles.heroBig} numberOfLines={1} adjustsFontSizeToFit>{v.balanceLabel}</Text>
              {v.schedule && (
                <View style={[styles.pill, { backgroundColor: C.heroInkWash }]}>
                  <View style={[styles.pillDot, { backgroundColor: scheduleColor }]} />
                  <Text style={styles.pillText}>{v.schedule.label}</Text>
                </View>
              )}
              {v.hasPlan && (
                <>
                  <View style={{ marginTop: 16 }}>
                    <Bar pct={v.overallPct} color={C.goodBright} track={C.heroInkWash} height={12} />
                  </View>
                  <View style={styles.heroRow}>
                    <Text style={styles.heroRowL}>{v.clearedCount} of {v.total} milestones reached</Text>
                    <Text style={styles.heroRowR}>target {fmt(v.rows[v.rows.length - 1].targetBalance)}</Text>
                  </View>
                </>
              )}
              <BalanceFreshnessPill asOf={v.asOf} />
            </>
          ) : homeLoanError ? (
            <View style={styles.waiting}>
              <Text style={styles.waitingText} accessibilityLiveRegion="polite">Couldn't load your balance.</Text>
              <RetryButton onPress={() => refetch()} label="Retry loading your balance" testID="milestone-balance-retry" style={styles.retryBtn} textStyle={styles.retryText} />
            </View>
          ) : (
            <View style={styles.waiting}>
              <ActivityIndicator color={C.heroInk} />
              <Text style={styles.waitingText}>Fetching your live balance…</Text>
            </View>
          )}
        </View>

        {/* next milestone */}
        {v.hasBalance && v.nextMilestone && (
          <View style={styles.nextCard}>
            <Text style={styles.nextEyebrow}>NEXT MILESTONE</Text>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10, marginTop: 4 }}>
              <Text style={styles.nextBig}>under {fmt(v.nextMilestone.targetBalance)}</Text>
              <Text style={styles.nextTo}>{v.amountToNextLabel} to go</Text>
            </View>
            <Text style={styles.nextBody}>
              {v.nextMilestone.label} · by {formatMonthYear(v.nextMilestone.targetDate)}. Every extra dollar off the principal pulls this closer. 🪓
            </Text>
          </View>
        )}

        {/* milestone track — or an empty-state invite when the user hasn't set a plan */}
        {milestonesError || !milestonesLoaded ? (
          <MilestonesCardStatus error={milestonesError} onRetry={refetchMilestones} testIDPrefix="milestone-plan" />
        ) : v.hasPlan ? (
          <View style={cardStyle}>
            <View style={styles.planHeader}>
              <Text style={styles.cardTitle}>Your payoff plan</Text>
              <Pressable
                testID="milestone-edit-plan"
                onPress={() => router.push('/milestone/edit')}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel="Edit your milestone plan"
              >
                <Text style={styles.editPlan}>Edit plan</Text>
              </Pressable>
            </View>
            {v.rows.map((r) => (
              <View key={r.sprint} style={styles.row}>
                <View style={[styles.check, { backgroundColor: r.cleared ? tint(C.good, 0.16) : C.neutralWash }]}>
                  <Glyph name={r.cleared ? 'check' : 'target'} size={16} color={r.cleared ? C.good : C.textFaint} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>{r.label}</Text>
                  <Text style={styles.rowSub}>under {fmt(r.targetBalance)} · {formatMonthYear(r.targetDate)}</Text>
                </View>
                {/* per-milestone equity only once the property value + LVR are set */}
                {r.targetEquity != null && (
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={styles.rowEquity}>{fmt(r.targetEquity)}</Text>
                    <Text style={styles.rowEquityLabel}>usable equity</Text>
                  </View>
                )}
              </View>
            ))}
          </View>
        ) : (
          <View style={cardStyle}>
            <Text style={styles.cardTitle}>Your payoff milestones</Text>
            <Text style={styles.emptyBody}>
              No milestones yet. Add a balance target.
            </Text>
            <Pressable
              testID="milestone-add-plan"
              onPress={() => router.push('/milestone/edit')}
              accessibilityRole="button"
              accessibilityLabel="Add your milestone plan"
              style={styles.addPlanBtn}
            >
              <Glyph name="plus" size={16} color={C.accentInk} />
              <Text style={styles.addPlanText}>Add milestones</Text>
            </Pressable>
          </View>
        )}

        {/* usable equity from the home — real once the value is set, else a prompt */}
        <EquityCard>
          {v.equityKnown ? (
            <>
              <View style={styles.equityHead}>
                <Text style={styles.equityBig}>{v.usableEquityLabel}</Text>
                <Text style={styles.equityHint}>at {fmt(v.propertyValue!)} value · banks lend up to {Math.round((loanFacts.lvr ?? 0) * 100)}% of it</Text>
              </View>
              <EquityBody>Usable equity is what you could borrow against your home: the share of its value a bank will lend, minus what you still owe.</EquityBody>
              <EquityBody>Pay down more to unlock more. 📈</EquityBody>
            </>
          ) : (
            loanFactsLoaded && <EquitySetupTeaser />
          )}
        </EquityCard>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { position: 'relative', overflow: 'hidden', borderRadius: 26, padding: 22, paddingBottom: 20, marginBottom: 14, backgroundColor: C.accent },
  heroBlob: { position: 'absolute', right: -26, top: -26, width: 140, height: 140, borderRadius: 70, backgroundColor: C.heroBlobFill },
  heroEyebrow: { fontFamily: FONT.body, fontSize: 12.5, fontWeight: '700', color: C.heroInkSoft, letterSpacing: 0.3 },
  heroBig: { fontFamily: FONT.display, fontSize: 44, fontWeight: '800', color: C.heroInk, letterSpacing: -1.5, marginTop: 6 },
  heroRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 9 },
  heroRowL: { fontFamily: FONT.body, fontSize: 12.5, fontWeight: '600', color: C.heroInk2 },
  heroRowR: { fontFamily: FONT.body, fontSize: 12.5, fontWeight: '600', color: C.heroInkSoft },
  pill: { flexDirection: 'row', alignSelf: 'flex-start', alignItems: 'center', gap: 7, borderRadius: 9, paddingVertical: 6, paddingHorizontal: 11, marginTop: 12 },
  pillDot: { width: 7, height: 7, borderRadius: 4 },
  pillText: { fontFamily: FONT.body, fontSize: 12, fontWeight: '700', color: C.heroInk },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 },
  waitingText: { fontFamily: FONT.body, fontSize: 13.5, fontWeight: '600', color: C.heroInk },
  retryBtn: { backgroundColor: C.heroInkWash, borderRadius: 9, paddingVertical: 6, paddingHorizontal: 14 },
  retryText: { fontSize: 13, color: C.heroInk },

  nextCard: { backgroundColor: tint(C.accentAlt, 0.1), borderWidth: 1, borderColor: tint(C.accentAlt, 0.22), borderRadius: 18, padding: 16, marginBottom: 12 },
  nextEyebrow: { fontFamily: FONT.body, fontSize: 13, fontWeight: '700', color: C.accentSofter },
  nextBig: { fontFamily: FONT.display, fontSize: 26, fontWeight: '800', color: C.textBright, letterSpacing: -0.8 },
  nextTo: { fontFamily: FONT.body, fontSize: 13, fontWeight: '700', color: C.accentSoft },
  nextBody: { fontFamily: FONT.body, fontSize: 13, color: C.textMid, lineHeight: 19, marginTop: 6 },

  cardTitle: { fontFamily: FONT.body, fontSize: 14, fontWeight: '700', color: C.textBright, marginBottom: 12 },
  planHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  editPlan: { fontFamily: FONT.body, fontSize: 13.5, fontWeight: '700', color: C.accent, paddingHorizontal: 4, marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  check: { width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontFamily: FONT.body, fontSize: 14, fontWeight: '700', color: C.textBright },
  rowSub: { fontFamily: FONT.body, fontSize: 12, color: C.textDim, marginTop: 2 },
  rowEquity: { fontFamily: FONT.display, fontSize: 15, fontWeight: '800', color: C.purple },
  rowEquityLabel: { fontFamily: FONT.body, fontSize: 10.5, color: C.textFaint, marginTop: 1 },
  emptyBody: { fontFamily: FONT.body, fontSize: 13, lineHeight: 19, color: C.textDim, marginBottom: 14 },
  addPlanBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, backgroundColor: C.accent, borderRadius: 12, paddingVertical: 12 },
  addPlanText: { fontFamily: FONT.body, fontSize: 14.5, fontWeight: '700', color: C.accentInk },

  equityHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  equityBig: { fontFamily: FONT.display, fontSize: 22, fontWeight: '800', color: C.purpleSoft, letterSpacing: -0.6 },
  equityHint: { fontFamily: FONT.body, fontSize: 11.5, fontWeight: '600', color: C.textDim },
});
