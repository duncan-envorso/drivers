/**
 * The Hamba look: ink on yellow, sand and chalk, built to be read in full sun
 * on a cheap phone. This file is the same in the rider and driver apps.
 *
 * Archivo (800/900) is for headings, buttons and numbers; Atkinson
 * Hyperlegible (400/700) for everything people read. If the fonts fail to
 * load, React Native falls back to the system sans and the layout still holds.
 *
 * No fontWeight next to these families: on Android a weight on a custom font
 * makes React Native drop it for the system font.
 *
 * Small and cheap phones: everything here fits a 320 × 568 screen with the
 * phone's text size turned up. Body text follows the phone's font setting (up
 * to double); titles, big numbers and buttons grow less, and big numbers
 * shrink to fit their line rather than spill or clip. `useLayout` tells
 * screens when to stack side-by-side things and shrink big decorations.
 */
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets, type Edge } from 'react-native-safe-area-context';
import { Icon, type IconName } from './brand';

export const colors = {
  yellow: '#FFC72C',
  atlantic: '#0B3C5D',
  ink: '#121212',
  ink2: '#3D3A35',
  stone: '#5E5850',
  dune: '#D9CDB4',
  sand: '#F4EAD5',
  chalk: '#FFFFFF',
  highlight: '#FFF4D1',
  ok: '#13703A',
  okBg: '#E7F4EC',
  warn: '#9A3412',
  warnStrong: '#C2410C',
  warnBg: '#FDEBDD',
  bad: '#B42318',
  badBg: '#FDE8E7',
};

export const fonts = {
  display: 'Archivo_900Black',
  heading: 'Archivo_800ExtraBold',
  body: 'AtkinsonHyperlegible_400Regular',
  bold: 'AtkinsonHyperlegible_700Bold',
};

/** The files the root layout loads, keyed by the family names above. */
export const fontFiles = {
  [fonts.display]: require('../../assets/fonts/Archivo_900Black.ttf'),
  [fonts.heading]: require('../../assets/fonts/Archivo_800ExtraBold.ttf'),
  [fonts.body]: require('../../assets/fonts/AtkinsonHyperlegible_400Regular.ttf'),
  [fonts.bold]: require('../../assets/fonts/AtkinsonHyperlegible_700Bold.ttf'),
};

// Kept for screens that read colours by role.
const theme = {
  bg: colors.sand,
  surface: colors.chalk,
  text: colors.ink,
  muted: colors.stone,
  border: colors.dune,
  accent: colors.yellow,
  accentText: colors.ink,
  link: colors.atlantic,
  ok: colors.ok,
  okBg: colors.okBg,
  warn: colors.warn,
  warnBg: colors.warnBg,
  bad: colors.bad,
  badBg: colors.badBg,
  info: colors.atlantic,
  infoBg: '#E3ECF2',
};
export type Theme = typeof theme;
/** Hamba is light only: dark screens are hard to read in the sun. */
export const useTheme = (): Theme => theme;

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral' | 'highlight';

const TONES: Record<Tone, { bg: string; fg: string; icon: IconName }> = {
  ok: { bg: colors.okBg, fg: colors.ok, icon: 'check' },
  warn: { bg: colors.warnBg, fg: colors.warn, icon: 'alert' },
  bad: { bg: colors.badBg, fg: colors.bad, icon: 'cross' },
  info: { bg: '#E3ECF2', fg: colors.atlantic, icon: 'info' },
  neutral: { bg: colors.sand, fg: colors.ink, icon: 'info' },
  highlight: { bg: colors.highlight, fg: colors.ink, icon: 'alert' },
};

// ---------------------------------------------------------------------------
// Screen size and text size
// ---------------------------------------------------------------------------

/** How far each kind of text may grow with the phone's font setting. */
export const maxScale = {
  body: 2,
  label: 1.6,
  heading: 1.5,
  button: 1.4,
  display: 1.3,
  /** Fares, plates, codes and counts: already huge, and they shrink to fit. */
  number: 1.2,
  /** Text inside a fixed-size circle or square. */
  fixed: 1,
};

export interface Layout {
  width: number;
  height: number;
  fontScale: number;
  /** Under 360 dp wide: most entry-level Androids (320–359). */
  narrow: boolean;
  /** Under 680 dp tall: older 16:9 phones, or the keyboard is up. */
  short: boolean;
  /** The phone's text size is turned up (130 % or more). */
  bigText: boolean;
  /** Put side-by-side things (two buttons, a value and its badge) on top of each other. */
  stack: boolean;
  /** Space at the screen's left and right edges. */
  gutter: number;
  /** A title or number size, smaller on narrow screens so it fits. */
  fit: (size: number) => number;
  /** A decoration's size (a ring, a big round button), smaller on small screens. */
  shrink: (size: number) => number;
}

export function useLayout(): Layout {
  const { width, height, fontScale } = useWindowDimensions();
  const narrow = width < 360;
  const short = height < 680;
  const bigText = fontScale >= 1.3;
  const fitRatio = narrow ? Math.max(0.8, width / 390) : 1;
  const shrinkRatio = Math.min(1, width / 390, height / 760);
  return {
    width,
    height,
    fontScale,
    narrow,
    short,
    bigText,
    stack: narrow || bigText,
    gutter: narrow ? 16 : 20,
    fit: (size) => Math.round(size * fitRatio),
    shrink: (size) => Math.round(size * Math.max(0.7, shrinkRatio)),
  };
}

/** Two things side by side, or one above the other on a small screen or with big text. */
export function Pair({ children, style, gap = 10 }: { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  const { stack } = useLayout();
  return <View style={[{ flexDirection: stack ? 'column' : 'row', gap }, style]}>{children}</View>;
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export function Screen({
  children,
  bg = colors.sand,
  edges = ['top', 'bottom'],
  style,
}: {
  children: ReactNode;
  bg?: string;
  edges?: Edge[];
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <SafeAreaView edges={edges} style={[{ flex: 1, backgroundColor: bg }, style]}>
      {children}
    </SafeAreaView>
  );
}

/** A coloured band across the top that runs up under the status bar. */
export function Hero({ children, bg, style }: { children: ReactNode; bg: string; style?: StyleProp<ViewStyle> }) {
  const insets = useSafeAreaInsets();
  return <View style={[{ backgroundColor: bg, paddingTop: insets.top + 16 }, style]}>{children}</View>;
}

/** A back arrow and a title, in place of the native header. */
export function TopBar({
  title,
  onBack,
  backLabel = 'Back',
  right,
}: {
  title?: string;
  onBack?: () => void;
  backLabel?: string;
  right?: ReactNode;
}) {
  return (
    <View style={styles.topBar}>
      {onBack && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={backLabel}
          onPress={onBack}
          hitSlop={8}
          style={styles.back}
        >
          <Icon name="back" size={26} />
        </Pressable>
      )}
      {!!title && (
        <Text style={styles.topTitle} numberOfLines={2} maxFontSizeMultiplier={maxScale.heading}>
          {title}
        </Text>
      )}
      <View style={{ flex: 1 }} />
      {right}
    </View>
  );
}

export function Card({
  children,
  style,
  border = 'none',
  tint,
  onLayout,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onLayout?: (e: LayoutChangeEvent) => void;
  /** 'strong' is the 3 px ink outline used for the thing to look at first. */
  border?: 'none' | 'soft' | 'ink' | 'strong';
  tint?: string;
}) {
  const b =
    border === 'strong'
      ? { borderWidth: 3, borderColor: colors.ink }
      : border === 'ink'
        ? { borderWidth: 2, borderColor: colors.ink }
        : border === 'soft'
          ? { borderWidth: 2, borderColor: colors.dune }
          : null;
  const { narrow } = useLayout();
  return (
    <View
      onLayout={onLayout}
      style={[styles.card, narrow && styles.cardNarrow, { backgroundColor: tint ?? colors.chalk }, b, style]}
    >
      {children}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

type TextProps = { children: ReactNode; style?: StyleProp<TextStyle>; color?: string; center?: boolean };

/** Archivo Black: fares, screen titles, the things people read first. */
export function Display({ children, style, color, size: wanted = 34, center }: TextProps & { size?: number }) {
  const { fit, width, gutter, fontScale } = useLayout();
  // A long one-word place name ("Melkbosstrand") mustn't break mid-word: the
  // size comes down until the longest word fits across the screen.
  const longest = typeof children === 'string' ? Math.max(...children.split(/\s+/).map((w) => w.length)) : 0;
  const wordFits = longest ? (width - 2 * gutter - 8) / (longest * 0.68 * Math.min(fontScale, maxScale.display)) : Infinity;
  const size = Math.max(18, Math.min(fit(wanted), Math.floor(wordFits)));
  return (
    <Text
      accessibilityRole="header"
      maxFontSizeMultiplier={maxScale.display}
      style={[
        styles.display,
        { fontSize: size, lineHeight: Math.round(size * 1.08), color: color ?? colors.ink },
        center && styles.center,
        style,
      ]}
    >
      {children}
    </Text>
  );
}

/** Archivo ExtraBold: section headings. */
export function Heading({ children, style, color, size = 20, center }: TextProps & { size?: number }) {
  return (
    <Text
      accessibilityRole="header"
      maxFontSizeMultiplier={maxScale.heading}
      style={[
        styles.heading,
        { fontSize: size, lineHeight: Math.round(size * 1.2), color: color ?? colors.ink },
        center && styles.center,
        style,
      ]}
    >
      {children}
    </Text>
  );
}

/** Kept for the screens that call their title Title. */
export function Title({ children }: { children: ReactNode }) {
  return <Display size={30}>{children}</Display>;
}

export function Body({
  children,
  muted,
  bold,
  size = 16,
  style,
  color,
  center,
}: TextProps & { muted?: boolean; bold?: boolean; size?: number }) {
  return (
    <Text
      maxFontSizeMultiplier={maxScale.body}
      style={[
        {
          fontFamily: bold ? fonts.bold : fonts.body,
          fontSize: size,
          lineHeight: Math.round(size * 1.4),
          color: color ?? (muted ? colors.stone : colors.ink),
        },
        center && styles.center,
        style,
      ]}
    >
      {children}
    </Text>
  );
}

/** Small grey label above a value, e.g. "Pick up". Never under 13. */
export function Label({ children, style, color }: TextProps) {
  return (
    <Text maxFontSizeMultiplier={maxScale.label} style={[styles.label, { color: color ?? colors.stone }, style]}>
      {children}
    </Text>
  );
}

/** Numbers that must not be misread: fares, plates, codes. One line, shrunk to fit if need be. */
export function Big({ children, size: wanted = 56, color, style }: TextProps & { size?: number }) {
  const size = useLayout().fit(wanted);
  return (
    <Text
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.5}
      maxFontSizeMultiplier={maxScale.number}
      style={[
        styles.display,
        { fontSize: size, lineHeight: Math.round(size * 1.0), color: color ?? colors.ink, letterSpacing: -0.5 },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

export type ButtonVariant = 'primary' | 'dark' | 'outline' | 'danger' | 'quiet' | 'secondary';

export function Button({
  title,
  onPress,
  variant = 'primary',
  loading,
  disabled,
  icon,
  right,
  size = 'large',
  style,
  accessibilityLabel,
}: {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  loading?: boolean;
  disabled?: boolean;
  icon?: IconName;
  /** Shown at the right end, e.g. the fare on the request button. */
  right?: string;
  size?: 'large' | 'medium';
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  // 'secondary' is the old name for the outlined button.
  const v = variant === 'secondary' ? 'outline' : variant;
  const look = BUTTONS[v];
  const off = disabled || loading;
  // A fare next to "Request ride" doesn't fit across a small screen: it goes underneath.
  const { stack } = useLayout();
  const split = !!right && !stack;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? (right ? `${title}, ${right}` : title)}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        styles.button,
        size === 'medium' && styles.buttonMedium,
        look.box,
        split ? styles.buttonSplit : right ? styles.buttonStacked : null,
        { opacity: disabled && !loading ? 0.45 : 1 },
        pressed && v !== 'quiet' && styles.pressed,
        pressed && v === 'primary' && styles.primaryPressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={look.fg} />
      ) : (
        <>
          <View style={styles.buttonMain}>
            {icon && <Icon name={icon} size={22} color={look.fg} />}
            <Text
              maxFontSizeMultiplier={maxScale.button}
              style={[styles.buttonText, size === 'medium' && styles.buttonTextMedium, { color: look.fg }]}
            >
              {title}
            </Text>
          </View>
          {right && (
            <Text
              maxFontSizeMultiplier={maxScale.button}
              style={[split ? styles.buttonText : styles.buttonRightBelow, { color: look.fg }]}
            >
              {right}
            </Text>
          )}
        </>
      )}
    </Pressable>
  );
}

const BUTTONS: Record<Exclude<ButtonVariant, 'secondary'>, { box: ViewStyle; fg: string }> = {
  primary: {
    box: { backgroundColor: colors.yellow, borderBottomWidth: 4, borderColor: colors.ink },
    fg: colors.ink,
  },
  dark: { box: { backgroundColor: colors.ink }, fg: colors.chalk },
  outline: { box: { backgroundColor: 'transparent', borderWidth: 3, borderColor: colors.ink }, fg: colors.ink },
  danger: { box: { backgroundColor: colors.bad }, fg: colors.chalk },
  quiet: { box: { backgroundColor: 'transparent', minHeight: 48 }, fg: colors.atlantic },
};

/** A big tappable choice, e.g. Cash or Card. Selected: highlight fill and a heavy ink border. */
export function Choice({
  label,
  selected,
  onPress,
  icon,
  style,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[
        styles.choice,
        selected
          ? { backgroundColor: colors.highlight, borderWidth: 3, borderColor: colors.ink }
          : { backgroundColor: colors.chalk, borderWidth: 2, borderColor: colors.dune },
        style,
      ]}
    >
      {icon && <Icon name={icon} size={24} />}
      <Text style={styles.choiceText} maxFontSizeMultiplier={maxScale.heading}>
        {label}
      </Text>
      {selected && !icon && <Icon name="check" size={22} />}
    </Pressable>
  );
}

/** A tall square button with an icon over a word, e.g. Share trip. */
export function TileButton({
  label,
  icon,
  onPress,
  style,
}: {
  label: string;
  icon: IconName;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.tile, pressed && styles.pressed, style]}
    >
      <Icon name={icon} size={24} />
      <Text style={styles.tileText} maxFontSizeMultiplier={maxScale.button}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A row that opens something, with a chevron. */
export function RowButton({
  title,
  subtitle,
  onPress,
  left,
  right,
  style,
}: {
  title: string;
  subtitle?: string | null;
  onPress: () => void;
  left?: ReactNode;
  right?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed, style]}
    >
      {left}
      <View style={{ flex: 1 }}>
        <Body bold size={17}>
          {title}
        </Body>
        {!!subtitle && (
          <Body muted size={14}>
            {subtitle}
          </Body>
        )}
      </View>
      {right ?? <Icon name="chevron" size={22} color={colors.stone} />}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

/** A status always comes with an icon and a word, never colour alone. */
export function Badge({ tone, children, icon }: { tone: Tone; children: ReactNode; icon?: IconName | null }) {
  const c = TONES[tone];
  const name = icon === undefined ? (tone === 'neutral' ? null : c.icon) : icon;
  return (
    <View style={[styles.badge, { backgroundColor: c.bg }]}>
      {name && <Icon name={name} size={16} color={c.fg} strokeWidth={3} />}
      <Text style={[styles.badgeText, { color: c.fg }]} maxFontSizeMultiplier={maxScale.label}>
        {children}
      </Text>
    </View>
  );
}

/** A tinted box with an icon: tips, warnings, safety notes. */
export function Notice({
  tone = 'neutral',
  icon,
  children,
  style,
  border,
}: {
  tone?: Tone;
  icon?: IconName;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  border?: boolean;
}) {
  const c = TONES[tone];
  return (
    <View
      style={[
        styles.notice,
        { backgroundColor: c.bg },
        border && { borderWidth: 2, borderColor: colors.ink },
        style,
      ]}
      accessibilityRole={tone === 'bad' ? 'alert' : undefined}
    >
      <Icon name={icon ?? c.icon} size={22} color={tone === 'neutral' || tone === 'highlight' ? colors.atlantic : c.fg} />
      <View style={{ flex: 1 }}>
        {typeof children === 'string' ? <Body color={tone === 'bad' ? c.fg : colors.ink}>{children}</Body> : children}
      </View>
    </View>
  );
}

export function ErrorText({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  if (!children) return null;
  return (
    <Notice tone="bad" style={[{ marginVertical: 8 }, style]}>
      {children}
    </Notice>
  );
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export function Field({ label, style, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={[styles.field, style as StyleProp<ViewStyle>]}>
      <Text style={styles.fieldLabel} maxFontSizeMultiplier={maxScale.label}>
        {label}
      </Text>
      <TextInput
        placeholderTextColor={colors.stone}
        maxFontSizeMultiplier={maxScale.heading}
        {...props}
        style={styles.input}
        accessibilityLabel={label}
      />
    </View>
  );
}

/** − 2 + for a small count. */
export function Stepper({
  value,
  min,
  max,
  onChange,
  lessLabel,
  moreLabel,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
  lessLabel: string;
  moreLabel: string;
}) {
  const btn = (label: string, sign: '−' | '+', next: number, off: boolean) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={off}
      onPress={() => onChange(next)}
      style={[styles.step, { opacity: off ? 0.35 : 1 }]}
    >
      <Text style={styles.stepText} maxFontSizeMultiplier={maxScale.fixed}>
        {sign}
      </Text>
    </Pressable>
  );
  return (
    <View style={styles.stepper}>
      {btn(lessLabel, '−', Math.max(min, value - 1), value <= min)}
      <Text style={styles.count} accessibilityLiveRegion="polite" maxFontSizeMultiplier={maxScale.number}>
        {value}
      </Text>
      {btn(moreLabel, '+', Math.min(max, value + 1), value >= max)}
    </View>
  );
}

/** From and To joined by a line: a green dot for the pickup, an ink square for the drop-off. */
export function RouteSummary({
  fromLabel,
  from,
  fromSub,
  toLabel,
  to,
  toSub,
}: {
  fromLabel: string;
  from: string;
  fromSub?: string | null;
  toLabel: string;
  to: string;
  toSub?: string | null;
}) {
  return (
    <View style={styles.route}>
      <View style={styles.routeRail}>
        <View style={styles.routeDot} />
        <View style={styles.routeLine} />
        <View style={styles.routeSquare} />
      </View>
      <View style={{ flex: 1, gap: 14 }}>
        <View>
          <Label>{fromLabel}</Label>
          <Body bold size={18}>
            {from}
          </Body>
          {!!fromSub && <Body muted size={14}>{fromSub}</Body>}
        </View>
        <View>
          <Label>{toLabel}</Label>
          <Body bold size={18}>
            {to}
          </Body>
          {!!toSub && <Body muted size={14}>{toSub}</Body>}
        </View>
      </View>
    </View>
  );
}

/** The number plate, big enough to check from the kerb. */
export function Plate({ children, size = 34 }: { children: string; size?: number }) {
  return (
    <Text
      style={[styles.display, { fontSize: size, lineHeight: size * 1.05, letterSpacing: 0.5 }]}
      selectable
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.5}
      maxFontSizeMultiplier={maxScale.number}
    >
      {children}
    </Text>
  );
}

/** A circle with initials, standing in for a photo. */
export function Avatar({ name, size = 60, bg = colors.atlantic }: { name: string; size?: number; bg?: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
  const fg = bg === colors.yellow ? colors.ink : colors.chalk;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={[styles.display, { color: fg, fontSize: size * 0.38 }]} maxFontSizeMultiplier={maxScale.fixed}>
        {initials || '?'}
      </Text>
    </View>
  );
}

/**
 * A sheet from the bottom over a dimmed screen: SOS, settings, a code to type.
 * It scrolls when it's taller than the screen (a short phone, big text or the
 * keyboard up), so no button ends up off the top.
 */
export function Sheet({
  open,
  onClose,
  closeLabel,
  dismissable = true,
  children,
}: {
  open: boolean;
  onClose: () => void;
  closeLabel: string;
  /** Tapping outside closes it. Off for SOS, where a stray tap shouldn't. */
  dismissable?: boolean;
  children: ReactNode;
}) {
  const { height, gutter } = useLayout();
  const insets = useSafeAreaInsets();
  return (
    <Modal transparent visible={open} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View style={styles.backdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={dismissable ? onClose : undefined}
            accessibilityLabel={closeLabel}
            importantForAccessibility={dismissable ? 'yes' : 'no'}
          />
          <View style={[styles.sheet, { maxHeight: height - insets.top - 24 }]}>
            <ScrollView
              bounces={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={[styles.sheetBody, { padding: gutter + 2, paddingBottom: Math.max(insets.bottom, 16) + 16 }]}
            >
              {children}
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  center: { textAlign: 'center' },
  backdrop: { flex: 1, backgroundColor: 'rgba(18,18,18,0.6)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.chalk, borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden' },
  sheetBody: { gap: 12 },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingTop: 8, minHeight: 56 },
  back: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  topTitle: { fontFamily: fonts.heading, fontSize: 20, color: colors.ink, flexShrink: 1 },
  card: { borderRadius: 20, padding: 16 },
  cardNarrow: { padding: 14 },
  display: { fontFamily: fonts.display, letterSpacing: -0.4 },
  heading: { fontFamily: fonts.heading },
  label: { fontFamily: fonts.body, fontSize: 14, lineHeight: 19 },
  button: {
    minHeight: 64,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  buttonMedium: { minHeight: 56 },
  buttonSplit: { justifyContent: 'space-between' },
  buttonStacked: { flexDirection: 'column', gap: 2 },
  buttonRightBelow: { fontFamily: fonts.bold, fontSize: 16, textAlign: 'center' },
  buttonMain: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 },
  buttonText: { fontFamily: fonts.display, fontSize: 20, textAlign: 'center', flexShrink: 1 },
  buttonTextMedium: { fontFamily: fonts.heading, fontSize: 18 },
  pressed: { opacity: 0.8 },
  primaryPressed: { borderBottomWidth: 1, marginTop: 3 },
  choice: {
    minHeight: 64,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 14,
  },
  choiceText: { fontFamily: fonts.bold, fontSize: 19, color: colors.ink, flexShrink: 1 },
  tile: {
    flex: 1,
    minHeight: 72,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: colors.ink,
    backgroundColor: colors.chalk,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 4,
  },
  tileText: { fontFamily: fonts.bold, fontSize: 14, color: colors.ink, textAlign: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.chalk,
    borderWidth: 2,
    borderColor: colors.dune,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 60,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    alignSelf: 'flex-start',
  },
  badgeText: { fontFamily: fonts.bold, fontSize: 14 },
  notice: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', borderRadius: 14, padding: 14 },
  field: { marginBottom: 14 },
  fieldLabel: { fontFamily: fonts.bold, fontSize: 15, color: colors.ink, marginBottom: 6 },
  input: {
    borderWidth: 2,
    borderColor: colors.ink,
    borderRadius: 14,
    paddingHorizontal: 14,
    minHeight: 56,
    fontSize: 18,
    fontFamily: fonts.body,
    color: colors.ink,
    backgroundColor: colors.chalk,
  },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  step: {
    width: 48,
    height: 48,
    borderWidth: 2,
    borderColor: colors.ink,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.chalk,
  },
  stepText: { fontFamily: fonts.display, fontSize: 24, color: colors.ink },
  count: { fontFamily: fonts.display, fontSize: 24, color: colors.ink, minWidth: 24, textAlign: 'center' },
  route: { flexDirection: 'row', gap: 12 },
  routeRail: { width: 24, alignItems: 'center', paddingVertical: 4 },
  routeDot: { width: 14, height: 14, borderRadius: 7, backgroundColor: colors.ok, marginTop: 18 },
  routeLine: { width: 3, flex: 1, backgroundColor: colors.ink, marginVertical: 4 },
  routeSquare: { width: 14, height: 14, borderRadius: 3, backgroundColor: colors.ink, marginBottom: 18 },
});
