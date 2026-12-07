import { BASE_URL } from './api.js';

/**
 * Map a GeolocationPositionError to a clear, actionable message.
 */
function formatGeolocationError(err) {
  if (err?.code === 1) {
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      return 'Location requires HTTPS. Please open the site over HTTPS.';
    }
    return 'Location permission denied. Please allow location access in your browser site settings and turn on device Location.';
  }
  if (err?.code === 2) {
    return 'Could not detect your location. Please turn on device Location/GPS and try again.';
  }
  if (err?.code === 3) {
    return 'Location request timed out. Please try again near a window or open area.';
  }
  return 'Could not fetch GPS. Please try again.';
}

/**
 * Fetch the current device coordinates with high-accuracy GPS first, falling
 * back to standard network location if GPS is unavailable or times out.
 *
 * @returns {Promise<{latitude: number, longitude: number, accuracy: number}>}
 */
export function detectCurrentPosition() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !navigator?.geolocation) {
      reject(new Error('Geolocation is not supported by your browser'));
      return;
    }

    const onSuccess = (pos) => {
      const { latitude, longitude, accuracy } = pos.coords;
      resolve({
        latitude: Number(latitude.toFixed(6)),
        longitude: Number(longitude.toFixed(6)),
        accuracy: Number.isFinite(accuracy) ? Math.round(accuracy) : 0,
      });
    };

    const fail = (err) => {
      reject(new Error(formatGeolocationError(err)));
    };

    navigator.geolocation.getCurrentPosition(
      onSuccess,
      (err) => {
        // Permission denied won't succeed on fallback; only retry with standard
        // accuracy when high-accuracy GPS is unavailable (2) or times out (3).
        if (err?.code === 1) {
          fail(err);
          return;
        }
        navigator.geolocation.getCurrentPosition(
          onSuccess,
          fail,
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
        );
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 }
    );
  });
}

function parseNominatimPayload(data) {
  const addr = data?.address || {};
  const dedupe = (parts) => {
    const seen = new Set();
    const out = [];
    for (const raw of parts) {
      const val = String(raw || '').trim();
      if (!val) continue;
      const key = val.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(val);
      }
    }
    return out;
  };

  const street = [addr.house_number, addr.road || addr.pedestrian || addr.residential].filter(Boolean).join(' ');
  const locality = addr.neighbourhood || addr.suburb || addr.quarter || addr.hamlet || '';
  const city = addr.city || addr.town || addr.village || addr.county || addr.state_district || '';
  const state = addr.state || '';
  const rawPin = String(addr.postcode || '').replace(/\s+/g, '');
  const pincode = /^\d{6}$/.test(rawPin) ? rawPin : '';

  const line1Parts = dedupe([street, locality, city]);
  const line2Parts = dedupe([locality, city, state]);
  const fallbackName = String(data?.display_name || '').split(',').slice(0, 3).map(s => s.trim()).filter(Boolean).join(', ');

  return {
    line1: line1Parts.join(', ') || fallbackName,
    line2: line2Parts.join(', '),
    pincode,
  };
}

/**
 * Resolve latitude/longitude to a human-readable local address via the backend
 * Nominatim proxy, falling back to OpenStreetMap Nominatim directly if needed.
 * Returns null on failure so GPS capture never blocks saving an address.
 *
 * @param {number} latitude
 * @param {number} longitude
 * @returns {Promise<{line1: string, line2: string, pincode: string} | null>}
 */
export async function reverseGeocode(latitude, longitude) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

  try {
    const res = await fetch(`${BASE_URL}/geocode/reverse?lat=${encodeURIComponent(latitude)}&lng=${encodeURIComponent(longitude)}`);
    if (res.ok) {
      const data = await res.json();
      if (data && (data.line1 || data.line2 || data.pincode)) return data;
    }
  } catch { /* fall back to direct Nominatim below */ }

  try {
    const directRes = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}&addressdetails=1&accept-language=en`
    );
    if (!directRes.ok) return null;
    const json = await directRes.json();
    const parsed = parseNominatimPayload(json);
    return (parsed.line1 || parsed.line2 || parsed.pincode) ? parsed : null;
  } catch {
    return null;
  }
}
