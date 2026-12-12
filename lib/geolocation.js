/**
 * Shared Geolocation & Geofence Utilities
 * Uses real browser GPS with accuracy validation (no localhost synthetic bypasses).
 */

/**
 * Calculates great-circle distance between two geographic points in meters (Haversine).
 * @param {number} lat1
 * @param {number} lon1
 * @param {number} lat2
 * @param {number} lon2
 * @returns {number} Distance in meters
 */
export function calculateDistanceInMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Acquires real browser GPS coordinates with an explicit accuracy check.
 * Collects high-accuracy position readings up to `timeoutMs` (without blindly
 * accepting coarse Wi-Fi/IP fixes within 3s or cached positions), resolving early
 * once `desiredAccuracyMeters` is achieved, or rejecting with `LOW_ACCURACY` if
 * the best reading exceeds `maxAcceptableAccuracyMeters`.
 *
 * @param {Object} [options]
 * @param {number} [options.timeoutMs=10000] Max time to wait for an accurate GPS fix
 * @param {number} [options.desiredAccuracyMeters=50] Target accuracy for immediate resolve
 * @param {number} [options.maxAcceptableAccuracyMeters=150] Worst acceptable accuracy in meters
 * @returns {Promise<GeolocationPosition>}
 */
export function getAccurateCoordinates({
  timeoutMs = 10000,
  desiredAccuracyMeters = 50,
  maxAcceptableAccuracyMeters = 150,
} = {}) {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      const err = new Error('Geolocation is not supported by your browser.');
      err.code = 'UNSUPPORTED';
      reject(err);
      return;
    }

    const geo = navigator.geolocation;
    const geoOptions = {
      enableHighAccuracy: true,
      timeout: timeoutMs,
      maximumAge: 0,
    };

    let settled = false;
    let watchId = null;
    let timerId = null;
    let bestPosition = null;
    let lastError = null;

    const cleanup = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (watchId !== null && typeof geo.clearWatch === 'function') {
        geo.clearWatch(watchId);
        watchId = null;
      }
    };

    const evaluateAndSettle = (candidatePos, fallbackErr) => {
      if (settled) return;
      settled = true;
      cleanup();

      const pos = candidatePos || bestPosition;
      if (pos && pos.coords) {
        const { latitude, longitude, accuracy } = pos.coords;
        const validCoords =
          Number.isFinite(latitude) &&
          Number.isFinite(longitude) &&
          !(latitude === 0 && longitude === 0);
        const hasAcceptableAccuracy =
          Number.isFinite(accuracy) && accuracy <= maxAcceptableAccuracyMeters;

        if (validCoords && hasAcceptableAccuracy) {
          resolve(pos);
          return;
        }

        const accLabel = Number.isFinite(accuracy) ? `${Math.round(accuracy)}m` : 'unknown';
        const accErr = new Error(
          `GPS accuracy too low (${accLabel}). Please enable precise device GPS or verify with a live camera photo.`
        );
        accErr.code = 'LOW_ACCURACY';
        accErr.accuracy = accuracy;
        reject(accErr);
        return;
      }

      if (fallbackErr) {
        reject(fallbackErr);
        return;
      }

      const timeoutErr = new Error('Location request timed out. Please verify with a live camera photo.');
      timeoutErr.code = 3;
      reject(timeoutErr);
    };

    const onPosition = (pos) => {
      if (settled || !pos || !pos.coords) return;

      const acc = pos.coords.accuracy;
      const bestAcc = bestPosition?.coords?.accuracy;
      if (
        !bestPosition ||
        (Number.isFinite(acc) && (!Number.isFinite(bestAcc) || acc < bestAcc))
      ) {
        bestPosition = pos;
      }

      if (Number.isFinite(acc) && acc <= desiredAccuracyMeters) {
        evaluateAndSettle(pos, null);
      }
    };

    const onError = (err) => {
      if (settled) return;
      lastError = err;
      // Permission denied is terminal; fail fast rather than waiting for timeout
      if (err && err.code === 1) {
        evaluateAndSettle(null, err);
      }
    };

    timerId = setTimeout(() => {
      evaluateAndSettle(bestPosition, lastError);
    }, timeoutMs);

    if (typeof geo.watchPosition === 'function') {
      watchId = geo.watchPosition(onPosition, onError, geoOptions);
    } else {
      geo.getCurrentPosition(
        (pos) => evaluateAndSettle(pos, null),
        (err) => evaluateAndSettle(null, err),
        geoOptions
      );
    }
  });
}
