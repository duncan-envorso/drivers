import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';

const light = {
  bg: '#f6f7f9',
  surface: '#ffffff',
  text: '#16181d',
  muted: '#5d6470',
  border: '#e2e5ea',
  accent: '#0f6e5c',
  accentText: '#ffffff',
  ok: '#0f6e5c',
  okBg: '#e5f4ee',
  warn: '#8a5a00',
  warnBg: '#fff4dc',
  bad: '#a3261f',
  badBg: '#fde8e8',
  info: '#284f9e',
  infoBg: '#e8effc',
};
const dark: typeof light = {
  bg: '#111317',
  surface: '#1a1d23',
  text: '#eceef2',
  muted: '#9aa1ad',
  border: '#2c3038',
  accent: '#2fb394',
  accentText: '#08110e',
  ok: '#6fd8bd',
  okBg: '#12302a',
  warn: '#f0c060',
  warnBg: '#3a2c0b',
  bad: '#f39a92',
  badBg: '#3b1714',
  info: '#9bb8f0',
  infoBg: '#17243d',
};
export type Theme = typeof light;
export const useTheme = (): Theme => (useColorScheme() === 'dark' ? dark : light);

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  const t = useTheme();
  const colors =
    tone === 'neutral'
      ? { bg: t.border, fg: t.text }
      : { bg: t[`${tone}Bg` as const], fg: t[tone] };
  return (
    <View style={[styles.badge, { backgroundColor: colors.bg }]}>
      <Text style={[styles.badgeText, { color: colors.fg }]}>{children}</Text>
    </View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const t = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: t.surface, borderColor: t.border }, style]}>{children}</View>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return <Text style={[styles.title, { color: useTheme().text }]}>{children}</Text>;
}

export function Body({ children, muted, style }: { children: ReactNode; muted?: boolean; style?: object }) {
  const t = useTheme();
  return <Text style={[styles.body, { color: muted ? t.muted : t.text }, style]}>{children}</Text>;
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  loading,
  disabled,
}: {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary';
  loading?: boolean;
  disabled?: boolean;
}) {
  const t = useTheme();
  const primary = variant === 'primary';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || loading }}
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: primary ? t.accent : t.surface,
          borderColor: primary ? t.accent : t.border,
          opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
        },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={primary ? t.accentText : t.text} />
      ) : (
        <Text style={[styles.buttonText, { color: primary ? t.accentText : t.text }]}>{title}</Text>
      )}
    </Pressable>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const t = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: t.muted }]}>{label}</Text>
      <TextInput
        placeholderTextColor={t.muted}
        {...props}
        style={[styles.input, { color: t.text, borderColor: t.border, backgroundColor: t.surface }]}
      />
    </View>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  const t = useTheme();
  if (!children) return null;
  return (
    <View style={[styles.error, { backgroundColor: t.badBg }]} accessibilityRole="alert">
      <Text style={{ color: t.bad }}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, alignSelf: 'flex-start' },
  badgeText: { fontSize: 13, fontWeight: '600' },
  card: { borderWidth: 1, borderRadius: 12, padding: 16, marginBottom: 12 },
  title: { fontSize: 22, fontWeight: '700', marginBottom: 6 },
  body: { fontSize: 16, lineHeight: 22 },
  button: {
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    marginTop: 8,
  },
  buttonText: { fontSize: 16, fontWeight: '600' },
  field: { marginBottom: 12 },
  label: { fontSize: 14, marginBottom: 4 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, minHeight: 48, fontSize: 16 },
  error: { padding: 12, borderRadius: 10, marginVertical: 8 },
});
