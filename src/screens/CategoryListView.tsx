import { View, Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, FONT, tint } from '../theme';
import { Icon, Glyph } from '../icons';
import { BUCKETS } from '../context';
import { BUCKET_COLOR } from '../categoryColors';
import { useBudgetsScreenData, useCategories } from '../queries';
import { Header } from '../components/Header';
import { useScrollEdge } from '../hooks/useScrollEdge';
import { usePageSidePadding } from '../hooks/useHeaderSidePadding';
import { HEADER_TOP_GAP } from '../motion/ScrollChromeHeader';

// ABU-112: `onClose` given = shown in the wide-screen pane beside Settings — no back arrow.
export function CategoryListView({ onClose }: { onClose?: () => void }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const edge = useScrollEdge();
  const pagePadding = usePageSidePadding();
  // WHIT-203: the category list + which are budgeted come from the cached query layer.
  const { budgets } = useBudgetsScreenData();
  const { categories, isLoading: categoriesLoading } = useCategories();
  const budgeted = budgets.map((b) => b.id);
  // Every bucket that has categories, INCLUDING Income (WHIT-158) — income
  // categories are creatable + assignable, so they must be visible + manageable here.
  const groups = BUCKETS
    .map((bk) => ({ label: bk, color: BUCKET_COLOR[bk], items: categories.filter((c) => c.bucket === bk) }))
    .filter((g) => g.items.length);

  return (
    <View style={{ flex: 1, paddingTop: insets.top + HEADER_TOP_GAP }}>
      <Header title="Categories" divider={edge.scrolled} back={!onClose} />
      <ScrollView {...edge.scrollProps} contentContainerStyle={{ ...pagePadding, paddingBottom: insets.bottom + 30 }} showsVerticalScrollIndicator={false}>
        {categories.length === 0 && (
          <Text style={styles.emptyText}>
            {categoriesLoading ? 'Loading categories…' : 'No categories yet.'}
          </Text>
        )}
        {groups.map((g) => (
          <View key={g.label} style={{ marginBottom: 8 }}>
            <View style={styles.bucketHead}>
              <View style={[styles.bucketDot, { backgroundColor: g.color }]} />
              <Text style={styles.bucketLabel}>{g.label}</Text>
            </View>
            {g.items.map((c) => (
              <Pressable key={c.id} onPress={() => router.push(`/category/edit?categoryId=${c.id}`)} style={styles.row}>
                <View style={[styles.chip, { backgroundColor: tint(c.color, 0.15) }]}><Icon name={c.icon} size={20} color={c.color} /></View>
                <Text style={styles.name}>{c.name}</Text>
                {/* WHIT-202: a Savings category can't be budgeted, so never badge one as
                    "budgeted" — even if a phantom target lingers from a pre-guard write. */}
                {budgeted.includes(c.id) && c.bucket !== 'Savings' && <Text style={styles.budgeted}>budgeted</Text>}
                <Glyph name="chevron" size={18} color={C.textFaint} />
              </Pressable>
            ))}
          </View>
        ))}

        <Pressable onPress={() => router.push('/category/edit')} style={styles.newBtn}>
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
  row: { flexDirection: 'row', alignItems: 'center', gap: 13, backgroundColor: C.card, borderWidth: 1, borderColor: C.hairline, borderRadius: 14, paddingVertical: 13, paddingHorizontal: 14, marginBottom: 8 },
  chip: { width: 38, height: 38, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  name: { flex: 1, fontFamily: FONT.body, fontSize: 15, fontWeight: '600', color: C.textBright },
  budgeted: { fontFamily: FONT.body, fontSize: 11, fontWeight: '600', color: C.accentSoft, backgroundColor: tint(C.accentAlt, 0.14), paddingVertical: 3, paddingHorizontal: 8, borderRadius: 7 },
  newBtn: { marginTop: 8, paddingVertical: 16, borderWidth: 1, borderStyle: 'dashed', borderColor: tint(C.accentAlt, 0.4), backgroundColor: tint(C.accentAlt, 0.07), borderRadius: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  newText: { fontFamily: FONT.body, fontSize: 15, fontWeight: '600', color: C.accentSoft },
});
