import type { LatLng } from '@drivers/shared';
import { Linking } from 'react-native';

/** Hands directions to Google Maps or Waze on the phone; both are free. */
export function openDirections(to: LatLng, app: 'google' | 'waze' = 'google') {
  const url =
    app === 'waze'
      ? `https://waze.com/ul?ll=${to.lat},${to.lng}&navigate=yes`
      : `https://www.google.com/maps/dir/?api=1&destination=${to.lat},${to.lng}&travelmode=driving`;
  return Linking.openURL(url);
}
