import React, { useState, useEffect } from 'react';
import { cdnImage } from './utils/cloudinaryUrl.js';
import StorefrontIcon from './ui/StorefrontIcon.jsx';
import { getShopGoogleMapsUrl } from './utils/geolocation.js';

const BASE_URL = (import.meta.env.VITE_API_BASE || "https://darkslategrey-snail-415133.hostingersite.com");

export default function Nearby({ user, onSelectShop }) {
  const [shops, setShops] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const activePincode = user?.pincode || localStorage.getItem("packitout_guest_pincode");
    if (!activePincode) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    let reqSeq = 0;
    setLoading(true);

    // Non-blocking geolocation: fetch shops immediately with pincode, then re-sort with coordinates in background if granted
    const fetchShops = (qs = '', showLoading = true) => {
      const currentSeq = ++reqSeq;
      if (showLoading) setLoading(true);
      fetch(`${BASE_URL}/shops/all/${activePincode}${qs}`)
        .then(res => res.json())
        .then(data => {
          if (cancelled || currentSeq < reqSeq) return; // Ignore stale responses
          setShops(Array.isArray(data) ? data : []);
          if (showLoading) setLoading(false);
        })
        .catch(() => {
          if (!cancelled && currentSeq >= reqSeq && showLoading) setLoading(false);
        });
    };

    fetchShops('', true);

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (cancelled) return;
          const { latitude, longitude } = pos.coords;
          fetchShops(`?lat=${latitude}&lng=${longitude}`, false);
        },
        () => {}, // permission denied / unavailable / timeout - already fetched without coords
        { enableHighAccuracy: false, timeout: 5000, maximumAge: 5 * 60 * 1000 }
      );
    }

    return () => { cancelled = true; };
  }, [user]);

  // Format the distance the server attached. < 1 km shows in metres; else km
  // with one decimal. Walk time uses a flat 5 km/h walking pace — accurate
  // enough for "feels nearby" UX without needing a routing API.
  const formatDistance = (km) => {
    if (typeof km !== 'number' || !Number.isFinite(km)) return null;
    const distLabel = km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
    const walkMin = Math.max(1, Math.round((km / 5) * 60));
    return `${distLabel} · ~${walkMin} min walk`;
  };

  const activePincode = user?.pincode || localStorage.getItem("packitout_guest_pincode");
  const [guestInput, setGuestInput] = useState("");

  if (loading) return <div style={{ padding: '20px', textAlign: 'center' }}>Searching for local shops...</div>;
  if (!activePincode) return (
    <div style={{ padding: '40px 24px', textAlign: 'center', minHeight: '100vh', backgroundColor: '#f8fafc' }}>
      <style>{`
        @keyframes pio-pincode-pulse {
          0% { box-shadow: 0 0 0 0 rgba(22, 163, 74, 0.4); border-color: #16a34a; }
          70% { box-shadow: 0 0 0 10px rgba(22, 163, 74, 0); border-color: #cbd5e1; }
          100% { box-shadow: 0 0 0 0 rgba(22, 163, 74, 0); border-color: #cbd5e1; }
        }
        .pio-guide-pulse {
          animation: pio-pincode-pulse 2s infinite;
          transition: border-color 0.3s;
        }
        .pio-guide-pulse:focus {
          animation: none;
          border-color: #16a34a !important;
          box-shadow: 0 0 0 3px rgba(22, 163, 74, 0.2) !important;
        }
      `}</style>
      <div style={{ backgroundColor: '#fff', padding: '30px', borderRadius: '24px', boxShadow: '0 10px 30px rgba(0,0,0,0.05)' }}>
        <h2 style={{ margin: '0 0 10px 0', color: '#0f172a', fontSize: '1.4rem' }}>Find Shops Near You</h2>
        <p style={{ margin: '0 0 20px 0', color: '#64748b', fontSize: '0.9rem' }}>Enter your pincode to see available stores.</p>
        <style>{`
          @keyframes pio-bounce {
            0%, 100% { transform: translateY(0); }
            50% { transform: translateY(-5px); }
          }
          .pio-guide-arrow {
            animation: pio-bounce 1.5s infinite;
          }
        `}</style>
        <div className="pio-guide-arrow" style={{ textAlign: 'center', marginBottom: '8px', color: '#16a34a', fontWeight: '800', fontSize: '0.85rem' }}>
          Start here! 👇
        </div>
        <div style={{ position: 'relative' }}>
          <input 
            type="text" 
            placeholder="e.g. 110001" 
            className="pio-guide-pulse"
            value={guestInput}
            onChange={(e) => setGuestInput(e.target.value)}
            style={{ width: '100%', padding: '16px', borderRadius: '12px', border: '2px solid #cbd5e1', fontSize: '1.1rem', textAlign: 'center', marginBottom: '16px', outline: 'none', boxSizing: 'border-box' }}
          />
        </div>
        <button 
          onClick={() => {
            if(guestInput.trim().length >= 5) {
              localStorage.setItem("packitout_guest_pincode", guestInput.trim());
              window.location.reload();
            }
          }}
          style={{ width: '100%', padding: '16px', backgroundColor: '#16a34a', color: '#fff', border: 'none', borderRadius: '12px', fontSize: '1.05rem', fontWeight: '800', cursor: 'pointer', transition: 'transform 0.1s' }}
          onMouseDown={(e) => e.currentTarget.style.transform = 'scale(0.98)'}
          onMouseUp={(e) => e.currentTarget.style.transform = 'scale(1)'}
        >
          View Shops
        </button>
      </div>
    </div>
  );

  return (
    <div style={{ padding: '16px 14px 28px', background: 'linear-gradient(180deg, #f8fafc 0%, #f3f4f6 220px)', minHeight: '100vh' }}>
      {/* Header */}
      <div style={{ marginBottom: '14px' }}>
        <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#16a34a', letterSpacing: '0.6px', textTransform: 'uppercase', marginBottom: '2px' }}>
          Near you · {activePincode}
        </div>
        <h2 style={{ fontSize: '1.45rem', fontWeight: 900, color: '#0f172a', margin: 0, letterSpacing: '-0.4px' }}>
          Shops around the corner
        </h2>
        <div style={{ fontSize: '0.82rem', color: '#64748b', fontWeight: 600, marginTop: '4px' }}>
          {shops.length > 0 ? `${shops.length} ${shops.length === 1 ? 'shop' : 'shops'} ready for pickup & delivery` : 'Looking for stores near you'}
        </div>
      </div>

      {/* THE GRID */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(2, 1fr)',
        gap: '14px'
      }}>
        {shops.map(shop => {
          const initial = (shop.name || '?').trim().charAt(0).toUpperCase();
          const rating = Number(shop.rating) || 5.0;
          const distanceLabel = formatDistance(shop.distanceKm) || shop.distance;
          const mapsUrl = getShopGoogleMapsUrl(shop);
          return (
            <div
              key={shop._id}
              role="button"
              tabIndex={0}
              className="pio-joyride-shop"
              onClick={() => onSelectShop(shop)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectShop(shop);
                }
              }}
              style={{
                textAlign: 'left',
                padding: 0,
                backgroundColor: '#fff',
                borderRadius: '18px',
                overflow: 'hidden',
                boxShadow: '0 6px 18px rgba(15, 23, 42, 0.06)',
                border: '1px solid #e5e7eb',
                cursor: 'pointer',
                transition: 'transform 0.12s ease, box-shadow 0.12s ease',
                display: 'flex',
                flexDirection: 'column',
              }}
              onMouseDown={(e) => { e.currentTarget.style.transform = 'scale(0.98)'; }}
              onMouseUp={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
              onTouchStart={(e) => { e.currentTarget.style.transform = 'scale(0.98)'; }}
              onTouchEnd={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
            >
              {/* Image / fallback */}
              <div style={{ height: '128px', position: 'relative', overflow: 'hidden' }}>
                {shop.shopImage ? (
                  <img
                    src={cdnImage(shop.shopImage, 500)}
                    loading="lazy"
                    decoding="async"
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    alt={shop.name}
                  />
                ) : (
                  <div style={{
                    width: '100%', height: '100%',
                    background: 'linear-gradient(135deg, #dcfce7 0%, #bbf7d0 60%, #86efac 100%)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    position: 'relative',
                  }}>
                    <div style={{
                      position: 'absolute', inset: 0,
                      background: 'radial-gradient(circle at 30% 20%, rgba(255,255,255,0.5), transparent 55%)',
                    }} />
                    <div style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      width: '64px', height: '64px',
                      borderRadius: '50%',
                      background: 'rgba(255,255,255,0.85)',
                      boxShadow: '0 4px 14px rgba(22, 163, 74, 0.18)',
                      position: 'relative',
                    }}>
                      <span style={{ fontSize: '1.7rem', fontWeight: 900, color: '#15803d', lineHeight: 1 }}>{initial}</span>
                      <span style={{
                        position: 'absolute', bottom: '-4px', right: '-4px',
                        background: '#16a34a', borderRadius: '50%', padding: '4px',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        boxShadow: '0 2px 6px rgba(22,163,74,0.35)',
                      }}>
                        <StorefrontIcon size={14} color="#fff" accent="#bbf7d0" />
                      </span>
                    </div>
                  </div>
                )}

                {/* Open/Closed pill */}
                <div style={{
                  position: 'absolute', top: '8px', left: '8px',
                  display: 'inline-flex', alignItems: 'center', gap: '4px',
                  backgroundColor: shop.isOpen ? 'rgba(22,163,74,0.95)' : 'rgba(220,38,38,0.95)',
                  color: 'white', fontSize: '0.62rem', fontWeight: 900,
                  padding: '4px 8px', borderRadius: '999px',
                  letterSpacing: '0.4px',
                  backdropFilter: 'blur(4px)',
                }}>
                  <span style={{
                    width: '6px', height: '6px', borderRadius: '50%',
                    background: '#fff',
                    boxShadow: shop.isOpen ? '0 0 0 2px rgba(255,255,255,0.35)' : 'none',
                  }} />
                  {shop.isOpen ? 'OPEN NOW' : 'CLOSED'}
                </div>

                {/* ETA pill */}
                <div style={{
                  position: 'absolute', bottom: '8px', right: '8px',
                  backgroundColor: 'rgba(15,23,42,0.78)',
                  color: '#fff',
                  fontSize: '0.62rem', fontWeight: 800,
                  padding: '4px 8px', borderRadius: '999px',
                  letterSpacing: '0.3px',
                  backdropFilter: 'blur(4px)',
                  display: 'inline-flex', alignItems: 'center', gap: '4px',
                }}>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="9" />
                    <polyline points="12 7 12 12 15 14" />
                  </svg>
                  {(shop.deliveryEnabledByAdmin && shop.deliveryActive)
                    ? `🛵 ~${shop.deliveryEstimatedMins || 30} min`
                    : (shop.deliveryEta || '15-20 min')}
                </div>
              </div>

              {/* Info */}
              <div style={{ padding: '11px 12px 12px' }}>
                <div style={{
                  fontWeight: 800, fontSize: '0.95rem', color: '#0f172a',
                  marginBottom: '4px',
                  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                  letterSpacing: '-0.2px',
                }}>
                  {shop.name}
                </div>
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px',
                  fontSize: '0.72rem', color: '#64748b', fontWeight: 700,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 }}>
                    <span style={{
                      display: 'inline-flex', alignItems: 'center', gap: '3px',
                      background: '#f0fdf4', color: '#15803d',
                      padding: '2px 7px', borderRadius: '999px',
                      border: '1px solid #bbf7d0',
                      flexShrink: 0,
                    }}>
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="#15803d" aria-hidden="true">
                        <path d="M12 2l2.9 6.6 7.1.6-5.4 4.7 1.7 7-6.3-3.9-6.3 3.9 1.7-7L2 9.2l7.1-.6L12 2z" />
                      </svg>
                      {rating.toFixed(1)}
                    </span>
                    {distanceLabel ? (
                      <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {distanceLabel}
                      </span>
                    ) : (
                      <span style={{ color: '#16a34a' }}>Local store</span>
                    )}
                  </div>
                  {mapsUrl && (
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      title={`Open ${shop.name} in Google Maps`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px',
                        padding: '3px 7px',
                        borderRadius: '999px',
                        backgroundColor: '#eff6ff',
                        color: '#1d4ed8',
                        border: '1px solid #bfdbfe',
                        fontSize: '0.66rem',
                        fontWeight: 800,
                        textDecoration: 'none',
                        flexShrink: 0,
                      }}
                    >
                      🗺️ Map
                    </a>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {shops.length === 0 && (
        <div style={{
          textAlign: 'center', padding: '50px 20px',
          color: '#64748b',
          background: '#fff',
          border: '1px dashed #e2e8f0',
          borderRadius: '16px',
          marginTop: '20px',
        }}>
          <div style={{ display: 'inline-flex', padding: '14px', borderRadius: '50%', background: '#f0fdf4', marginBottom: '12px' }}>
            <StorefrontIcon size={32} color="#16a34a" />
          </div>
          <div style={{ fontWeight: 800, color: '#0f172a', marginBottom: '4px' }}>No shops yet in your area</div>
          <div style={{ fontSize: '0.85rem', fontWeight: 600 }}>We're onboarding stores near {activePincode}. Check back soon!</div>
        </div>
      )}
    </div>
  );
}
