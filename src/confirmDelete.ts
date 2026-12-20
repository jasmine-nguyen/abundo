import { Alert } from 'react-native';

/** The shared "are you sure?" pop-up for a step that can't be undone: Cancel / Delete (red). */
export function confirmDelete(title: string, body: string, onConfirm: () => void, confirmLabel = 'Delete') {
  Alert.alert(title, body, [
    { text: 'Cancel', style: 'cancel' },
    { text: confirmLabel, style: 'destructive', onPress: onConfirm },
  ]);
}
