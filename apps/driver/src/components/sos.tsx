import { useState } from 'react';
import { Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useCopy } from '@/lib/copy';
import { Body, Button, Display, colors, fonts } from './ui';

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
        style={styles.sos}
      >
        <Text style={styles.sosText}>{c.sos}</Text>
      </Pressable>
      <Modal transparent visible={open} animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <Display size={26}>{c.getHelp}</Display>
            <Body color={colors.ink2}>{c.getHelpBody}</Body>
            <Button title={c.callPolice} icon="phone" variant="danger" onPress={() => Linking.openURL('tel:10111').catch(() => {})} />
            <Button title={c.callEmergency} icon="phone" variant="dark" onPress={() => Linking.openURL('tel:112').catch(() => {})} />
            <Button title={c.imOk} variant="quiet" onPress={() => setOpen(false)} />
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  sos: {
    backgroundColor: colors.bad,
    borderRadius: 12,
    height: 44,
    minWidth: 64,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sosText: { fontFamily: fonts.heading, fontSize: 15, color: colors.chalk },
  backdrop: { flex: 1, backgroundColor: 'rgba(18,18,18,0.6)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.chalk,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 22,
    paddingBottom: 32,
    gap: 10,
  },
});
