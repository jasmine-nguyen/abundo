// ABU-139: the Transactions tab's Account and Date filter chips. Tapping a chip opens its options
// inline under the row; picking one closes it. The date chip offers ready-made ranges only.
import { useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { C, FONT, PRESSED, tint } from '../theme';
import { cycleRange } from '../payCycle';
import { dateToUtcDayMs, utcDayMsToISO, MS_PER_DAY } from '../dateutil';
import { useIsAuthed, usePayCycleQuery } from '../queries';
import type { PayCycle, TransactionFilters } from '../api';

type Option = { label: string; apply: (filters: TransactionFilters) => TransactionFilters; active: boolean };

type DateRange = { from: string | null; to: string | null };

// Counted back from the device's local today, the app's usual date convention.
function lastDays(days: number): DateRange {
  return { from: utcDayMsToISO(dateToUtcDayMs(new Date()) - (days - 1) * MS_PER_DAY), to: null };
}

// The pay-cycle ranges need the pay cycle; until it loads they're left out rather than guessed.
function datePresets(payCycle: PayCycle | undefined): { label: string; range: DateRange }[] {
  const cycles = payCycle
    ? [{ label: 'This pay cycle', range: cycleRange(payCycle, 0) }, { label: 'Last pay cycle', range: cycleRange(payCycle, -1) }]
    : [];
  return [
    ...cycles,
    { label: 'Last 30 days', range: lastDays(30) },
    { label: 'Last 90 days', range: lastDays(90) },
    { label: 'All time', range: { from: null, to: null } },
  ];
}

export function TransactionFilterChips({ filters, onChange, accounts }: {
  filters: TransactionFilters;
  onChange: (filters: TransactionFilters) => void;
  accounts: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState<'account' | 'date' | null>(null);
  const { data: payCycle } = usePayCycleQuery(useIsAuthed());

  const accountOptions: Option[] = [
    { label: 'All accounts', apply: (f) => ({ ...f, account: null }), active: !filters.account },
    ...accounts.map((account) => ({
      label: account.name,
      apply: (f: TransactionFilters) => ({ ...f, account: account.id }),
      active: filters.account === account.id,
    })),
  ];
  const dateOptions: Option[] = datePresets(payCycle).map(({ label, range }) => ({
    label,
    apply: (f) => ({ ...f, ...range }),
    active: filters.from === range.from && filters.to === range.to,
  }));

  const datesOn = !!(filters.from || filters.to);
  const accountLabel = accountOptions.find((option) => option.active)?.label ?? 'Account';
  const dateLabel = (datesOn && dateOptions.find((option) => option.active)?.label) || 'Dates';
  const options = open === 'date' ? dateOptions : accountOptions;

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <Chip label={accountLabel} on={!!filters.account} open={open === 'account'} onPress={() => setOpen(open === 'account' ? null : 'account')} />
        <Chip label={dateLabel} on={datesOn} open={open === 'date'} onPress={() => setOpen(open === 'date' ? null : 'date')} />
      </View>
      {open && (
        <View style={styles.list}>
          {options.map((option) => (
            <Pressable
              key={option.label}
              onPress={() => { onChange(option.apply(filters)); setOpen(null); }}
              accessibilityRole="button"
              accessibilityState={{ selected: option.active }}
              style={({ pressed }) => [styles.option, pressed && PRESSED]}
            >
              <Text style={[styles.optionText, option.active && styles.optionActive]}>{option.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

function Chip({ label, on, open, onPress }: { label: string; on: boolean; open: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && PRESSED]}
    >
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 10 },
  row: { flexDirection: 'row', gap: 8 },
  chip: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: C.hairline, backgroundColor: C.card },
  chipOn: { borderColor: tint(C.accentAlt, 0.4), backgroundColor: tint(C.accentAlt, 0.16) },
  chipText: { fontFamily: FONT.body, fontSize: 13.5, fontWeight: '600', color: C.textMid },
  chipTextOn: { color: C.accentSoft },
  list: { marginTop: 8, backgroundColor: C.card, borderWidth: 1, borderColor: C.hairline, borderRadius: 13, paddingVertical: 4 },
  option: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14 },
  optionText: { fontFamily: FONT.body, fontSize: 14, color: C.textBright },
  optionActive: { color: C.accentSoft, fontWeight: '700' },
});
