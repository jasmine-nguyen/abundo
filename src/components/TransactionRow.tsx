import { memo } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { C, FONT, tint, PRESSED } from '../theme';
import { Icon, Glyph } from '../icons';
import { useAppContext, transactionView } from '../context';
import { pendingLabel } from '../dateutil';
import { useLargeText, LARGE_TEXT_MAX_SCALE } from '../hooks/useLargeText';
import type { Transaction, Category } from '../types';

// WHIT-203: the category taxonomy comes in as a prop (from the screen's query composite),
// so the row doesn't read the store for it. openPicker stays on the store (client-state).
// WHIT-843: the row body opens the category picker when unfiled and the detail page otherwise;
// the trailing chevron (its own Pressable) also opens the detail page, as a hint of where taps go.
// A long-press on the body opens the picker for any row.
// WHIT-291: in the Transactions selection mode (`selectable`), the row is a checkbox instead —
// the whole row toggles selection, and the single-tap categorise + detail chevron are suppressed.
// ABU-58: memoised, so a screen redraw (a search keystroke, a Select-mode tick) skips rows whose
// props didn't change. Callers pass a stable onToggleSelect; it receives the row's transaction id.
export const TransactionRow = memo(TransactionRowView);

// ABU-110: `onOpen` replaces opening the detail page (the wide-screen pane); `selected` without
// `selectable` marks the row whose detail that pane shows.
function TransactionRowView({ t, category, selectable = false, selected = false, onToggleSelect, onOpen }: {
  t: Transaction;
  category: (id: string | null) => Category | undefined;
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (transactionId: string) => void;
  onOpen?: (transaction: Transaction) => void;
}) {
  const s = useAppContext();
  const router = useRouter();
  const v = transactionView({ category }, t);
  // WHIT-845: from 1.5× text the amount stacks under the merchant + Pending instead of squeezing beside them.
  const large = useLargeText();
  const amount = (
    <Text style={[styles.amount, large && styles.amountStacked, { color: v.amountColor }]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={LARGE_TEXT_MAX_SCALE}>{v.amountLabel}</Text>
  );
  const openDetail = () => {
    if (onOpen) return onOpen(t);
    router.push(`/transaction/${t.transaction_id}`);
  };
  const onPress = () => {
    if (selectable) return onToggleSelect?.(t.transaction_id);
    if (v.tappable) return s.openPicker(t.transaction_id);
    openDetail();
  };
  return (
    <View style={[styles.row, selected && styles.rowSelected]}>
      {selectable && (
        <Pressable
          onPress={() => onToggleSelect?.(t.transaction_id)}
          hitSlop={6}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: selected }}
          accessibilityLabel={`Select ${v.merchant}`}
          style={styles.check}
        >
          <View style={[styles.checkBox, selected && styles.checkBoxOn]}>
            {selected && <Glyph name="check" size={13} color={C.accentInk} />}
          </View>
        </Pressable>
      )}
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        // ABU-139: long-press re-files any row straight from the list, filed or not.
        onLongPress={selectable ? undefined : () => s.openPicker(t.transaction_id)}
        // In selection mode the labelled checkbox is the SOLE accessibility target for the row —
        // hide this body (merchant/amount) from assistive tech so a screen reader doesn't stop on
        // an unlabelled second tap target. The whole-row tap still works for sighted users.
        accessibilityElementsHidden={selectable}
        importantForAccessibility={selectable ? 'no-hide-descendants' : 'auto'}
        style={({ pressed }) => [styles.body, large && styles.bodyStacked, pressed && PRESSED]}
      >
        <View style={[styles.chip, { backgroundColor: v.chipBg }]}>
          <Icon name={v.icon} size={22} color={v.iconColor} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.merchant} numberOfLines={large ? 2 : 1} maxFontSizeMultiplier={LARGE_TEXT_MAX_SCALE}>{v.merchant}</Text>
          <View style={[styles.metaRow, large && styles.metaRowWrap]}>
            <Text style={[styles.category, { color: v.categoryColor, fontWeight: v.categoryWeight }]} numberOfLines={1} maxFontSizeMultiplier={LARGE_TEXT_MAX_SCALE}>{v.categoryLabel}</Text>
            {v.isPending && (
              <View style={styles.pending}>
                <Glyph name="clock" size={12} color={C.textDim} />
                <Text style={styles.pendingText} numberOfLines={1} maxFontSizeMultiplier={LARGE_TEXT_MAX_SCALE}>{pendingLabel(t.date)}</Text>
              </View>
            )}
          </View>
          {large && amount}
        </View>
        {!large && amount}
      </Pressable>
      {!selectable && (
        <Pressable
          onPress={openDetail}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="View transaction details"
          style={styles.chevron}
        >
          <Glyph name="chevron" size={18} color={C.textFaint} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: C.hairline },
  // WHIT-291: a faint accent wash marks a selected row in selection mode.
  rowSelected: { backgroundColor: tint(C.accentAlt, 0.1) },
  body: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 13, paddingVertical: 13, paddingLeft: 6 },
  bodyStacked: { alignItems: 'flex-start' },
  check: { paddingHorizontal: 11, paddingVertical: 13, alignItems: 'center', justifyContent: 'center' },
  checkBox: { width: 22, height: 22, borderRadius: 7, borderWidth: 2, borderColor: C.hairlineStrong, alignItems: 'center', justifyContent: 'center' },
  checkBoxOn: { backgroundColor: C.accent, borderColor: C.accent },
  chevron: { paddingVertical: 13, paddingLeft: 8, paddingRight: 6, alignItems: 'center', justifyContent: 'center' },
  chip: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  merchant: { fontFamily: FONT.body, fontSize: 15, fontWeight: '600', color: C.textBright },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 },
  metaRowWrap: { flexWrap: 'wrap' },
  category: { fontFamily: FONT.body, fontSize: 12.5, flexShrink: 1 },
  pending: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: C.neutralWash, paddingVertical: 2, paddingLeft: 5, paddingRight: 7, borderRadius: 6 },
  pendingText: { fontFamily: FONT.body, fontSize: 11, color: C.textDim, flexShrink: 1 },
  amount: { fontFamily: FONT.display, fontSize: 16, fontWeight: '700', letterSpacing: -0.3 },
  amountStacked: { marginTop: 6 },
});
