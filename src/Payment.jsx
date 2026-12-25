import React, { useRef, useState } from 'react';
import useScrollToTop from './useScrollToTop';
import { userFetch } from './utils/api';
import { trackEvent } from './utils/analyticsEngine.js';
import {
  buildUpiDeepLink,
  ANDROID_UPI_APPS,
  isAndroidDevice,
  buildAndroidAppIntentUrl,
  copyToClipboard,
} from './utils/upi.js';
import { saveCheckoutDraft, clearCheckoutDraft, validateUpiRefClient } from './utils/checkoutRecovery.js';

// Payment flow (post-Razorpay refactor):
//   'UPI' — customer transfers directly to the shop's UPI ID via QR, Copy
//           UPI ID, or deep link, then pastes their Transaction ID / UTR.
//           Order is created with paymentStatus='PendingVerification'; the shop
//           matches the UTR and confirms via POST /orders/:id/mark-paid.
//   'POP' — Cash on Delivery (DELIVERY) or Pay at Shop (PICKUP). Order is created
//           with paymentStatus='Unpaid'; flips to 'Paid' on completion.
// No payment gateway involved — money flows directly to the shop's bank.

export default function Payment({
  user, cart, targetShop, finalBill, useCoins, coinsUsed,
  pickupTime, isUrgent, fulfillmentType = 'PICKUP', deliveryAddress = null, deliveryFee = 0,
  initialDraft = null,
  onUserUpdate, onBack, onCheckoutSuccess
}) {
  useScrollToTop();

  const isDelivery = fulfillmentType === 'DELIVERY';
  const totalPayable = Number(finalBill || 0) + (isDelivery ? Number(deliveryFee || 0) : 0);
  const [status, setStatus] = useState("");
  const shopUpiId = String(targetShop?.upiId || '').trim();
  const shopHasUpi = shopUpiId.includes('@');
  const [restoredNotice] = useState(() => Boolean(initialDraft?.step === 'payment' && initialDraft?.upiStep === 'pay'));
  // Default to UPI if the shop supports it; otherwise the only option is POP.
  const [paymentMethod, setPaymentMethod] = useState(() => {
    if (initialDraft?.paymentMethod === 'POP') return 'POP';
    if (initialDraft?.paymentMethod === 'UPI' && shopHasUpi) return 'UPI';
    return shopHasUpi ? 'UPI' : 'POP';
  });
  // Multi-step UPI flow: 'choose' → 'pay' → posting order
  const [upiStep, setUpiStep] = useState(() =>
    (initialDraft?.upiStep === 'pay' && shopHasUpi) ? 'pay' : 'choose'
  );
  const [upiTxnId, setUpiTxnId] = useState(() => initialDraft?.upiTransactionId || '');
  const [utrError, setUtrError] = useState('');
  const [showQr, setShowQr] = useState(false);
  const [copiedFeedback, setCopiedFeedback] = useState('');
  const isAndroid = React.useMemo(() => isAndroidDevice(), []);
  // Single-submit guard — set synchronously the moment the button is tapped so
  // a rapid double-tap can't fire two order POSTs. The previous status-string
  // check read stale state and let double orders slip through.
  const submittingRef = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const safeFinalBill = totalPayable;
  const safePickup = {
    pickupTime: pickupTime || null,
    isUrgent: Boolean(isUrgent),
  };

  const pickupLabel = isDelivery
    ? `🛵 Delivery to ${deliveryAddress?.label || 'Home'} (${[deliveryAddress?.line1, deliveryAddress?.landmark].filter(Boolean).join(', ')})`
    : safePickup.isUrgent
      ? '⚡ Urgent — ASAP'
      : safePickup.pickupTime
        ? `🕒 Pickup at ${new Date(safePickup.pickupTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
        : null;

  const cleanCartItems = () => cart
    .filter(item => item !== null)
    .map(item => {
      if (item.isCombo) {
        return {
          isCombo: true,
          comboId: item.comboId || String(item._id).replace(/^combo_/, ''),
          name: item.name,
          qty: Number(item.qty || 1),
          price: Number(item.sellingPrice !== undefined ? item.sellingPrice : (item.mrp || 0)),
          emoji: item.emoji || "🎁",
          savings: Number(item.savings || 0),
          comboItems: item.comboItems || []
        };
      }
      if (item.isCustomNote || String(item._id || '').startsWith('custom_parchi_note_')) {
        return {
          productId: item._id,
          isCustomNote: true,
          noteText: item.noteText || item.name || "",
          name: item.name,
          qty: Number(item.qty || 1),
          price: 0,
          image: "",
          qnty: item.qnty || "Priced at counter",
          brand: item.brand || "Custom Parchi Request",
          emoji: item.emoji || "📝",
        };
      }
      return {
        productId: item._id,
        name: item.name,
        qty: Number(item.qty || 1),
        price: Number(item.sellingPrice !== undefined ? item.sellingPrice : (item.mrp || 0)),
        image: item.image || "",
        qnty: item.qnty || "",
        brand: item.brand || "",
        emoji: item.emoji || "🛒",
      };
    });

  const placeOrder = async (method, upiTransactionId = '') => {
    const response = await userFetch(user, '/orders', {
      method: 'POST',
      body: JSON.stringify({
        shopId: targetShop._id,
        paymentMethod: method,
        upiTransactionId: method === 'UPI' ? upiTransactionId : undefined,
        items: cleanCartItems(),
        coinsUsed: useCoins ? Number(coinsUsed || 0) : 0,
        pickupTime: safePickup.pickupTime,
        isUrgent: safePickup.isUrgent,
        fulfillmentType: isDelivery ? 'DELIVERY' : 'PICKUP',
        deliveryAddress: isDelivery ? deliveryAddress : undefined,
        deliveryFee: isDelivery ? Number(deliveryFee || 0) : 0,
      }),
    });
    const order = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(order.error || 'Failed to place order');

    // Mirror the server-debited coin balance into local state so Cart/Header
    // reflect the new balance immediately. Trust the server's coinsUsed value.
    const debited = Number(order?.coinsUsed || 0);
    if (debited > 0) {
      const newCoinBalance = Math.max(0, Math.round(Number(user.coins || 0) - debited));
      const next = { ...user, coins: newCoinBalance };
      try { localStorage.setItem('packitout_user', JSON.stringify(next)); } catch { }
      if (onUserUpdate) onUserUpdate(next);
    }
    try {
      const formattedNewOrder = {
        ...order,
        shopId: {
          _id: targetShop._id,
          name: targetShop.name,
          phone: targetShop.phone,
          pincode: targetShop.pincode,
          fullAddress: targetShop.fullAddress,
          upiId: targetShop.upiId,
          shopImage: targetShop.shopImage,
        },
        userId: { _id: user._id, name: user.name, phone: user.phone },
      };
      sessionStorage.setItem('packitout_last_order', JSON.stringify(formattedNewOrder));

      // ⚡ Instantly update OrdersPage cache so track order shows the new order at 0ms!
      const cacheKey = `packitout_orders_cache_v1_${user._id}`;
      const existingRaw = localStorage.getItem(cacheKey);
      let existingList = [];
      if (existingRaw) {
        try {
          const parsed = JSON.parse(existingRaw);
          if (Array.isArray(parsed)) existingList = parsed;
        } catch {}
      }
      const updatedList = [formattedNewOrder, ...existingList.filter(o => o && o._id !== order._id)];
      localStorage.setItem(cacheKey, JSON.stringify(updatedList));
    } catch { }
    return order;
  };

  const handlePlacePopOrder = async () => {
    if (submittingRef.current) return;
    if (!targetShop?._id || !user?._id) {
      setStatus('❌ Missing shop or user info.');
      setTimeout(() => setStatus(''), 3000);
      return;
    }
    submittingRef.current = true;
    setIsSubmitting(true);
    setStatus('⏳ Placing order…');
    try {
      await placeOrder('POP');
      trackEvent('PURCHASE_COMPLETED', {
        method: 'POP',
        amount: safeFinalBill,
        itemsCount: cart.length,
        products: cart.filter(i => i).map(i => i.name),
        shopName: targetShop?.name,
        shopPincode: targetShop?.pincode,
        customerPincode: user?.pincode
      });
      setStatus('✅ Order Placed Successfully!');
      setTimeout(() => onCheckoutSuccess(), 250);
    } catch (err) {
      setStatus(`❌ ${err.message || 'Failed to place order'}`);
      setTimeout(() => setStatus(''), 3500);
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  React.useEffect(() => {
    saveCheckoutDraft({
      step: 'payment',
      paymentMethod,
      upiStep,
      upiTransactionId: upiTxnId,
    });
  }, [paymentMethod, upiStep, upiTxnId]);

  const upiLink = shopHasUpi
    ? buildUpiDeepLink({
        upiId: shopUpiId,
        payeeName: targetShop?.name || 'Shop',
        amount: safeFinalBill,
        note: `Order from ${user?.name || 'customer'}`,
      })
    : '';
  const upiQrUrl = upiLink
    ? `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=${encodeURIComponent(upiLink)}`
    : '';

  const handleEnterUpiPayStep = () => {
    if (!shopHasUpi) return;
    setUtrError('');
    setCopiedFeedback('');
    setUpiStep('pay');
    saveCheckoutDraft({
      step: 'payment',
      paymentMethod: 'UPI',
      upiStep: 'pay',
      upiTransactionId: upiTxnId,
    });
  };

  const handleCopyManualUpi = async () => {
    const copied = await copyToClipboard(shopUpiId);
    saveCheckoutDraft({
      step: 'payment',
      paymentMethod: 'UPI',
      upiStep: 'pay',
      upiTransactionId: upiTxnId,
    });
    if (copied) {
      const msg = `✅ UPI ID copied! Open your payment app & send ₹${safeFinalBill.toFixed(2)}`;
      setCopiedFeedback(msg);
      setStatus(msg);
      setTimeout(() => setStatus(''), 3200);
    } else {
      setStatus('❌ Could not copy — long-press the UPI ID to copy manually');
      setTimeout(() => setStatus(''), 3000);
    }
  };

  const handleCopyAndOpenApp = async (app) => {
    if (!shopHasUpi) return;
    const copied = await copyToClipboard(shopUpiId);
    saveCheckoutDraft({
      step: 'payment',
      paymentMethod: 'UPI',
      upiStep: 'pay',
      upiTransactionId: upiTxnId,
    });
    const msg = copied
      ? `✅ UPI ID copied! Paste in ${app.label}, send ₹${safeFinalBill.toFixed(2)} & return with UTR`
      : `Opening ${app.label} — send ₹${safeFinalBill.toFixed(2)} to ${shopUpiId} & return with UTR`;
    setCopiedFeedback(msg);
    setStatus(msg);
    setTimeout(() => setStatus(''), 4000);

    const intentUrl = buildAndroidAppIntentUrl(app.pkg, window.location.href);
    if (intentUrl) {
      setTimeout(() => {
        window.location.href = intentUrl;
      }, 120);
    }
  };

  const handleConfirmUpiPaid = async () => {
    if (submittingRef.current) return;
    if (!targetShop?._id || !user?._id) {
      setStatus('❌ Missing shop or user info.');
      setTimeout(() => setStatus(''), 3000);
      return;
    }
    const check = validateUpiRefClient(upiTxnId);
    if (!check.ok) {
      setUtrError(check.error);
      setStatus(`⚠️ ${check.error}`);
      setTimeout(() => setStatus(''), 3500);
      return;
    }
    setUtrError('');
    submittingRef.current = true;
    setIsSubmitting(true);
    setStatus('⏳ Verifying & placing order…');
    try {
      await placeOrder('UPI', check.value);
      clearCheckoutDraft();
      trackEvent('PURCHASE_COMPLETED', {
        method: 'UPI',
        amount: safeFinalBill,
        itemsCount: cart.length,
        products: cart.filter(i => i).map(i => i.name),
        shopName: targetShop?.name,
        shopPincode: targetShop?.pincode,
        customerPincode: user?.pincode
      });
      setStatus('✅ Order placed — the shop will confirm your UPI payment shortly.');
      setTimeout(() => onCheckoutSuccess(), 350);
    } catch (err) {
      const msg = err.message || 'Failed to place order';
      setUtrError(msg);
      setStatus(`❌ ${msg}`);
      setTimeout(() => setStatus(''), 4000);
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleCopyUpi = handleCopyManualUpi;

  const handleCopyAmount = async () => {
    const copied = await copyToClipboard(safeFinalBill.toFixed(2));
    if (copied) {
      setStatus(`📋 Amount ₹${safeFinalBill.toFixed(2)} copied`);
      setTimeout(() => setStatus(''), 2000);
    } else {
      setStatus('❌ Could not copy amount');
      setTimeout(() => setStatus(''), 2500);
    }
  };

  const handlePasteUtr = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        const cleaned = text.trim().replace(/\s+/g, '').toUpperCase();
        setUpiTxnId(cleaned);
        setUtrError('');
        setStatus('📋 Transaction ID pasted');
        setTimeout(() => setStatus(''), 1800);
      }
    } catch {
      setStatus('Long-press the box and tap Paste');
      setTimeout(() => setStatus(''), 2200);
    }
  };

  return (
    <div style={{ backgroundColor: '#f3f4f6', minHeight: '100vh', fontFamily: 'sans-serif', paddingBottom: '180px', animation: 'fadeIn 0.2s ease-in' }}>

      <div style={{ position: 'sticky', top: 0, backgroundColor: 'white', padding: '16px 20px', display: 'flex', alignItems: 'center', gap: '15px', borderBottom: '1px solid #e5e7eb', zIndex: 100 }}>
        <button onClick={onBack} style={{ background: 'none', border: 'none', fontSize: '1.4rem', cursor: 'pointer', color: '#111827', display: 'flex', alignItems: 'center' }}>←</button>
        <h2 style={{ margin: 0, fontSize: '1.2rem', color: '#111827', fontWeight: '800' }}>Payment</h2>
      </div>

      <div style={{ padding: '16px', maxWidth: '800px', margin: '0 auto' }}>

        <div style={{ backgroundColor: 'white', padding: '16px', borderRadius: '12px', marginBottom: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', boxShadow: '0 2px 8px rgba(0,0,0,0.02)' }}>
          <div style={{ color: '#64748b', fontWeight: '600', fontSize: '0.9rem' }}>Amount to Pay</div>
          <div style={{ color: '#111827', fontWeight: '900', fontSize: '1.4rem' }}>₹{safeFinalBill.toFixed(2)}</div>
        </div>

        {pickupLabel && (
          <div style={{ backgroundColor: safePickup.isUrgent ? '#fff1f2' : '#f0fdf4', border: safePickup.isUrgent ? '1px solid #fecaca' : '1px solid #bbf7d0', padding: '12px 16px', borderRadius: '12px', marginBottom: '20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontSize: '0.7rem', fontWeight: 800, letterSpacing: '0.5px', color: safePickup.isUrgent ? '#991b1b' : '#166534', textTransform: 'uppercase' }}>
                {isDelivery ? 'Home Delivery' : 'Pickup'}
              </div>
              <div style={{ fontWeight: 900, color: safePickup.isUrgent ? '#b91c1c' : '#166534', fontSize: '1rem', marginTop: '2px' }}>{pickupLabel}</div>
            </div>
            <button onClick={onBack} style={{ background: 'transparent', border: 'none', color: safePickup.isUrgent ? '#b91c1c' : '#166534', fontWeight: 800, fontSize: '0.85rem', cursor: 'pointer' }}>Change</button>
          </div>
        )}

        {upiStep === 'choose' && (
          <>
            <h3 style={{ fontSize: '1.05rem', fontWeight: '800', color: '#111827', marginBottom: '12px', paddingLeft: '4px' }}>Choose how you want to pay</h3>

            <div style={{ backgroundColor: 'white', borderRadius: '12px', overflow: 'hidden', boxShadow: '0 2px 8px rgba(0,0,0,0.02)' }}>

              <label
                style={{
                  display: 'flex', alignItems: 'center', padding: '16px',
                  borderBottom: '1px solid #f1f5f9',
                  cursor: shopHasUpi ? 'pointer' : 'not-allowed',
                  backgroundColor: paymentMethod === 'UPI' ? '#f4fbf6' : 'white',
                  opacity: shopHasUpi ? 1 : 0.55,
                }}
              >
                <input
                  type="radio" name="payment" value="UPI"
                  checked={paymentMethod === 'UPI'}
                  onChange={() => shopHasUpi && setPaymentMethod('UPI')}
                  disabled={!shopHasUpi}
                  style={{ width: '20px', height: '20px', accentColor: '#0c831f', marginRight: '16px' }}
                />
                <div style={{ fontSize: '1.5rem', marginRight: '12px' }}>📱</div>
                <div>
                  <div style={{ fontWeight: '800', color: '#111827', fontSize: '1rem' }}>UPI to Shop (QR / UPI ID)</div>
                  <div style={{ fontSize: '0.75rem', color: shopHasUpi ? '#22c55e' : '#94a3b8', fontWeight: '600', marginTop: '2px' }}>
                    {shopHasUpi ? `Pay ${targetShop?.name || 'the shop'} & enter Transaction ID / UTR` : 'This shop has not set up UPI'}
                  </div>
                </div>
              </label>

              <label style={{ display: 'flex', alignItems: 'center', padding: '16px', cursor: 'pointer', backgroundColor: paymentMethod === 'POP' ? '#f4fbf6' : 'white' }}>
                <input
                  type="radio" name="payment" value="POP"
                  checked={paymentMethod === 'POP'}
                  onChange={() => setPaymentMethod('POP')}
                  style={{ width: '20px', height: '20px', accentColor: '#0c831f', marginRight: '16px' }}
                />
                <div style={{ fontSize: '1.5rem', marginRight: '12px' }}>💵</div>
                <div>
                  <div style={{ fontWeight: '800', color: '#111827', fontSize: '1rem' }}>
                    {isDelivery ? 'Cash on Delivery (COD)' : 'Pay on Shop'}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: '600', marginTop: '2px' }}>
                    {isDelivery
                      ? `Pay ₹${safeFinalBill.toFixed(2)} cash when the delivery partner arrives`
                      : 'Pay cash or UPI at the counter when you pick up'}
                  </div>
                </div>
              </label>

            </div>
          </>
        )}

        {upiStep === 'pay' && (
          <div style={{ backgroundColor: 'white', borderRadius: '14px', padding: '18px', boxShadow: '0 2px 10px rgba(0,0,0,0.04)', display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {restoredNotice && (
              <div style={{
                backgroundColor: '#eff6ff',
                border: '1px solid #bfdbfe',
                color: '#1e40af',
                padding: '10px 12px',
                borderRadius: '10px',
                fontSize: '0.82rem',
                fontWeight: 700,
              }}>
                🔄 Checkout restored after app switch. Enter your UPI Transaction ID / UTR below to complete your {isDelivery ? 'Home Delivery' : 'Pickup'} order.
              </div>
            )}

            <div>
              <h3 style={{ fontSize: '1.06rem', fontWeight: '900', color: '#111827', margin: '0 0 4px' }}>
                Step 1: Pay ₹{safeFinalBill.toFixed(2)} to {targetShop?.name || 'the shop'}
              </h3>
              <p style={{ fontSize: '0.82rem', color: '#475569', margin: 0, lineHeight: 1.4 }}>
                Copy the shop UPI ID and send <strong>₹{safeFinalBill.toFixed(2)}</strong> using your payment app. Your order details stay saved when you return.
              </p>
            </div>

            {/* Compact Shop UPI ID + Amount strip */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '8px', alignItems: 'center', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', padding: '10px 12px', borderRadius: '10px' }}>
                <div style={{ overflow: 'hidden' }}>
                  <div style={{ fontSize: '0.66rem', color: '#64748b', fontWeight: 800, textTransform: 'uppercase' }}>Shop UPI ID</div>
                  <div style={{ fontSize: '0.96rem', color: '#0f172a', fontWeight: 900, marginTop: '1px', overflow: 'hidden', textOverflow: 'ellipsis' }}>{shopUpiId}</div>
                </div>
                <button type="button" onClick={handleCopyUpi} style={{ background: 'white', border: '1px solid #cbd5e1', color: '#0f172a', fontWeight: 800, padding: '8px 12px', borderRadius: '8px', fontSize: '0.8rem', cursor: 'pointer' }}>
                  📋 Copy UPI
                </button>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', padding: '9px 12px', borderRadius: '10px' }}>
                <div>
                  <span style={{ fontSize: '0.72rem', color: '#15803d', fontWeight: 800, marginRight: '6px' }}>AMOUNT TO SEND:</span>
                  <span style={{ fontSize: '1.05rem', color: '#166534', fontWeight: 900 }}>₹{safeFinalBill.toFixed(2)}</span>
                </div>
                <button type="button" onClick={handleCopyAmount} style={{ background: 'white', border: '1px solid #86efac', color: '#166534', fontWeight: 800, padding: '6px 10px', borderRadius: '8px', fontSize: '0.76rem', cursor: 'pointer' }}>
                  📋 Copy ₹
                </button>
              </div>
            </div>

            {copiedFeedback && (
              <div style={{
                backgroundColor: '#dcfce7',
                border: '1.5px solid #22c55e',
                color: '#14532d',
                padding: '10px 12px',
                borderRadius: '10px',
                fontSize: '0.82rem',
                fontWeight: 800,
                lineHeight: 1.4,
              }}>
                {copiedFeedback}
              </div>
            )}

            {/* Android Per-App Clean Shortcuts (opens chosen app home screen, no unsigned upi://pay link) */}
            {isAndroid && (
              <div>
                <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#334155', marginBottom: '7px' }}>
                  Quick Copy UPI ID &amp; Open App:
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                  {ANDROID_UPI_APPS.map((app) => (
                    <button
                      key={app.id}
                      type="button"
                      onClick={() => handleCopyAndOpenApp(app)}
                      style={{
                        padding: '10px 6px',
                        borderRadius: '10px',
                        border: `1.5px solid ${app.border}`,
                        backgroundColor: app.bg,
                        color: app.accent,
                        fontWeight: 900,
                        fontSize: '0.82rem',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: '2px',
                      }}
                    >
                      <span>{app.shortLabel} ↗</span>
                      <span style={{ fontSize: '0.66rem', fontWeight: 700, opacity: 0.85 }}>Copy &amp; Open</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Manual Copy & Pay Option (for BHIM / Amazon Pay / Cred / Bank Apps / iPhone / Desktop) */}
            <div style={{
              backgroundColor: '#f8fafc',
              border: '1px solid #cbd5e1',
              borderRadius: '10px',
              padding: '11px 12px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}>
              <div style={{ fontSize: '0.78rem', color: '#334155', lineHeight: 1.4 }}>
                <strong>{isAndroid ? 'Using BHIM, Cred, Amazon Pay, Bank App, or none of these?' : 'Pay using your UPI app:'}</strong>{' '}
                First copy the Shop UPI ID, open your payment app yourself, send <strong>₹{safeFinalBill.toFixed(2)}</strong>, then return here to enter the UTR.
              </div>
              <button
                type="button"
                onClick={handleCopyManualUpi}
                style={{
                  width: '100%',
                  padding: '11px',
                  backgroundColor: copiedFeedback ? '#15803d' : '#0f172a',
                  color: 'white',
                  border: 'none',
                  borderRadius: '9px',
                  fontWeight: 800,
                  fontSize: '0.88rem',
                  cursor: 'pointer',
                }}
              >
                {copiedFeedback ? '✅ UPI ID Copied — Open Your Payment App' : '📋 Copy UPI ID & Pay Manually'}
              </button>
            </div>

            {/* Collapsible Dynamic QR Code (collapsed by default to keep screen compact) */}
            {upiQrUrl && (
              <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', overflow: 'hidden', backgroundColor: '#f8fafc' }}>
                <button
                  type="button"
                  onClick={() => setShowQr((prev) => !prev)}
                  aria-expanded={showQr}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    background: 'transparent',
                    border: 'none',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: '0.82rem',
                    fontWeight: 800,
                    color: '#1e293b',
                    cursor: 'pointer',
                  }}
                >
                  <span>📷 {showQr ? 'Hide Payment QR Code' : `Show Payment QR Code (Auto-fills ₹${safeFinalBill.toFixed(2)})`}</span>
                  <span>{showQr ? '▲' : '▼'}</span>
                </button>
                {showQr && (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '4px 12px 14px' }}>
                    <img
                      src={upiQrUrl}
                      alt={`UPI QR for ${shopUpiId}`}
                      width={185}
                      height={185}
                      style={{ borderRadius: '10px', backgroundColor: '#fff', padding: '6px', border: '1px solid #e2e8f0' }}
                    />
                    <div style={{ fontSize: '0.74rem', color: '#475569', fontWeight: 700, marginTop: '8px', textAlign: 'center' }}>
                      Scan from another phone or screenshot &amp; use <strong>"Scan from Gallery"</strong> inside GPay / PhonePe
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Step 2: Transaction ID / UTR Entry */}
            <div style={{ borderTop: '1.5px dashed #e2e8f0', paddingTop: '14px' }}>
              <div style={{ fontSize: '0.95rem', fontWeight: 900, color: '#0f172a', marginBottom: '4px' }}>
                Step 2: Enter Payment Transaction ID / UTR *
              </div>
              <div style={{ fontSize: '0.78rem', color: '#64748b', marginBottom: '8px', lineHeight: 1.4 }}>
                After payment succeeds, copy the <strong>12-digit UTR / UPI Ref No.</strong> (or PhonePe / GPay Transaction ID) and paste it here:
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <input
                  type="text"
                  placeholder="e.g. 435109283712 or T2412..."
                  value={upiTxnId}
                  onChange={(e) => {
                    setUpiTxnId(e.target.value.replace(/\s+/g, '').toUpperCase());
                    if (utrError) setUtrError('');
                  }}
                  maxLength={45}
                  disabled={isSubmitting}
                  style={{
                    flex: 1,
                    padding: '12px',
                    borderRadius: '10px',
                    border: utrError ? '2px solid #ef4444' : '1.5px solid #cbd5e1',
                    fontSize: '0.96rem',
                    fontWeight: 800,
                    letterSpacing: '0.6px',
                    boxSizing: 'border-box',
                    color: '#0f172a',
                    backgroundColor: '#fff',
                  }}
                />
                <button
                  type="button"
                  onClick={handlePasteUtr}
                  disabled={isSubmitting}
                  style={{
                    padding: '0 12px',
                    borderRadius: '10px',
                    border: '1px solid #cbd5e1',
                    backgroundColor: '#f8fafc',
                    color: '#334155',
                    fontWeight: 800,
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                  }}
                >
                  Paste
                </button>
              </div>
              {utrError && (
                <div style={{ marginTop: '6px', color: '#b91c1c', fontSize: '0.78rem', fontWeight: 700 }}>
                  ⚠️ {utrError}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setUpiStep('choose')}
              style={{ width: '100%', padding: '11px', backgroundColor: 'white', color: '#475569', border: '1px solid #cbd5e1', borderRadius: '10px', fontWeight: 700, fontSize: '0.86rem', cursor: 'pointer' }}
            >
              ← Change Payment Method
            </button>
          </div>
        )}
      </div>

      {status && (
        <div role="status" aria-live="polite" style={{ position: 'fixed', bottom: '130px', left: '50%', transform: 'translateX(-50%)', backgroundColor: '#334155', color: 'white', padding: '12px 24px', borderRadius: '30px', fontWeight: 'bold', fontSize: '0.9rem', zIndex: 1000, boxShadow: '0 4px 15px rgba(0,0,0,0.2)', whiteSpace: 'nowrap', maxWidth: '90vw', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {status}
        </div>
      )}

      <div style={{ position: 'fixed', bottom: '70px', left: 0, right: 0, backgroundColor: 'white', padding: '12px 16px', borderTop: '1px solid #e5e7eb', boxShadow: '0 -4px 10px rgba(0,0,0,0.03)', zIndex: 90 }}>
        {upiStep === 'choose' && paymentMethod === 'UPI' && (
          <button
            onClick={handleEnterUpiPayStep}
            disabled={!shopHasUpi || isSubmitting}
            aria-busy={isSubmitting}
            style={{ width: '100%', maxWidth: '800px', margin: '0 auto', display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '16px 20px', backgroundColor: '#0c831f', color: 'white', border: 'none', borderRadius: '12px', fontWeight: '900', fontSize: '1.1rem', cursor: shopHasUpi ? 'pointer' : 'not-allowed', boxShadow: '0 4px 12px rgba(12, 131, 31, 0.3)', opacity: shopHasUpi ? 1 : 0.55, transition: 'all 0.2s ease' }}
          >
            Continue to UPI Payment — ₹{safeFinalBill.toFixed(2)}
          </button>
        )}
        {upiStep === 'choose' && paymentMethod === 'POP' && (
          <button
            onClick={handlePlacePopOrder}
            disabled={isSubmitting}
            aria-busy={isSubmitting}
            style={{ width: '100%', maxWidth: '800px', margin: '0 auto', display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '16px 20px', backgroundColor: '#0c831f', color: 'white', border: 'none', borderRadius: '12px', fontWeight: '900', fontSize: '1.1rem', cursor: 'pointer', boxShadow: '0 4px 12px rgba(12, 131, 31, 0.3)', opacity: isSubmitting ? 0.7 : 1, transition: 'all 0.2s ease' }}
          >
            {isSubmitting ? 'Processing…' : `Place ${isDelivery ? 'COD ' : ''}Order for ₹${safeFinalBill.toFixed(2)}`}
          </button>
        )}
        {upiStep === 'pay' && (
          <button
            onClick={handleConfirmUpiPaid}
            disabled={isSubmitting}
            aria-busy={isSubmitting}
            style={{ width: '100%', maxWidth: '800px', margin: '0 auto', display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '16px 20px', backgroundColor: upiTxnId.trim().length >= 8 ? '#0c831f' : '#334155', color: 'white', border: 'none', borderRadius: '12px', fontWeight: '900', fontSize: '1.05rem', cursor: 'pointer', boxShadow: '0 4px 12px rgba(12, 131, 31, 0.3)', opacity: isSubmitting ? 0.7 : 1, transition: 'all 0.2s ease' }}
          >
            {isSubmitting ? 'Placing order…' : `✅ Place Order with Transaction ID (₹${safeFinalBill.toFixed(2)})`}
          </button>
        )}
      </div>

    </div>
  );
}
