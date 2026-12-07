import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { DeleteAccountButton } from '@/components/delete-account';
import { Body, Button, Card, ErrorText, Field, Screen, TopBar, colors } from '@/components/ui';
import { useCopy } from '@/lib/copy';
import { useDriver } from '@/lib/driver';
import { supabase } from '@/lib/supabase';

export default function Profile() {
  const c = useCopy();
  const { data } = useDriver();
  const [form, setForm] = useState({
    fullName: '',
    registration: '',
    make: '',
    model: '',
    colour: '',
    seats: '4',
    acceptsCard: false,
  });
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!data || loaded) return;
    setForm({
      fullName: data.fullName ?? '',
      registration: data.vehicle?.registration ?? '',
      make: data.vehicle?.make ?? '',
      model: data.vehicle?.model ?? '',
      colour: data.vehicle?.colour ?? '',
      seats: String(data.vehicle?.seats ?? 4),
      acceptsCard: data.driver.accepts_card,
    });
    setLoaded(true);
  }, [data, loaded]);

  const set = (key: keyof typeof form) => (value: string | boolean) => setForm((f) => ({ ...f, [key]: value }));

  async function save() {
    if (!data) return;
    setError(null);
    const seats = Number.parseInt(form.seats, 10);
    if (!form.fullName.trim()) return setError(c.needName);
    if (!form.registration.trim() || !form.make.trim() || !form.model.trim()) {
      return setError(c.needCar);
    }
    if (!Number.isInteger(seats) || seats < 1 || seats > 16) return setError(c.seatsRange);

    setSaving(true);
    try {
      const id = data.driver.user_id;
      const vehicle = {
        registration: form.registration.trim().toUpperCase(),
        make: form.make.trim(),
        model: form.model.trim(),
        colour: form.colour.trim() || null,
        seats,
      };
      const results = await Promise.all([
        supabase.from('profiles').update({ full_name: form.fullName.trim() }).eq('id', id),
        supabase.from('drivers').update({ accepts_card: form.acceptsCard }).eq('user_id', id),
        data.vehicle
          ? supabase.from('vehicles').update(vehicle).eq('id', data.vehicle.id)
          : supabase.from('vehicles').insert({ ...vehicle, driver_id: id }),
      ]);
      const failed = results.find((r) => r.error);
      if (failed?.error) throw failed.error;
      router.back();
    } catch (e) {
      setError(c.couldNotSave);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen bg={colors.chalk}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <TopBar title={c.yourDetails} onBack={() => router.back()} backLabel={c.back} />
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <Field label={c.fullName} value={form.fullName} onChangeText={set('fullName')} autoComplete="name" />
          <Field
            label={c.registration}
            value={form.registration}
            onChangeText={set('registration')}
            autoCapitalize="characters"
            placeholder="CA 123-456"
          />
          <Field label={c.make} value={form.make} onChangeText={set('make')} placeholder="Toyota" />
          <Field label={c.model} value={form.model} onChangeText={set('model')} placeholder="Etios" />
          <Field label={c.colour} value={form.colour} onChangeText={set('colour')} placeholder="Silver" />
          <Field label={c.seats} value={form.seats} onChangeText={set('seats')} keyboardType="number-pad" />
          <Card tint={colors.sand}>
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Body bold>{c.takeCard}</Body>
                <Body muted size={14}>
                  {c.takeCardBody}
                </Body>
              </View>
              <Switch
                value={form.acceptsCard}
                onValueChange={set('acceptsCard')}
                trackColor={{ true: colors.ink, false: colors.dune }}
                thumbColor={form.acceptsCard ? colors.yellow : colors.chalk}
                accessibilityLabel={c.takeCard}
              />
            </View>
          </Card>
          <ErrorText>{error}</ErrorText>
          <View style={{ marginTop: 24 }}>
            <DeleteAccountButton />
          </View>
        </ScrollView>
        <View style={styles.footer}>
          <Button title={c.save} onPress={save} loading={saving} disabled={!loaded} />
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, paddingBottom: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  footer: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
});
