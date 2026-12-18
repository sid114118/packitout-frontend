import React, { useState, useEffect } from 'react';
import { useToast } from './ui/DialogProvider.jsx';
import { userFetch, BASE_URL } from './utils/api.js';
import { triggerShopWelcome } from './utils/shopWelcome.js';

export default function Header({ user, onUserUpdate, embedded = false }) {
  const toast = useToast();
  const [isChanging, setIsChanging] = useState(false);
  const [pincode, setPincode] = useState("");
  const [shops, setShops] = useState([]);
  const [loadingShops, setLoadingShops] = useState(false);
  const [selectedShopId, setSelectedShopId] = useState("");
  const [hasSearched, setHasSearched] = useState(false);
  const [isSavingShop, setIsSavingShop] = useState(false);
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

  const handleFindShops = async () => {
    if (!isValidPincode) return;
    setLoadingShops(true);
    setHasSearched(false);

    try {
      const res = await fetch(`${BASE_URL}/shops/all/${pincode}`);
      const data = await res.json();
      setShops(Array.isArray(data) ? data : []);
      if (Array.isArray(data) && data.length > 0) setSelectedShopId(data[0]._id);
    } catch (err) {
      console.log("Error finding shops", err);
    }

    setLoadingShops(false);
    setHasSearched(true);
  };

  const handleSaveShop = async () => {
    if (!selectedShopId || isSavingShop) return;
    setIsSavingShop(true);

    try {
      if (!user) {
        localStorage.setItem("packitout_guest_shop_id", selectedShopId);
        localStorage.setItem("packitout_guest_pincode", pincode);
        const chosenShop = shops.find(s => s._id === selectedShopId);
        const shopName = chosenShop?.name || "Guest Shop";
        localStorage.setItem("packitout_guest_shop_name", shopName);
        setActiveShopName(shopName);
        setIsChanging(false);
        setShops([]);
        setHasSearched(false);
        window.dispatchEvent(new CustomEvent('PACKITOUT_SHOP_CHANGED', {
          detail: { shopId: selectedShopId, pincode, shopName }
        }));
        triggerShopWelcome({
          name: shopName,
          pincode: pincode,
          isOpen: chosenShop?.isOpen,
          shopImage: chosenShop?.shopImage
        });
        return;
      }

      const res = await userFetch(user, `/users/${user._id}`, {
        method: "PATCH",
        body: JSON.stringify({ pincode: pincode, primaryShop: selectedShopId })
      });
      if (!res.ok) {
        toast("Could not save shop. Try again.", 'error');
        return;
      }
      const updatedUser = await res.json();
      // server response strips sessionToken — preserve it.
      const next = { ...updatedUser, sessionToken: user.sessionToken };

      // App.jsx always passes onUserUpdate; the bare localStorage fallback
      // would desync React state, so we no-op in that case.
      if (onUserUpdate) onUserUpdate(next, { clearCart: true });

      const chosenShop = shops.find(s => s._id === selectedShopId);
      const shopName = next.primaryShop?.name || chosenShop?.name || "Your Store";
      setActiveShopName(shopName);
      setIsChanging(false);
      setShops([]);
      setHasSearched(false);
      triggerShopWelcome({
        name: shopName,
        pincode: pincode,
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
      if (e.detail?.shopName) {
        setActiveShopName(e.detail.shopName);
      } else if (!user) {
        setActiveShopName(localStorage.getItem("packitout_guest_shop_name") || "");
      }
      if (e.detail?.deliveryEnabledByAdmin !== undefined) {
        if (e.detail.deliveryEnabledByAdmin && e.detail.deliveryActive) {
          setDeliveryInfo({ active: true, mins: e.detail.deliveryEstimatedMins || 30 });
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
        zIndex: 1000,
        boxShadow: embedded || isChanging ? 'none' : '0 4px 14px rgba(21, 128, 61, 0.16)'
      }}
    >
      
      <div style={{ padding: embedded ? '12px 16px 8px' : '12px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>

        {/* LEFT: Stacked Location Button with Open Status & CHANGE text */}
        <div
          onClick={() => setIsChanging(!isChanging)}
          role="button"
          tabIndex={0}
          aria-expanded={isChanging}
          className="pio-press"
          style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', flex: 1, minWidth: 0 }}
        >
          <div style={{ width: '38px', height: '38px', borderRadius: '12px', backgroundColor: 'rgba(255, 255, 255, 0.16)', border: '1px solid rgba(255, 255, 255, 0.22)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
              <circle cx="12" cy="10" r="3" />
            </svg>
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

      {/* 🔍 EXPANDING SHOP SELECTOR */}
      {isChanging && (
        <div style={{ backgroundColor: '#ffffff', padding: '16px', borderTop: '1px solid #f1f5f9', borderBottom: '1px solid #e2e8f0', boxShadow: '0 10px 20px -8px rgba(15,23,42,0.08)', animation: 'slideDown 0.22s ease-out', boxSizing: 'border-box' }}>

          <style>{`@keyframes slideDown { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: translateY(0); } }`}</style>

          <div style={{ fontSize: '0.85rem', color: '#111827', fontWeight: '800', marginBottom: '10px' }}>Change your location</div>
          
          <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
            <input
              type="tel"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              placeholder="Enter Pincode (e.g. 110001)"
              value={pincode}
              onChange={e => {
                setPincode(e.target.value.replace(/\D/g, ''));
                setHasSearched(false);
              }}
              style={{ flex: 1, padding: '12px 14px', borderRadius: '10px', border: '1px solid #cbd5e1', outline: 'none', backgroundColor: '#f8fafc', fontSize: '0.95rem', fontWeight: '600', color: '#111827', boxSizing: 'border-box' }}
            />
            <button
              onClick={handleFindShops}
              disabled={!isValidPincode || loadingShops}
              style={{ backgroundColor: (isValidPincode && !loadingShops) ? '#16a34a' : '#94a3b8', color: 'white', border: 'none', padding: '0 20px', borderRadius: '10px', fontWeight: '800', cursor: (isValidPincode && !loadingShops) ? 'pointer' : 'not-allowed', fontSize: '0.95rem', boxShadow: (isValidPincode && !loadingShops) ? '0 2px 6px rgba(22, 163, 74, 0.2)' : 'none' }}
            >
              {loadingShops ? "..." : "Find"}
            </button>
          </div>
          
          {shops.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', animation: 'fadeIn 0.3s' }}>
              <select 
                value={selectedShopId} 
                onChange={e => setSelectedShopId(e.target.value)}
                style={{ width: '100%', padding: '12px', borderRadius: '10px', border: '1px solid #cbd5e1', outline: 'none', backgroundColor: '#f8fafc', fontWeight: '700', color: '#111827', fontSize: '0.9rem', boxSizing: 'border-box' }}
              >
                {shops.map(s => <option key={s._id} value={s._id}>{s.name} ({s.pincode})</option>)}
              </select>
              <button 
                onClick={handleSaveShop} 
                disabled={isSavingShop}
                style={{ 
                  width: '100%', 
                  padding: '14px', 
                  backgroundColor: isSavingShop ? '#64748b' : '#111827', 
                  color: 'white', 
                  border: 'none', 
                  borderRadius: '10px', 
                  fontWeight: '800', 
                  cursor: isSavingShop ? 'not-allowed' : 'pointer', 
                  fontSize: '1rem',
                  opacity: isSavingShop ? 0.7 : 1,
                  transition: 'all 0.2s ease'
                }}
              >
                {isSavingShop ? 'Confirming Store...' : 'Confirm Store'}
              </button>
            </div>
          )}

          {shops.length === 0 && hasSearched && !loadingShops && (
            <div style={{ color: '#b91c1c', fontSize: '0.85rem', textAlign: 'center', marginTop: '10px', padding: '10px', backgroundColor: '#fef2f2', borderRadius: '8px', fontWeight: '600' }}>
              ❌ No shops found in {pincode}. Try another area!
            </div>
          )}
        </div>
      )}
    </header>
  );
}
