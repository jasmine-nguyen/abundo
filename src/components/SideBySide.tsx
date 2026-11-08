import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useWideLayout } from '../hooks/useWideLayout';

// ABU-126: wide, two equal columns; narrow (or only one side to show), the children unchanged.
export function SideBySide({ left, right }: { left: React.ReactNode; right: React.ReactNode }) {
  const wide = useWideLayout();
  if (!wide || !left || !right) return <>{left}{right}</>;
  return (
    <View style={styles.row}>
      <View style={styles.column}>{left}</View>
      <View style={styles.column}>{right}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 16 },
  column: { flex: 1, minWidth: 0 },
});
