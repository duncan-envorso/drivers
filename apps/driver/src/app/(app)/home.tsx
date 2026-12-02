import { COMPLIANCE_MESSAGES, DOCUMENT_INFO, DRIVER_STATUS_TEXT, formatRand } from '@drivers/shared';
import { Link, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Badge, Body, Button, Card, ErrorText, Title, useTheme, type Tone } from '@/components/ui';
import { useDispatch } from '@/lib/dispatch';
import { setOnline, useDriver } from '@/lib/driver';
import { stateLabel } from '@/lib/labels';
import { supabase } from '@/lib/supabase';

const STATUS_TONE: Record<string, Tone> = {
  approved: 'ok',
  pending_review: 'info',
  incomplete: 'warn',
  expired: 'bad',
};
const STATUS_TEXT: Record<string, string> = {
  approved: 'Approved',
  pending_review: 'Being checked',
  incomplete: 'Documents needed',
  expired: 'Document expired',
};

export default function Home() {
  const t = useTheme();
  const { data, error, loading, reload, setData } = useDriver();
  const [toggling, setToggling] = useState(false);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const dispatch = useDispatch();
  const isOnline = data?.driver.is_online ?? false;
  const { setOnline: setDispatchOnline } = dispatch;

  // Location sharing and offers run while the driver is online.
  useEffect(() => setDispatchOnline(isOnline), [isOnline, setDispatchOnline]);

  if (!data) {
    return (
      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
      >
        {error ? (
          <>
            <ErrorText>{error}</ErrorText>
            <Button title="Try again" onPress={reload} />
          </>
        ) : null}
      </ScrollView>
    );
  }

  const { driver, documents, vehicle, fullName } = data;
  const canGoOnline = driver.compliance_status === 'approved';
  const done = documents.filter((d) => ['approved', 'expiring'].includes(d.state.kind)).length;

  async function toggle(next: boolean) {
    setToggling(true);
    setToggleError(null);
    try {
      const updated = await setOnline(next);
      setData((d) => (d ? { ...d, driver: updated } : d));
    } catch (e) {
      setToggleError(e instanceof Error ? e.message : 'Could not change your status.');
      reload();
    } finally {
      setToggling(false);
    }
  }

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
    >
      <Title>{fullName ? `Hi ${fullName.split(' ')[0]}` : 'Welcome'}</Title>

      <Card>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.onlineLabel, { color: t.text }]}>{driver.is_online ? 'Online' : 'Offline'}</Text>
            <Badge tone={STATUS_TONE[driver.compliance_status]}>{STATUS_TEXT[driver.compliance_status]}</Badge>
          </View>
          <Switch
            accessibilityLabel="Go online"
            value={driver.is_online}
            onValueChange={toggle}
            disabled={toggling || (!canGoOnline && !driver.is_online)}
            trackColor={{ true: t.accent }}
          />
        </View>
        <Body muted style={{ marginTop: 8 }}>
          {COMPLIANCE_MESSAGES[driver.compliance_status]}
        </Body>
        <ErrorText>{toggleError}</ErrorText>
        <ErrorText>{driver.is_online ? dispatch.locationError : null}</ErrorText>
        {driver.is_online && !dispatch.current?.trip && !dispatch.locationError && (
          <Body muted style={{ marginTop: 4 }}>
            Waiting for trip requests. Keep the app open; requests pop up here.
          </Body>
        )}
      </Card>

      {dispatch.current?.trip && (
        <Pressable accessibilityRole="button" onPress={() => router.push('/trip')}>
          <Card style={styles.docRow}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[styles.docTitle, { color: t.text }]}>
                {DRIVER_STATUS_TEXT[dispatch.current.trip.status]}
              </Text>
              <Body muted>
                {dispatch.current.trip.from_zone} → {dispatch.current.trip.to_zone} ·{' '}
                {formatRand(dispatch.current.trip.fare_cents)}
              </Body>
            </View>
            <Text style={{ color: t.muted, fontSize: 22 }}>›</Text>
          </Card>
        </Pressable>
      )}

      {(!fullName || !vehicle) && (
        <Card>
          <Body>Add your name and vehicle so we can match your documents.</Body>
          <Button title="Add your details" onPress={() => router.push('/profile')} />
        </Card>
      )}

      <View style={styles.sectionHeader}>
        <Text style={[styles.section, { color: t.text }]}>Documents</Text>
        <Text style={{ color: t.muted }}>
          {done} of {documents.length} approved
        </Text>
      </View>

      {documents.map(({ type, state }) => {
        const label = stateLabel(state);
        return (
          <Link key={type} href={{ pathname: '/document/[type]', params: { type } }} asChild>
            <Pressable accessibilityRole="button">
              <Card style={styles.docRow}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={[styles.docTitle, { color: t.text }]}>{DOCUMENT_INFO[type].label}</Text>
                  <Badge tone={label.tone}>{label.text}</Badge>
                  {state.kind === 'rejected' && <Body muted>{state.reason}</Body>}
                </View>
                <Text style={{ color: t.muted, fontSize: 22 }}>›</Text>
              </Card>
            </Pressable>
          </Link>
        );
      })}

      {vehicle && fullName && (
        <Button title="Edit your details" variant="secondary" onPress={() => router.push('/profile')} />
      )}
      <Button title="Sign out" variant="secondary" onPress={() => supabase.auth.signOut()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingBottom: 48 },
  row: { flexDirection: 'row', alignItems: 'center' },
  onlineLabel: { fontSize: 20, fontWeight: '700', marginBottom: 4 },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginTop: 8,
    marginBottom: 8,
  },
  section: { fontSize: 18, fontWeight: '700' },
  docRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  docTitle: { fontSize: 16, fontWeight: '600' },
});
