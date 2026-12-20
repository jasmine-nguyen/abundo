import { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { C, FONT, fmt, tint } from '../../src/theme';
import { Icon, ICON_KEYS } from '../../src/icons';
import { useAppContext, accountSummaries, accountNameFromId } from '../../src/context';
import { useGoalsQuery, useRecentTransactionsScreenData, useIsAuthed } from '../../src/queries';
import { Header } from '../../src/components/Header';
import { useScrollEdge } from '../../src/hooks/useScrollEdge';
import { usePageSidePadding } from '../../src/hooks/useHeaderSidePadding';
import { NativeDateField } from '../../src/components/NativeDateField';
import { MoneyField } from '../../src/components/MoneyField';
import { DeleteLink } from '../../src/components/ui';
import { useInFlightGuard } from '../../src/hooks/useInFlightGuard';
import { useDiscardChangesGuard, sameFormValues } from '../../src/hooks/useDiscardChangesGuard';
import { confirmDelete } from '../../src/confirmDelete';
import { toISODate } from '../../src/dateutil';
import { parseAmount, parseShorthandAmount, numText } from '../../src/numutil';
import { sortCheckpointsForDirection, checkpointsError, checkpointOutOfBoundsRows, CHECKPOINT_MAX_COUNT } from '../../src/checkpoints';
import type { Direction } from '../../src/checkpoints';
import type { GoalWriteBody, GoalCheckpoint, GoalCheckpointInput, GoalRecord } from '../../src/api';
type Source = 'synced' | 'manual';

// A checkpoint row while editing: the amount is raw input text (parsed on save), like the goal's
// own amount fields, so a mid-edit blank/partial value doesn't corrupt a number.
interface CpRow { id: string; amountText: string }

// The rows the editor opens with: each saved checkpoint mapped to a row, or [] when the goal has
// none. A cold cache re-seeds via the `seeded` effect.
function seedCpRows(checkpoints: GoalCheckpoint[] | null | undefined): CpRow[] {
  if (!checkpoints) return [];
  return checkpoints.map((cp) => ({ id: cp.id, amountText: numText(cp.amount) }));
}

// The add/edit goal form (WHIT-234). Fleshes out the WHIT-233 stub. A pushed screen reached
// from the Goals hub: `/goal/edit` to create, `/goal/edit?id=<goal>` to edit. Mirrors the
// app/loan.tsx form + app/category/edit.tsx create-vs-edit-and-delete conventions.
export default function GoalEdit() {
  const insets = useSafeAreaInsets();
  const edge = useScrollEdge();
  const pagePadding = usePageSidePadding();
  const router = useRouter();
  const s = useAppContext(); // saveGoal / deleteGoal writers + showToast
  const { id } = useLocalSearchParams<{ id?: string }>();
  const editing = typeof id === 'string' && id.length > 0;

  // Hydration source: the ['goals'] cache the hub already keeps warm (the same query the
  // writer optimistically updates). undefined while creating, or before a cold cache resolves.
  const existing = useGoalsQuery(useIsAuthed()).data?.find((goal) => goal.id === id);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayISO = toISODate(today);

  // The values the form was last filled with — the baseline for the unsaved-edits check, so a
  // later background refetch (which doesn't re-fill the form) can't make it look edited.
  const [seed, setSeed] = useState(() => goalSeedValues(existing, todayISO));
  const [name, setName] = useState(seed.name);
  const [icon, setIcon] = useState(seed.icon);
  const [direction, setDirection] = useState<Direction>(seed.direction);
  const [source, setSource] = useState<Source | null>(seed.source);
  const [accountId, setAccountId] = useState<string | null>(seed.accountId);
  const [manualBalance, setManualBalance] = useState(seed.manualBalance);
  const [manualAsOf, setManualAsOf] = useState(seed.manualAsOf);
  const [targetAmount, setTargetAmount] = useState(seed.targetAmount);
  const [targetDate, setTargetDate] = useState<string | null>(seed.targetDate);
  const [baseline, setBaseline] = useState(seed.baseline);
  // Checkpoint rows kept as raw text (parsed on save), like the milestone editor — a mid-edit
  // blank/partial amount can't corrupt a number. Each row's id is permanent (the celebration
  // keys on it), minted for a new row and carried for a saved one.
  const [cpRows, setCpRows] = useState<CpRow[]>(seed.cpRows);
  const [saving, setSaving] = useState(false);

  // The useState seeds run once, but on the query layer `existing` may resolve a beat AFTER
  // mount (cold cache / deep-link). Re-seed ONCE when it first arrives so an edit never shows —
  // or SAVES — a blank "create" form over a real goal. The `seeded` latch means a LATER
  // background refetch can't clobber what the user is mid-editing (unlike category/edit.tsx:31).
  const seeded = useRef(false);
  useEffect(() => {
    if (!existing || seeded.current) return;
    seeded.current = true;
    const values = goalSeedValues(existing, todayISO);
    setSeed(values);
    setName(values.name);
    setIcon(values.icon);
    setDirection(values.direction);
    setSource(values.source);
    setAccountId(values.accountId);
    setManualBalance(values.manualBalance);
    setManualAsOf(values.manualAsOf);
    setTargetAmount(values.targetAmount);
    setTargetDate(values.targetDate);
    setBaseline(values.baseline);
    setCpRows(values.cpRows);
  }, [existing, todayISO]);

  // The synced-account options: the linked accounts we actually hold a live balance for (the
  // true set of synced accounts — an account with a balance but no transactions still appears),
  // named from the recent transactions (accountSummaries is the only source of account names).
  // The recent query is a seam reading the same cache as the Transactions tab today; the
  // follow-up makes it a bounded fixed window so this picker stops depending on how far that
  // tab has paged.
  const { transactions, balances } = useRecentTransactionsScreenData();
  const nameById = new Map(accountSummaries({ transactions }).map((a) => [a.id, a.name]));
  const accountOptions: { id: string; name: string; amount: number | null }[] = [...balances.values()].map((b) => ({
    id: b.account_id,
    name: nameById.get(b.account_id) ?? accountNameFromId(b.account_id),
    amount: b.amount,
  }));
  // Keep the currently-saved account visible when editing, even if it hasn't been polled this
  // session (so it isn't in `balances`) — otherwise the edit form would show no selection.
  if (accountId && !accountOptions.some((o) => o.id === accountId)) {
    accountOptions.push({ id: accountId, name: nameById.get(accountId) ?? accountNameFromId(accountId), amount: null });
  }

  const chooseDirection = (next: Direction) => {
    setDirection(next);
    // Debt defaults to $0 (pay it all off), editable — seed it when switching to pay-down and
    // the amount is still blank, so the field isn't empty-invalid by surprise. Clear that seeded
    // 0 on the way back to grow, since grow rejects a $0 target.
    if (next === 'paydown' && targetAmount.trim() === '') setTargetAmount('0');
    if (next === 'grow' && targetAmount.trim() === '0') setTargetAmount('');
  };

  // Block save while editing a goal whose cache hasn't loaded yet — otherwise a save would
  // write the default fields back over the real ones (mirrors category/edit.tsx:77).
  const editingUnloaded = editing && !existing;
  const current = { name, icon, direction, source, accountId, manualBalance, manualAsOf, targetAmount, targetDate, baseline, cpRows };
  const allowLeave = useDiscardChangesGuard(!editingUnloaded && !sameFormValues(current, seed));

  const addCpRow = () => setCpRows((prev) => [...prev, { id: Crypto.randomUUID(), amountText: '' }]);
  const updateCpRow = (rowId: string, patch: Partial<CpRow>) =>
    setCpRows((prev) => prev.map((row) => (row.id === rowId ? { ...row, ...patch } : row)));
  const deleteCpRow = (rowId: string) => setCpRows((prev) => prev.filter((row) => row.id !== rowId));

  // The rows parsed to the shape the checkpoint helpers + saveGoal consume. Checkpoints measure
  // against the target, so a blank/invalid target isn't ready for them yet (grow needs > 0; a
  // paydown target may be 0 = "pay it off"). Both are recomputed each render — cheap, pure.
  const checkpointTarget = parseAmount(targetAmount);
  const checkpointInputs: GoalCheckpointInput[] = cpRows.map((row) => ({
    id: row.id, amount: parseShorthandAmount(row.amountText),
  }));
  const checkpointOutOfBounds = checkpointOutOfBoundsRows(checkpointInputs, direction, checkpointTarget);
  const targetReadyForCheckpoints = direction === 'grow' ? checkpointTarget > 0 : checkpointTarget >= 0;

  // One in-flight latch shared by Save AND Delete: a same-frame Delete-then-Save (or vice
  // versa) on the same goal fires only the first, so the two writers can't race each other.
  const runAction = useInFlightGuard();
  const onSave = () => runAction(async () => {
    if (editingUnloaded || saving) return;

    if (name.trim() === '') return s.showToast('Give your goal a name.');
    if (source == null) return s.showToast("Choose where this goal's balance comes from.");

    const amount = parseAmount(targetAmount);
    if (direction === 'grow' && !(amount > 0)) return s.showToast('Enter a target amount above $0.');
    if (direction === 'paydown' && !(amount >= 0)) return s.showToast('Enter a target amount.');

    if (targetDate == null) return s.showToast('Pick a target date.');
    // Defence-in-depth for the picker's minimumDate: if a platform lets a past date through, still
    // reject it at save. Scoped to a CHANGED date so an already-saved past date on an overdue goal
    // (still editable) doesn't block a rename/amount edit (WHIT-257).
    if (targetDate !== existing?.target_date && !(targetDate > todayISO)) {
      return s.showToast('Pick a target date in the future.');
    }

    // Baseline (optional): the starting point the progress bar measures from. For a grow goal
    // it must sit BELOW the target; for a pay-down goal it's the starting balance owed, ABOVE
    // the target. Off the wrong side leaves a permanently 0% bar (context.tsx:1084/1087).
    let baselineValue: number | null = null;
    if (baseline.trim() !== '') {
      baselineValue = parseAmount(baseline);
      if (!(baselineValue >= 0)) return s.showToast('Enter a valid starting amount.');
      if (direction === 'grow' && !(baselineValue < amount)) return s.showToast('The starting amount should be below your target.');
      if (direction === 'paydown' && !(baselineValue > amount)) return s.showToast('The starting amount should be above your target.');
    }

    // Checkpoints (WHIT-477): block a bad ladder with a friendly message before any 400, then
    // send it sorted into the goal's direction. Deleting every rung of a saved ladder sends [] to
    // clear it; a goal that never had one still sends nothing (the server keeps an omitted ladder).
    const checkpointError = checkpointsError(checkpointInputs, direction, amount);
    if (checkpointError) return s.showToast(checkpointError);
    let checkpoints: GoalCheckpointInput[] | undefined;
    if (checkpointInputs.length > 0) {
      checkpoints = sortCheckpointsForDirection(checkpointInputs, direction);
    } else if ((existing?.checkpoints?.length ?? 0) > 0) {
      checkpoints = [];
    }

    const common = {
      name: name.trim(), icon, direction, target_amount: amount, target_date: targetDate,
      baseline: baselineValue, checkpoints,
    };

    let body: GoalWriteBody;
    if (source === 'synced') {
      if (accountId == null) return s.showToast('Pick an account to track.');
      body = { ...common, account_id: accountId };
    } else {
      const startBalance = parseAmount(manualBalance);
      if (!(startBalance >= 0)) return s.showToast('Enter a starting balance.');
      // Mirror the target guard: only a freshly-changed as-of is bounded to today-or-earlier.
      if (manualAsOf !== existing?.manual_as_of && !(manualAsOf <= todayISO)) {
        return s.showToast("The as-of date can't be in the future.");
      }
      body = { ...common, manual_balance: startBalance, manual_as_of: manualAsOf };
    }

    setSaving(true);
    try {
      const ok = await s.saveGoal(editing ? id! : null, body);
      setSaving(false);
      if (!ok) return;
      s.showToast(editing ? 'Goal saved.' : 'Goal added.');
      allowLeave();
      router.back();
    } catch (error) {
      setSaving(false); // WHIT-249: re-enable on an unexpected throw; re-throw so the guard logs it
      throw error;
    }
  });

  const onConfirmDelete = () => runAction(async () => {
    if (!editing || saving) return;
    setSaving(true);
    try {
      const ok = await s.deleteGoal(id!);
      if (!ok) return setSaving(false);
      s.showToast('Goal deleted.');
      allowLeave();
      // The goal's page (if we came from it) is gone too, so return straight to the Goals tab.
      router.dismissAll?.();
      router.replace('/(tabs)/goals');
    } catch (error) {
      setSaving(false); // WHIT-249: re-enable on an unexpected throw; re-throw so the guard logs it
      throw error;
    }
  });
  const onDelete = () => confirmDelete(
    'Delete this goal?',
    "The goal and its progress will be removed. Your accounts and transactions stay. This can't be undone.",
    onConfirmDelete,
  );

  const grow = direction === 'grow';

  return (
    <View style={{ flex: 1 }}>
      <Header title={editing ? 'Edit goal' : 'Add a goal'} divider={edge.scrolled} />
      <ScrollView
        {...edge.scrollProps}
        contentContainerStyle={{ ...pagePadding, paddingBottom: insets.bottom + 40 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        // The keyboard opens over the Save/Delete buttons at the bottom — inset the scroll by
        // the keyboard height so they scroll into reach (iOS), and let a tap on them land.
        automaticallyAdjustKeyboardInsets
      >
        <Text style={styles.label}>NAME</Text>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          placeholder="e.g. Emergency fund"
          placeholderTextColor={C.placeholder}
        />

        <Text style={styles.label}>ICON</Text>
        <View style={styles.iconGrid}>
          {ICON_KEYS.map((key) => {
            const selected = icon === key;
            return (
              <Pressable
                key={key}
                testID={`goal-icon-${key}`}
                onPress={() => setIcon(key)}
                style={[styles.iconBtn, { borderColor: selected ? C.accent : 'rgba(255,255,255,.07)', backgroundColor: selected ? tint(C.accentAlt, 0.14) : C.card }]}
              >
                <Icon name={key} size={22} color={selected ? C.accentSofter : C.textMid} />
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.label}>DIRECTION</Text>
        <View style={styles.segmentRow}>
          <Segment label="Grow (savings)" selected={grow} onPress={() => chooseDirection('grow')} testID="goal-direction-grow" />
          <Segment label="Pay down (debt)" selected={!grow} onPress={() => chooseDirection('paydown')} testID="goal-direction-paydown" />
        </View>

        <Text style={styles.label}>BALANCE SOURCE</Text>
        <View style={styles.segmentRow}>
          <Segment label="Synced account" selected={source === 'synced'} onPress={() => setSource('synced')} testID="goal-source-synced" />
          <Segment label="Manual" selected={source === 'manual'} onPress={() => setSource('manual')} testID="goal-source-manual" />
        </View>

        {source === 'synced' && (
          accountOptions.length === 0 ? (
            <Text style={styles.hint}>No synced accounts yet — link one, or track this goal manually.</Text>
          ) : (
            <View style={styles.accountList}>
              {accountOptions.map((account) => {
                const selected = accountId === account.id;
                return (
                  <Pressable
                    key={account.id}
                    testID={`goal-account-${account.id}`}
                    onPress={() => setAccountId(account.id)}
                    style={[styles.accountRow, { borderColor: selected ? C.accent : C.hairline, backgroundColor: selected ? tint(C.accentAlt, 0.1) : C.card }]}
                  >
                    <Text style={[styles.accountName, { color: selected ? C.textBright : C.textMid }]} numberOfLines={1}>
                      {selected ? '✓ ' : ''}{account.name}
                    </Text>
                    {account.amount != null && <Text style={styles.accountBalance}>{fmt(account.amount)}</Text>}
                  </Pressable>
                );
              })}
            </View>
          )
        )}

        {source === 'manual' && (
          <>
            <MoneyField label="STARTING BALANCE" labelStyle={styles.label} prefix="$" placeholder="e.g. 2500" value={manualBalance} onChangeText={setManualBalance} />
            <Text style={styles.label}>AS OF</Text>
            <NativeDateField value={manualAsOf} onChange={(iso) => setManualAsOf(iso ?? todayISO)} maximumDate={today} />
          </>
        )}

        <MoneyField
          label="TARGET AMOUNT"
          labelStyle={styles.label}
          prefix="$"
          placeholder={grow ? 'e.g. 10000' : 'e.g. 0'}
          value={targetAmount}
          onChangeText={setTargetAmount}
          hint={grow ? 'What you want to save up to.' : 'What you want the balance to fall to — $0 clears it.'}
        />

        <Text style={styles.label}>CHECKPOINTS (OPTIONAL)</Text>
        {targetReadyForCheckpoints ? (
          <>
            {cpRows.map((row, index) => {
              // Don't flag a row until it has an amount — a freshly-added blank row shouldn't warn.
              const showWarn = checkpointOutOfBounds[index] && row.amountText.trim() !== '';
              return (
              <View key={row.id} style={[styles.cpRow, showWarn && styles.cpRowWarn]}>
                <View style={styles.cpRowTop}>
                  <View style={styles.cpAmountRow}>
                    <Text style={styles.affix}>$</Text>
                    {/* ABU-129: a text keyboard so "150k" can be typed. */}
                    <TextInput
                      testID={`goal-cp-amount-${index}`}
                      style={styles.rowInput}
                      value={row.amountText}
                      onChangeText={(amountText) => updateCpRow(row.id, { amountText })}
                      placeholder={grow ? 'e.g. 150k' : 'e.g. 300k'}
                      placeholderTextColor={C.placeholder}
                      keyboardType="default"
                      autoCapitalize="none"
                      autoCorrect={false}
                      accessibilityLabel="Checkpoint amount"
                    />
                  </View>
                  <Pressable
                    testID={`goal-cp-delete-${index}`}
                    onPress={() => deleteCpRow(row.id)}
                    accessibilityRole="button"
                    accessibilityLabel="Delete checkpoint"
                    style={styles.cpDelete}
                  >
                    <Text style={styles.cpDeleteText}>✕</Text>
                  </Pressable>
                </View>
                {showWarn && (
                  <Text style={styles.cpWarn} accessibilityLiveRegion="polite">
                    {grow ? 'Must be above $0 and below the target amount.' : 'Must be above the target amount.'}
                  </Text>
                )}
              </View>
              );
            })}
            {cpRows.length < CHECKPOINT_MAX_COUNT ? (
              <Pressable testID="goal-cp-add" onPress={addCpRow} style={styles.addBtn} accessibilityRole="button">
                <Text style={styles.addText}>+ Add checkpoint</Text>
              </Pressable>
            ) : (
              <Text style={styles.hint}>You can have at most {CHECKPOINT_MAX_COUNT} checkpoints.</Text>
            )}
            <Text style={styles.hint}>
              {grow ? 'Milestones on the way up — we’ll celebrate each one.' : 'Milestones on the way down — we’ll celebrate each one.'}
            </Text>
          </>
        ) : (
          <Text style={styles.hint}>Set a target amount first to add checkpoints.</Text>
        )}

        <Text style={styles.label}>TARGET DATE</Text>
        <NativeDateField value={targetDate} onChange={setTargetDate} minimumDate={tomorrowOf(today)} placeholder="Pick a date" />

        <MoneyField
          label={grow ? 'COUNT FROM (OPTIONAL)' : 'STARTING AMOUNT OWED (OPTIONAL)'}
          labelStyle={styles.label}
          prefix="$"
          placeholder="e.g. 500"
          value={baseline}
          onChangeText={setBaseline}
          hint={grow
            ? 'Money already in the account that isn’t for this goal — progress counts from here.'
            : 'What you owe today.'}
        />

        <Pressable testID="goal-save" onPress={onSave} disabled={saving || editingUnloaded} style={[styles.save, (saving || editingUnloaded) && { opacity: 0.6 }]}>
          <Text style={styles.saveText}>{saving ? 'Saving…' : 'Save goal'}</Text>
        </Pressable>
        {editing && <DeleteLink testID="goal-delete" label="Delete goal" onPress={onDelete} />}
      </ScrollView>
    </View>
  );
}

// The values the form opens with for a goal (a blank create form when undefined). Seeds the
// state, the cold-cache re-seed and the unsaved-edits check, so all three agree.
function goalSeedValues(goal: GoalRecord | undefined, todayISO: string) {
  return {
    name: goal?.name ?? '',
    icon: goal?.icon ?? 'star',
    direction: goal?.direction ?? ('grow' as Direction),
    source: sourceOf(goal),
    accountId: goal?.account_id ?? null,
    manualBalance: numText(goal?.manual_balance),
    manualAsOf: goal?.manual_as_of ?? todayISO,
    targetAmount: numText(goal?.target_amount),
    targetDate: goal?.target_date ?? null,
    baseline: numText(goal?.baseline),
    cpRows: seedCpRows(goal?.checkpoints),
  };
}

// The balance source a saved goal uses: a synced account (account_id present) or a manual
// snapshot. null when creating (no goal yet) — the form forces a choice.
function sourceOf(goal: { account_id?: string | null } | undefined): Source | null {
  if (!goal) return null;
  return goal.account_id ? 'synced' : 'manual';
}

function tomorrowOf(today: Date): Date {
  const d = new Date(today);
  d.setDate(d.getDate() + 1);
  return d;
}

function Segment({ label, selected, onPress, testID }: { label: string; selected: boolean; onPress: () => void; testID: string }) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      style={[styles.segment, { borderColor: selected ? C.accent : 'rgba(255,255,255,.07)', backgroundColor: selected ? tint(C.accentAlt, 0.14) : C.card }]}
    >
      <Text style={[styles.segmentText, { color: selected ? C.accentSofter : C.textMid }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  label: { fontFamily: FONT.body, fontSize: 12, fontWeight: '700', color: C.textMid, letterSpacing: 0.3, marginTop: 18, marginBottom: 8, marginHorizontal: 2 },
  input: { fontFamily: FONT.body, fontSize: 16, color: C.text, backgroundColor: C.card, borderWidth: 1, borderColor: C.hairline, borderRadius: 14, paddingHorizontal: 14, height: 50 },
  rowInput: { flex: 1, fontFamily: FONT.body, fontSize: 16, color: C.text, height: '100%', textAlignVertical: 'center' },
  affix: { fontFamily: FONT.body, fontSize: 16, fontWeight: '600', color: C.textDim },
  hint: { fontFamily: FONT.body, fontSize: 11.5, color: C.textFaint, marginTop: 5 },

  iconGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  iconBtn: { width: 46, height: 46, borderRadius: 13, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },

  segmentRow: { flexDirection: 'row', gap: 8 },
  segment: { flex: 1, alignItems: 'center', paddingVertical: 13, borderRadius: 13, borderWidth: 1 },
  segmentText: { fontFamily: FONT.body, fontSize: 14, fontWeight: '600' },

  accountList: { marginTop: 8, gap: 8 },
  accountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingVertical: 13, paddingHorizontal: 14, borderRadius: 13, borderWidth: 1 },
  accountName: { flex: 1, fontFamily: FONT.body, fontSize: 14, fontWeight: '600' },
  accountBalance: { fontFamily: FONT.body, fontSize: 13.5, fontWeight: '700', color: C.textDim },

  cpRow: { backgroundColor: C.card, borderWidth: 1, borderColor: C.hairline, borderRadius: 14, padding: 12, marginTop: 8 },
  cpRowWarn: { borderColor: tint(C.warn, 0.5) },
  cpRowTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cpWarn: { fontFamily: FONT.body, fontSize: 11.5, color: C.warn, marginTop: 8 },
  cpAmountRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.bg, borderWidth: 1, borderColor: C.hairline, borderRadius: 12, paddingHorizontal: 12, height: 44 },
  cpDelete: { width: 34, height: 34, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, alignItems: 'center', justifyContent: 'center' },
  cpDeleteText: { fontFamily: FONT.body, fontSize: 16, fontWeight: '700', color: C.bad },
  addBtn: { marginTop: 10, paddingVertical: 13, borderRadius: 14, borderWidth: 1, borderColor: C.hairline, borderStyle: 'dashed', alignItems: 'center' },
  addText: { fontFamily: FONT.body, fontSize: 14, fontWeight: '700', color: C.accent },

  save: { marginTop: 12, paddingVertical: 16, borderRadius: 15, backgroundColor: C.accent, alignItems: 'center' },
  saveText: { fontFamily: FONT.body, fontSize: 16, fontWeight: '700', color: C.accentInk },
});
