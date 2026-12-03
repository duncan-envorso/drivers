/**
 * The Hamba mark, wordmark and icons. Solid shapes and simple strokes only,
 * so they hold at 16 px. This file is the same in the rider and driver apps.
 */
import type { ReactNode } from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Path, Polygon, Rect } from 'react-native-svg';

const YELLOW = '#FFC72C';
const INK = '#121212';

/** The rising H: two pillars joined by a climbing bar, on a rounded square. */
export function Mark({
  size = 32,
  bg = YELLOW,
  fg = INK,
  round = false,
}: {
  size?: number;
  /** null for the one-colour mark with no square. */
  bg?: string | null;
  fg?: string;
  /** Round, as in the WhatsApp profile picture. */
  round?: boolean;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessible={false}>
      {bg && <Rect width={100} height={100} rx={round ? 50 : 24} fill={bg} />}
      <Rect x={22} y={20} width={17} height={60} rx={3} fill={fg} />
      <Rect x={61} y={20} width={17} height={60} rx={3} fill={fg} />
      <Polygon points="39,54 61,40 61,57 39,71" fill={fg} />
    </Svg>
  );
}

/** Mark plus the lowercase wordmark, optionally with a tag such as DRIVER. */
export function Wordmark({
  size = 24,
  color = INK,
  markBg = YELLOW,
  markFg = INK,
  tag,
  style,
}: {
  size?: number;
  color?: string;
  markBg?: string;
  markFg?: string;
  tag?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[{ flexDirection: 'row', alignItems: 'center', gap: size / 3 }, style]}
      accessible
      accessibilityRole="header"
      accessibilityLabel={tag ? `Hamba ${tag}` : 'Hamba'}
    >
      <Mark size={size * 1.33} bg={markBg} fg={markFg} />
      {/* A logo: it keeps its size next to the mark whatever the phone's text size. */}
      <Text
        maxFontSizeMultiplier={1}
        style={{
          fontFamily: 'Archivo_900Black',
          fontSize: size,
          lineHeight: size * 1.1,
          letterSpacing: -size * 0.04,
          color,
        }}
      >
        hamba
      </Text>
      {tag && (
        <View style={{ backgroundColor: '#0B3C5D', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 }}>
          <Text
            maxFontSizeMultiplier={1.2}
            style={{ fontFamily: 'AtkinsonHyperlegible_700Bold', fontSize: 13, color: '#FFFFFF', letterSpacing: 0.8 }}
          >
            {tag}
          </Text>
        </View>
      )}
    </View>
  );
}

export type IconName =
  | 'back'
  | 'chevron'
  | 'check'
  | 'cross'
  | 'alert'
  | 'info'
  | 'dot'
  | 'square'
  | 'cash'
  | 'card'
  | 'shield'
  | 'phone'
  | 'share'
  | 'clock'
  | 'home'
  | 'pin'
  | 'map'
  | 'route'
  | 'search'
  | 'power'
  | 'car'
  | 'people'
  | 'thumbUp'
  | 'thumbDown'
  | 'globe'
  | 'whatsapp'
  | 'directions'
  | 'camera'
  | 'file'
  | 'user'
  | 'signOut'
  | 'locate';

/** Stroke icons on a 24 grid. Always shown next to a word, never alone. */
export function Icon({
  name,
  size = 24,
  color = INK,
  strokeWidth = 2.4,
}: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  const s = { stroke: color, strokeWidth, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
      {ICONS[name](s, color)}
    </Svg>
  );
}

type StrokeProps = {
  stroke: string;
  strokeWidth: number;
  fill: 'none';
  strokeLinecap: 'round';
  strokeLinejoin: 'round';
};

const ICONS: Record<IconName, (s: StrokeProps, color: string) => ReactNode> = {
  back: (s) => <Path d="M15 5 8 12l7 7" {...s} />,
  chevron: (s) => <Path d="m9 5 7 7-7 7" {...s} />,
  check: (s) => <Path d="m5 12 5 5 9-10" {...s} />,
  cross: (s) => <Path d="M6 6l12 12M18 6 6 18" {...s} />,
  alert: (s) => (
    <>
      <Path d="M12 3 2 20h20z" {...s} />
      <Path d="M12 10v4M12 17v.5" {...s} />
    </>
  ),
  info: (s) => (
    <>
      <Circle cx={12} cy={12} r={9} {...s} />
      <Path d="M12 11v6M12 7.5v.5" {...s} />
    </>
  ),
  dot: (_s, c) => <Circle cx={12} cy={12} r={6} fill={c === INK ? '#13703A' : c} />,
  square: (s) => <Rect x={6} y={6} width={12} height={12} rx={2} {...s} />,
  cash: (s) => (
    <>
      <Rect x={2.5} y={6} width={19} height={12} rx={2} {...s} />
      <Circle cx={12} cy={12} r={2.6} {...s} />
    </>
  ),
  card: (s) => (
    <>
      <Rect x={3} y={6} width={18} height={12} rx={2} {...s} />
      <Path d="M3 10.5h18" {...s} />
    </>
  ),
  shield: (s) => (
    <>
      <Path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z" {...s} />
      <Path d="M12 8v5M12 16v.5" {...s} />
    </>
  ),
  phone: (s) => (
    <Path
      d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"
      {...s}
    />
  ),
  share: (s) => (
    <>
      <Circle cx={18} cy={5} r={2.5} {...s} />
      <Circle cx={6} cy={12} r={2.5} {...s} />
      <Circle cx={18} cy={19} r={2.5} {...s} />
      <Path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4" {...s} />
    </>
  ),
  clock: (s) => (
    <>
      <Circle cx={12} cy={12} r={8.5} {...s} />
      <Path d="M12 7.5V12l3 2" {...s} />
    </>
  ),
  home: (s) => <Path d="M3 11 12 4l9 7v9H3z" {...s} />,
  pin: (s) => (
    <>
      <Path d="M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11z" {...s} />
      <Circle cx={12} cy={10} r={2.5} {...s} />
    </>
  ),
  map: (s) => <Path d="M4 18 9 6l4 9 3-5 4 8" {...s} />,
  route: (s) => (
    <>
      <Circle cx={6} cy={18} r={2.5} {...s} />
      <Circle cx={18} cy={6} r={2.5} {...s} />
      <Path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5" {...s} />
    </>
  ),
  search: (s) => (
    <>
      <Circle cx={11} cy={11} r={7} {...s} />
      <Path d="m20 20-4-4" {...s} />
    </>
  ),
  power: (s) => (
    <>
      <Path d="M12 3v8" {...s} />
      <Path d="M6.3 6.8a8 8 0 1 0 11.4 0" {...s} />
    </>
  ),
  car: (s) => (
    <>
      <Path d="M3 16v-4l2-5h14l2 5v4z" {...s} />
      <Circle cx={7.5} cy={16.5} r={1.8} {...s} />
      <Circle cx={16.5} cy={16.5} r={1.8} {...s} />
      <Path d="M3 12h18" {...s} />
    </>
  ),
  people: (s) => (
    <>
      <Circle cx={9} cy={8} r={3.5} {...s} />
      <Path d="M2.5 20a6.5 6.5 0 0 1 13 0" {...s} />
      <Path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6" {...s} />
    </>
  ),
  thumbUp: (s) => (
    <>
      <Path d="M7 10v10H3V10z" {...s} />
      <Path d="M7 10l4-7a2 2 0 0 1 3 2l-1 5h6a2 2 0 0 1 2 2.3l-1.3 6A2 2 0 0 1 17.7 20H7" {...s} />
    </>
  ),
  thumbDown: (s) => (
    <>
      <Path d="M7 14V4H3v10z" {...s} />
      <Path d="M7 14l4 7a2 2 0 0 0 3-2l-1-5h6a2 2 0 0 0 2-2.3l-1.3-6A2 2 0 0 0 17.7 4H7" {...s} />
    </>
  ),
  globe: (s) => (
    <>
      <Circle cx={12} cy={12} r={9} {...s} />
      <Path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" {...s} />
    </>
  ),
  whatsapp: (s) => (
    <>
      <Path d="M4 20l1.3-4A8.5 8.5 0 1 1 8.5 19z" {...s} />
      <Path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 .8a4 4 0 0 1-2-2l.8-1-1-2z" {...s} />
    </>
  ),
  directions: (s) => <Path d="M12 2 2 12l10 10 10-10zM9 14v-3h5M12 8l2.5 3L12 14" {...s} />,
  camera: (s) => (
    <>
      <Path d="M3 8h4l2-3h6l2 3h4v11H3z" {...s} />
      <Circle cx={12} cy={13} r={3.5} {...s} />
    </>
  ),
  file: (s) => (
    <>
      <Path d="M6 3h8l4 4v14H6z" {...s} />
      <Path d="M14 3v4h4M9 12h6M9 16h6" {...s} />
    </>
  ),
  user: (s) => (
    <>
      <Circle cx={12} cy={8} r={4} {...s} />
      <Path d="M4 21a8 8 0 0 1 16 0" {...s} />
    </>
  ),
  signOut: (s) => (
    <>
      <Path d="M10 4H5v16h5" {...s} />
      <Path d="M14 8l4 4-4 4M18 12H9" {...s} />
    </>
  ),
  locate: (s) => (
    <>
      <Circle cx={12} cy={12} r={6} {...s} />
      <Path d="M12 2v4M12 18v4M2 12h4M18 12h4" {...s} />
    </>
  ),
};
