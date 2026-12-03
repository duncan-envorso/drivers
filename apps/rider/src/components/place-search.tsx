import {
  MIN_QUERY_LENGTH,
  canAskGoogle,
  leadingHouseNumber,
  type LatLng,
  type Place,
  type PlaceSuggestion,
} from '@drivers/shared';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useCopy } from '@/lib/copy';
import {
  SearchError,
  newSearchSession,
  resolvePlace,
  searchPlaces,
  type SavedKind,
  type SavedPlaces,
} from '@/lib/places';
import { Icon, type IconName } from './brand';
import { colors, fonts, maxScale } from './ui';

export interface PlaceOption {
  key: string;
  title: string;
  icon: IconName;
  onPress: () => void;
}

/**
 * Search as you type, with shortcuts above the results (use my location,
 * choose on the map), Home and Work, and the rider's recent places before
 * they type.
 *
 * Google costs money past its free allowance, so OpenStreetMap is searched
 * first and Google only when the rider taps "Can't find it? Search more", or
 * the server sees a street address OpenStreetMap lacks. Google calls wait for
 * a longer pause and 4 letters, and every search shares one session token
 * that the final pick closes, so Google charges one lookup per pick.
 */
export function PlaceSearch({
  label,
  end,
  near,
  recent,
  saved,
  options,
  onPick,
  onSave,
}: {
  label: string;
  /** Pickup search only suggests places inside our zones. */
  end: 'pickup' | 'dropoff';
  near: LatLng | null;
  recent: PlaceSuggestion[];
  saved: SavedPlaces;
  options: PlaceOption[];
  onPick: (place: Place) => void;
  onSave: (kind: SavedKind, place: Place) => void;
}) {
  const c = useCopy();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceSuggestion[] | null>(null);
  const [canMore, setCanMore] = useState(false);
  const [googleMode, setGoogleMode] = useState(false);
  const [savingAs, setSavingAs] = useState<SavedKind | null>(null);
  const [session, setSession] = useState(newSearchSession);
  const [picking, setPicking] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<SearchError['code'] | null>(null);

  // Waits for a pause in typing, and drops answers to older searches.
  useEffect(() => {
    setError(null);
    if (query.trim().length < MIN_QUERY_LENGTH) {
      setResults(null);
      setCanMore(false);
      setGoogleMode(false);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const askGoogle = googleMode && canAskGoogle(query);
    // Searches that may reach Google wait longer, so fewer are sent while typing.
    const delay = askGoogle || leadingHouseNumber(query) ? 500 : 350;
    setLoading(true);
    const timer = setTimeout(() => {
      Promise.all([
        searchPlaces(query, near, session, controller.signal, false, end),
        askGoogle ? searchPlaces(query, near, session, controller.signal, true, end) : null,
      ])
        .then(([osm, google]) => {
          const extra = (google?.places ?? []).filter((g) => !osm.places.some((p) => p.id === g.id));
          setResults([...extra, ...osm.places]);
          setCanMore(osm.canSearchMore && !osm.places.some((p) => p.googlePlaceId));
        })
        .catch((e) => {
          if (!controller.signal.aborted) {
            setResults([]);
            setError(e instanceof SearchError ? e.code : 'down');
          }
        })
        .finally(() => !controller.signal.aborted && setLoading(false));
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // near only changes the ranking; searching again when the rider moves isn't needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, googleMode]);

  const typing = query.trim().length >= MIN_QUERY_LENGTH;
  const list: PlaceSuggestion[] = typing ? (results ?? []) : recent;

  async function pick(s: PlaceSuggestion) {
    setPicking(s.id);
    setError(null);
    try {
      const place = await resolvePlace(s, s.googlePlaceId && results?.includes(s) ? session : null);
      // The pick ends Google's session; the next search starts a new one.
      if (s.googlePlaceId) setSession(newSearchSession());
      setGoogleMode(false);
      if (savingAs) {
        onSave(savingAs, place);
        setSavingAs(null);
      }
      onPick(place);
    } catch (e) {
      setError(e instanceof SearchError ? e.code : 'notFound');
    } finally {
      setPicking(null);
    }
  }

  return (
    <View>
      <Text maxFontSizeMultiplier={maxScale.label} style={styles.label}>{savingAs === 'home' ? c.searchHome : savingAs === 'work' ? c.searchWork : label}</Text>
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
        !savingAs &&
        (['home', 'work'] as const).map((kind) => {
          const place = saved[kind];
          const title = kind === 'home' ? c.savedHome : c.savedWork;
          return (
            <View key={kind} style={styles.row}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={place ? `${title}, ${place.name}` : kind === 'home' ? c.addHome : c.addWork}
                disabled={!!picking}
                onPress={() => (place ? pick(place) : setSavingAs(kind))}
                style={styles.savedMain}
              >
                <Icon name={kind === 'home' ? 'home' : 'pin'} size={22} color={colors.atlantic} />
                <View style={{ flex: 1 }}>
                  <Text maxFontSizeMultiplier={maxScale.heading} style={styles.option}>{place ? title : kind === 'home' ? c.addHome : c.addWork}</Text>
                  {place && <Text maxFontSizeMultiplier={maxScale.heading} style={styles.detail}>{place.name}</Text>}
                </View>
              </Pressable>
              {place && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${c.changeSaved} ${title}`}
                  onPress={() => setSavingAs(kind)}
                  hitSlop={8}
                >
                  <Text maxFontSizeMultiplier={maxScale.heading} style={styles.change}>{c.changeSaved}</Text>
                </Pressable>
              )}
            </View>
          );
        })}

      {!typing &&
        !savingAs &&
        options.map((o) => (
          <Pressable key={o.key} accessibilityRole="button" onPress={o.onPress} style={styles.row}>
            <Icon name={o.icon} size={22} color={colors.atlantic} />
            <Text maxFontSizeMultiplier={maxScale.heading} style={styles.option}>{o.title}</Text>
          </Pressable>
        ))}

      {!typing && recent.length > 0 && <Text maxFontSizeMultiplier={maxScale.heading} style={styles.heading}>{c.recent}</Text>}

      {list.map((p) => (
        <Pressable
          key={p.id}
          accessibilityRole="button"
          accessibilityLabel={`${p.name}${p.detail ? `, ${p.detail}` : ''}`}
          disabled={!!picking}
          onPress={() => pick(p)}
          style={styles.row}
        >
          <Icon name={typing ? 'pin' : 'clock'} size={22} color={colors.stone} />
          <View style={{ flex: 1 }}>
            <Text maxFontSizeMultiplier={maxScale.heading} style={styles.name}>
              {p.name}
              {picking === p.id ? ' …' : ''}
            </Text>
            {!!p.detail && <Text maxFontSizeMultiplier={maxScale.heading} style={styles.detail}>{p.detail}</Text>}
          </View>
        </Pressable>
      ))}

      {typing && canMore && !googleMode && !loading && (
        <Pressable accessibilityRole="button" onPress={() => setGoogleMode(true)} style={styles.row}>
          <Icon name="search" size={22} color={colors.atlantic} />
          <Text maxFontSizeMultiplier={maxScale.heading} style={styles.option}>{c.searchMore}</Text>
        </Pressable>
      )}
      {typing && results?.some((p) => p.googlePlaceId) && <Text maxFontSizeMultiplier={maxScale.heading} style={styles.hint}>{c.fromGoogle}</Text>}
      {typing && !loading && results?.length === 0 && !error && <Text maxFontSizeMultiplier={maxScale.heading} style={styles.hint}>{c.noResults}</Text>}
      {error && <Text maxFontSizeMultiplier={maxScale.heading} style={[styles.hint, { color: colors.bad }]}>{error === 'offline' ? c.searchOffline : error === 'notFound' ? c.placeNotFound : c.searchDown}</Text>}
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
  savedMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  change: { fontFamily: fonts.bold, fontSize: 15, color: colors.atlantic, paddingHorizontal: 4 },
  name: { fontFamily: fonts.bold, fontSize: 17, color: colors.ink },
  detail: { fontFamily: fonts.body, fontSize: 14, color: colors.stone },
  heading: { fontFamily: fonts.heading, fontSize: 14, color: colors.stone, marginTop: 14, letterSpacing: 0.5 },
  hint: { fontFamily: fonts.body, fontSize: 15, color: colors.stone, marginTop: 12 },
});
