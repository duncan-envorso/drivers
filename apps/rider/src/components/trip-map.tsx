import type { LatLng } from '@drivers/shared';
import { useEffect, useMemo, useRef, useState, type ComponentType, type Ref } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { WebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';
import { useTheme } from './ui';

/**
 * A map drawn by MapLibre with free OpenFreeMap tiles: no API key, no usage
 * bill. It runs in a WebView so it works in Expo Go; a native MapLibre map
 * can replace it in a development build later without changing callers.
 */

export interface MapMarkers {
  pickup?: LatLng | null;
  dropoff?: LatLng | null;
  driver?: (LatLng & { heading?: number | null }) | null;
  me?: LatLng | null;
}

// react-native-webview types its class as Component<WebViewProps & undefined>,
// which TypeScript 6 reduces to never. Same component, usable types.
type WebViewHandle = { injectJavaScript: (script: string) => void };
const MapWebView = WebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebViewHandle> }>;

const MAPLIBRE = 'https://unpkg.com/maplibre-gl@4.7.1/dist';
const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
// Mitchells Plain, roughly the middle of the first service areas.
const DEFAULT_CENTER = { lat: -34.04, lng: 18.62 };

function html() {
  return `<!doctype html>
<html><head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="stylesheet" href="${MAPLIBRE}/maplibre-gl.css">
<script src="${MAPLIBRE}/maplibre-gl.js"></script>
<style>
  html,body,#map{margin:0;height:100%;background:#F4EAD5}
  .maplibregl-ctrl-attrib{font-size:11px}
  .pin{width:18px;height:18px;border-radius:50%;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)}
  .pickup{background:#13703A}.dropoff{background:#121212;border-radius:4px}.me{background:#0B3C5D;width:14px;height:14px}
  .car{width:32px;height:32px;border-radius:50%;background:#121212;border:3px solid #FFC72C;
       box-shadow:0 1px 6px rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;
       color:#FFC72C;font:700 13px system-ui}
</style>
</head><body><div id="map"></div><script>
  const post = (m) => window.ReactNativeWebView.postMessage(JSON.stringify(m));
  window.onerror = (msg) => post({ type: 'error', message: String(msg) });
  // Light on cheap phones: no rotation, tilt or 3D buildings, no fades, at
  // most 1.5 screen pixels per map pixel (sharp enough, a lot less to draw).
  const map = new maplibregl.Map({
    container: 'map', attributionControl: { compact: true },
    center: [${DEFAULT_CENTER.lng}, ${DEFAULT_CENTER.lat}], zoom: 12,
    pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
    maxZoom: 17, maxPitch: 0, fadeDuration: 0, renderWorldCopies: false,
    dragRotate: false, pitchWithRotate: false, touchPitch: false,
  });
  map.touchZoomRotate.disableRotation();
  map.setStyle('${STYLE}', {
    transformStyle: (_, next) => ({ ...next, layers: next.layers.filter((l) => l.type !== 'fill-extrusion') }),
  });
  const markers = {};
  function el(kind) {
    const d = document.createElement('div');
    d.className = kind === 'driver' ? 'car' : 'pin ' + kind;
    if (kind === 'driver') d.textContent = '▲';
    return d;
  }
  let lastFit = '';
  window.setMarkers = (m, fit) => {
    for (const kind of ['pickup', 'dropoff', 'driver', 'me']) {
      const p = m[kind];
      if (!p) { if (markers[kind]) { markers[kind].remove(); delete markers[kind]; } continue; }
      if (!markers[kind]) markers[kind] = new maplibregl.Marker({ element: el(kind) }).setLngLat([p.lng, p.lat]).addTo(map);
      else markers[kind].setLngLat([p.lng, p.lat]);
      if (kind === 'driver' && p.heading != null) markers[kind].setRotation(p.heading);
    }
    const pts = Object.values(m).filter(Boolean);
    const key = fit + ':' + pts.length;
    if (!pts.length || key === lastFit) return;
    lastFit = key;
    if (pts.length === 1) { map.easeTo({ center: [pts[0].lng, pts[0].lat], zoom: 15 }); return; }
    const b = new maplibregl.LngLatBounds();
    pts.forEach((p) => b.extend([p.lng, p.lat]));
    map.fitBounds(b, { padding: 60, maxZoom: 16, duration: 600 });
  };
  map.on('click', (e) => post({ type: 'tap', lat: e.lngLat.lat, lng: e.lngLat.lng }));
  map.on('load', () => post({ type: 'ready' }));
</script></body></html>`;
}

export function TripMap({
  markers,
  onTap,
  fitKey,
  style,
}: {
  markers: MapMarkers;
  onTap?: (p: LatLng) => void;
  /** The map re-frames all markers when this changes, not on every update. */
  fitKey: string;
  style?: ViewStyle;
}) {
  const t = useTheme();
  const ref = useRef<WebViewHandle>(null);
  const [ready, setReady] = useState(false);
  const source = useMemo(() => ({ html: html() }), []);

  useEffect(() => {
    if (!ready) return;
    ref.current?.injectJavaScript(
      `window.setMarkers(${JSON.stringify(markers)}, ${JSON.stringify(fitKey)}); true;`,
    );
  }, [ready, markers, fitKey]);

  function onMessage(e: WebViewMessageEvent) {
    try {
      const msg = JSON.parse(e.nativeEvent.data) as { type: string; lat?: number; lng?: number };
      if (msg.type === 'ready') setReady(true);
      if (msg.type === 'tap' && onTap && msg.lat !== undefined && msg.lng !== undefined) {
        onTap({ lat: msg.lat, lng: msg.lng });
      }
    } catch {
      // ignore anything that isn't ours
    }
  }

  return (
    <View style={[styles.wrap, { borderColor: t.border }, style]}>
      <MapWebView
        ref={ref}
        originWhitelist={['*']}
        source={source}
        onMessage={onMessage}
        javaScriptEnabled
        // The map library and tiles are cached between trips, so later trips use little data.
        cacheEnabled
        // A large system font setting shouldn't blow up the map's labels.
        textZoom={100}
        overScrollMode="never"
        setBuiltInZoomControls={false}
        style={{ backgroundColor: t.bg }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderWidth: 2, borderRadius: 20, overflow: 'hidden' },
});
