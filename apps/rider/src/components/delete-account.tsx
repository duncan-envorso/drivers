import { useState } from 'react';
import { Alert } from 'react-native';
import { Button, ErrorText } from '@/components/ui';
import { ApiError, deleteAccount } from '@/lib/api';
import { useCopy } from '@/lib/copy';
import { supabase } from '@/lib/supabase';

/**
 * "Delete my account", after a confirm. Apple requires it in any app where
 * people make an account (App Store guideline 5.1.1(v)).
 */
export function DeleteAccountButton() {
  const c = useCopy();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error('signed out');
      await deleteAccount(data.session.access_token);
      // The account is gone on the server; forget it on this phone too.
      await supabase.auth.signOut({ scope: 'local' });
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'account_active_trip' ? c.deleteActiveTrip : c.couldNotDelete);
      setBusy(false);
    }
  }

  function confirm() {
    Alert.alert(c.deleteAsk, c.deleteBody, [
      { text: c.keepAccount, style: 'cancel' },
      { text: c.deleteAccount, style: 'destructive', onPress: remove },
    ]);
  }

  return (
    <>
      <ErrorText>{error}</ErrorText>
      <Button title={c.deleteAccount} variant="quiet" onPress={confirm} loading={busy} />
    </>
  );
}
