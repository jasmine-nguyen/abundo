import { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import { usePreventRemove } from 'expo-router';
import { useIsAuthed } from '../queries';

/** Asks "Discard changes?" before a dirty form is left. Off while signed out, so a sign-out
 *  redirect always goes through. Returns `allowLeave`: call it right before leaving on purpose
 *  (after a save or delete). */
export function useDiscardChangesGuard(dirty: boolean): () => void {
  const authed = useIsAuthed();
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

/** Form values compare equal when they serialise the same. */
export function sameFormValues(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
