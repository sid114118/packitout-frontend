import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from './ui/DialogProvider.jsx';
import { userFetch, BASE_URL } from './utils/api.js';
import { triggerShopWelcome } from './utils/shopWelcome.js';
import { cdnImage, handleImageError } from './utils/cloudinaryUrl.js';
import StorefrontIcon from './ui/StorefrontIcon.jsx';
import zeepzyLogo from './assets/zeepzy-logo.png';

function formatShopDistance(km) {
  if (typeof km !== 'number' || !Number.isFinite(km)) return null;
  const distLabel = km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
  const walkMin = Math.max(1, Math.round((km / 5) * 60));
  return `${distLabel} · ~${walkMin}m`;
}

export default function Header({ user, onUserUpdate, embedded = false }) {
  const toast = useToast();
  const [isChanging, setIsChanging] = useState(false);
  const [pincode, setPincode] = useState("");
  const [searchedPincode, setSearchedPincode] = useState("");
  const [shops, setShops] = useState([]);
  const [loadingShops, setLoadingShops] = useState(false);
  const [selectedShopId, setSelectedShopId] = useState("");
  const [hasSearched, setHasSearched] = useState(false);
  const [isSavingShop, setIsSavingShop] = useState(false);
  const pincodeInputRef = useRef(null);
  const [deliveryInfo, setDeliveryInfo] = useState(() => {
    try {
      if (user?.primaryShop && typeof user.primaryShop === 'object') {
        if (user.primaryShop.deliveryEnabledByAdmin && user.primaryShop.deliveryActive) {
          return { active: true, mins: user.primaryShop.deliveryEstimatedMins || 30 };
        }
      }
    } catch {}
    return null;
  });
  // 🟢 Check if shop is open
  const isShopOpen = user?.primaryShop?.isOpen !== false; 

  const isValidPincode = /^\d{6}$/.test(pincode);

  const currentPrimaryShopId = (() => {
    if (user?.primaryShop) {
      return typeof user.primaryShop === 'object' ? user.primaryShop._id : user.primaryShop;
    }
    try { return localStorage.getItem("packitout_guest_shop_id") || ""; } catch { return ""; }
  })();

  useEffect(() => {
    if (!isChanging) return;
    const t = setTimeout(() => pincodeInputRef.current?.focus(), 80);

    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverscroll = document.body.style.overscrollBehavior;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overscrollBehavior = 'none';

    return () => {
      clearTimeout(t);
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overscrollBehavior = prevBodyOverscroll;
    };
  }, [isChanging]);

  const handleFindShops = async () => {
    if (!isValidPincode || loadingShops) return;
    setLoadingShops(true);
    setHasSearched(false);
    setSearchedPincode(pincode);

    try {
      const res = await fetch(`${BASE_URL}/shops/all/${pincode}`);
      const data = await res.json();
      const list = Array.isArray(data) ? data : [];
      setShops(list);
      if (list.length > 0) {
        const hasCurrent = currentPrimaryShopId && list.some(s => s._id === currentPrimaryShopId);
        setSelectedShopId(hasCurrent ? currentPrimaryShopId : list[0]._id);
      } else {
        setSelectedShopId("");
      }

      // If geolocation is already granted, silently re-fetch sorted with distance
      if (list.length > 1 && navigator.permissions?.query && navigator.geolocation) {
        navigator.permissions.query({ name: 'geolocation' }).then(perm => {
          if (perm.state === 'granted') {
            navigator.geolocation.getCurrentPosition(
              (pos) => {
                const { latitude, longitude } = pos.coords;
                fetch(`${BASE_URL}/shops/all/${pincode}?lat=${latitude}&lng=${longitude}`)
                  .then(r => (r.ok ? r.json() : null))
                  .then(sorted => {
                    if (Array.isArray(sorted) && sorted.length > 0) setShops(sorted);
                  })
                  .catch(() => {});
              },
              () => {},
              { enableHighAccuracy: false, timeout: 3000, maximumAge: 5 * 60 * 1000 }
            );
          }
        }).catch(() => {});
      }
    } catch (err) {
      console.log("Error finding shops", err);
      toast("Could not load shops. Check your connection.", 'error');
    }

    setLoadingShops(false);
    setHasSearched(true);
  };

  const handleSaveShop = async (shopOverrideId) => {
    const targetId = typeof shopOverrideId === 'string' ? shopOverrideId : selectedShopId;
    if (!targetId || isSavingShop) return;
    setIsSavingShop(true);
    const chosenShop = shops.find(s => s._id === targetId);
    const effectivePin = chosenShop?.pincode || searchedPincode || pincode;

    try {
      if (!user) {
        localStorage.setItem("packitout_guest_shop_id", targetId);
        localStorage.setItem("packitout_guest_pincode", effectivePin);
        const shopName = chosenShop?.name || "Guest Shop";
        localStorage.setItem("packitout_guest_shop_name", shopName);
        setActiveShopName(shopName);
        if (chosenShop?.deliveryEnabledByAdmin && chosenShop?.deliveryActive) {
          setDeliveryInfo({ active: true, mins: chosenShop.deliveryEstimatedMins || 30 });
        } else {
          setDeliveryInfo(null);
        }
        setIsChanging(false);
        setShops([]);
        setHasSearched(false);
        window.dispatchEvent(new CustomEvent('PACKITOUT_SHOP_CHANGED', {
          detail: {
            shopId: targetId,
            pincode: effectivePin,
            shopName,
            deliveryEnabledByAdmin: chosenShop?.deliveryEnabledByAdmin,
            deliveryActive: chosenShop?.deliveryActive,
            deliveryEstimatedMins: chosenShop?.deliveryEstimatedMins,
          }
        }));
        triggerShopWelcome({
          name: shopName,
          pincode: effectivePin,
          isOpen: chosenShop?.isOpen,
          shopImage: chosenShop?.shopImage
        });
        return;
      }

      const res = await userFetch(user, `/users/${user._id}`, {
        method: "PATCH",
        body: JSON.stringify({ pincode: effectivePin, primaryShop: targetId })
      });
      if (!res.ok) {
        if (res.status === 401) {
          toast("Session expired. Please log in again.", 'error');
        } else {
          const errData = await res.json().catch(() => ({}));
          toast(errData?.error || "Could not save shop. Try again.", 'error');
        }
        return;
      }
      const updatedUser = await res.json();
      // server response strips sessionToken — preserve it.
      const next = { ...updatedUser, sessionToken: user.sessionToken };

      // App.jsx always passes onUserUpdate; the bare localStorage fallback
      // would desync React state, so we no-op in that case.
      if (onUserUpdate) onUserUpdate(next, { clearCart: true });

      const shopName = next.primaryShop?.name || chosenShop?.name || "Your Store";
      setActiveShopName(shopName);
      if (chosenShop?.deliveryEnabledByAdmin && chosenShop?.deliveryActive) {
        setDeliveryInfo({ active: true, mins: chosenShop.deliveryEstimatedMins || 30 });
      } else {
        setDeliveryInfo(null);
      }
      setIsChanging(false);
      setShops([]);
      setHasSearched(false);
      triggerShopWelcome({
        name: shopName,
        pincode: effectivePin,
        isOpen: next.primaryShop?.isOpen ?? chosenShop?.isOpen,
        shopImage: chosenShop?.shopImage || next.primaryShop?.shopImage
      });
      toast("Primary shop updated");
    } catch (err) {
      console.log("Error saving shop", err);
      toast("Could not save shop. Try again.", 'error');
    } finally {
      setIsSavingShop(false);
    }
  };

  const [activeShopName, setActiveShopName] = useState("");

  useEffect(() => {
    // 1. Determine the name if we already have it
    let resolvedName = "";
    if (user && user.primaryShop && typeof user.primaryShop === 'object' && user.primaryShop.name) {
      resolvedName = user.primaryShop.name;
    } else if (!user) {
      resolvedName = localStorage.getItem("packitout_guest_shop_name") || "";
    }
    
    // 2. If we have the name, set it and we are done.
    if (resolvedName) {
      setActiveShopName(resolvedName);
      return;
    }

    // 3. If we DON'T have the name, but we have an ID, fetch it!
    let targetShopId = null;
    if (user && user.primaryShop) {
      targetShopId = typeof user.primaryShop === 'object' ? user.primaryShop._id : user.primaryShop;
    } else {
      targetShopId = localStorage.getItem("packitout_guest_shop_id");
    }

    if (targetShopId) {
      fetch(`${BASE_URL}/shops/${targetShopId}/checkout-info`)
        .then(res => (res.ok ? res.json() : fetch(`${BASE_URL}/shops/${targetShopId}/menu/lean`).then(r => r.json())))
        .then(data => {
          if (data && data.name) {
            if (!user) localStorage.setItem("packitout_guest_shop_name", data.name);
            setActiveShopName(data.name);
            if (data.deliveryEnabledByAdmin && data.deliveryActive) {
              setDeliveryInfo({ active: true, mins: data.deliveryEstimatedMins || 30 });
            } else {
              setDeliveryInfo(null);
            }
          }
        })
        .catch(console.error);
    }
  }, [user]);

  useEffect(() => {
    const handleShopChanged = (e) => {
      const detail = e.detail || {};
      if (detail.shopName) {
        setActiveShopName(detail.shopName);
      } else if (!user) {
        const storedName = localStorage.getItem("packitout_guest_shop_name") || "";
        setActiveShopName(storedName);
        if (!storedName && detail.shopId) {
          fetch(`${BASE_URL}/shops/${detail.shopId}/checkout-info`)
            .then(res => (res.ok ? res.json() : fetch(`${BASE_URL}/shops/${detail.shopId}/menu/lean`).then(r => r.json())))
            .then(data => {
              if (data && data.name) {
                localStorage.setItem("packitout_guest_shop_name", data.name);
                if (!detail.pincode && data.pincode && !localStorage.getItem("packitout_guest_pincode")) {
                  localStorage.setItem("packitout_guest_pincode", data.pincode);
                }
                setActiveShopName(data.name);
                if (data.deliveryEnabledByAdmin && data.deliveryActive) {
                  setDeliveryInfo({ active: true, mins: data.deliveryEstimatedMins || 30 });
                } else {
                  setDeliveryInfo(null);
                }
              }
            })
            .catch(console.error);
        }
      }
      if (detail.deliveryEnabledByAdmin !== undefined) {
        if (detail.deliveryEnabledByAdmin && detail.deliveryActive) {
          setDeliveryInfo({ active: true, mins: detail.deliveryEstimatedMins || 30 });
        } else {
          setDeliveryInfo(null);
        }
      }
    };
    window.addEventListener('PACKITOUT_SHOP_CHANGED', handleShopChanged);
    return () => window.removeEventListener('PACKITOUT_SHOP_CHANGED', handleShopChanged);
  }, [user]);

  const activePincode = user?.pincode || localStorage.getItem("packitout_guest_pincode");
  const hasLocation = activeShopName || activePincode;
  const topText = hasLocation ? "Shopping from" : "No location";
  const bottomText = activeShopName ? activeShopName : activePincode ? `Pincode: ${activePincode}` : "Select a shop";

  // Removed position: 'sticky' and top: 0 so App.jsx can control the animation!
  return (
    <header
      style={{
        background: embedded ? 'transparent' : 'linear-gradient(180deg, #15803d 0%, #16a34a 100%)',
        position: 'relative',
        zIndex: isChanging ? 1002 : 1000,
        boxShadow: embedded || isChanging ? 'none' : '0 4px 14px rgba(21, 128, 61, 0.16)'
      }}
    >
      
      <div style={{ padding: embedded ? '12px 16px 8px' : '12px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>

        {/* LEFT: Stacked Brand Logo + Shop Location Button */}
        <div
          onClick={() => setIsChanging(!isChanging)}
          role="button"
          tabIndex={0}
          aria-expanded={isChanging}
          className="pio-press"
          style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', flex: 1, minWidth: 0 }}
        >
          <div style={{ width: '38px', height: '38px', borderRadius: '12px', backgroundColor: '#ffffff', border: '1px solid rgba(255, 255, 255, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, overflow: 'hidden', boxShadow: '0 2px 8px rgba(0, 0, 0, 0.14)' }}>
            <img src={zeepzyLogo} alt="Zeepzy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0, flex: 1 }}>

            {/* Top row: Shopping From + OPEN Badge */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontSize: '0.68rem', color: 'rgba(255, 255, 255, 0.88)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                {topText}
              </span>
              {activeShopName && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.6rem', padding: '2px 7px', borderRadius: '999px', backgroundColor: '#ffffff', color: isShopOpen ? '#15803d' : '#b91c1c', fontWeight: 800, letterSpacing: '0.3px', boxShadow: '0 1px 2px rgba(0, 0, 0, 0.08)' }}>
                  <span style={{ width: '5px', height: '5px', borderRadius: '50%', background: isShopOpen ? '#16a34a' : '#dc2626' }} />
                  {isShopOpen ? 'OPEN' : 'CLOSED'}
                </span>
              )}
            </div>

            {/* Bottom row: Shop Name + chevron */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#ffffff', fontWeight: 800, fontSize: '1rem', marginTop: '2px', minWidth: 0 }}>
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, letterSpacing: '-0.2px' }}>
                {bottomText}
              </span>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, transform: isChanging ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s ease' }}>
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </div>
          </div>
        </div>

        {/* RIGHT: Delivery pill badge & Profile Avatar */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          {deliveryInfo?.active && (
            <div
              title={`Home delivery available in ~${deliveryInfo.mins || 30} mins`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '6px 10px',
                borderRadius: '999px',
                backgroundColor: '#ffffff',
                color: '#15803d',
                fontSize: '0.72rem',
                fontWeight: 800,
                boxShadow: '0 2px 6px rgba(0, 0, 0, 0.1)',
                letterSpacing: '0.2px'
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="6" cy="17.5" r="2.5" />
                <circle cx="18.5" cy="17.5" r="2.5" />
                <rect x="3" y="9" width="5" height="4" rx="0.8" />
                <path d="M3.5 15.5c.8-1.3 2-2 3.8-2H11v4h4.2l2.1-7.5" />
                <path d="M14.2 6.5h2.3l2 8.5" />
              </svg>
              <span>~{deliveryInfo.mins || 30}m</span>
            </div>
          )}

          <button
            onClick={() => window.location.hash = "#account"}
            aria-label="My profile"
            className="pio-press"
            style={{ width: '40px', height: '40px', backgroundColor: 'rgba(255, 255, 255, 0.16)', borderRadius: '50%', display: 'flex', justifyContent: 'center', alignItems: 'center', cursor: 'pointer', border: '1px solid rgba(255, 255, 255, 0.24)', flexShrink: 0, padding: 0 }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="7.5" r="3.75" />
              <path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" />
            </svg>
          </button>
        </div>
      </div>

      {/* 🌑 DIM & BLUR BACKDROP OVER HOME PAGE */}
      {isChanging && typeof document !== 'undefined' && createPortal(
        <div
          onClick={() => setIsChanging(false)}
          aria-hidden="true"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            backgroundColor: 'rgba(0, 0, 0, 0.56)',
            backdropFilter: 'blur(6px)',
            WebkitBackdropFilter: 'blur(6px)',
            touchAction: 'none',
            animation: 'pioBackdropFade 0.2s ease-out',
          }}
        >
          <style>{`@keyframes pioBackdropFade { from { opacity: 0; } to { opacity: 1; } }`}</style>
        </div>,
        document.body
      )}

      {/* 🔍 EXPANDING SHOP SELECTOR */}
      {isChanging && (() => {
        const selectedShop = shops.find(s => s._id === selectedShopId);
        return (
          <div style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            right: 0,
            zIndex: 1002,
            backgroundColor: '#ffffff',
            padding: '16px 16px 18px',
            borderTop: '1px solid #f1f5f9',
            borderBottom: '1px solid #e2e8f0',
            borderRadius: '0 0 22px 22px',
            boxShadow: '0 22px 48px -12px rgba(0, 0, 0, 0.35)',
            animation: 'pioHeaderPanelSlide 0.24s cubic-bezier(0.16, 1, 0.3, 1)',
            boxSizing: 'border-box',
          }}>
            <style>{`
              @keyframes pioHeaderPanelSlide {
                from { opacity: 0; transform: translateY(-10px); }
                to { opacity: 1; transform: translateY(0); }
              }
              @keyframes pioShopCardIn {
                from { opacity: 0; transform: translateY(10px) scale(0.98); }
                to { opacity: 1; transform: translateY(0) scale(1); }
              }
              @keyframes pioPulseDot {
                0%, 100% { box-shadow: 0 0 0 0 rgba(22, 163, 74, 0.45); }
                50% { box-shadow: 0 0 0 4px rgba(22, 163, 74, 0); }
              }
              .pio-shop-card {
                transition: transform 0.16s ease, box-shadow 0.18s ease, border-color 0.18s ease, background 0.18s ease;
              }
              .pio-shop-card:hover {
                transform: translateY(-2px);
                box-shadow: 0 10px 24px -8px rgba(15, 23, 42, 0.14) !important;
                border-color: #86efac !important;
              }
              .pio-shop-card:active {
                transform: scale(0.985);
              }
              .pio-shop-scroll::-webkit-scrollbar {
                width: 6px;
              }
              .pio-shop-scroll::-webkit-scrollbar-thumb {
                background: #cbd5e1;
                border-radius: 999px;
              }
            `}</style>

            {/* Panel Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <div>
                <div style={{ fontSize: '0.95rem', color: '#0f172a', fontWeight: 800, letterSpacing: '-0.2px' }}>
                  Select your local store
                </div>
                <div style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 500, marginTop: '2px' }}>
                  Enter your 6-digit pincode to view all shops near you
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsChanging(false)}
                aria-label="Close store selector"
                className="pio-press"
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '50%',
                  border: '1px solid #e2e8f0',
                  background: '#f8fafc',
                  color: '#475569',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            {/* Pincode Search Row */}
            <div style={{ display: 'flex', gap: '8px', marginBottom: (shops.length > 0 || loadingShops || hasSearched) ? '14px' : '2px' }}>
              <div style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '0 12px',
                borderRadius: '12px',
                border: isValidPincode ? '1.5px solid #ff4757' : '1.5px solid #cbd5e1',
                backgroundColor: '#f8fafc',
                transition: 'border-color 0.18s ease, box-shadow 0.18s ease',
                boxShadow: isValidPincode ? '0 0 0 3px rgba(255, 71, 87, 0.14)' : 'none',
              }}>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={isValidPincode ? '#ff4757' : '#64748b'} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
                  <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                  <circle cx="12" cy="10" r="3" />
                </svg>
                <input
                  ref={pincodeInputRef}
                  type="tel"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  placeholder="Enter 6-digit pincode (e.g. 110001)"
                  value={pincode}
                  onChange={e => {
                    setPincode(e.target.value.replace(/\D/g, ''));
                    setHasSearched(false);
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && isValidPincode && !loadingShops) {
                      handleFindShops();
                    }
                  }}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    padding: '12px 0',
                    border: 'none',
                    outline: 'none',
                    backgroundColor: 'transparent',
                    fontSize: '0.95rem',
                    fontWeight: 700,
                    color: '#0f172a',
                    letterSpacing: pincode ? '0.6px' : 'normal',
                  }}
                />
                {pincode.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setPincode("");
                      setShops([]);
                      setHasSearched(false);
                      setSelectedShopId("");
                      pincodeInputRef.current?.focus();
                    }}
                    aria-label="Clear pincode"
                    style={{
                      background: '#e2e8f0',
                      border: 'none',
                      borderRadius: '50%',
                      width: '20px',
                      height: '20px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                      color: '#475569',
                      padding: 0,
                      flexShrink: 0,
                    }}
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden="true">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handleFindShops}
                disabled={!isValidPincode || loadingShops}
                className="pio-press"
                style={{
                  background: (isValidPincode && !loadingShops)
                    ? 'linear-gradient(135deg, #ff6b6b 0%, #ff4757 100%)'
                    : '#cbd5e1',
                  color: '#ffffff',
                  border: 'none',
                  padding: '0 20px',
                  borderRadius: '12px',
                  fontWeight: 800,
                  cursor: (isValidPincode && !loadingShops) ? 'pointer' : 'not-allowed',
                  fontSize: '0.92rem',
                  boxShadow: (isValidPincode && !loadingShops) ? '0 6px 16px -4px rgba(255, 71, 87, 0.45)' : 'none',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  flexShrink: 0,
                  transition: 'all 0.18s ease',
                }}
              >
                {loadingShops ? (
                  <>
                    <span className="pio-spinner" style={{ width: '15px', height: '15px', borderWidth: '2px', borderColor: 'rgba(255,255,255,0.35)', borderTopColor: '#fff' }} aria-hidden="true" />
                    <span>Finding</span>
                  </>
                ) : (
                  <>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="11" cy="11" r="7" />
                      <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    </svg>
                    <span>Find</span>
                  </>
                )}
              </button>
            </div>

            {/* Loading Skeletons */}
            {loadingShops && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: '10px', marginTop: '4px' }}>
                {[0, 1, 2].map(i => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px', borderRadius: '16px', border: '1px solid #e2e8f0', background: '#f8fafc' }}>
                    <div className="skeleton-shimmer" style={{ width: '54px', height: '54px', borderRadius: '14px', backgroundColor: '#e2e8f0', flexShrink: 0 }} />
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '7px' }}>
                      <div className="skeleton-shimmer" style={{ width: '65%', height: '14px', borderRadius: '6px', backgroundColor: '#e2e8f0' }} />
                      <div className="skeleton-shimmer" style={{ width: '45%', height: '12px', borderRadius: '6px', backgroundColor: '#e2e8f0' }} />
                      <div className="skeleton-shimmer" style={{ width: '80%', height: '11px', borderRadius: '6px', backgroundColor: '#e2e8f0' }} />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Expanded Beautiful Shop Cards */}
            {!loadingShops && shops.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '2px 2px 0' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '0.78rem', fontWeight: 800, color: '#0f172a', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                      Stores in {searchedPincode || pincode}
                    </span>
                    <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#15803d', backgroundColor: '#dcfce7', padding: '2px 8px', borderRadius: '999px' }}>
                      {shops.length} {shops.length === 1 ? 'shop' : 'shops'}
                    </span>
                  </div>
                  <span style={{ fontSize: '0.74rem', color: '#64748b', fontWeight: 600 }}>
                    Tap a shop to select
                  </span>
                </div>

                <div
                  className="pio-shop-scroll"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(255px, 1fr))',
                    gap: '10px',
                    maxHeight: '48vh',
                    overflowY: 'auto',
                    overscrollBehavior: 'contain',
                    WebkitOverflowScrolling: 'touch',
                    padding: '2px 2px 4px',
                  }}
                >
                  {shops.map((s, idx) => {
                    const isSelected = s._id === selectedShopId;
                    const isCurrent = s._id === currentPrimaryShopId;
                    const isOpen = s.isOpen !== false;
                    const initial = (s.name || '?').trim().charAt(0).toUpperCase();
                    const rating = Number(s.rating) || 5.0;
                    const distLabel = formatShopDistance(s.distanceKm);
                    const hasDelivery = Boolean(s.deliveryEnabledByAdmin && s.deliveryActive);

                    return (
                      <button
                        key={s._id}
                        type="button"
                        onClick={() => setSelectedShopId(s._id)}
                        className="pio-shop-card"
                        style={{
                          appearance: 'none',
                          textAlign: 'left',
                          width: '100%',
                          padding: '12px',
                          borderRadius: '16px',
                          border: isSelected ? '2px solid #16a34a' : '1.5px solid #e2e8f0',
                          background: isSelected
                            ? 'linear-gradient(135deg, #f0fdf4 0%, #ffffff 70%)'
                            : '#ffffff',
                          boxShadow: isSelected
                            ? '0 8px 20px -6px rgba(22, 163, 74, 0.25)'
                            : '0 2px 8px rgba(15, 23, 42, 0.04)',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '12px',
                          position: 'relative',
                          animation: `pioShopCardIn 0.26s cubic-bezier(0.16, 1, 0.3, 1) ${Math.min(idx * 45, 270)}ms both`,
                        }}
                      >
                        {/* Shop Image or Gradient Emblem */}
                        <div style={{ position: 'relative', width: '56px', height: '56px', flexShrink: 0 }}>
                          {s.shopImage ? (
                            <img
                              src={cdnImage(s.shopImage, 200)}
                              onError={handleImageError}
                              alt={s.name}
                              style={{
                                width: '56px',
                                height: '56px',
                                borderRadius: '14px',
                                objectFit: 'cover',
                                border: '1px solid rgba(15, 23, 42, 0.08)',
                              }}
                            />
                          ) : (
                            <div style={{
                              width: '56px',
                              height: '56px',
                              borderRadius: '14px',
                              background: isOpen
                                ? 'linear-gradient(135deg, #dcfce7 0%, #86efac 100%)'
                                : 'linear-gradient(135deg, #f1f5f9 0%, #e2e8f0 100%)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: isOpen ? '#15803d' : '#64748b',
                              fontWeight: 900,
                              fontSize: '1.35rem',
                              boxShadow: isOpen ? 'inset 0 1px 0 rgba(255,255,255,0.6)' : 'none',
                            }}>
                              {initial}
                              <span style={{
                                position: 'absolute',
                                bottom: '-3px',
                                right: '-3px',
                                width: '22px',
                                height: '22px',
                                borderRadius: '50%',
                                background: '#ffffff',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                boxShadow: '0 2px 6px rgba(15, 23, 42, 0.14)',
                              }}>
                                <StorefrontIcon size={13} color={isOpen ? '#16a34a' : '#64748b'} />
                              </span>
                            </div>
                          )}
                        </div>

                        {/* Shop Info */}
                        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '5px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                            <span style={{
                              fontWeight: 800,
                              fontSize: '0.94rem',
                              color: '#0f172a',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              letterSpacing: '-0.2px',
                            }}>
                              {s.name}
                            </span>
                            {isCurrent && (
                              <span style={{
                                fontSize: '0.6rem',
                                fontWeight: 800,
                                color: '#1d4ed8',
                                backgroundColor: '#dbeafe',
                                padding: '2px 6px',
                                borderRadius: '999px',
                                flexShrink: 0,
                                letterSpacing: '0.3px',
                              }}>
                                CURRENT
                              </span>
                            )}
                          </div>

                          {/* Status, Rating & Delivery Pills */}
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '5px' }}>
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontSize: '0.64rem',
                              fontWeight: 800,
                              padding: '2px 7px',
                              borderRadius: '999px',
                              backgroundColor: isOpen ? '#dcfce7' : '#fee2e2',
                              color: isOpen ? '#15803d' : '#b91c1c',
                              letterSpacing: '0.3px',
                            }}>
                              <span style={{
                                width: '5px',
                                height: '5px',
                                borderRadius: '50%',
                                background: isOpen ? '#16a34a' : '#dc2626',
                                animation: isOpen ? 'pioPulseDot 2s infinite' : 'none',
                              }} />
                              {isOpen ? 'OPEN' : 'CLOSED'}
                            </span>

                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '2px',
                              fontSize: '0.66rem',
                              fontWeight: 800,
                              padding: '2px 7px',
                              borderRadius: '999px',
                              backgroundColor: '#fffbeb',
                              color: '#b45309',
                              border: '1px solid #fde68a',
                            }}>
                              ★ {rating.toFixed(1)}
                            </span>

                            {hasDelivery && (
                              <span style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontSize: '0.66rem',
                                fontWeight: 700,
                                padding: '2px 7px',
                                borderRadius: '999px',
                                backgroundColor: '#ecfeff',
                                color: '#0e7490',
                                border: '1px solid #cffafe',
                              }}>
                                🛵 ~{s.deliveryEstimatedMins || 30}m
                              </span>
                            )}

                            {distLabel && (
                              <span style={{
                                fontSize: '0.66rem',
                                fontWeight: 700,
                                color: '#475569',
                              }}>
                                {distLabel}
                              </span>
                            )}
                          </div>

                          {/* Address / Pincode */}
                          <div style={{
                            fontSize: '0.74rem',
                            color: '#64748b',
                            fontWeight: 500,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}>
                            {s.fullAddress ? `${s.fullAddress} · ${s.pincode || pincode}` : `Pincode ${s.pincode || pincode} · Ready for pickup`}
                          </div>
                        </div>

                        {/* Selection Radio/Check Circle */}
                        <div style={{
                          width: '24px',
                          height: '24px',
                          borderRadius: '50%',
                          border: isSelected ? 'none' : '2px solid #cbd5e1',
                          background: isSelected ? '#16a34a' : '#ffffff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                          transition: 'all 0.16s ease',
                          boxShadow: isSelected ? '0 2px 8px rgba(22, 163, 74, 0.35)' : 'none',
                        }}>
                          {isSelected && (
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Sticky Confirm CTA */}
                <button
                  type="button"
                  onClick={() => handleSaveShop()}
                  disabled={isSavingShop || !selectedShopId}
                  className="pio-press"
                  style={{
                    width: '100%',
                    padding: '14px 16px',
                    background: isSavingShop
                      ? '#64748b'
                      : 'linear-gradient(135deg, #ff6b6b 0%, #ff4757 100%)',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: '14px',
                    fontWeight: 800,
                    cursor: isSavingShop ? 'not-allowed' : 'pointer',
                    fontSize: '0.96rem',
                    boxShadow: isSavingShop ? 'none' : '0 8px 22px -4px rgba(255, 71, 87, 0.45)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    transition: 'all 0.2s ease',
                  }}
                >
                  {isSavingShop ? (
                    <span>Confirming Store...</span>
                  ) : (
                    <>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        Shop at {selectedShop?.name || 'Selected Store'}
                      </span>
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
                        <line x1="5" y1="12" x2="19" y2="12" />
                        <polyline points="12 5 19 12 12 19" />
                      </svg>
                    </>
                  )}
                </button>
              </div>
            )}

            {/* Empty State */}
            {shops.length === 0 && hasSearched && !loadingShops && (
              <div style={{
                textAlign: 'center',
                padding: '22px 16px',
                backgroundColor: '#fef2f2',
                border: '1px dashed #fecaca',
                borderRadius: '16px',
                color: '#991b1b',
              }}>
                <div style={{ fontSize: '1.4rem', marginBottom: '6px' }}>🏪</div>
                <div style={{ fontWeight: 800, fontSize: '0.92rem', marginBottom: '4px' }}>
                  No shops found in {searchedPincode || pincode}
                </div>
                <div style={{ fontSize: '0.8rem', color: '#b91c1c', fontWeight: 500 }}>
                  Try a nearby pincode to discover stores around you.
                </div>
              </div>
            )}
          </div>
        );
      })()}
    </header>
  );
}
