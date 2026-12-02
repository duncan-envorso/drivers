import { MIN_QUERY_LENGTH, type LatLng, type Place, type PlaceSuggestion } from '@drivers/shared';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { newSearchSession, resolvePlace, searchPlaces } from '@/lib/places';
import { useTheme } from './ui';

export interface PlaceOption {
  key: string;
  title: string;
  onPress: () => void;
}

/**
 * Search as you type, with shortcuts above the results (use my location,
 * choose on the map) and the rider's recent places before they type.
 */
export function PlaceSearch({
  label,
  near,
  recent,
  options,
  onPick,
}: {
  label: string;
  near: LatLng | null;
  recent: Place[];
  options: PlaceOption[];
  onPick: (place: Place) => void;
}) {
  const t = useTheme();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceSuggestion[] | null>(null);
  const [session] = useState(newSearchSession);
  const [picking, setPicking] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Waits for a pause in typing, and drops answers to older searches.
  useEffect(() => {
    setError(null);
    if (query.trim().length < MIN_QUERY_LENGTH) {
      setResults(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => {
      searchPlaces(query, near, session, controller.signal)
        .then((places) => setResults(places))
        .catch((e) => {
          if (!controller.signal.aborted) {
            setResults([]);
            setError(e instanceof Error ? e.message : 'Search failed.');
          }
        })
        .finally(() => !controller.signal.aborted && setLoading(false));
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // near only changes the ranking; searching again when the rider moves isn't needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const typing = query.trim().length >= MIN_QUERY_LENGTH;
  const list: PlaceSuggestion[] = typing ? (results ?? []) : recent;

  async function pick(s: PlaceSuggestion) {
    setPicking(s.id);
    setError(null);
    try {
      onPick(await resolvePlace(s, session));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t find that place.');
    } finally {
      setPicking(null);
    }
  }

  return (
    <View>
      <Text style={[styles.label, { color: t.muted }]}>{label}</Text>
      <View style={[styles.inputRow, { borderColor: t.border, backgroundColor: t.surface }]}>
        <TextInput
          autoFocus
          value={query}
          onChangeText={setQuery}
          placeholder="Search for a street, shop or place"
          placeholderTextColor={t.muted}
          returnKeyType="search"
          autoCorrect={false}
          style={[styles.input, { color: t.text }]}
          accessibilityLabel={label}
        />
        {loading && <ActivityIndicator color={t.muted} />}
      </View>

      {!typing &&
        options.map((o) => (
          <Pressable
            key={o.key}
            accessibilityRole="button"
            onPress={o.onPress}
            style={[styles.row, { borderBottomColor: t.border }]}
          >
            <Text style={[styles.option, { color: t.accent }]}>{o.title}</Text>
          </Pressable>
        ))}

      {!typing && recent.length > 0 && <Text style={[styles.heading, { color: t.muted }]}>Recent</Text>}

      {list.map((p) => (
        <Pressable
          key={p.id}
          accessibilityRole="button"
          accessibilityLabel={`${p.name}${p.detail ? `, ${p.detail}` : ''}`}
          disabled={!!picking}
          onPress={() => pick(p)}
          style={[styles.row, { borderBottomColor: t.border }]}
        >
          <Text style={[styles.name, { color: t.text }]}>
            {p.name}
            {picking === p.id ? ' …' : ''}
          </Text>
          {!!p.detail && <Text style={{ color: t.muted }}>{p.detail}</Text>}
        </Pressable>
      ))}

      {typing && results?.some((p) => p.googlePlaceId) && (
        <Text style={[styles.hint, { color: t.muted }]}>Some results from Google Maps</Text>
      )}
      {typing && !loading && results?.length === 0 && !error && (
        <Text style={[styles.hint, { color: t.muted }]}>
          Nothing found. Try a nearby street or shop, or choose the place on the map.
        </Text>
      )}
      {error && <Text style={[styles.hint, { color: t.bad }]}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 14, marginBottom: 6 },
  inputRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 10, paddingHorizontal: 12 },
  input: { flex: 1, fontSize: 16, paddingVertical: 12 },
  row: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  option: { fontSize: 16, fontWeight: '600' },
  name: { fontSize: 16, fontWeight: '600' },
  heading: { fontSize: 13, fontWeight: '600', marginTop: 12, textTransform: 'uppercase' },
  hint: { marginTop: 10 },
});
