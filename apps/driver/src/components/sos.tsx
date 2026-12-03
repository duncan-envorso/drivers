import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text } from 'react-native';
import { useCopy } from '@/lib/copy';
import { Body, Button, Display, Sheet, colors, fonts, maxScale } from './ui';

/** The red SOS button in the top corner, and the sheet it opens. */
export function SosButton() {
  const c = useCopy();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${c.sos}, ${c.emergency}`}
        onPress={() => setOpen(true)}
        hitSlop={4}
        style={styles.sos}
      >
        <Text style={styles.sosText} maxFontSizeMultiplier={maxScale.button}>
          {c.sos}
        </Text>
      </Pressable>
      <Sheet open={open} onClose={() => setOpen(false)} closeLabel={c.imOk} dismissable={false}>
        <Display size={26}>{c.getHelp}</Display>
        <Body color={colors.ink2}>{c.getHelpBody}</Body>
        <Button title={c.callPolice} icon="phone" variant="danger" onPress={() => Linking.openURL('tel:10111').catch(() => {})} />
        <Button title={c.callEmergency} icon="phone" variant="dark" onPress={() => Linking.openURL('tel:112').catch(() => {})} />
        <Button title={c.imOk} variant="quiet" onPress={() => setOpen(false)} />
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  sos: {
    backgroundColor: colors.bad,
    borderRadius: 12,
    minHeight: 44,
    minWidth: 64,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sosText: { fontFamily: fonts.heading, fontSize: 15, color: colors.chalk },
});
