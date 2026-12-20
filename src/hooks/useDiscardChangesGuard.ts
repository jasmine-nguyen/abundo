import { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import { usePreventRemove } from 'expo-router';
import { useIsAuthed } from '../queries';

/** Asks "Discard changes?" before a form is left with values that differ from `seed`. Off while
 *  signed out (so a sign-out redirect always goes through) or when `enabled` is false. Returns
 *  `allowLeave`: call it right before leaving on purpose (after a save or delete). */
export function useDiscardChangesGuard(current: unknown, seed: unknown, enabled = true): () => void {
  const authed = useIsAuthed();
  const dirty = enabled && JSON.stringify(current) !== JSON.stringify(seed);
  const [leaving, setLeaving] = useState(false);
  const disable = usePreventRemove(dirty && authed && !leaving, ({ repeat }) => {
    Alert.alert('Discard changes?', "Your edits haven't been saved.", [
      { text: 'Keep editing', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          setLeaving(true);
          repeat();
        },
      },
    ]);
  });
  return useCallback(() => {
    setLeaving(true);
    disable();
  }, [disable]);
}

