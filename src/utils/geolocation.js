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
