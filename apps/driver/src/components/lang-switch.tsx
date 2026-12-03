import { LANGS, LANG_NAMES } from '@drivers/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useLang } from '@/lib/lang';
import { colors, fonts, maxScale } from './ui';

/** EN | AF in a pill, for the top corner of screens before sign-in and the settings sheet. */
export function LangSwitch() {
  const { lang, setLang } = useLang();
  return (
    <View style={styles.pill} accessibilityRole="radiogroup">
      {LANGS.map((l) => {
        const on = l === lang;
        return (
          <Pressable
            key={l}
            accessibilityRole="radio"
            accessibilityLabel={LANG_NAMES[l]}
            accessibilityState={{ selected: on }}
            onPress={() => setLang(l)}
            style={[styles.opt, on && { backgroundColor: colors.ink }]}
          >
            <Text style={[styles.text, { color: on ? colors.chalk : colors.ink }]} maxFontSizeMultiplier={maxScale.button}>{l.toUpperCase()}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    borderWidth: 2,
    borderColor: colors.ink,
    borderRadius: 999,
    overflow: 'hidden',
    backgroundColor: colors.chalk,
  },
  opt: { minWidth: 52, height: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  text: { fontFamily: fonts.bold, fontSize: 15 },
});
