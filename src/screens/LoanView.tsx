import { useState } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { C, FONT, fmtCompact } from '../theme';
import { useAppContext } from '../context';
import { useLoanFactsQuery, useRepaymentQuery, useIsAuthed } from '../queries';
import { Header } from '../components/Header';
import { useScrollEdge } from '../hooks/useScrollEdge';
import { usePageSidePadding } from '../hooks/useHeaderSidePadding';
import { DetailStates } from '../components/DetailStates';
import { NativeDateField } from '../components/NativeDateField';
import { MoneyField } from '../components/MoneyField';
import { parseAmount, numText } from '../numutil';
import { useInFlightGuard } from '../hooks/useInFlightGuard';
import { useDiscardChangesGuard, sameFormValues } from '../hooks/useDiscardChangesGuard';
import { LOANFACTS_FIELD_MAX } from '../loanLimits';
import type { LoanFacts, LoanFactsInput } from '../api';

// ABU-112: `onClose` given = shown in the wide-screen pane beside Settings — no back arrow, and a
// successful save calls `onClose` instead of going back.
export function LoanView({ onClose }: { onClose?: () => void }) {
  const edge = useScrollEdge();
  // WHIT-203: the form reads the cached loan-facts query. WHIT-819: it only mounts once the
  // saved facts have loaded, so it can never open blank and overwrite them on save.
  const authed = useIsAuthed();
  const loanFactsQuery = useLoanFactsQuery(authed);
  // WHIT-821: the last repayment pre-fills Scheduled repayment. Spin until its first answer so
  // the seed isn't missed; its first failure stops the wait (no blocking through the retries).
  const repaymentQuery = useRepaymentQuery(authed);
  const repaymentPending = repaymentQuery.isLoading && repaymentQuery.failureCount === 0;

  return (
    <View style={{ flex: 1 }}>
      <Header title="Loan details" divider={edge.scrolled} back={!onClose} />
      <DetailStates
        isLoading={loanFactsQuery.isLoading || repaymentPending}
        isError={loanFactsQuery.isError}
        hasCache={loanFactsQuery.data !== undefined && !repaymentPending}
        idPrefix="loan-facts"
        errorText="Couldn't load your loan details."
        retryLabel="Retry loading your loan details"
        onRetry={() => loanFactsQuery.refetch()}
      >
        {loanFactsQuery.data && (
          <LoanForm facts={loanFactsQuery.data} lastRepayment={repaymentQuery.data?.amount ?? null} scrollProps={edge.scrollProps} onClose={onClose} />
        )}
      </DetailStates>
    </View>
  );
}

// The text each input opens with. Seeds the state and the unsaved-edits check.
function loanSeedValues(f: LoanFacts, lastRepayment: number | null) {
  return {
    original: numText(f.original),
    homeValue: numText(f.homeValue),
    lvr: f.lvr == null ? '80' : String(Math.round(f.lvr * 10000) / 100),
    ratePct: numText(f.ratePct),
    baseRepay: numText(f.baseRepay ?? lastRepayment),
    extra: numText(f.extra),
    payoffGoalDate: f.payoffGoalDate ?? null,
    depositTarget: numText(f.depositTarget),
  };
}

const LABELS = {
  original: 'Original loan amount',
  homeValue: 'Property value',
  lvr: 'Max the bank will lend (% of value)',
  ratePct: 'Interest rate',
  baseRepay: 'Scheduled repayment',
  extra: 'Extra repayment (optional)',
  payoffGoalDate: 'Target payoff date (optional)',
  depositTarget: 'Deposit needed for your next place (optional)',
};

// The first field that can't be saved, as a message naming it; null when all are fine.
function loanFormProblem(next: LoanFactsInput): string | null {
  if (!(next.original > 0)) return 'Enter your original loan amount.';
  if (!(next.homeValue > 0)) return 'Enter the property value.';
  if (!(next.lvr > 0 && next.lvr <= 1)) return 'Max the bank will lend should be between 1 and 100%.';
  if (!(next.ratePct > 0 && next.ratePct <= 100)) return 'Interest rate should be between 0 and 100%.';
  if (!(next.baseRepay > 0)) return 'Enter your scheduled repayment.';
  if (!(next.extra >= 0)) return 'Enter a valid extra repayment, or leave it blank.';
  return null;
}

function LoanForm({ facts: f, lastRepayment, scrollProps, onClose }: {
  facts: LoanFacts;
  lastRepayment: number | null;
  scrollProps: ReturnType<typeof useScrollEdge>['scrollProps'];
  onClose?: () => void;
}) {
  const s = useAppContext(); // showToast + saveLoanFacts (write) stay on the store
  const insets = useSafeAreaInsets();
  const pagePadding = usePageSidePadding();
  const router = useRouter();

  // Seed each input from the saved facts (empty when unset).
  // Taken once: the inputs never re-seed, so a late repayment or a refetch mustn't move the baseline.
  const [seed] = useState(() => loanSeedValues(f, lastRepayment));
  const [original, setOriginal] = useState(seed.original);
  const [homeValue, setHomeValue] = useState(seed.homeValue);
  const [lvr, setLvr] = useState(seed.lvr);
  const [ratePct, setRatePct] = useState(seed.ratePct);
  const [baseRepay, setBaseRepay] = useState(seed.baseRepay);
  const prefilledRepay = f.baseRepay == null && lastRepayment != null;
  const [extra, setExtra] = useState(seed.extra);
  const [payoffGoalDate, setPayoffGoalDate] = useState<string | null>(seed.payoffGoalDate);
  const [depositTarget, setDepositTarget] = useState(seed.depositTarget);
  const [saving, setSaving] = useState(false);
  const runSave = useInFlightGuard();
  // In the Settings pane there's no Back to guard: leaving it is picking another row.
  const current = { original, homeValue, lvr, ratePct, baseRepay, extra, payoffGoalDate, depositTarget };
  const allowLeave = useDiscardChangesGuard(!onClose && !sameFormValues(current, seed));

  // The payoff date can't be in the past; midnight so the seed has no time-of-day.
  const payoffMinDate = new Date();
  payoffMinDate.setHours(0, 0, 0, 0);

  const onSave = async () => {
    const next: LoanFactsInput = {
      original: parseAmount(original),
      homeValue: parseAmount(homeValue),
      lvr: parseAmount(lvr) / 100,          // percent -> fraction
      ratePct: parseAmount(ratePct),
      baseRepay: parseAmount(baseRepay),
      extra: extra.trim() === '' ? 0 : parseAmount(extra), // optional top-up: blank is none
      // Optional (WHIT-126): null when unset/cleared. The picker only yields valid
      // future ISO dates, so it needs no extra guard and never blocks the save.
      payoffGoalDate,
      // Optional (WHIT-378): the user's next-place deposit target. Blank => null (unset);
      // when filled it must be a valid positive amount, checked below.
      depositTarget: depositTarget.trim() === '' ? null : parseAmount(depositTarget),
    };
    // Client-side guard mirroring the server so we fail fast, naming the field, instead of a
    // 400 round-trip.
    const problem = loanFormProblem(next);
    if (problem) {
      s.showToast(problem);
      return;
    }
    // Ceiling guard: the server rejects any dollar field above LOANFACTS_FIELD_MAX. Warn here
    // with a specific message rather than letting it 400 into the generic save-error toast.
    // The figure comes from the constant (WHIT-393) so the wording can't outlive a ceiling
    // change; "or less" because the guard is strict > — exactly the ceiling is allowed.
    if ([next.original, next.homeValue, next.baseRepay, next.extra].some((v) => v > LOANFACTS_FIELD_MAX)) {
      s.showToast(`Keep each amount to ${fmtCompact(LOANFACTS_FIELD_MAX)} or less.`);
      return;
    }
    // The deposit target is optional, but a filled-in value must be a valid amount > 0.
    if (next.depositTarget != null && !(Number.isFinite(next.depositTarget) && next.depositTarget > 0)) {
      s.showToast('Enter a valid deposit target, or leave it blank.');
      return;
    }
    if (next.depositTarget != null && next.depositTarget > LOANFACTS_FIELD_MAX) {
      s.showToast(`Keep the deposit target to ${fmtCompact(LOANFACTS_FIELD_MAX)} or less.`);
      return;
    }
    setSaving(true);
    const saved = await s.saveLoanFacts(next);
    setSaving(false);
    if (!saved) return;
    s.showToast('Loan details saved.');
    if (onClose) return onClose();
    allowLeave();
    router.back();
  };

  return (
    <ScrollView
      {...scrollProps}
      contentContainerStyle={{ ...pagePadding, paddingBottom: insets.bottom + 40 }}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      // The keyboard opens over the Save button at the bottom — inset the scroll by the
      // keyboard height so it scrolls into reach (iOS), and let a tap on Save land.
      automaticallyAdjustKeyboardInsets
    >
      <Text style={styles.intro}>
        A few details your bank feed doesn't share.
      </Text>

      <MoneyField label={LABELS.original} hint="What you first borrowed" placeholder="e.g. 500000" prefix="$" value={original} onChangeText={setOriginal} {...loanLook} />
      <MoneyField label={LABELS.homeValue} hint="What it's worth today" placeholder="e.g. 650000" prefix="$" value={homeValue} onChangeText={setHomeValue} {...loanLook} />
      <MoneyField label={LABELS.lvr} hint="Usually 80" placeholder="e.g. 80" suffix="%" value={lvr} onChangeText={setLvr} {...loanLook} />
      <MoneyField label={LABELS.ratePct} hint="Your current rate" placeholder="e.g. 6.2" suffix="%" value={ratePct} onChangeText={setRatePct} {...loanLook} />
      <MoneyField
        label={LABELS.baseRepay}
        hint={prefilledRepay ? "From your last repayment — check it's your monthly minimum" : 'Your minimum, per month'}
        placeholder="e.g. 2500"
        prefix="$"
        value={baseRepay}
        onChangeText={setBaseRepay}
        {...loanLook}
      />
      <MoneyField label={LABELS.extra} hint="Top-up per month" placeholder="e.g. 200" prefix="$" value={extra} onChangeText={setExtra} {...loanLook} />

      <View style={styles.field}>
        <Text style={styles.label}>{LABELS.payoffGoalDate}</Text>
        <NativeDateField
          value={payoffGoalDate}
          onChange={setPayoffGoalDate}
          minimumDate={payoffMinDate}
          clearable
          alwaysShowPillIOS
        />
      </View>

      <MoneyField label={LABELS.depositTarget} placeholder="e.g. 100000" prefix="$" value={depositTarget} onChangeText={setDepositTarget} {...loanLook} />

      <Pressable onPress={() => runSave(onSave)}disabled={saving} style={[styles.save, saving && { opacity: 0.6 }]}>
        <Text style={styles.saveText}>{saving ? 'Saving…' : 'Save loan details'}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  intro: { fontFamily: FONT.body, fontSize: 13.5, color: C.textDim, lineHeight: 20, marginBottom: 18 },
  field: { marginBottom: 16 },
  label: { fontFamily: FONT.body, fontSize: 13.5, fontWeight: '700', color: C.textBright, marginBottom: 7 },
  save: { marginTop: 8, paddingVertical: 15, borderRadius: 14, backgroundColor: C.accent, alignItems: 'center' },
  saveText: { fontFamily: FONT.body, fontSize: 15, fontWeight: '700', color: C.accentInk },
});

const loanLook = { labelStyle: styles.label, style: styles.field };
