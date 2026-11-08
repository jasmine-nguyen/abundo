import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, FONT } from '../theme';
import { HeaderIconButton } from './ui';
import { TITLE_MAX_SCALE } from '../hooks/useLargeText';
import { useHeaderSidePadding } from '../hooks/useHeaderSidePadding';
import { HEADER_TOP_GAP } from '../motion/ScrollChromeHeader';

export function Header({
  title, right, divider, back = true,
}: {
  title: string;
  back?: boolean;
  right?: React.ReactNode;
  divider?: boolean;
}) {
  const router = useRouter();
  const sidePadding = useHeaderSidePadding();
  const insets = useSafeAreaInsets();
  return (
    <View testID="header-wrap" style={[styles.wrap, { paddingTop: insets.top + HEADER_TOP_GAP }, sidePadding, divider && styles.divider]}>
      <View style={styles.row}>
        <View style={styles.side}>
          {back && <HeaderIconButton icon="back" accessibilityLabel="Back" onPress={() => router.back()} />}
        </View>
        <Text style={styles.title} numberOfLines={1} maxFontSizeMultiplier={TITLE_MAX_SCALE}>{title}</Text>
        <View style={[styles.side, { alignItems: 'flex-end' }]}>{right}</View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // The edge is always drawn (transparent at the top), so showing it never shifts the page.
  wrap: { paddingHorizontal: 20, paddingBottom: 12, zIndex: 20, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'transparent' },
  divider: { borderBottomColor: C.hairline },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 40 },
  side: { minWidth: 40, height: 40, justifyContent: 'center' },
  title: { fontFamily: FONT.display, fontWeight: '700', fontSize: 19, color: C.textBright, letterSpacing: -0.2, flex: 1, textAlign: 'center' },
});
