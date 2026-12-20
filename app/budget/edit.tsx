import { useState, useEffect } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView, TextInput } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, FONT, tint } from '../../src/theme';
import { Icon } from '../../src/icons';
import { useAppContext, budgetEditInfo } from '../../src/context';
import { useBudgetsScreenData } from '../../src/queries';
import { queryClient } from '../../src/queryClient';
import { Header } from '../../src/components/Header';
import { SwitchRow } from '../../src/components/ui';
import { ListStates } from '../../src/components/ListStates';
import { useInFlightGuard } from '../../src/hooks/useInFlightGuard';
import { useScrollEdge } from '../../src/hooks/useScrollEdge';
import { usePageSidePadding } from '../../src/hooks/useHeaderSidePadding';
import { cleanAmount } from '../../src/numutil';

export default function BudgetEdit() {
  const s = useAppContext(); // saveBudget writer stays on the store
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const edge = useScrollEdge();
  const pagePadding = usePageSidePadding();
  const { categoryId, from } = useLocalSearchParams<{ categoryId: string; from?: string }>();
  // WHIT-203: the taxonomy + budgets + cycle name feed budgetEditInfo from the query layer.
  const { budgets, category, cycleName, isLoading, isError, refetch } = useBudgetsScreenData();
  const info = budgetEditInfo({ budgets, category, cycleName }, categoryId);
  const [input, setInput] = useState(info.existing ? String(info.existing.budget) : '');
  // Rollover toggle, seeded from the stored flag. Like the amount, `budgets` may resolve
  // after mount (cold cache), so re-seed when the existing budget arrives.
  const [rollover, setRollover] = useState(info.rolloverOn);
  // WHIT-203: `budgets` may resolve after mount (cold cache), so the useState seed above can
  // miss an existing budget — re-seed the amount when it arrives.
  useEffect(() => {
    if (info.existing) setInput(String(info.existing.budget));
  }, [info.existing?.budget]);
  useEffect(() => {
    setRollover(info.rolloverOn);
  }, [info.rolloverOn]);
  const [submitting, setSubmitting] = useState(false);
  // WHIT-241: same-frame double-tap guard on Save (must be declared with the other hooks,
  // above the early returns below, to satisfy the rules of hooks).
  const runSave = useInFlightGuard();

  if (!info.category) {
    return (
      <View style={{ flex: 1 }}>
        <Header title="Set budget" />
        <ListStates
          showSpinner={isLoading} showError={isError && !isLoading} idPrefix="budget-edit"
          errorText="Couldn't load this budget." retryLabel="Retry loading this budget" onRetry={refetch}
        />
      </View>
    );
  }
  const categoryRow = (
    <View style={styles.categoryRow}>
      <View style={[styles.chip, { backgroundColor: tint(info.category.color, 0.15) }]}><Icon name={info.category.icon} size={30} color={info.category.color} /></View>
      <Text style={styles.categoryName}>{info.category.name}</Text>
    </View>
  );
  // WHIT-202: a Savings category can't carry a budget target (the Budgets screen skips it),
  // so a deep-link to /budget/edit on one lands here rather than on an amount field whose
  // save is doomed to a server 400. Show a coherent "can't budget" state instead.
  if (info.category.bucket === 'Savings') {
    return (
      <View style={{ flex: 1 }}>
        <Header title="Set budget" divider={edge.scrolled} />
        <ScrollView {...edge.scrollProps} contentContainerStyle={{ ...pagePadding, paddingBottom: insets.bottom + 30 }} showsVerticalScrollIndicator={false}>
          {categoryRow}
          <Text style={styles.savingsNote}>Savings categories track goals, not budgets.</Text>
        </ScrollView>
      </View>
    );
  }
  const num = parseFloat(input) || 0;
  const canSave = num > 0 && !submitting;

  const save = () => runSave(async () => {
    if (!canSave) return;
    setSubmitting(true);
    try {
      // Smoothing is spend-only — pass the flag only when the switch is shown.
      const ok = await s.saveBudget(categoryId, num, info.smoothingShown ? rollover : undefined);
      if (ok) {
        // WHIT-188: the Budgets tab now reads the query cache, so mark budgets stale —
        // otherwise the just-saved change wouldn't show until the 45s staleTime elapsed.
        // Prefix key ['budgets'] matches every ['budgets', cycleLen] entry.
        queryClient.invalidateQueries({ queryKey: ['budgets'] });
        // Opened from a budget's page → back to it; otherwise land on the Budgets tab.
        if (from === 'detail' && router.canGoBack()) {
          router.back();
        } else {
          router.dismissAll?.();
          router.replace('/(tabs)/budgets');
        }
      } else {
        setSubmitting(false); // stay on the screen so the user can retry
      }
    } catch (error) {
      setSubmitting(false); // WHIT-249: re-enable on an unexpected throw; re-throw so the guard logs it
      throw error;
    }
  });

  return (
    <View style={{ flex: 1 }}>
      <Header title={info.title} divider={edge.scrolled} />
      <ScrollView
        {...edge.scrollProps}
        contentContainerStyle={{ ...pagePadding, paddingBottom: insets.bottom + 30 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        // The keyboard opens over the Save button at the bottom — inset the scroll by the
        // keyboard height so it scrolls into reach (iOS), and let a tap on Save land.
        automaticallyAdjustKeyboardInsets
      >
        {categoryRow}

        <Text style={styles.fieldLabel}>{info.periodLabel} BUDGET</Text>
        <View style={styles.amountBox}>
          <Text style={styles.dollar}>$</Text>
          <TextInput
            value={input} onChangeText={(t) => setInput(cleanAmount(t))} keyboardType="decimal-pad" placeholder="0"
            placeholderTextColor={C.placeholder} style={styles.amountInput} autoFocus
            accessibilityLabel={`${info.periodLabel.toLowerCase()} budget amount`}
          />
        </View>
        {/* Only once the read settles, so a saved amount filling in on a cold cache doesn't flash it. */}
        {num <= 0 && !isLoading && <Text style={styles.hint}>Enter an amount above $0</Text>}

        {info.smoothingShown && (
          <SwitchRow
            title={info.smoothingTitle}
            help={info.smoothingHelp}
            value={rollover}
            onValueChange={setRollover}
          />
        )}

        <Pressable onPress={save} disabled={!canSave} accessibilityRole="button" accessibilityState={{ disabled: !canSave }} style={[styles.saveBtn, { backgroundColor: canSave ? C.accent : tint(C.accentAlt, 0.25) }]}>
          <Text style={[styles.saveText, { color: canSave ? C.accentInk : '#6a6a90' }]}>{info.saveText}</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  categoryRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingTop: 4 },
  chip: { width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  categoryName: { fontFamily: FONT.display, fontSize: 20, fontWeight: '700', color: C.text, letterSpacing: -0.3 },
  savingsNote: { fontFamily: FONT.body, fontSize: 14, lineHeight: 20, color: C.textMid, marginTop: 22 },
  fieldLabel: { fontFamily: FONT.body, fontSize: 12, fontWeight: '700', color: C.textMid, letterSpacing: 0.3, marginTop: 20, marginBottom: 8, marginHorizontal: 2 },
  amountBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderWidth: 1, borderColor: 'rgba(255,255,255,.08)', borderRadius: 16, paddingHorizontal: 18 },
  dollar: { fontFamily: FONT.display, fontSize: 28, fontWeight: '700', color: C.textMid },
  amountInput: { flex: 1, fontFamily: FONT.display, fontSize: 30, fontWeight: '800', color: '#fff', paddingVertical: 16, marginLeft: 4 },
  hint: { fontFamily: FONT.body, fontSize: 13, color: C.textDim, marginTop: 8, marginHorizontal: 2 },
  saveBtn: { marginTop: 20, paddingVertical: 16, borderRadius: 15, alignItems: 'center' },
  saveText: { fontFamily: FONT.body, fontSize: 16, fontWeight: '700' },
});
