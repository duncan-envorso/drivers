import { MIN_QUERY_LENGTH, type LatLng, type Place } from '@drivers/shared';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useCopy } from '@/lib/copy';
import { SearchError, searchPlaces } from '@/lib/places';
import { Icon, type IconName } from './brand';
import { colors, fonts } from './ui';

export interface PlaceOption {
  key: string;
  title: string;
  icon: IconName;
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
  const c = useCopy();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Place[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<'offline' | 'down' | null>(null);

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
      searchPlaces(query, near, controller.signal)
        .then((places) => setResults(places))
        .catch((e) => {
          if (!controller.signal.aborted) {
            setResults([]);
            setError(e instanceof SearchError ? e.code : 'down');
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
  const list = typing ? (results ?? []) : recent;

  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.inputRow}>
        <Icon name="search" size={22} color={colors.stone} />
        <TextInput
          autoFocus
          value={query}
          onChangeText={setQuery}
          placeholder={c.searchPlaceholder}
          placeholderTextColor={colors.stone}
          returnKeyType="search"
          autoCorrect={false}
          style={styles.input}
          accessibilityLabel={label}
        />
        {loading && <ActivityIndicator color={colors.ink} />}
      </View>

      {!typing &&
        options.map((o) => (
          <Pressable key={o.key} accessibilityRole="button" onPress={o.onPress} style={styles.row}>
            <Icon name={o.icon} size={22} color={colors.atlantic} />
            <Text style={styles.option}>{o.title}</Text>
          </Pressable>
        ))}

      {!typing && recent.length > 0 && <Text style={styles.heading}>{c.recent}</Text>}

      {list.map((p) => (
        <Pressable
          key={p.id}
          accessibilityRole="button"
          accessibilityLabel={`${p.name}${p.detail ? `, ${p.detail}` : ''}`}
          onPress={() => onPick(p)}
          style={styles.row}
        >
          <Icon name={typing ? 'pin' : 'clock'} size={22} color={colors.stone} />
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{p.name}</Text>
            {!!p.detail && <Text style={styles.detail}>{p.detail}</Text>}
          </View>
        </Pressable>
      ))}

      {typing && !loading && results?.length === 0 && !error && <Text style={styles.hint}>{c.noResults}</Text>}
      {error && <Text style={[styles.hint, { color: colors.bad }]}>{error === 'offline' ? c.searchOffline : c.searchDown}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontFamily: fonts.bold, fontSize: 15, color: colors.ink, marginBottom: 8 },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 2,
    borderColor: colors.ink,
    borderRadius: 14,
    paddingHorizontal: 12,
    backgroundColor: colors.chalk,
  },
  input: { flex: 1, fontSize: 18, fontFamily: fonts.bold, color: colors.ink, paddingVertical: 14 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.dune,
  },
  option: { fontFamily: fonts.bold, fontSize: 17, color: colors.atlantic },
  name: { fontFamily: fonts.bold, fontSize: 17, color: colors.ink },
  detail: { fontFamily: fonts.body, fontSize: 14, color: colors.stone },
  heading: { fontFamily: fonts.heading, fontSize: 14, color: colors.stone, marginTop: 14, letterSpacing: 0.5 },
  hint: { fontFamily: fonts.body, fontSize: 15, color: colors.stone, marginTop: 12 },
});
