import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../../ui/DialogProvider.jsx';
import { detectCurrentPosition, reverseGeocode, searchPlaces } from '../../utils/geolocation.js';
import LocationMapPicker from '../ui/LocationMapPicker.jsx';

const BASE_URL = (import.meta.env.VITE_API_BASE || "https://darkslategrey-snail-415133.hostingersite.com");

export default function ShopLocationBanner({ shopData, onShopUpdated }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [draftCoords, setDraftCoords] = useState({ latitude: null, longitude: null });
  const [resolvedPlace, setResolvedPlace] = useState('');
  const geoTimerRef = useRef(null);

  const resolvePlaceLabel = useCallback((lat, lng, immediate = false) => {
    clearTimeout(geoTimerRef.current);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      setResolvedPlace('');
      return;
    }
    const run = async () => {
      const geo = await reverseGeocode(lat, lng);
      if (geo && (geo.line1 || geo.line2 || geo.pincode)) {
        const text = [geo.line1 || geo.line2, geo.pincode].filter(Boolean).join(' · ');
        setResolvedPlace(text);
      } else {
        setResolvedPlace('');
      }
    };
    if (immediate) run();
    else geoTimerRef.current = setTimeout(run, 350);
  }, []);

  useEffect(() => () => clearTimeout(geoTimerRef.current), []);

  const hasLocation = Array.isArray(shopData?.location?.coordinates)
    && shopData.location.coordinates.length === 2
    && Number.isFinite(shopData.location.coordinates[0])
    && Number.isFinite(shopData.location.coordinates[1]);

  const saveCoordinates = async (latitude, longitude, accuracy = 2) => {
    setBusy(true);
    try {
      const authHeader = shopData.sessionToken ? { "Authorization": `Bearer ${shopData.sessionToken}` } : {};
      const res = await fetch(`${BASE_URL}/shops/${shopData._id}/location`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeader },
        body: JSON.stringify({ lat: latitude, lng: longitude }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Could not save location.");
      }
      const updated = await res.json();
      // Preserve the in-memory sessionToken — server response doesn't include it.
      onShopUpdated({ ...updated, sessionToken: shopData.sessionToken });
      if (accuracy > 100) {
        toast(`📍 Location saved — GPS accuracy was ±${Math.round(accuracy)}m, adjust on map if needed.`, 'success');
      } else {
        toast("📍 Shop location saved!", 'success');
      }
      return true;
    } catch (err) {
      toast(err.message || "Could not save location.", 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const captureAndSave = async () => {
    setBusy(true);
    try {
      const { latitude, longitude, accuracy } = await detectCurrentPosition();
      await saveCoordinates(latitude, longitude, accuracy);
    } catch (err) {
      setBusy(false);
      toast(err?.message || "Couldn't read your location. Try Pin on Map.", 'error');
    }
  };

  const openMapModal = async () => {
    if (hasLocation) {
      const lat = shopData.location.coordinates[1];
      const lng = shopData.location.coordinates[0];
      setDraftCoords({ latitude: lat, longitude: lng });
      setMapOpen(true);
      resolvePlaceLabel(lat, lng, true);
      return;
    }
    setDraftCoords({ latitude: null, longitude: null });
    setResolvedPlace('');
    setMapOpen(true);
    try {
      const coords = await detectCurrentPosition();
      setDraftCoords({ latitude: coords.latitude, longitude: coords.longitude });
      resolvePlaceLabel(coords.latitude, coords.longitude, true);
    } catch {
      const fallbackQuery = [shopData?.fullAddress, shopData?.pincode].filter(Boolean).join(' ').trim();
      if (fallbackQuery) {
        const hits = await searchPlaces(fallbackQuery).catch(() => []);
        if (hits.length > 0) {
          setDraftCoords({ latitude: hits[0].latitude, longitude: hits[0].longitude });
          resolvePlaceLabel(hits[0].latitude, hits[0].longitude, true);
        }
      }
    }
  };

  const handleSaveFromMap = async () => {
    if (!Number.isFinite(draftCoords.latitude) || !Number.isFinite(draftCoords.longitude)) {
      toast("Tap the map or drag the pin to set your shop location.", 'error');
      return;
    }
    const ok = await saveCoordinates(draftCoords.latitude, draftCoords.longitude, 2);
    if (ok) setMapOpen(false);
  };

  const mapModal = mapOpen ? (
    <div
      onClick={() => !busy && setMapOpen(false)}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15,23,42,0.6)',
        backdropFilter: 'blur(4px)',
        zIndex: 2147483646,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: '#fff',
          borderRadius: 20,
          padding: 18,
          width: '100%',
          maxWidth: 460,
          boxShadow: '0 20px 45px rgba(0,0,0,0.25)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900, color: '#0f172a' }}>
            📍 Set Exact Shop Pin
          </h3>
          <button
            type="button"
            disabled={busy}
            onClick={() => setMapOpen(false)}
            style={{ background: 'none', border: 'none', fontSize: '1.3rem', color: '#64748b', cursor: 'pointer' }}
          >
            ✕
          </button>
        </div>
        <p style={{ margin: '0 0 10px', fontSize: '0.78rem', color: '#475569', fontWeight: 600 }}>
          Drag the pin or tap directly on your shop building so customer distances are exact.
        </p>
        <LocationMapPicker
          latitude={draftCoords.latitude}
          longitude={draftCoords.longitude}
          onChange={(c) => {
            setDraftCoords({ latitude: c.latitude, longitude: c.longitude });
            resolvePlaceLabel(c.latitude, c.longitude, c.source !== 'map');
          }}
          height={260}
        />
        {Number.isFinite(draftCoords.latitude) && (
          <div style={{ marginTop: 8, textAlign: 'center' }}>
            <div style={{ fontSize: '0.75rem', color: '#15803d', fontWeight: 700 }}>
              Selected: {draftCoords.latitude.toFixed(5)}, {draftCoords.longitude.toFixed(5)}
            </div>
            {resolvedPlace && (
              <div style={{ fontSize: '0.74rem', color: '#334155', fontWeight: 600, marginTop: 2 }}>
                📍 {resolvedPlace}
              </div>
            )}
          </div>
        )}
        <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
          <button
            type="button"
            disabled={busy}
            onClick={() => setMapOpen(false)}
            style={{ flex: 1, padding: 11, borderRadius: 10, border: '1px solid #cbd5e1', background: '#f8fafc', color: '#475569', fontWeight: 800, cursor: 'pointer' }}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !Number.isFinite(draftCoords.latitude)}
            onClick={handleSaveFromMap}
            style={{ flex: 1.5, padding: 11, borderRadius: 10, border: 'none', background: '#16a34a', color: '#fff', fontWeight: 900, cursor: busy ? 'wait' : 'pointer', opacity: (busy || !Number.isFinite(draftCoords.latitude)) ? 0.6 : 1 }}
          >
            {busy ? 'Saving…' : 'Save Shop Location'}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  if (hasLocation) {
    return (
      <>
        <div style={{
          margin: '10px 15px 0',
          padding: '8px 14px',
          backgroundColor: '#0f172a',
          border: '1px solid #1f2937',
          borderRadius: '10px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          flexWrap: 'wrap',
          color: '#94a3b8',
          fontSize: '0.78rem',
          fontWeight: 700,
        }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <span>📍</span>
            <span>Pickup location set — customers see your distance.</span>
          </span>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button
              onClick={openMapModal}
              disabled={busy}
              style={{
                background: 'transparent',
                border: '1px solid #334155',
                color: '#cbd5e1',
                padding: '4px 10px',
                borderRadius: '999px',
                fontWeight: 700,
                fontSize: '0.72rem',
                cursor: busy ? 'wait' : 'pointer',
              }}
            >
              🗺️ Adjust Pin
            </button>
            <button
              onClick={captureAndSave}
              disabled={busy}
              style={{
                background: 'transparent',
                border: '1px solid #334155',
                color: '#cbd5e1',
                padding: '4px 10px',
                borderRadius: '999px',
                fontWeight: 700,
                fontSize: '0.72rem',
                cursor: busy ? 'wait' : 'pointer',
              }}
            >
              {busy ? 'Updating…' : 'Update GPS'}
            </button>
          </div>
        </div>
        {mapModal}
      </>
    );
  }

  return (
    <>
      <div style={{
        margin: '10px 15px 0',
        padding: '14px 16px',
        background: 'linear-gradient(90deg, #fef3c7 0%, #fde68a 100%)',
        border: '1px solid #fbbf24',
        borderRadius: '12px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        flexWrap: 'wrap',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          <span style={{ fontSize: '1.4rem' }}>📍</span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 900, color: '#78350f', fontSize: '0.92rem' }}>
              Set your pickup location
            </div>
            <div style={{ fontSize: '0.78rem', color: '#92400e', fontWeight: 600, marginTop: '2px' }}>
              Tap while standing inside the shop or pin it on the map.
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            onClick={openMapModal}
            disabled={busy}
            style={{
              background: '#ffffff',
              color: '#0f172a',
              border: '1px solid #d97706',
              padding: '9px 12px',
              borderRadius: '10px',
              fontWeight: 800,
              fontSize: '0.82rem',
              cursor: busy ? 'wait' : 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            🗺️ Pin on Map
          </button>
          <button
            onClick={captureAndSave}
            disabled={busy}
            style={{
              background: '#16a34a',
              color: '#fff',
              border: 'none',
              padding: '9px 14px',
              borderRadius: '10px',
              fontWeight: 800,
              fontSize: '0.85rem',
              cursor: busy ? 'wait' : 'pointer',
              boxShadow: '0 4px 12px rgba(22,163,74,0.3)',
              whiteSpace: 'nowrap',
            }}
          >
            {busy ? 'Getting GPS…' : 'Use my current location'}
          </button>
        </div>
      </div>
      {mapModal}
    </>
  );
}
