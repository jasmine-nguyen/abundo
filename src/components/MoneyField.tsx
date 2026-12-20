import { View, Text, TextInput, StyleSheet, StyleProp, TextStyle, ViewStyle } from 'react-native';
import { C, FONT } from '../theme';

// A form field's inline error line, under the field it's about. Renders nothing without a message.
export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <Text style={styles.error} accessibilityLiveRegion="polite">{message}</Text>;
}

export function MoneyField({
  label, labelStyle, hint, error, placeholder, value, onChangeText, prefix, suffix, style, boxStyle, testID,
}: {
  label: string; labelStyle?: StyleProp<TextStyle>; hint?: string; error?: string; placeholder: string; value: string;
  onChangeText: (t: string) => void; prefix?: string; suffix?: string; style?: StyleProp<ViewStyle>;
  boxStyle?: StyleProp<ViewStyle>; testID?: string;
}) {
  return (
    <View style={style}>
      <Text style={labelStyle}>{label}</Text>
      <View style={[styles.inputRow, error ? styles.inputRowError : null, boxStyle]}>
        {prefix ? <Text style={styles.affix}>{prefix}</Text> : null}
        <TextInput
          testID={testID}
          accessibilityLabel={label || placeholder}
          accessibilityHint={hint}
          style={styles.input}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={C.placeholder}
          keyboardType="decimal-pad"
          inputMode="decimal"
        />
        {suffix ? <Text style={styles.affix}>{suffix}</Text> : null}
      </View>
      <FieldError message={error} />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.card, borderWidth: 1, borderColor: C.hairline, borderRadius: 14, paddingHorizontal: 14, height: 50 },
  inputRowError: { borderColor: C.bad },
  error: { fontFamily: FONT.body, fontSize: 12, fontWeight: '600', color: C.bad, marginTop: 6 },
  affix: { fontFamily: FONT.body, fontSize: 16, fontWeight: '600', color: C.textDim },
  input: { flex: 1, fontFamily: FONT.body, fontSize: 16, color: C.text, height: '100%', textAlignVertical: 'center' },
  hint: { fontFamily: FONT.body, fontSize: 11.5, color: C.textFaint, marginTop: 5 },
});
