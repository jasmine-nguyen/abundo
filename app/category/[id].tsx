import { useState, useRef, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, FONT, fmtExact } from '../../src/theme';
import { categoryTransactions } from '../../src/context';
import { useCategoryTransactionsScreenData } from '../../src/queries';
import { Header } from '../../src/components/Header';
import { useScrollEdge } from '../../src/hooks/useScrollEdge';
import { usePageSidePadding } from '../../src/hooks/useHeaderSidePadding';
import { TransactionRow } from '../../src/components/TransactionRow';
import { DetailStates } from '../../src/components/DetailStates';
import { EmptyState } from '../../src/components/EmptyState';
import { DayHeading } from '../../src/components/DayHeading';
import { SegmentedControl, cycleOptions } from '../../src/components/SegmentedControl';
import { HeaderTextButton } from '../../src/components/ui';
import { usePullToRefresh } from '../../src/hooks/usePullToRefresh';
import { formatDateRange } from '../../src/dateutil';
import type { DateRange } from '../../src/api';
import { LARGE_TEXT_MAX_SCALE, HERO_BIG_MAX_SCALE } from '../../src/hooks/useLargeText';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// Card 609: the Ask Abundo deep link passes `from`/`to` (the exact dates the answer used). Only a
// well-formed, in-order pair counts; anything else falls back to the cycle view.
function dateRangeParam(from?: string, to?: string): DateRange | undefined {
  if (!from || !to || !ISO_DATE.test(from) || !ISO_DATE.test(to) || from > to) return undefined;
  return { from, to };
}

// WHIT-308/WHIT-342: the category drill-in. Reached by tapping a spend row on the Insights tab;
// `id` is the category id (or UNCATEGORIZED_KEY for the "?" bucket) and `cycle` is which pay
// cycle the row was showing (0 = this, 1 = last). The transactions are fetched server-side for
// that category + cycle (/categories/{id}/transactions), over the SAME window as the Insights
// card, so the header total reconciles with it. From the chat, `from`/`to` replace `cycle`: the
// server then folds in subcategories, so the total matches the chat's answer.
export default function CategoryDetail() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const edge = useScrollEdge();
  const pagePadding = usePageSidePadding();
  const { id, cycle, from, to } = useLocalSearchParams<{ id: string; cycle?: string; from?: string; to?: string }>();
  const range = dateRangeParam(from, to);
  // 0 = this cycle, 1 = last (the only values Insights pushes). Floor + clamp to the integer set
  // {0,1} so a stale or hand-edited deep-link (?cycle=2, ?cycle=-1, ?cycle=0.5) can't request an
  // older window or mislabel it — cycleNum is a discrete cycle index, so it must be whole (WHIT-309).
  const [cycleNum, setCycleNum] = useState(() => Math.min(1, Math.max(0, Math.floor(Number(cycle) || 0))));
  const { transactions, category, categoriesReady, isLoading, isError, refetch } = useCategoryTransactionsScreenData(id, cycleNum, range);
  const { pulling, onRefresh } = usePullToRefresh(refetch);
  const thisCategory = category(id);
  // Deleting the category from Edit pops back here; a deleted category has no page, so keep going back to the list.
  // shortcut: edit.tsx's delete only pops one screen (another PR owns it); once it returns to the list itself, drop this.
  const openedEdit = useRef(false);
  useFocusEffect(useCallback(() => {
    if (openedEdit.current && categoriesReady && !thisCategory) router.back();
  }, [categoriesReady, thisCategory, router]));
  const detail = categoryTransactions({ transactions, category }, id);
  // WHIT-366: an Income-bucket category reached from the Earned drill reads "Earned", not "Spent".
  const isIncome = thisCategory?.bucket === 'Income';
  const verb = isIncome ? 'Earned' : 'Spent';
  let periodLabel = cycleNum === 0 ? 'this cycle' : 'last cycle';
  if (range) periodLabel = formatDateRange(range.from, range.to);

  return (
    <View style={{ flex: 1 }}>
      <Header
        title={detail?.name ?? 'Category'}
        divider={edge.scrolled}
        // Only a real category can be edited, not the "?" uncategorised bucket.
        right={thisCategory && (
          <HeaderTextButton label="Edit" testID="category-edit" onPress={() => { openedEdit.current = true; router.push(`/category/edit?categoryId=${encodeURIComponent(id)}`); }} />
        )}
      />
      <ScrollView
        {...edge.scrollProps}
        contentContainerStyle={{ ...pagePadding, paddingBottom: insets.bottom + 30 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={pulling && !(isLoading && transactions.length === 0)} onRefresh={onRefresh} tintColor={C.accent} />}
      >
        {!range && <SegmentedControl value={cycleNum} onChange={setCycleNum} options={cycleOptions('category')} />}
        <DetailStates
          isLoading={isLoading}
          isError={isError}
          // WHIT-374: the detail needs the taxonomy to label rows/icons and pick the income-vs-spend
          // sign, so "have cache" means BOTH transactions AND categories are loaded. Without the
          // categoriesReady half, a cold taxonomy renders an income drill as "Spent $0" with grey
          // rows for a beat; gating here shows the spinner until the taxonomy is ready instead.
          hasCache={transactions.length > 0 && categoriesReady}
          idPrefix="category"
          errorText="Couldn't load your transactions."
          retryLabel="Retry loading this category"
          onRetry={refetch}
        >
          {detail ? (
            <>
              <View testID="category-total" style={styles.totalCard}>
                <Text style={styles.totalLabel} maxFontSizeMultiplier={LARGE_TEXT_MAX_SCALE}>{verb} {periodLabel}</Text>
                <Text style={styles.totalAmount} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={HERO_BIG_MAX_SCALE}>{fmtExact(detail.total)}</Text>
                {detail.pending > 0 && <Text style={styles.totalPending} maxFontSizeMultiplier={LARGE_TEXT_MAX_SCALE}>{fmtExact(detail.pending)} pending</Text>}
              </View>
              <Text style={styles.count}>{detail.count} {detail.count === 1 ? 'transaction' : 'transactions'}</Text>
              {detail.groups.map((g) => (
                <View key={g.label} style={{ marginTop: 14 }}>
                  <DayHeading label={g.label} dayTotal={g.dayTotal} />
                  {g.items.map((t) => <TransactionRow key={t.transaction_id} t={t} category={category} />)}
                </View>
              ))}
            </>
          ) : (
            // No transaction in this category this cycle (or a stale deep-link) — settled, not loading.
            <EmptyState title="No transactions" sub={`Nothing in this category for the selected ${range ? 'dates' : 'cycle'}.`} />
          )}
        </DetailStates>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  totalCard: { backgroundColor: C.card, borderWidth: 1, borderColor: C.hairline, borderRadius: 18, padding: 18, marginTop: 6 },
  totalLabel: { fontFamily: FONT.body, fontSize: 12.5, fontWeight: '600', color: C.textMid, letterSpacing: 0.2 },
  totalAmount: { fontFamily: FONT.display, fontSize: 30, fontWeight: '800', color: C.textBright, letterSpacing: -0.6, marginTop: 4 },
  totalPending: { fontFamily: FONT.body, fontSize: 13, color: C.textDim, marginTop: 6 },

  count: { fontFamily: FONT.body, fontSize: 13, color: C.textDim, marginTop: 16, marginHorizontal: 4 },
});
