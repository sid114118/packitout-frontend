import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { detectCurrentPosition, searchPlaces, parseLatLngInput } from '../../utils/geolocation.js';

const DEFAULT_CENTER = [26.7606, 83.3732];

const PIN_ICON = L.divIcon({
  className: 'pio-map-pin',
  html: `<svg width="36" height="44" viewBox="0 0 36 44" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 4px 8px rgba(0,0,0,0.32))">
    <path d="M18 2C9.163 2 2 9.163 2 18c0 11.2 14.2 22.8 15.1 23.5a1.5 1.5 0 0 0 1.8 0C19.8 40.8 34 29.2 34 18c0-8.837-7.163-16-16-16Z" fill="#16a34a" stroke="#ffffff" stroke-width="2.5"/>
    <circle cx="18" cy="17.5" r="5.5" fill="#ffffff"/>
  </svg>`,
  iconSize: [36, 44],
  iconAnchor: [18, 42],
});

const STREET_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const SATELLITE_TILE_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const HYBRID_PLACES_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';
const HYBRID_ROADS_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}';

const buildBaseLayer = (satellite) => {
  if (!satellite) {
    return L.tileLayer(STREET_TILE_URL, { maxZoom: 19 });
  }
  return L.layerGroup([
    L.tileLayer(SATELLITE_TILE_URL, { maxZoom: 19 }),
    L.tileLayer(HYBRID_ROADS_URL, { maxZoom: 19, opacity: 0.85 }),
    L.tileLayer(HYBRID_PLACES_URL, { maxZoom: 19 }),
  ]);
};

/**
 * Interactive Leaflet + OpenStreetMap pin picker with place/pincode search
 * and labeled hybrid satellite view.
 */
export default function LocationMapPicker({
  latitude,
  longitude,
  onChange,
  height = 220,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const tileLayerRef = useRef(null);
  const searchTimerRef = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [isSatellite, setIsSatellite] = useState(false);
  const [recentering, setRecentering] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const hasCoords = Number.isFinite(latitude) && Number.isFinite(longitude);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const startLat = hasCoords ? latitude : DEFAULT_CENTER[0];
    const startLng = hasCoords ? longitude : DEFAULT_CENTER[1];
    const startZoom = hasCoords ? 18 : 13;

    const map = L.map(el, {
      center: [startLat, startLng],
      zoom: startZoom,
      zoomControl: false,
      attributionControl: false,
    });

    const tileLayer = buildBaseLayer(false).addTo(map);
    const marker = L.marker([startLat, startLng], {
      icon: PIN_ICON,
      draggable: true,
    }).addTo(map);

    const emitCoords = (latlng, source = 'map') => {
      const nextLat = Number(latlng.lat.toFixed(6));
      const nextLng = Number(latlng.lng.toFixed(6));
      if (onChangeRef.current) {
        onChangeRef.current({
          latitude: nextLat,
          longitude: nextLng,
          accuracy: 2,
          source,
        });
      }
    };

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      map.panTo(pos, { animate: true });
      emitCoords(pos, 'map');
    });

    map.on('click', (e) => {
      setSearchOpen(false);
      marker.setLatLng(e.latlng);
      map.panTo(e.latlng, { animate: true });
      emitCoords(e.latlng, 'map');
    });

    mapRef.current = map;
    markerRef.current = marker;
    tileLayerRef.current = tileLayer;

    // Ensure tiles render cleanly inside animated/scrollable modals.
    const t = setTimeout(() => map.invalidateSize(), 150);
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => map.invalidateSize());
      ro.observe(el);
    }

    return () => {
      clearTimeout(t);
      clearTimeout(searchTimerRef.current);
      if (ro) ro.disconnect();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      tileLayerRef.current = null;
    };
  }, []);

  // Sync external coordinate updates (e.g. from GPS button) to marker & camera.
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker || !hasCoords) return;
    const cur = marker.getLatLng();
    if (Math.abs(cur.lat - latitude) > 1e-6 || Math.abs(cur.lng - longitude) > 1e-6) {
      marker.setLatLng([latitude, longitude]);
      map.setView([latitude, longitude], Math.max(map.getZoom(), 18), { animate: true });
    }
  }, [latitude, longitude, hasCoords]);

  // Switch between street map and labeled hybrid satellite without recreating the map.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    tileLayerRef.current = buildBaseLayer(isSatellite).addTo(map);
  }, [isSatellite]);

  const applySelectedLocation = (lat, lng, zoom = 17, source = 'search') => {
    const nextLat = Number(Number(lat).toFixed(6));
    const nextLng = Number(Number(lng).toFixed(6));
    if (markerRef.current && mapRef.current) {
      markerRef.current.setLatLng([nextLat, nextLng]);
      mapRef.current.setView([nextLat, nextLng], zoom, { animate: true });
    }
    if (onChangeRef.current) {
      onChangeRef.current({
        latitude: nextLat,
        longitude: nextLng,
        accuracy: 2,
        source,
      });
    }
  };

  const runPlaceSearch = async (text) => {
    const q = String(text || '').trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearchOpen(false);
      return;
    }

    const directCoords = parseLatLngInput(q);
    if (directCoords) {
      applySelectedLocation(directCoords.latitude, directCoords.longitude, 18, 'search');
      setSearchResults([]);
      setSearchOpen(false);
      return;
    }

    setSearching(true);
    setSearchOpen(true);
    try {
      const biasLat = hasCoords ? latitude : null;
      const biasLng = hasCoords ? longitude : null;
      const results = await searchPlaces(q, biasLat, biasLng);
      setSearchResults(results);
    } finally {
      setSearching(false);
    }
  };

  const handleSearchInputChange = (val) => {
    setSearchQuery(val);
    clearTimeout(searchTimerRef.current);
    if (val.trim().length < 2) {
      setSearchResults([]);
      setSearchOpen(false);
      return;
    }
    const directCoords = parseLatLngInput(val);
    if (directCoords) {
      applySelectedLocation(directCoords.latitude, directCoords.longitude, 18, 'search');
      setSearchResults([]);
      setSearchOpen(false);
      return;
    }
    searchTimerRef.current = setTimeout(() => {
      runPlaceSearch(val);
    }, 350);
  };

  const handlePickResult = (item) => {
    setSearchQuery(item.name || item.label);
    setSearchOpen(false);
    setSearchResults([]);
    applySelectedLocation(item.latitude, item.longitude, 17, 'search');
  };

  const handleRecenterGps = async () => {
    setRecentering(true);
    try {
      const coords = await detectCurrentPosition();
      if (markerRef.current && mapRef.current) {
        markerRef.current.setLatLng([coords.latitude, coords.longitude]);
        mapRef.current.setView([coords.latitude, coords.longitude], 18, { animate: true });
      }
      if (onChangeRef.current) {
        onChangeRef.current({ ...coords, source: 'gps' });
      }
    } catch {
      // Leave existing map pin intact if GPS fails while recentering.
    } finally {
      setRecentering(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {/* Place / Pincode / Google Maps Link Search Bar */}
      <div style={{ position: 'relative' }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          backgroundColor: '#ffffff',
          border: '1.5px solid #cbd5e1',
          borderRadius: 10,
          padding: '4px 6px 4px 10px',
        }}>
          <span style={{ fontSize: '0.88rem', color: '#64748b' }}>🔍</span>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => handleSearchInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                clearTimeout(searchTimerRef.current);
                runPlaceSearch(searchQuery);
              }
            }}
            onFocus={() => {
              if (searchResults.length > 0) setSearchOpen(true);
            }}
            placeholder="Search area, market, pincode or paste Google Maps link"
            style={{
              flex: 1,
              minWidth: 0,
              border: 'none',
              outline: 'none',
              fontSize: '0.8rem',
              fontWeight: 600,
              color: '#0f172a',
              background: 'transparent',
              padding: '4px 0',
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSearchResults([]);
                setSearchOpen(false);
              }}
              aria-label="Clear place search"
              style={{
                border: 'none',
                background: '#f1f5f9',
                color: '#64748b',
                width: 22,
                height: 22,
                borderRadius: '50%',
                fontSize: '0.72rem',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              ✕
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              clearTimeout(searchTimerRef.current);
              runPlaceSearch(searchQuery);
            }}
            disabled={searching || searchQuery.trim().length < 2}
            style={{
              backgroundColor: '#0f172a',
              color: '#ffffff',
              border: 'none',
              borderRadius: 7,
              padding: '5px 9px',
              fontSize: '0.74rem',
              fontWeight: 800,
              cursor: searching ? 'wait' : 'pointer',
              opacity: searchQuery.trim().length < 2 ? 0.5 : 1,
            }}
          >
            {searching ? '…' : 'Find'}
          </button>
        </div>

        {searchOpen && (
          <div style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            left: 0,
            right: 0,
            zIndex: 1000,
            backgroundColor: '#ffffff',
            border: '1px solid #cbd5e1',
            borderRadius: 10,
            boxShadow: '0 10px 25px rgba(15, 23, 42, 0.18)',
            maxHeight: 190,
            overflowY: 'auto',
          }}>
            {searching && searchResults.length === 0 ? (
              <div style={{ padding: '10px 12px', fontSize: '0.78rem', color: '#64748b', fontWeight: 600 }}>
                Searching places…
              </div>
            ) : searchResults.length === 0 ? (
              <div style={{ padding: '10px 12px', fontSize: '0.76rem', color: '#64748b' }}>
                No places found. Try nearby market/city name, pincode, or paste a Google Maps link/coordinates.
              </div>
            ) : (
              searchResults.map((item, idx) => (
                <button
                  key={`${item.latitude}-${item.longitude}-${idx}`}
                  type="button"
                  onClick={() => handlePickResult(item)}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '8px 11px',
                    border: 'none',
                    borderBottom: idx === searchResults.length - 1 ? 'none' : '1px solid #f1f5f9',
                    background: '#ffffff',
                    cursor: 'pointer',
                    display: 'block',
                  }}
                >
                  <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#0f172a' }}>
                    📍 {item.name}
                  </div>
                  {item.subtitle && (
                    <div style={{ fontSize: '0.7rem', color: '#64748b', marginTop: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {item.subtitle}
                    </div>
                  )}
                </button>
              ))
            )}
          </div>
        )}
      </div>

      <div style={{ position: 'relative', borderRadius: 12, overflow: 'hidden', border: '1px solid #bbf7d0', backgroundColor: '#e2e8f0' }}>
        <div ref={containerRef} style={{ width: '100%', height }} />

        {/* Top-left hint */}
        <div style={{
          position: 'absolute',
          top: 8,
          left: 8,
          zIndex: 500,
          backgroundColor: 'rgba(15, 23, 42, 0.82)',
          color: '#ffffff',
          fontSize: '0.68rem',
          fontWeight: 700,
          padding: '4px 8px',
          borderRadius: 8,
          pointerEvents: 'none',
        }}>
          Drag pin or tap map to set exact gate
        </div>

        {/* Bottom-right map controls */}
        <div style={{ position: 'absolute', bottom: 8, right: 8, zIndex: 500, display: 'flex', gap: 6 }}>
          <button
            type="button"
            onClick={() => setIsSatellite(s => !s)}
            style={{
              backgroundColor: '#ffffff',
              color: '#0f172a',
              border: '1px solid #cbd5e1',
              borderRadius: 8,
              padding: '5px 9px',
              fontSize: '0.72rem',
              fontWeight: 800,
              cursor: 'pointer',
              boxShadow: '0 2px 6px rgba(0,0,0,0.18)',
            }}
          >
            {isSatellite ? '🗺️ Map' : '🛰️ Satellite'}
          </button>
          <button
            type="button"
            onClick={handleRecenterGps}
            disabled={recentering}
            style={{
              backgroundColor: '#ffffff',
              color: '#15803d',
              border: '1px solid #86efac',
              borderRadius: 8,
              padding: '5px 9px',
              fontSize: '0.72rem',
              fontWeight: 800,
              cursor: recentering ? 'wait' : 'pointer',
              boxShadow: '0 2px 6px rgba(0,0,0,0.18)',
            }}
          >
            {recentering ? '⏳' : '🎯 My GPS'}
          </button>
        </div>
      </div>
    </div>
  );
}
