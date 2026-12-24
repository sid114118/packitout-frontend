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

/**
 * Parse pasted lat/lng coordinates or Google Maps URLs containing @lat,lng, q=lat,lng, or !3dlat!4dlng.
 *
 * @param {string} raw
 * @returns {{latitude: number, longitude: number} | null}
 */
export function parseLatLngInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;

  const patterns = [
    /@(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/,
    /[?&](?:q|query|ll|destination)=(-?\d{1,2}\.\d+)(?:,|%2C)\s*(-?\d{1,3}\.\d+)/i,
    /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/,
    /^\s*(-?\d{1,2}\.\d+)\s*[, ]\s*(-?\d{1,3}\.\d+)\s*$/,
  ];

  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return { latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)) };
      }
    }
  }
  return null;
}

/**
 * Search Indian places, markets, landmarks, streets, and pincodes by name.
 * Uses backend Photon + Nominatim search proxy with direct Photon fallback.
 *
 * @param {string} query
 * @param {number|null} biasLat
 * @param {number|null} biasLng
 * @returns {Promise<Array<{name: string, subtitle: string, label: string, latitude: number, longitude: number, pincode: string}>>}
 */
export async function searchPlaces(query, biasLat = null, biasLng = null) {
  const q = String(query || '').trim();
  if (q.length < 2) return [];

  const parsedCoords = parseLatLngInput(q);
  if (parsedCoords) {
    return [{
      name: `Pinned Coordinates (${parsedCoords.latitude.toFixed(5)}, ${parsedCoords.longitude.toFixed(5)})`,
      subtitle: 'From pasted coordinates / map link',
      label: `${parsedCoords.latitude.toFixed(5)}, ${parsedCoords.longitude.toFixed(5)}`,
      latitude: parsedCoords.latitude,
      longitude: parsedCoords.longitude,
      pincode: '',
    }];
  }

  const hasBias = Number.isFinite(biasLat) && Number.isFinite(biasLng);
  const qs = `q=${encodeURIComponent(q)}${hasBias ? `&lat=${encodeURIComponent(biasLat)}&lng=${encodeURIComponent(biasLng)}` : ''}`;

  try {
    const res = await fetch(`${BASE_URL}/geocode/search?${qs}`);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) return data;
    }
  } catch { /* fall back to direct Photon below */ }

  try {
    const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lang=en&bbox=68.1,6.5,97.4,37.1${hasBias ? `&lat=${encodeURIComponent(biasLat)}&lon=${encodeURIComponent(biasLng)}` : ''}`;
    const res = await fetch(photonUrl);
    if (!res.ok) return [];
    const json = await res.json();
    const features = Array.isArray(json?.features) ? json.features : [];
    return features
      .map(f => {
        const coords = f?.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) return null;
        const p = f.properties || {};
        const title = p.name || p.street || p.locality || p.city || '';
        const subtitle = [p.locality || p.suburb, p.city || p.county, p.state, p.postcode].filter(Boolean).join(', ');
        return {
          name: title || subtitle,
          subtitle,
          label: [title, subtitle].filter(Boolean).join(' · '),
          latitude: Number(coords[1]),
          longitude: Number(coords[0]),
          pincode: /^\d{6}$/.test(String(p.postcode || '')) ? String(p.postcode) : '',
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Build a Google Maps directions or search URL for a shop.
 * Uses exact GeoJSON coordinates [lng, lat] when available, falling back to address text.
 *
 * @param {object} shop
 * @returns {string | null}
 */
export function getShopGoogleMapsUrl(shop) {
  if (!shop) return null;
  const coords = Array.isArray(shop?.location?.coordinates) ? shop.location.coordinates : null;
  if (coords && coords.length === 2) {
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)) {
      return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
    }
  }
  const query = [shop.name, shop.fullAddress, shop.pincode].filter(Boolean).join(', ').trim();
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : null;
}
