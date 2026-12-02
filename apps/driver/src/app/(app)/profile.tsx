import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Body, Button, Card, ErrorText, Field, useTheme } from '@/components/ui';
import { useDriver } from '@/lib/driver';
import { supabase } from '@/lib/supabase';

export default function Profile() {
  const t = useTheme();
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
    if (!form.fullName.trim()) return setError('Enter your full name.');
    if (!form.registration.trim() || !form.make.trim() || !form.model.trim()) {
      return setError('Enter your registration number, make and model.');
    }
    if (!Number.isInteger(seats) || seats < 1 || seats > 16) return setError('Seats must be between 1 and 16.');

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
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Card>
        <Field label="Full name, as on your ID" value={form.fullName} onChangeText={set('fullName')} autoComplete="name" />
      </Card>
      <Card>
        <Field
          label="Registration number"
          value={form.registration}
          onChangeText={set('registration')}
          autoCapitalize="characters"
          placeholder="CA 123-456"
        />
        <Field label="Make" value={form.make} onChangeText={set('make')} placeholder="Toyota" />
        <Field label="Model" value={form.model} onChangeText={set('model')} placeholder="Avanza" />
        <Field label="Colour" value={form.colour} onChangeText={set('colour')} placeholder="White" />
        <Field label="Passenger seats" value={form.seats} onChangeText={set('seats')} keyboardType="number-pad" />
      </Card>
      <Card>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>I take card payments</Text>
            <Body muted>Riders pay you directly. Turn this on if you have a card machine or QR code.</Body>
          </View>
          <Switch value={form.acceptsCard} onValueChange={set('acceptsCard')} trackColor={{ true: t.accent }} />
        </View>
      </Card>
      <ErrorText>{error}</ErrorText>
      <Button title="Save" onPress={save} loading={saving} disabled={!loaded} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingBottom: 48 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
