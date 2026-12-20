import { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { C, FONT } from '../../src/theme';
import { useAppContext } from '../../src/context';
import { useMilestonesQuery, useIsAuthed } from '../../src/queries';
import { Header } from '../../src/components/Header';
import { useScrollEdge } from '../../src/hooks/useScrollEdge';
import { usePageSidePadding } from '../../src/hooks/useHeaderSidePadding';
import { NativeDateField } from '../../src/components/NativeDateField';
import { ListStates } from '../../src/components/ListStates';
import { MoneyField } from '../../src/components/MoneyField';
import { useInFlightGuard } from '../../src/hooks/useInFlightGuard';
import { useDiscardChangesGuard } from '../../src/hooks/useDiscardChangesGuard';
import { parseAmount, numText } from '../../src/numutil';
import { MILESTONES, milestonesOrderingError, milestoneOutOfOrderRows } from '../../src/milestones';
import type { MilestoneRecord } from '../../src/api';

// The add/edit/delete/reorder milestone editor (WHIT-377). A pushed screen reached from the
// milestone screen's "Edit plan". Reads and writes the ['milestones'] plan via useMilestonesQuery
// + saveMilestones (the same cache the milestone + mortgage screens render). Mirrors the
// app/goal/edit.tsx form conventions (hydrate-once latch, in-flight guard, save-disabled + toast).

// A row while editing: the target balance is kept as raw input text (parsed on save), exactly as
// the goal form keeps its amount, so a mid-edit blank/partial value doesn't corrupt a number.
interface DraftRow {
  id: string;
  label: string;
  balanceText: string;
  targetDate: string | null;
}

export default function MilestoneEdit() {
  const insets = useSafeAreaInsets();
  const edge = useScrollEdge();
  const pagePadding = usePageSidePadding();
  const router = useRouter();
  const s = useAppContext(); // saveMilestones writer + showToast

  // Hydration source: the ['milestones'] cache the milestone screen keeps warm. undefined while a
  // cold cache resolves, [] when the user has never saved a plan, or the saved rows.
  const savedQuery = useMilestonesQuery(useIsAuthed());
  const saved = savedQuery.data;

  // The rows the editor was last filled with — the baseline for the unsaved-edits check, so a
  // later background refetch (which doesn't re-fill the editor) can't make it look edited.
  const [seed, setSeed] = useState<DraftRow[]>(() => seedRows(saved));
  const [rows, setRows] = useState<DraftRow[]>(seed);
  const [saving, setSaving] = useState(false);

  // Re-seed ONCE when the query first resolves (cold cache / deep-link), so the editor never shows
  // — or SAVES — the blank seed over a real saved one. The `seeded` latch means a LATER
  // background refetch can't clobber what the user is mid-editing (mirrors goal/edit.tsx:53-67).
  const seeded = useRef(saved !== undefined);
  useEffect(() => {
    if (saved === undefined || seeded.current) return;
    seeded.current = true;
    const next = seedRows(saved);
    setSeed(next);
    setRows(next);
  }, [saved]);

  // Block save until the plan has actually resolved: while `saved` is undefined (a cold load OR a
  // settled read error with nothing cached) the editor is showing the blank seed, and saving now
  // would write it over a real saved plan the user has. Gate on data-absence, not isLoading, so the
  // error case is covered too — mirrors goal/edit.tsx's `editingUnloaded = editing && !existing`.
  // Once the query resolves to [] (new user → whatever they build, or the opt-in template, is the
  // intended save) or real rows, save unlocks.
  const unloaded = saved === undefined;
  const allowLeave = useDiscardChangesGuard(rows, seed, !unloaded);

  const records = toRecords(rows);
  const outOfOrder = milestoneOutOfOrderRows(records);

  const updateRow = (id: string, patch: Partial<DraftRow>) =>
    setRows((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));

  const addRow = () => setRows((prev) => [...prev, blankRow()]);

  // Load the built-in suggested plan as an editable starting point. Offered only to a resolved
  // new user (no saved plan) so it can't wipe a real plan — and by then the re-seed latch has
  // fired, so this selection isn't overwritten when the query settles.
  const showSuggestedPlan = saved !== undefined && saved.length === 0;
  const loadSuggestedPlan = () => setRows(templateRows());

  const deleteRow = (id: string) => setRows((prev) => prev.filter((row) => row.id !== id));

  // Swap a row with its neighbour. Out of bounds (first row up / last row down) is a no-op.
  const moveRow = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= rows.length) return;
    setRows((prev) => {
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const runAction = useInFlightGuard();
  const onSave = () => runAction(async () => {
    if (unloaded || saving) return;
    const error = milestonesOrderingError(records);
    if (error) return s.showToast(error);

    setSaving(true);
    try {
      const ok = await s.saveMilestones(records);
      setSaving(false);
      if (!ok) return;
      s.showToast('Plan saved');
      allowLeave();
      router.back();
    } catch (error) {
      setSaving(false); // re-enable on an unexpected throw; re-throw so the guard logs it
      throw error;
    }
  });

  const canDelete = rows.length > 1;

  if (unloaded && (savedQuery.isLoading || savedQuery.isError)) {
    return (
      <View style={{ flex: 1 }}>
        <Header title="Edit plan" />
        <ListStates
          showSpinner={savedQuery.isLoading} showError={savedQuery.isError && !savedQuery.isLoading} idPrefix="milestone-edit"
          errorText="Couldn't load your plan." retryLabel="Retry loading your plan" onRetry={savedQuery.refetch}
        />
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <Header title="Edit plan" divider={edge.scrolled} />
      <ScrollView
        {...edge.scrollProps}
        contentContainerStyle={{ ...pagePadding, paddingBottom: insets.bottom + 40 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {rows.map((row, index) => (
          <View key={row.id} style={[styles.rowCard, outOfOrder[index] && styles.rowCardWarn]}>
            <View style={styles.rowHead}>
              <Text style={styles.rowNum}>Step {index + 1}</Text>
              <View style={styles.rowActions}>
                <Pressable
                  testID={`milestone-up-${index}`}
                  onPress={() => moveRow(index, -1)}
                  disabled={index === 0}
                  accessibilityRole="button"
                  accessibilityLabel="Move milestone up"
                  style={[styles.moveBtn, index === 0 && styles.moveDisabled]}
                >
                  <Text style={styles.moveText}>↑</Text>
                </Pressable>
                <Pressable
                  testID={`milestone-down-${index}`}
                  onPress={() => moveRow(index, 1)}
                  disabled={index === rows.length - 1}
                  accessibilityRole="button"
                  accessibilityLabel="Move milestone down"
                  style={[styles.moveBtn, index === rows.length - 1 && styles.moveDisabled]}
                >
                  <Text style={styles.moveText}>↓</Text>
                </Pressable>
                {canDelete && (
                  <Pressable
                    testID={`milestone-delete-${index}`}
                    onPress={() => deleteRow(row.id)}
                    accessibilityRole="button"
                    accessibilityLabel="Delete milestone"
                    style={styles.moveBtn}
                  >
                    <Text style={[styles.moveText, { color: C.bad }]}>✕</Text>
                  </Pressable>
                )}
              </View>
            </View>

            <Text style={styles.label}>NAME</Text>
            <TextInput
              testID={`milestone-label-${index}`}
              style={styles.input}
              value={row.label}
              onChangeText={(label) => updateRow(row.id, { label })}
              placeholder="e.g. Halfway"
              placeholderTextColor={C.placeholder}
            />

            <MoneyField
              label="TARGET BALANCE"
              labelStyle={styles.label}
              prefix="$"
              placeholder="e.g. 295000"
              value={row.balanceText}
              onChangeText={(balanceText) => updateRow(row.id, { balanceText })}
              testID={`milestone-balance-${index}`}
              boxStyle={styles.moneyBox}
            />

            <Text style={styles.label}>TARGET DATE</Text>
            <NativeDateField
              value={row.targetDate}
              onChange={(iso) => updateRow(row.id, { targetDate: iso })}
              placeholder="Pick a date"
            />

            {outOfOrder[index] && (
              <Text style={styles.warn} accessibilityLiveRegion="polite">
                This step is out of order — it needs a lower balance and a later date than the step above.
              </Text>
            )}
          </View>
        ))}

        {showSuggestedPlan && (
          <Pressable testID="milestone-use-template" onPress={loadSuggestedPlan} style={styles.addBtn} accessibilityRole="button">
            <Text style={styles.addText}>Use a suggested plan</Text>
          </Pressable>
        )}

        <Pressable testID="milestone-add" onPress={addRow} style={styles.addBtn} accessibilityRole="button">
          <Text style={styles.addText}>+ Add milestone</Text>
        </Pressable>

        <Pressable
          testID="milestone-save"
          accessibilityRole="button"
          onPress={onSave}
          disabled={saving || unloaded}
          style={[styles.save, (saving || unloaded) && { opacity: 0.6 }]}
        >
          <Text style={styles.saveText}>{saving ? 'Saving…' : 'Save plan'}</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

// One empty editable row (shared by the blank seed and the "+ Add milestone" button).
function blankRow(): DraftRow {
  return { id: Crypto.randomUUID(), label: '', balanceText: '', targetDate: null };
}

// The built-in suggested plan as editable rows (fresh client ids). Loaded on demand by the
// "Use a suggested plan" button — NOT auto-applied. MILESTONES is now just this opt-in template.
function templateRows(): DraftRow[] {
  return MILESTONES.map((m) => ({
    id: Crypto.randomUUID(),
    label: m.label,
    balanceText: numText(m.targetBalance),
    targetDate: m.targetDate,
  }));
}

// The rows the editor opens with: the user's saved plan, or ONE blank row when they've never
// saved one (no hardcoded default — they build their own, or tap "Use a suggested plan"). A cold
// cache (undefined) also starts blank until the re-seed effect swaps the real plan in.
function seedRows(saved: MilestoneRecord[] | undefined): DraftRow[] {
  if (saved && saved.length > 0) {
    return saved.map((m) => ({ id: m.id, label: m.label, balanceText: numText(m.targetBalance), targetDate: m.targetDate }));
  }
  return [blankRow()];
}

// Draft rows -> the MilestoneRecord list the guard checks and saveMilestones sends. An empty or
// partial balance parses to NaN and an unset date to '' — both are caught by the guard, not here.
function toRecords(rows: DraftRow[]): MilestoneRecord[] {
  return rows.map((row) => ({
    id: row.id,
    label: row.label.trim(),
    targetBalance: parseAmount(row.balanceText),
    targetDate: row.targetDate ?? '',
  }));
}

const styles = StyleSheet.create({
  intro: { fontFamily: FONT.body, fontSize: 13, color: C.textMid, marginTop: 12, marginBottom: 6, marginHorizontal: 2, lineHeight: 18 },

  rowCard: { backgroundColor: C.card, borderWidth: 1, borderColor: C.hairline, borderRadius: 16, padding: 14, marginTop: 12 },
  rowCardWarn: { borderColor: 'rgba(255,183,77,.5)' },
  rowHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowNum: { fontFamily: FONT.body, fontSize: 13, fontWeight: '700', color: C.textMid, letterSpacing: 0.3 },
  rowActions: { flexDirection: 'row', gap: 6 },
  moveBtn: { width: 34, height: 34, borderRadius: 10, borderWidth: 1, borderColor: C.hairline, alignItems: 'center', justifyContent: 'center' },
  moveDisabled: { opacity: 0.35 },
  moveText: { fontFamily: FONT.body, fontSize: 16, fontWeight: '700', color: C.textMid },

  label: { fontFamily: FONT.body, fontSize: 12, fontWeight: '700', color: C.textMid, letterSpacing: 0.3, marginTop: 14, marginBottom: 8, marginHorizontal: 2 },
  input: { fontFamily: FONT.body, fontSize: 16, color: C.text, backgroundColor: C.bg, borderWidth: 1, borderColor: C.hairline, borderRadius: 14, paddingHorizontal: 14, height: 50 },
  moneyBox: { backgroundColor: C.bg },
  warn: { fontFamily: FONT.body, fontSize: 12, color: C.warn, marginTop: 10, lineHeight: 16 },

  addBtn: { marginTop: 14, paddingVertical: 14, borderRadius: 14, borderWidth: 1, borderColor: C.hairline, borderStyle: 'dashed', alignItems: 'center' },
  addText: { fontFamily: FONT.body, fontSize: 14, fontWeight: '700', color: C.accent },

  save: { marginTop: 20, paddingVertical: 16, borderRadius: 15, backgroundColor: C.accent, alignItems: 'center' },
  saveText: { fontFamily: FONT.body, fontSize: 16, fontWeight: '700', color: C.accentInk },
});
