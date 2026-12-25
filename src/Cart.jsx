import React, { useState, useEffect, useCallback, useRef } from 'react';
import Payment from './Payment.jsx';
import PickupTimePicker from './PickupTimePicker.jsx';
import PhoneCollectModal from './PhoneCollectModal.jsx';
import useScrollToTop from './useScrollToTop';
import { cdnImage } from './utils/cloudinaryUrl.js';
import { trackEvent } from './utils/analyticsEngine.js';
import { userFetch } from './utils/api.js';
import { detectCurrentPosition, reverseGeocode } from './utils/geolocation.js';
import LocationMapPicker from './components/ui/LocationMapPicker.jsx';
import {
  computeCartSignature,
  loadCheckoutDraft,
  saveCheckoutDraft,
  clearCheckoutDraft,
} from './utils/checkoutRecovery.js';
import { useCoinConfig, calcCoinRedemption, calcOnlineEarnPreview } from './ui/CoinConfigProvider.jsx';

const BASE_URL = (import.meta.env.VITE_API_BASE || "https://darkslategrey-snail-415133.hostingersite.com");

const calcDistanceKm = (lat1, lng1, lat2, lng2) => {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
};

const hasValidCoords = (obj) => {
  if (!obj) return false;
  const lat = Number(obj.latitude);
  const lng = Number(obj.longitude);
  return (
    obj.latitude !== null && obj.latitude !== undefined && obj.latitude !== '' &&
    obj.longitude !== null && obj.longitude !== undefined && obj.longitude !== '' &&
    Number.isFinite(lat) && Number.isFinite(lng) &&
    Math.abs(lat) <= 90 && Math.abs(lng) <= 180 &&
    !(lat === 0 && lng === 0)
  );
};

// 🚀 FIX: The "export default" is right here so App.jsx can read it!
export default function Cart({ cart, setCart, user, onUserUpdate, onBack, onCheckoutSuccess }) {
  useScrollToTop();
  const { config: coinConfig } = useCoinConfig();

  // Restore saved checkout step/delivery/UPI state across Android tab reloads during app switch.
  const initialDraft = React.useMemo(
    () => loadCheckoutDraft({ userId: user?._id, cart }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const cartSignature = React.useMemo(() => computeCartSignature(cart), [cart]);

  const [targetShop, setTargetShop] = useState(() => initialDraft?.targetShop || null);
  const [loadingShops, setLoadingShops] = useState(() => !initialDraft?.targetShop);

  // 🚦 Checkout step: 'cart' → 'pickup' → 'payment'
  const [step, setStep] = useState(() => initialDraft?.step || 'cart');

  // 🛵 Fulfillment Type: 'PICKUP' vs 'DELIVERY'
  const [fulfillmentType, setFulfillmentType] = useState(() => initialDraft?.fulfillmentType || 'PICKUP');
  const [addresses, setAddresses] = useState([]);
  const [selectedAddressId, setSelectedAddressId] = useState(() => initialDraft?.selectedAddressId || null);
  const [restoredAddress] = useState(() => initialDraft?.selectedAddress || null);
  const [showAddressModal, setShowAddressModal] = useState(false);
  const [editingAddressId, setEditingAddressId] = useState(null);
  const [newAddressForm, setNewAddressForm] = useState({
    label: 'Home',
    line1: '',
    landmark: '',
    pincode: user?.pincode || '',
    phone: '',
    latitude: null,
    longitude: null,
    accuracy: null,
  });
  const [isDetectingGps, setIsDetectingGps] = useState(false);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const [savingAddress, setSavingAddress] = useState(false);
  const geocodeTimerRef = useRef(null);
  const lastAutoGeoRef = useRef({ line1: '', pincode: '' });

  const fetchAddresses = useCallback(async () => {
    if (!user?._id) return;
    try {
      const res = await userFetch(user, `/users/${user._id}/addresses`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          setAddresses(data);
          if (data.length > 0) {
            setSelectedAddressId(prev => {
              if (prev && data.some(a => String(a._id) === String(prev))) return prev;
              const def = data.find(a => a.isDefault) || data[0];
              return def ? def._id : null;
            });
          }
        }
      }
    } catch { }
  }, [user]);

  useEffect(() => {
    fetchAddresses();
  }, [fetchAddresses]);

  const fillAddressFromCoords = useCallback((lat, lng, immediate = false) => {
    clearTimeout(geocodeTimerRef.current);
    const run = async () => {
      const geo = await reverseGeocode(lat, lng);
      if (!geo) return;
      const prevAuto = lastAutoGeoRef.current;
      lastAutoGeoRef.current = { line1: geo.line1 || '', pincode: geo.pincode || '' };
      setNewAddressForm(prev => {
        const canUpdateLine1 = !prev.line1.trim() || prev.line1 === prevAuto.line1;
        const canUpdatePin = !prev.pincode.trim() || prev.pincode === prevAuto.pincode;
        return {
          ...prev,
          line1: canUpdateLine1 ? (geo.line1 || prev.line1) : prev.line1,
          pincode: canUpdatePin ? (geo.pincode || prev.pincode) : prev.pincode,
        };
      });
    };
    if (immediate) run();
    else geocodeTimerRef.current = setTimeout(run, 350);
  }, []);

  const handleDetectGpsInCart = async () => {
    setIsDetectingGps(true);
    try {
      const coords = await detectCurrentPosition();
      setNewAddressForm(prev => ({
        ...prev,
        ...coords,
      }));
      setShowMapPicker(true);
      fillAddressFromCoords(coords.latitude, coords.longitude, true);
    } catch (err) {
      alert(err?.message || 'Could not fetch GPS. Please try again.');
    } finally {
      setIsDetectingGps(false);
    }
  };

  const handleMapPinChangeInCart = useCallback((coords) => {
    setNewAddressForm(prev => ({
      ...prev,
      latitude: coords.latitude,
      longitude: coords.longitude,
      accuracy: coords.accuracy,
    }));
    fillAddressFromCoords(coords.latitude, coords.longitude, false);
  }, [fillAddressFromCoords]);

  const openNewAddressModal = useCallback(() => {
    setEditingAddressId(null);
    lastAutoGeoRef.current = { line1: '', pincode: '' };
    setShowMapPicker(false);
    setNewAddressForm({
      label: 'Home',
      line1: '',
      landmark: '',
      pincode: user?.pincode || '',
      phone: '',
      latitude: null,
      longitude: null,
      accuracy: null,
    });
    setShowAddressModal(true);
  }, [user?.pincode]);

  const openEditAddressGpsModal = useCallback((addr) => {
    if (!addr) {
      openNewAddressModal();
      return;
    }
    setEditingAddressId(addr._id || null);
    lastAutoGeoRef.current = { line1: '', pincode: '' };
    setShowMapPicker(true);
    setNewAddressForm({
      label: addr.label || 'Home',
      line1: addr.line1 || '',
      landmark: addr.landmark || '',
      pincode: addr.pincode || user?.pincode || '',
      phone: addr.phone || '',
      latitude: hasValidCoords(addr) ? Number(addr.latitude) : null,
      longitude: hasValidCoords(addr) ? Number(addr.longitude) : null,
      accuracy: addr.accuracy || null,
    });
    setShowAddressModal(true);
  }, [openNewAddressModal, user?.pincode]);

  const handleSaveNewAddress = async (e) => {
    e?.preventDefault();
    if (!newAddressForm.line1.trim()) {
      alert('Please enter house/flat/street address');
      return;
    }
    if (!hasValidCoords(newAddressForm)) {
      setShowMapPicker(true);
      alert('Please tap "Detect My Location" or pin your exact house on the map for Home Delivery.');
      return;
    }
    setSavingAddress(true);
    try {
      const targetUrl = editingAddressId
        ? `/users/${user._id}/addresses/${editingAddressId}`
        : `/users/${user._id}/addresses`;
      const res = await userFetch(user, targetUrl, {
        method: editingAddressId ? 'PATCH' : 'POST',
        body: JSON.stringify({
          ...newAddressForm,
          pincode: newAddressForm.pincode || user?.pincode || '',
          isDefault: editingAddressId ? undefined : addresses.length === 0
        })
      });
      if (res.ok) {
        const updatedList = await res.json();
        await fetchAddresses();
        if (editingAddressId) {
          setSelectedAddressId(editingAddressId);
        } else if (Array.isArray(updatedList) && updatedList.length > 0) {
          const newest = updatedList[updatedList.length - 1];
          if (newest?._id) setSelectedAddressId(newest._id);
        } else if (updatedList?._id) {
          setSelectedAddressId(updatedList._id);
        }
        setShowAddressModal(false);
        setEditingAddressId(null);
        setShowMapPicker(false);
        lastAutoGeoRef.current = { line1: '', pincode: '' };
        setNewAddressForm({
          label: 'Home',
          line1: '',
          landmark: '',
          pincode: user?.pincode || '',
          phone: '',
          latitude: null,
          longitude: null,
          accuracy: null
        });
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || 'Failed to save address');
      }
    } catch {
      alert('Network error while saving address');
    } finally {
      setSavingAddress(false);
    }
  };

  const selectedAddress =
    addresses.find(a => String(a._id) === String(selectedAddressId)) ||
    restoredAddress ||
    addresses[0] ||
    null;

  // Phone modal shows when user clicks checkout without a saved phone.
  const [showPhoneModal, setShowPhoneModal] = useState(false);
  const [preOrderChecked, setPreOrderChecked] = useState(false);

  const proceedToCheckout = () => {
    if (!user) {
      window.location.hash = "#account";
      return;
    }
    if (!user.phone) {
      setShowPhoneModal(true);
      return;
    }
    if (fulfillmentType === 'DELIVERY' && shopSupportsDelivery) {
      if (!selectedAddress) {
        openNewAddressModal();
        return;
      }
      if (isDeliveryMissingGps) {
        openEditAddressGpsModal(selectedAddress);
        return;
      }
      if (isDeliveryOutOfRange) {
        alert(`Your selected address is ${deliveryDistanceKm.toFixed(1)} km away. This shop delivers within ${deliveryMaxDistanceKm} km only.`);
        return;
      }
      trackEvent('BEGIN_CHECKOUT', { cartValue: finalBill, itemsCount: cart.length, fulfillment: 'DELIVERY' });
      setStep('payment');
      return;
    }
    trackEvent('BEGIN_CHECKOUT', { cartValue: finalBill, itemsCount: cart.length, fulfillment: 'PICKUP' });
    setStep('pickup');
  };

  // 🕒 Pickup-time selection (set on the PickupTimePicker step)
  const [pickup, setPickup] = useState(() => initialDraft?.pickup || { pickupTime: null, isUrgent: false });

  // 🪙 Coin Discount State
  const [useCoins, setUseCoins] = useState(() => Boolean(initialDraft?.useCoins));

  // 🧮 BILL CALCULATIONS
  const totalMRP = cart.reduce((sum, item) => {
    if (!item) return sum;
    const safeQty = item.qty || 1;
    const originalPrice = (item.mrp && item.mrp > 0) ? item.mrp : (item.sellingPrice || 0);
    return sum + (originalPrice * safeQty);
  }, 0);

  const itemTotal = cart.reduce((sum, item) => {
    if (!item) return sum;
    const safeQty = item.qty || 1;
    const safePrice = item.sellingPrice !== undefined ? item.sellingPrice : (item.mrp || 0);
    return sum + (safePrice * safeQty);
  }, 0);

  const totalProductDiscount = totalMRP - itemTotal;

  // Coin math mirrors backend computeCoinRedemption() & shop.coinsRedeemEnabled.
  const userCoins = Math.max(0, Math.floor(Number(user?.coins) || 0));
  const shopRedeemEnabled = targetShop?.coinsRedeemEnabled !== false;
  const shopEarnEnabled = targetShop?.coinsEarnEnabled !== false;
  const coinPreview = calcCoinRedemption(itemTotal, userCoins, coinConfig, targetShop);
  const canApplyCoins = coinPreview.canRedeem && coinPreview.meetsMin && coinPreview.coinsToUse > 0;
  const coinsUsed = (useCoins && canApplyCoins) ? coinPreview.coinsToUse : 0;
  const discount = (useCoins && canApplyCoins) ? coinPreview.discount : 0;
  const maxUsableDiscount = coinPreview.maxUsableDiscount;

  const finalBill = Number((itemTotal - discount).toFixed(2));
  const estimatedCoinsEarned = calcOnlineEarnPreview(finalBill, coinConfig, targetShop);
  const shopSupportsDelivery = Boolean(targetShop?.deliveryEnabledByAdmin && targetShop?.deliveryActive);
  useEffect(() => {
    if (targetShop && targetShop.deliveryEnabledByAdmin !== undefined && !shopSupportsDelivery && fulfillmentType === 'DELIVERY') {
      setFulfillmentType('PICKUP');
    }
  }, [targetShop, shopSupportsDelivery, fulfillmentType]);

  const shopCoords = Array.isArray(targetShop?.location?.coordinates) ? targetShop.location.coordinates : null;
  const hasShopCoords = Boolean(
    shopCoords && shopCoords.length === 2 &&
    Number.isFinite(Number(shopCoords[0])) && Number.isFinite(Number(shopCoords[1]))
  );
  const hasSelectedAddressCoords = hasValidCoords(selectedAddress);
  const deliveryDistanceKm = (hasShopCoords && hasSelectedAddressCoords)
    ? calcDistanceKm(Number(shopCoords[1]), Number(shopCoords[0]), Number(selectedAddress.latitude), Number(selectedAddress.longitude))
    : null;
  const deliveryMaxDistanceKm = Number(targetShop?.deliveryMaxDistanceKm || 3);
  const isDeliveryMissingGps = Boolean(
    shopSupportsDelivery && fulfillmentType === 'DELIVERY' && selectedAddress && !hasSelectedAddressCoords
  );
  const isDeliveryOutOfRange = Boolean(
    shopSupportsDelivery && fulfillmentType === 'DELIVERY' && deliveryDistanceKm !== null && deliveryDistanceKm > deliveryMaxDistanceKm
  );

  const deliveryFee = (shopSupportsDelivery && fulfillmentType === 'DELIVERY') ? Number(targetShop?.deliveryFee || 0) : 0;
  const deliveryMinOrder = Number(targetShop?.deliveryMinOrder || 0);
  const isDeliveryBelowMin = Boolean(shopSupportsDelivery && fulfillmentType === 'DELIVERY' && deliveryMinOrder > 0 && itemTotal < deliveryMinOrder);
  const grandTotal = Number((finalBill + deliveryFee).toFixed(2));

  const outOfStockItems = cart.filter(item => {
    if (!targetShop || !targetShop.inventory) return false;
    if (item.isCustomNote || String(item._id || '').startsWith('custom_parchi_note_')) return false;
    if (item.isCombo && Array.isArray(item.comboItems) && item.comboItems.length > 0) {
      return item.comboItems.some(ci => {
        const inv = targetShop.inventory.find(i => String(i.product?._id || i.product) === String(ci._id || ci.productId));
        return !inv || inv.inStock === false;
      });
    }
    const inv = targetShop.inventory.find(i => String(i.product?._id || i.product) === String(item._id));
    return !inv || inv.inStock === false;
  });
  const hasOutOfStock = outOfStockItems.length > 0;
  const outOfStockIds = new Set(outOfStockItems.map(item => String(item._id)));
  const totalSavings = totalProductDiscount + discount;

  // --- 🛒 ADD/REMOVE ITEM LOGIC ---
  const updateQty = (productId, delta) => {
    clearCheckoutDraft();
    setCart(prevCart => {
      return prevCart.map(item => {
        if (item && item._id === productId) {
          const currentQty = item.qty || 1;
          const newQty = currentQty + delta;
          return newQty > 0 ? { ...item, qty: newQty } : null;
        }
        return item;
      }).filter(item => item !== null);
    });
  };

  const activeShopId = (typeof user?.primaryShop === 'object' ? user?.primaryShop?._id : user?.primaryShop) || (() => {
    try { return localStorage.getItem('packitout_guest_shop_id'); } catch { return null; }
  })();

  const activeShopName = (typeof user?.primaryShop === 'object' ? user?.primaryShop?.name : '') || (() => {
    try { return localStorage.getItem('packitout_guest_shop_name') || ''; } catch { return ''; }
  })();

  // 🕵️ Fetch Target Shop
  // We determine the shop based on the items in the cart. If the cart is empty,
  // we fallback to primaryShopId.
  const cartShopId = (cart && cart.length > 0 && cart[0].shopId) || activeShopId;

  const isDifferentShopCart = Boolean(
    cart && cart.length > 0 && cartShopId && activeShopId && String(cartShopId) !== String(activeShopId)
  );

  // Seed targetShop immediately from user.primaryShop or cached active shop so
  // "Confirming shop details..." doesn't block the screen while fresh status loads!
  useEffect(() => {
    if (!cartShopId) {
      setLoadingShops(false);
      return;
    }

    let seeded = false;
    if (user?.primaryShop && typeof user.primaryShop === 'object' && String(user.primaryShop._id) === String(cartShopId) && user.primaryShop.name) {
      setTargetShop(prev => prev || user.primaryShop);
      setLoadingShops(false);
      seeded = true;
    } else {
      try {
        const activeRaw = localStorage.getItem('packitout_active_shop');
        if (activeRaw) {
          const parsed = JSON.parse(activeRaw);
          if (parsed && String(parsed._id) === String(cartShopId) && parsed.name) {
            setTargetShop(prev => prev || { ...parsed, isOpen: parsed.isOpen !== false });
            setLoadingShops(false);
            seeded = true;
          }
        }
      } catch { }
    }

    if (!seeded) setLoadingShops(true);

    // Use lightweight checkout-info endpoint (<15 KB) with fallback to menu/lean
    fetch(`${BASE_URL}/shops/${cartShopId}/checkout-info`)
      .then(res => (res.ok ? res.json() : fetch(`${BASE_URL}/shops/${cartShopId}/menu/lean`).then(r => r.json())))
      .then(data => {
        if (data && data._id) {
          setTargetShop(data);
        }
        setLoadingShops(false);
      })
      .catch(() => setLoadingShops(false));
  }, [cartShopId]);

  // Keep checkout recovery state synced whenever user is on pickup or payment step.
  useEffect(() => {
    if (!cart || cart.length === 0) {
      clearCheckoutDraft();
      return;
    }
    if (step === 'pickup' || step === 'payment') {
      saveCheckoutDraft({
        userId: user?._id || '',
        cartShopId,
        cartSignature,
        step,
        fulfillmentType,
        selectedAddressId: selectedAddress?._id || selectedAddressId || null,
        selectedAddress: fulfillmentType === 'DELIVERY' ? selectedAddress : null,
        deliveryFee: fulfillmentType === 'DELIVERY' ? deliveryFee : 0,
        useCoins,
        pickup,
        targetShop: targetShop ? {
          _id: targetShop._id,
          name: targetShop.name,
          phone: targetShop.phone,
          pincode: targetShop.pincode,
          fullAddress: targetShop.fullAddress,
          upiId: targetShop.upiId,
          shopImage: targetShop.shopImage,
          isOpen: targetShop.isOpen,
          acceptsPreOrders: targetShop.acceptsPreOrders,
          coinsRedeemEnabled: targetShop.coinsRedeemEnabled,
          coinsEarnEnabled: targetShop.coinsEarnEnabled,
          deliveryEnabledByAdmin: targetShop.deliveryEnabledByAdmin,
          deliveryActive: targetShop.deliveryActive,
          deliveryMinOrder: targetShop.deliveryMinOrder,
          deliveryFee: targetShop.deliveryFee,
          deliveryMaxDistanceKm: targetShop.deliveryMaxDistanceKm,
          deliveryEstimatedMins: targetShop.deliveryEstimatedMins,
          location: targetShop.location,
        } : null,
      });
    }
  }, [
    cart,
    user?._id,
    cartShopId,
    cartSignature,
    step,
    fulfillmentType,
    selectedAddressId,
    selectedAddress,
    deliveryFee,
    useCoins,
    pickup,
    targetShop,
  ]);

  // --- EMPTY CART UI (Premium Redesign) ---
  if (!cart || cart.length === 0) {
    return (
      <div style={{ padding: '20px', textAlign: 'center', backgroundColor: '#f4f6f8', minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
        <div style={{ fontSize: '5rem', marginBottom: '15px', filter: 'drop-shadow(0 10px 15px rgba(0,0,0,0.1))' }}>🛒</div>
        <h2 style={{ color: '#0f172a', marginBottom: '8px', fontWeight: '900', fontSize: '1.4rem' }}>Your cart is empty</h2>
        <p style={{ color: '#64748b', marginBottom: '30px', fontWeight: '500' }}>Looks like you haven't added anything yet.</p>

        <button onClick={onBack} style={{ width: '100%', maxWidth: '300px', padding: '14px 32px', backgroundColor: '#16a34a', color: 'white', border: 'none', borderRadius: '12px', fontWeight: '800', fontSize: '1.05rem', cursor: 'pointer', boxShadow: '0 8px 20px rgba(22, 163, 74, 0.3)', transition: 'transform 0.2s', marginBottom: '24px' }}>
          Browse Products
        </button>

        <div onClick={() => { window.location.hash = "#baskets"; }} style={{ width: '100%', maxWidth: '300px', backgroundColor: '#fff', padding: '20px', borderRadius: '16px', border: '1px solid #e2e8f0', boxShadow: '0 10px 30px rgba(15,23,42,0.06)', display: 'flex', flexDirection: 'column', gap: '10px', alignItems: 'center', cursor: 'pointer' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '48px', height: '48px', backgroundColor: '#f0fdf4', borderRadius: '12px', color: '#16a34a' }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></svg>
          </div>
          <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '1.1rem' }}>Short on time?</div>
          <div style={{ fontSize: '0.85rem', color: '#64748b', lineHeight: 1.4 }}>Build your cart instantly from your Saved Baskets!</div>
        </div>
      </div>
    );
  }

  // 🕒 ================= RENDER PICKUP-TIME SCREEN ================= 🕒
  if (step === 'pickup') {
    return (
      <PickupTimePicker
        finalBill={finalBill}
        onBack={() => {
          saveCheckoutDraft({ step: 'cart', upiStep: 'choose' });
          setStep('cart');
        }}
        onContinue={(choice) => {
          setPickup(choice);
          setStep('payment');
        }}
      />
    );
  }

  // 💳 ================= RENDER PAYMENT SCREEN ================= 💳
  if (step === 'payment') {
    return (
      <Payment
        user={user}
        cart={cart}
        targetShop={targetShop}
        finalBill={finalBill}
        useCoins={useCoins}
        coinsUsed={coinsUsed}
        pickupTime={pickup.pickupTime}
        isUrgent={pickup.isUrgent}
        fulfillmentType={fulfillmentType}
        deliveryAddress={fulfillmentType === 'DELIVERY' ? selectedAddress : null}
        deliveryFee={fulfillmentType === 'DELIVERY' ? deliveryFee : 0}
        initialDraft={initialDraft}
        onUserUpdate={onUserUpdate}
        onBack={() => {
          const prevStep = fulfillmentType === 'DELIVERY' ? 'cart' : 'pickup';
          saveCheckoutDraft({ step: prevStep, upiStep: 'choose' });
          setStep(prevStep);
        }}
        onCheckoutSuccess={() => {
          clearCheckoutDraft();
          onCheckoutSuccess();
        }}
      />
    );
  }

  // 🛒 ================= CART SCREEN (Premium Redesign) ================= 🛒
  return (
    <div style={{ backgroundColor: '#f4f6f8', minHeight: '100vh', fontFamily: 'system-ui, -apple-system, sans-serif', paddingBottom: '180px' }}>

      {/* Premium Sticky Header */}
      <div style={{ position: 'sticky', top: 0, backgroundColor: 'rgba(255, 255, 255, 0.95)', backdropFilter: 'blur(10px)', padding: '16px 20px', display: 'flex', alignItems: 'center', gap: '15px', zIndex: 100, borderBottom: '1px solid rgba(0,0,0,0.05)' }}>
        <button onClick={onBack} style={{ background: 'none', border: 'none', fontSize: '1.4rem', cursor: 'pointer', color: '#0f172a', display: 'flex', alignItems: 'center' }}>←</button>
        <h2 style={{ margin: 0, fontSize: '1.15rem', color: '#0f172a', fontWeight: '800', letterSpacing: '-0.3px' }}>Checkout</h2>
      </div>

      <div style={{ padding: '16px', maxWidth: '800px', margin: '0 auto' }}>

        {/* ⚠️ SAFETY BANNER: Cart belongs to a different shop than the one currently open */}
        {isDifferentShopCart && (
          <div style={{ backgroundColor: '#fffbeb', border: '1.5px solid #f59e0b', borderRadius: '16px', padding: '14px 16px', marginBottom: '16px', display: 'flex', flexDirection: 'column', gap: '10px', boxShadow: '0 4px 12px rgba(245, 158, 11, 0.12)' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
              <span style={{ fontSize: '1.25rem', lineHeight: 1.1 }}>⚠️</span>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: '900', color: '#92400e', fontSize: '0.92rem', marginBottom: '3px' }}>
                  Cart items are from another shop
                </div>
                <div style={{ fontSize: '0.8rem', color: '#78350f', lineHeight: 1.4, fontWeight: '600' }}>
                  These items belong to <strong>{targetShop?.name || 'your previous shop'}</strong>, not <strong>{activeShopName || 'the shop you just opened'}</strong>. Placing an order now will send it to <strong>{targetShop?.name || 'that previous shop'}</strong>.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setCart([]);
                if (onBack) onBack();
              }}
              style={{ width: '100%', padding: '10px 14px', backgroundColor: '#d97706', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: '800', fontSize: '0.85rem', cursor: 'pointer' }}
            >
              Clear Cart &amp; Shop at {activeShopName || 'Current Store'}
            </button>
          </div>
        )}

        {/* 🛵 / 🏃‍♂️ FULFILLMENT SELECTOR (When Shop Offers Delivery) */}
        {shopSupportsDelivery && (
          <div style={{ backgroundColor: '#fff', padding: '12px', borderRadius: '20px', marginBottom: '16px', boxShadow: '0 4px 15px rgba(0,0,0,0.03)' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', padding: '4px', background: '#f1f5f9', borderRadius: '14px' }}>
              <button
                type="button"
                onClick={() => setFulfillmentType('PICKUP')}
                style={{
                  padding: '12px 10px',
                  borderRadius: '11px',
                  border: 'none',
                  fontWeight: '800',
                  fontSize: '0.9rem',
                  cursor: 'pointer',
                  background: fulfillmentType === 'PICKUP' ? '#fff' : 'transparent',
                  color: fulfillmentType === 'PICKUP' ? '#0f172a' : '#64748b',
                  boxShadow: fulfillmentType === 'PICKUP' ? '0 3px 10px rgba(0,0,0,0.08)' : 'none',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '4px',
                  transition: 'all 0.15s ease'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span>🏃‍♂️ Store Pickup</span>
                </div>
                <span style={{ fontSize: '0.7rem', color: '#16a34a', fontWeight: '700' }}>Ready in 10 mins</span>
              </button>

              <button
                type="button"
                onClick={() => setFulfillmentType('DELIVERY')}
                style={{
                  padding: '12px 10px',
                  borderRadius: '11px',
                  border: 'none',
                  fontWeight: '800',
                  fontSize: '0.9rem',
                  cursor: 'pointer',
                  background: fulfillmentType === 'DELIVERY' ? '#16a34a' : 'transparent',
                  color: fulfillmentType === 'DELIVERY' ? '#fff' : '#64748b',
                  boxShadow: fulfillmentType === 'DELIVERY' ? '0 4px 14px rgba(22, 163, 74, 0.35)' : 'none',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '4px',
                  transition: 'all 0.15s ease'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span>🛵 Home Delivery</span>
                </div>
                <span style={{ fontSize: '0.7rem', color: fulfillmentType === 'DELIVERY' ? '#dcfce7' : '#0284c7', fontWeight: '700' }}>
                  {targetShop && !targetShop.isOpen
                    ? `Delivered after shop opens ${deliveryFee === 0 ? '(FREE)' : `(₹${deliveryFee})`}`
                    : `~${targetShop?.deliveryEstimatedMins || 30} mins ${deliveryFee === 0 ? '(FREE)' : `(₹${deliveryFee})`}`}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* 📍 DELIVERY ADDRESS CARD (When Delivery is Active) */}
        {fulfillmentType === 'DELIVERY' ? (
          <div style={{ backgroundColor: '#fff', padding: '16px', borderRadius: '20px', marginBottom: '20px', boxShadow: '0 4px 15px rgba(0,0,0,0.03)', border: '1.5px solid #bbf7d0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <div style={{ fontSize: '0.78rem', color: '#166534', fontWeight: '900', letterSpacing: '0.5px', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span>🛵 Delivering To</span>
              </div>
              <button
                type="button"
                onClick={openNewAddressModal}
                style={{ background: 'none', border: 'none', color: '#16a34a', fontWeight: '800', fontSize: '0.8rem', cursor: 'pointer', padding: 0 }}
              >
                + Add / Change Address
              </button>
            </div>

            {selectedAddress ? (
              <div style={{ backgroundColor: isDeliveryOutOfRange ? '#fef2f2' : '#f0fdf4', padding: '12px 14px', borderRadius: '12px', border: isDeliveryOutOfRange ? '1px solid #fecaca' : '1px solid #dcfce7' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px', gap: '6px', flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: '900', color: '#0f172a', fontSize: '0.95rem' }}>
                    {selectedAddress.label === 'Home' ? '🏠' : selectedAddress.label === 'Work' ? '🏢' : '📍'} {selectedAddress.label || 'Home'}
                  </span>
                  {hasSelectedAddressCoords ? (
                    <span style={{ background: '#dcfce7', color: '#15803d', fontSize: '0.65rem', fontWeight: '900', padding: '2px 6px', borderRadius: '6px' }}>
                      📍 Exact GPS Linked
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openEditAddressGpsModal(selectedAddress)}
                      style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #f59e0b', fontSize: '0.68rem', fontWeight: '900', padding: '3px 8px', borderRadius: '6px', cursor: 'pointer' }}
                    >
                      ⚠️ Pin GPS Required
                    </button>
                  )}
                </div>
                <div style={{ fontSize: '0.85rem', color: '#334155', fontWeight: '600', lineHeight: 1.35 }}>
                  {selectedAddress.line1}
                </div>
                {selectedAddress.landmark && (
                  <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '2px' }}>
                    Landmark: {selectedAddress.landmark}
                  </div>
                )}
                <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '2px', fontWeight: '700' }}>
                  Pincode: {selectedAddress.pincode || user?.pincode}
                  {selectedAddress.phone && (
                    <span style={{ marginLeft: '8px', color: '#334155' }}>• 📞 {selectedAddress.phone}</span>
                  )}
                  {deliveryDistanceKm !== null && (
                    <span style={{ marginLeft: '8px', color: isDeliveryOutOfRange ? '#b91c1c' : '#15803d', fontWeight: '800' }}>
                      • {deliveryDistanceKm < 1 ? `${Math.round(deliveryDistanceKm * 1000)} m` : `${deliveryDistanceKm.toFixed(1)} km`} away
                    </span>
                  )}
                </div>

                {addresses.length > 1 && (
                  <div style={{ marginTop: '10px', paddingTop: '8px', borderTop: '1px dashed #cbd5e1' }}>
                    <label style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: '800', display: 'block', marginBottom: '4px' }}>
                      Choose Saved Address:
                    </label>
                    <select
                      value={selectedAddressId || ''}
                      onChange={(e) => setSelectedAddressId(e.target.value)}
                      style={{ width: '100%', padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.85rem', fontWeight: '600', color: '#0f172a' }}
                    >
                      {addresses.map(a => (
                        <option key={a._id} value={a._id}>
                          {a.label} - {a.line1} ({a.pincode}){hasValidCoords(a) ? '' : ' [Needs GPS]'}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            ) : (
              <div style={{ textAlign: 'center', padding: '16px', background: '#fef2f2', borderRadius: '12px', border: '1px solid #fecaca' }}>
                <p style={{ margin: '0 0 10px 0', fontSize: '0.88rem', color: '#991b1b', fontWeight: '700' }}>
                  No address found! Add your address to get fast home delivery.
                </p>
                <button
                  type="button"
                  onClick={openNewAddressModal}
                  style={{ background: '#16a34a', color: '#fff', border: 'none', padding: '10px 18px', borderRadius: '10px', fontWeight: '800', fontSize: '0.85rem', cursor: 'pointer', boxShadow: '0 3px 10px rgba(22,163,74,0.3)' }}
                >
                  📍 Add Delivery Address & GPS
                </button>
              </div>
            )}

            {isDeliveryMissingGps && (
              <div style={{ marginTop: '10px', backgroundColor: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', padding: '10px 12px', borderRadius: '10px', fontSize: '0.78rem', fontWeight: '800', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span>📍 GPS or Map Pin is required for Home Delivery.</span>
                <button
                  type="button"
                  onClick={() => openEditAddressGpsModal(selectedAddress)}
                  style={{ background: '#d97706', color: '#fff', border: 'none', padding: '5px 10px', borderRadius: '7px', fontWeight: '800', fontSize: '0.74rem', cursor: 'pointer' }}
                >
                  Pin on Map
                </button>
              </div>
            )}

            {isDeliveryOutOfRange && (
              <div style={{ marginTop: '10px', backgroundColor: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', padding: '8px 12px', borderRadius: '10px', fontSize: '0.78rem', fontWeight: '800' }}>
                🚫 This address is {deliveryDistanceKm.toFixed(1)} km away. {targetShop?.name || 'This shop'} delivers within {deliveryMaxDistanceKm} km only — choose a closer address or switch to Store Pickup.
              </div>
            )}

            {isDeliveryBelowMin && (
              <div style={{ marginTop: '10px', backgroundColor: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', padding: '8px 12px', borderRadius: '10px', fontSize: '0.78rem', fontWeight: '800' }}>
                🛵 Minimum order for Home Delivery is ₹{deliveryMinOrder}. Add ₹{(deliveryMinOrder - itemTotal).toFixed(0)} more to order!
              </div>
            )}
          </div>
        ) : (
          /* 🏪 LOCKED SHOP SELECTION (For Store Pickup) */
          <div style={{ backgroundColor: '#fff', padding: '16px', borderRadius: '20px', marginBottom: '20px', boxShadow: '0 4px 15px rgba(0,0,0,0.03)' }}>
            <div style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: '800', marginBottom: '12px', letterSpacing: '0.5px', textTransform: 'uppercase' }}>
              📍 Pickup From ({targetShop?.pincode || user?.pincode})
            </div>

            {loadingShops ? (
              <div style={{ padding: '16px', background: '#f8fafc', borderRadius: '12px', color: '#64748b', textAlign: 'center', fontWeight: '600' }}>🔍 Confirming shop details...</div>
            ) : targetShop ? (
              <div style={{ backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', padding: '14px 16px', borderRadius: '14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#0f172a', fontSize: '1.05rem', fontWeight: '800' }}>
                    {targetShop.name}
                    <span style={{ backgroundColor: '#fef08a', color: '#854d0e', fontSize: '0.65rem', padding: '3px 8px', borderRadius: '6px', fontWeight: '800' }}>⭐ Primary</span>
                  </div>
                </div>
                <div style={{ backgroundColor: '#16a34a', color: 'white', width: '28px', height: '28px', display: 'flex', justifyContent: 'center', alignItems: 'center', borderRadius: '8px', fontSize: '1.1rem', fontWeight: '900', boxShadow: '0 4px 10px rgba(22, 163, 74, 0.2)' }}>
                  ✓
                </div>
              </div>
            ) : (
              <div style={{ padding: '16px', background: '#fef2f2', color: '#b91c1c', borderRadius: '14px', fontSize: '0.9rem', fontWeight: '700', border: '1px solid #fecaca' }}>
                <div style={{ marginBottom: '10px' }}>❌ No shops found in your pincode. Please update your profile.</div>
                <button
                  onClick={() => { window.location.hash = "#account"; }}
                  style={{ width: '100%', padding: '12px', backgroundColor: '#16a34a', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: '800', fontSize: '0.9rem', cursor: 'pointer', boxShadow: '0 4px 10px rgba(22, 163, 74, 0.2)' }}
                >
                  Update Pincode
                </button>
              </div>
            )}
          </div>
        )}

        {/* 🛒 ITEM SUMMARY */}
        <div style={{ backgroundColor: '#fff', borderRadius: '20px', padding: '20px 16px', marginBottom: '20px', boxShadow: '0 4px 15px rgba(0,0,0,0.03)' }}>
          <div style={{ fontWeight: '800', fontSize: '1.1rem', marginBottom: '20px', color: '#0f172a' }}>Review Items</div>

          {targetShop && !targetShop.isOpen && (
            <div style={{ backgroundColor: '#fef3c7', padding: '14px', borderRadius: '12px', border: '1px solid #fde68a', marginBottom: '20px', display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
              <div style={{ fontSize: '1.5rem' }}>🌙</div>
              <div style={{ flex: 1 }}>
                <strong style={{ color: '#92400e', display: 'block', marginBottom: '4px' }}>Shop is currently closed</strong>

                {targetShop.acceptsPreOrders === false ? (
                  <span style={{ color: '#b45309', fontSize: '0.85rem', lineHeight: '1.4', display: 'block' }}>
                    This shop is <strong>not</strong> accepting pre-orders right now. Please check back when they are open.
                  </span>
                ) : (
                  <>
                    <span style={{ color: '#b45309', fontSize: '0.85rem', lineHeight: '1.4', display: 'block', marginBottom: '10px' }}>
                      You can place your order now as a <strong>Pre-Order</strong>. They will process it first thing when they open!
                    </span>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', backgroundColor: 'rgba(255,255,255,0.5)', padding: '8px 12px', borderRadius: '8px', border: '1px solid rgba(0,0,0,0.05)' }}>
                      <input
                        type="checkbox"
                        checked={preOrderChecked}
                        onChange={(e) => setPreOrderChecked(e.target.checked)}
                        style={{ width: '18px', height: '18px', accentColor: '#d97706', cursor: 'pointer' }}
                      />
                      <span style={{ fontSize: '0.8rem', fontWeight: '800', color: '#92400e' }}>I understand this is a Pre-Order</span>
                    </label>
                  </>
                )}
              </div>
            </div>
          )}

          {cart.map((item, index) => {
            if (!item) return null;

            const safeQty = item.qty || 1;
            const safePrice = item.sellingPrice !== undefined ? item.sellingPrice : (item.mrp || 0);
            const originalPrice = (item.mrp && item.mrp > 0) ? item.mrp : safePrice;
            const isDiscounted = originalPrice > safePrice;
            const isOutOfStock = outOfStockIds.has(String(item._id));

            // 🎁 COMBO PACK LINE ITEM RENDERING
            if (item.isCombo) {
              const comboItemsList = Array.isArray(item.comboItems) ? item.comboItems : [];
              const savingsAmount = (originalPrice > safePrice) ? (originalPrice - safePrice) : (item.savings || 0);

              return (
                <div
                  key={item._id}
                  style={{
                    backgroundColor: isOutOfStock ? '#f8fafc' : '#fffbeb',
                    border: isOutOfStock ? '1.5px solid #cbd5e1' : '1.5px solid #fde68a',
                    borderRadius: '16px',
                    padding: '16px',
                    marginBottom: '16px',
                    boxShadow: '0 2px 10px rgba(245, 158, 11, 0.08)'
                  }}
                >
                  <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                      <span style={{ fontSize: '1.8rem', lineHeight: 1 }}>{item.emoji || '🎁'}</span>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span style={{ fontWeight: '800', color: '#0f172a', fontSize: '0.98rem' }}>{item.name}</span>
                          <span style={{ backgroundColor: '#fef08a', color: '#854d0e', fontSize: '0.62rem', fontWeight: '900', padding: '2px 6px', borderRadius: '4px' }}>
                            COMBO DEAL
                          </span>
                        </div>
                        {savingsAmount > 0 && (
                          <span style={{ color: '#059669', fontSize: '0.75rem', fontWeight: '800' }}>
                            🎉 You save ₹{savingsAmount * safeQty} on this combo!
                          </span>
                        )}
                        {isOutOfStock && (
                          <div style={{ color: '#dc2626', fontSize: '0.75rem', fontWeight: '800', marginTop: '2px' }}>
                            ⚠️ An item in this combo is currently out of stock
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Quantity controls */}
                    <div style={{ display: 'flex', alignItems: 'center', backgroundColor: '#d97706', borderRadius: '10px', height: '34px', width: '85px', boxShadow: '0 4px 10px rgba(217, 119, 6, 0.25)' }}>
                      <button onClick={() => updateQty(item._id, -1)} style={{ flex: 1, height: '100%', border: 'none', background: 'transparent', color: '#fff', fontSize: '1.3rem', fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>−</button>
                      <span style={{ color: '#fff', fontSize: '0.95rem', fontWeight: '800', minWidth: '20px', textAlign: 'center' }}>{safeQty}</span>
                      <button onClick={() => updateQty(item._id, 1)} style={{ flex: 1, height: '100%', border: 'none', background: 'transparent', color: '#fff', fontSize: '1.3rem', fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>+</button>
                    </div>
                  </div>

                  {/* Included Items with Product Thumbnails */}
                  {comboItemsList.length > 0 && (
                    <div style={{ backgroundColor: '#ffffff', borderRadius: '12px', padding: '10px 12px', border: '1px solid #fef08a', marginTop: '10px' }}>
                      <div style={{ fontSize: '0.72rem', color: '#92400e', fontWeight: '800', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.3px' }}>
                        📦 Products in this bundle ({comboItemsList.length}):
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: '8px' }}>
                        {comboItemsList.map((ci, cidx) => (
                          <div
                            key={cidx}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '8px',
                              backgroundColor: '#fffbeb',
                              border: '1px solid #fde68a',
                              borderRadius: '8px',
                              padding: '4px 6px'
                            }}
                          >
                            <div style={{ width: '32px', height: '32px', borderRadius: '6px', backgroundColor: '#fff', border: '1px solid #fed7aa', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', flexShrink: 0 }}>
                              {ci.image ? (
                                <img src={cdnImage(ci.image, 80)} alt={ci.name} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                              ) : (
                                <span style={{ fontSize: '14px' }}>📦</span>
                              )}
                            </div>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontSize: '0.72rem', fontWeight: '700', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {ci.name}
                              </div>
                              {ci.qnty && (
                                <div style={{ fontSize: '0.65rem', color: '#78350f', fontWeight: '600' }}>
                                  {ci.qnty}
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Price Row */}
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', marginTop: '10px', justifyContent: 'flex-end' }}>
                    <span style={{ fontSize: '0.78rem', color: '#64748b' }}>Bundle Total:</span>
                    <span style={{ fontWeight: '900', color: '#0f172a', fontSize: '1.15rem' }}>₹{safePrice * safeQty}</span>
                    {originalPrice > safePrice && (
                      <span style={{ fontSize: '0.85rem', color: '#94a3b8', textDecoration: 'line-through', fontWeight: '600' }}>
                        ₹{originalPrice * safeQty}
                      </span>
                    )}
                  </div>
                </div>
              );
            }

            return (
              <div key={item._id} style={{ display: 'flex', gap: '15px', alignItems: 'center', paddingBottom: '20px', marginBottom: '20px', borderBottom: index === cart.length - 1 ? 'none' : '1px solid #f1f5f9' }}>

                {/* Product Image Squircle */}
                <div style={{ width: '65px', height: '65px', backgroundColor: '#f8fafc', borderRadius: '16px', display: 'flex', justifyContent: 'center', alignItems: 'center', border: '1px solid rgba(0,0,0,0.02)', position: 'relative', flexShrink: 0 }}>
                  {isDiscounted && !isOutOfStock && <span style={{ position: 'absolute', top: '-6px', left: '-6px', backgroundColor: '#ef4444', color: '#fff', fontSize: '0.55rem', fontWeight: '900', padding: '3px 6px', borderRadius: '6px', zIndex: 1 }}>OFFER</span>}
                  {isOutOfStock && <span style={{ position: 'absolute', top: '-6px', left: '-6px', backgroundColor: '#64748b', color: '#fff', fontSize: '0.55rem', fontWeight: '900', padding: '3px 6px', borderRadius: '6px', zIndex: 1 }}>OUT OF STOCK</span>}
                  {item.image ? <img src={cdnImage(item.image, 200)} loading="lazy" decoding="async" style={{ maxWidth: '80%', maxHeight: '80%', objectFit: 'contain', mixBlendMode: 'multiply', opacity: isOutOfStock ? 0.3 : 1, filter: isOutOfStock ? 'grayscale(100%)' : 'none' }} alt={item.name} /> : <span style={{ fontSize: '30px', opacity: isOutOfStock ? 0.3 : 1 }}>{item.emoji}</span>}
                </div>

                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: '700', color: '#0f172a', fontSize: '0.9rem', lineHeight: '1.25', marginBottom: '4px', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{item.name}</div>
                  <div style={{ fontSize: '0.75rem', color: '#64748b', marginBottom: '6px', fontWeight: '600' }}>{item.qnty}</div>

                  <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                    <div style={{ fontWeight: '800', color: '#0f172a', fontSize: '1rem' }}>₹{safePrice}</div>
                    {isDiscounted && (
                      <div style={{ fontSize: '0.8rem', color: '#94a3b8', textDecoration: 'line-through', fontWeight: '600' }}>₹{originalPrice}</div>
                    )}
                  </div>
                </div>

                {/* Modern Plus/Minus Buttons */}
                <div style={{ display: 'flex', alignItems: 'center', backgroundColor: '#ef4444', borderRadius: '10px', height: '36px', width: '85px', boxShadow: '0 4px 10px rgba(239, 68, 68, 0.2)' }}>
                  <button onClick={() => updateQty(item._id, -1)} style={{ flex: 1, height: '100%', border: 'none', background: 'transparent', color: '#fff', fontSize: '1.4rem', fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>−</button>
                  <span style={{ color: '#fff', fontSize: '0.95rem', fontWeight: '800', minWidth: '20px', textAlign: 'center' }}>{safeQty}</span>
                  <button onClick={() => updateQty(item._id, 1)} style={{ flex: 1, height: '100%', border: 'none', background: 'transparent', color: '#fff', fontSize: '1.4rem', fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>+</button>
                </div>

              </div>
            );
          })}
        </div>

        {/* 🪙 COIN DISCOUNT TOGGLE */}
        {userCoins > 0 && coinConfig.enabled && (
          shopRedeemEnabled ? (
            <div style={{ backgroundColor: '#fff', padding: '16px', borderRadius: '20px', marginBottom: '20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', border: '1px solid #fef08a', boxShadow: '0 4px 15px rgba(0,0,0,0.03)' }}>
              <div>
                <strong style={{ color: '#854d0e', display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.95rem', fontWeight: '800' }}>🪙 Zeepzy Coins</strong>
                <div style={{ fontSize: '0.75rem', color: '#ca8a04', marginTop: '4px', fontWeight: '700' }}>
                  {coinPreview.meetsMin
                    ? `Balance: ${userCoins} • Max usable: ₹${maxUsableDiscount.toFixed(2)}`
                    : `Balance: ${userCoins} • Min order ₹${coinConfig.minOrderToRedeem} to use coins`}
                </div>
                <div style={{ fontSize: '0.68rem', color: '#a16207', marginTop: '4px', fontWeight: '600' }}>
                  {coinConfig.coinsPerRupee} coins = ₹1 • Up to {coinConfig.maxDiscountPercent}% off this order
                </div>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: coinPreview.meetsMin && coinPreview.coinsToUse > 0 ? 'pointer' : 'not-allowed', opacity: coinPreview.meetsMin && coinPreview.coinsToUse > 0 ? 1 : 0.5 }}>
                <span style={{ fontWeight: '800', color: '#a16207', fontSize: '0.9rem' }}>Apply</span>
                <input
                  type="checkbox"
                  disabled={!coinPreview.meetsMin || coinPreview.coinsToUse <= 0}
                  checked={useCoins && canApplyCoins}
                  onChange={(e) => setUseCoins(e.target.checked)}
                  style={{ width: '22px', height: '22px', accentColor: '#eab308', cursor: coinPreview.meetsMin && coinPreview.coinsToUse > 0 ? 'pointer' : 'not-allowed' }}
                />
              </label>
            </div>
          ) : (
            <div style={{ backgroundColor: '#f8fafc', padding: '12px 16px', borderRadius: '16px', marginBottom: '20px', border: '1px solid #e2e8f0', fontSize: '0.78rem', color: '#64748b', fontWeight: 600 }}>
              🪙 Coin discounts are currently disabled for this store (Balance: {userCoins} Coins).
            </div>
          )
        )}

        {/* 💵 FINAL BILL BREAKDOWN */}
        <div style={{ backgroundColor: '#fff', borderRadius: '20px', padding: '20px 16px', boxShadow: '0 4px 15px rgba(0,0,0,0.03)' }}>
          <div style={{ fontWeight: '800', fontSize: '1.1rem', marginBottom: '16px', color: '#0f172a' }}>Bill Details</div>

          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#64748b', fontSize: '0.9rem', marginBottom: '12px', fontWeight: '600' }}>
            <span>Total MRP</span>
            <span>₹{totalMRP.toFixed(2)}</span>
          </div>

          {totalProductDiscount > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', color: '#16a34a', fontSize: '0.9rem', marginBottom: '12px', fontWeight: '700' }}>
              <span>Item Discount</span>
              <span>- ₹{totalProductDiscount.toFixed(2)}</span>
            </div>
          )}

          {useCoins && discount > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', color: '#16a34a', fontWeight: '700', fontSize: '0.9rem', marginBottom: '12px' }}>
              <span>Coin Discount (-{coinsUsed} Coins)</span>
              <span>- ₹{discount.toFixed(2)}</span>
            </div>
          )}

          {fulfillmentType === 'DELIVERY' && (
            <div style={{ display: 'flex', justifyContent: 'space-between', color: deliveryFee === 0 ? '#16a34a' : '#0f172a', fontWeight: '700', fontSize: '0.9rem', marginBottom: '12px' }}>
              <span>🛵 Delivery Fee</span>
              <span>{deliveryFee === 0 ? 'FREE' : `₹${deliveryFee.toFixed(2)}`}</span>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '16px', paddingTop: '16px', borderTop: '1px dashed #cbd5e1', fontWeight: '900', color: '#0f172a', fontSize: '1.2rem' }}>
            <span>To Pay</span>
            <span>₹{grandTotal.toFixed(2)}</span>
          </div>

          {/* 🎉 CELEBRATION BANNER */}
          {totalSavings > 0 && (
            <div style={{ marginTop: '20px', backgroundColor: '#f0fdf4', color: '#166534', padding: '12px', borderRadius: '12px', textAlign: 'center', fontSize: '0.85rem', fontWeight: '800', border: '1px solid #bbf7d0' }}>
              🎉 You are saving ₹{totalSavings.toFixed(2)} on this order!
            </div>
          )}
          {coinConfig.enabled && shopEarnEnabled && estimatedCoinsEarned > 0 && (
            <div style={{ marginTop: '10px', backgroundColor: '#fffbeb', color: '#92400e', padding: '10px 12px', borderRadius: '12px', textAlign: 'center', fontSize: '0.82rem', fontWeight: '800', border: '1px solid #fde68a' }}>
              🪙 You'll earn +{estimatedCoinsEarned} Zeepzy Coins after completion!
            </div>
          )}
        </div>
      </div>

      {/* Modern Floating Checkout Button */}
      <div style={{ position: 'fixed', bottom: '65px', left: 0, right: 0, backgroundColor: 'rgba(255, 255, 255, 0.9)', backdropFilter: 'blur(10px)', padding: '16px', borderTop: '1px solid rgba(0,0,0,0.05)', zIndex: 999 }}>
        <button
          onClick={proceedToCheckout}
          disabled={hasOutOfStock || !targetShop || (targetShop && !targetShop.isOpen && targetShop.acceptsPreOrders === false) || (targetShop && !targetShop.isOpen && !preOrderChecked) || isDeliveryBelowMin || isDeliveryOutOfRange}
          style={{
            width: '100%',
            maxWidth: '800px',
            margin: '0 auto',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '18px 24px',
            backgroundColor: (!hasOutOfStock && !isDeliveryBelowMin && !isDeliveryOutOfRange && targetShop && (targetShop.isOpen || preOrderChecked)) ? '#16a34a' : '#cbd5e1',
            color: 'white',
            border: 'none',
            borderRadius: '16px',
            fontWeight: '900',
            fontSize: '1.15rem',
            cursor: (!hasOutOfStock && !isDeliveryBelowMin && !isDeliveryOutOfRange && targetShop && (targetShop.isOpen || preOrderChecked)) ? 'pointer' : 'not-allowed',
            boxShadow: (!hasOutOfStock && !isDeliveryBelowMin && !isDeliveryOutOfRange && targetShop && (targetShop.isOpen || preOrderChecked)) ? '0 8px 25px rgba(22, 163, 74, 0.35)' : 'none',
            transition: 'all 0.2s ease'
          }}
        >
          <span>
            {hasOutOfStock
              ? 'Remove out-of-stock items'
              : isDeliveryOutOfRange
                ? `Outside ${deliveryMaxDistanceKm} km delivery radius`
                : isDeliveryBelowMin
                  ? `Add ₹${(deliveryMinOrder - itemTotal).toFixed(0)} more for Delivery`
                  : (fulfillmentType === 'DELIVERY' && !selectedAddress)
                    ? 'Add Delivery Address'
                    : isDeliveryMissingGps
                      ? 'Pin GPS Location for Delivery 📍'
                      : (targetShop && !targetShop.isOpen)
                        ? 'Place Pre-Order'
                        : (fulfillmentType === 'DELIVERY')
                          ? 'Proceed to Pay 🛵'
                          : 'Choose Pickup Time 🏃‍♂️'}
          </span>
          <span>₹{grandTotal.toFixed(2)} ›</span>
        </button>
      </div>

      {/* 📍 POPUP MODAL: Add Delivery Address with High-Accuracy GPS */}
      {showAddressModal && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)', display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '16px', zIndex: 1100 }}>
          <div style={{ backgroundColor: '#fff', borderRadius: '24px', padding: '24px', width: '100%', maxWidth: '480px', boxShadow: '0 20px 40px rgba(0,0,0,0.2)', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ margin: 0, fontSize: '1.2rem', fontWeight: '900', color: '#0f172a' }}>
                {editingAddressId ? '📍 Pin GPS Location for Address' : '📍 Add Delivery Address'}
              </h3>
              <button
                type="button"
                onClick={() => { setShowAddressModal(false); setEditingAddressId(null); }}
                style={{ background: 'none', border: 'none', fontSize: '1.4rem', cursor: 'pointer', color: '#64748b' }}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveNewAddress} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* GPS Detection Button */}
              <div style={{ backgroundColor: '#f0fdf4', padding: '12px', borderRadius: '12px', border: '1px solid #bbf7d0', textAlign: 'center' }}>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={handleDetectGpsInCart}
                    disabled={isDetectingGps}
                    style={{
                      flex: 1,
                      padding: '10px 12px',
                      backgroundColor: newAddressForm.latitude ? '#15803d' : '#16a34a',
                      color: '#fff',
                      border: 'none',
                      borderRadius: '10px',
                      fontWeight: '800',
                      fontSize: '0.86rem',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px'
                    }}
                  >
                    <span>{isDetectingGps ? '⏳ Detecting GPS...' : newAddressForm.latitude ? '✓ GPS Captured!' : '📍 Detect My Location'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowMapPicker(v => !v)}
                    style={{
                      padding: '10px 12px',
                      backgroundColor: showMapPicker ? '#0f172a' : '#fff',
                      color: showMapPicker ? '#fff' : '#0f172a',
                      border: '1px solid #cbd5e1',
                      borderRadius: '10px',
                      fontWeight: '800',
                      fontSize: '0.82rem',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {showMapPicker ? 'Hide Map' : '🗺️ Pin on Map'}
                  </button>
                </div>
                {newAddressForm.latitude ? (
                  <div style={{ marginTop: '6px', fontSize: '0.75rem', color: '#166534', fontWeight: '700' }}>
                    {newAddressForm.accuracy <= 2
                      ? `Exact Map Pin Set (${newAddressForm.latitude.toFixed(5)}, ${newAddressForm.longitude.toFixed(5)})`
                      : `Accuracy: ~${newAddressForm.accuracy || 15}m (${newAddressForm.latitude.toFixed(4)}, ${newAddressForm.longitude.toFixed(4)})`}
                  </div>
                ) : (
                  <div style={{ marginTop: '6px', fontSize: '0.72rem', color: '#64748b' }}>
                    Detect GPS or drag the map pin right onto your gate!
                  </div>
                )}
                {showMapPicker && (
                  <div style={{ marginTop: '10px' }}>
                    <LocationMapPicker
                      latitude={newAddressForm.latitude}
                      longitude={newAddressForm.longitude}
                      onChange={handleMapPinChangeInCart}
                      height={210}
                    />
                  </div>
                )}
              </div>

              <div>
                <label style={{ fontSize: '0.8rem', fontWeight: '800', color: '#334155', display: 'block', marginBottom: '6px' }}>Address Type</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  {['Home', 'Work', 'Other'].map(lbl => (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() => setNewAddressForm(prev => ({ ...prev, label: lbl }))}
                      style={{
                        flex: 1,
                        padding: '8px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        background: newAddressForm.label === lbl ? '#0f172a' : '#fff',
                        color: newAddressForm.label === lbl ? '#fff' : '#334155',
                        fontWeight: '800',
                        fontSize: '0.82rem',
                        cursor: 'pointer'
                      }}
                    >
                      {lbl === 'Home' ? '🏠 ' : lbl === 'Work' ? '🏢 ' : '📍 '}{lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label style={{ fontSize: '0.8rem', fontWeight: '800', color: '#334155', display: 'block', marginBottom: '6px' }}>
                  House / Flat / Street / Mohalla *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Flat 302, Green Valley Apartments, Station Road"
                  value={newAddressForm.line1}
                  onChange={(e) => setNewAddressForm(prev => ({ ...prev, line1: e.target.value }))}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.9rem' }}
                />
              </div>

              <div>
                <label style={{ fontSize: '0.8rem', fontWeight: '800', color: '#334155', display: 'block', marginBottom: '6px' }}>
                  Nearby Landmark (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Near Shiv Mandir / Behind City Hospital"
                  value={newAddressForm.landmark}
                  onChange={(e) => setNewAddressForm(prev => ({ ...prev, landmark: e.target.value }))}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.9rem' }}
                />
              </div>

              <div>
                <label style={{ fontSize: '0.8rem', fontWeight: '800', color: '#334155', display: 'block', marginBottom: '6px' }}>
                  Pincode
                </label>
                <input
                  type="text"
                  value={newAddressForm.pincode}
                  onChange={(e) => setNewAddressForm(prev => ({ ...prev, pincode: e.target.value }))}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.9rem' }}
                />
              </div>

              <div>
                <label style={{ fontSize: '0.8rem', fontWeight: '800', color: '#334155', display: 'block', marginBottom: '6px' }}>
                  Receiver Phone (Optional)
                </label>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  placeholder="10-digit mobile if ordering for someone else"
                  value={newAddressForm.phone}
                  onChange={(e) => setNewAddressForm(prev => ({ ...prev, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.9rem' }}
                />
              </div>

              <div style={{ display: 'flex', gap: '10px', marginTop: '10px' }}>
                <button
                  type="button"
                  onClick={() => { setShowAddressModal(false); setEditingAddressId(null); }}
                  style={{ flex: 1, padding: '12px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#f8fafc', color: '#475569', fontWeight: '800', cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingAddress}
                  style={{ flex: 1.5, padding: '12px', borderRadius: '10px', border: 'none', background: '#16a34a', color: '#fff', fontWeight: '900', cursor: 'pointer', boxShadow: '0 4px 12px rgba(22,163,74,0.3)' }}
                >
                  {savingAddress ? 'Saving...' : 'Save & Deliver Here'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showPhoneModal && (
        <PhoneCollectModal
          user={user}
          onClose={() => setShowPhoneModal(false)}
          onSaved={(updatedUser) => {
            onUserUpdate(updatedUser);
            setShowPhoneModal(false);
            if (fulfillmentType === 'DELIVERY') {
              if (!selectedAddress) {
                openNewAddressModal();
              } else if (isDeliveryMissingGps) {
                openEditAddressGpsModal(selectedAddress);
              } else if (isDeliveryOutOfRange) {
                alert(`Your selected address is ${deliveryDistanceKm.toFixed(1)} km away. This shop delivers within ${deliveryMaxDistanceKm} km only.`);
              } else {
                setStep('payment');
              }
            } else {
              setStep('pickup');
            }
          }}
        />
      )}

    </div>
  );
}
