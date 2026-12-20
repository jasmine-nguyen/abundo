import { View, Text, Pressable, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, FONT, tint } from '../theme';
import { Glyph } from '../icons';
import { BUCKETS } from '../context';
import { BUCKET_COLOR } from '../categoryColors';
import { useBudgetsScreenData, useCategories } from '../queries';
import { Header } from '../components/Header';
import { CategoryTree } from '../components/CategoryTree';
import { ListStates } from '../components/ListStates';
import { useScrollEdge } from '../hooks/useScrollEdge';
import { usePullToRefresh } from '../hooks/usePullToRefresh';
import { usePageSidePadding } from '../hooks/useHeaderSidePadding';

// ABU-112: `onClose` given = shown in the wide-screen pane beside Settings — no back arrow.
export function CategoryListView({ onClose }: { onClose?: () => void }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const edge = useScrollEdge();
  const pagePadding = usePageSidePadding();
  // WHIT-203: the category list + which are budgeted come from the cached query layer.
  const { budgets, refetch: refetchAll } = useBudgetsScreenData();
  const { categories, isLoading, isError, refetch } = useCategories();
  const { pulling, onRefresh } = usePullToRefresh(refetchAll);
  const budgeted = budgets.map((b) => b.id);
  // Every bucket that has categories, INCLUDING Income (WHIT-158) — income
  // categories are creatable + assignable, so they must be visible + manageable here.
  const groups = BUCKETS
    .map((bk) => ({ label: bk, color: BUCKET_COLOR[bk], items: categories.filter((c) => c.bucket === bk) }))
    .filter((g) => g.items.length);
  const empty = categories.length === 0;

  return (
    <View style={{ flex: 1 }}>
      <Header title="Categories" divider={edge.scrolled} back={!onClose} />
      <ScrollView {...edge.scrollProps} contentContainerStyle={{ ...pagePadding, paddingBottom: insets.bottom + 30 }} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onRefresh} tintColor={C.accent} />}>
        <ListStates
          showSpinner={isLoading && empty}
          showError={isError && empty}
          idPrefix="categories"
          errorText="Couldn't load your categories."
          retryLabel="Retry loading categories"
          onRetry={refetch}
        />
        {empty && !isLoading && !isError && <Text style={styles.emptyText}>No categories yet.</Text>}
        {groups.map((g) => (
          <View key={g.label} style={{ marginBottom: 8 }}>
            <View style={styles.bucketHead}>
              <View style={[styles.bucketDot, { backgroundColor: g.color }]} />
              <Text style={styles.bucketLabel}>{g.label}</Text>
            </View>
            <CategoryTree
              categories={g.items}
              testID="category-list-row"
              onPick={(id) => router.push(`/category/${encodeURIComponent(id)}?cycle=0`)}
              // WHIT-202: a Savings category can't be budgeted, so never badge one as
              // "budgeted" — even if a phantom target lingers from a pre-guard write.
              trailing={(c) => budgeted.includes(c.id) && c.bucket !== 'Savings' && <Text style={styles.budgeted}>budgeted</Text>}
            />
          </View>
        ))}

        <Pressable onPress={() => router.push('/category/edit')} accessibilityRole="button" style={styles.newBtn}>
          <Glyph name="plus" size={18} color={C.accentSoft} />
          <Text style={styles.newText}>New category</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  emptyText: { fontFamily: FONT.body, fontSize: 14, color: C.textMid, textAlign: 'center', marginTop: 28 },
  bucketHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 4, marginTop: 14, marginBottom: 8 },
  bucketDot: { width: 8, height: 8, borderRadius: 4 },
  bucketLabel: { fontFamily: FONT.body, fontSize: 12.5, fontWeight: '700', color: C.textMid, letterSpacing: 0.3 },
  budgeted: { fontFamily: FONT.body, fontSize: 11, fontWeight: '600', color: C.accentSoft, backgroundColor: tint(C.accentAlt, 0.14), paddingVertical: 3, paddingHorizontal: 8, borderRadius: 7 },
  newBtn: { marginTop: 8, paddingVertical: 16, borderWidth: 1, borderStyle: 'dashed', borderColor: tint(C.accentAlt, 0.4), backgroundColor: tint(C.accentAlt, 0.07), borderRadius: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  newText: { fontFamily: FONT.body, fontSize: 15, fontWeight: '600', color: C.accentSoft },
});
