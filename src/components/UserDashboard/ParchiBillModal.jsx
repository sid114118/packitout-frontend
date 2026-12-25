import React, { useEffect, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from '../../ui/DialogProvider.jsx';
import { userFetch, BASE_URL } from '../../utils/api.js';
import { cdnImage } from '../../utils/cloudinaryUrl.js';
import { buildUpiDeepLink } from '../../utils/upi.js';

const calcDistanceKm = (lat1, lng1, lat2, lng2) => {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
};

const hasGpsCoords = (a) => {
  if (!a) return false;
  const lat = Number(a.latitude);
  const lng = Number(a.longitude);
  return a.latitude !== null && a.latitude !== undefined && a.latitude !== '' &&
    a.longitude !== null && a.longitude !== undefined && a.longitude !== '' &&
    Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
};

// Lists the user's parchis (status: quoted = bill waiting, accepted = paid /
// pay-on-pickup confirmed). The "quoted" rows offer two payment buttons:
//   UPI       — opens upi://pay?pa=<shopUpiId>... so the user can pay via any
//               UPI app; then POSTs /accept-bill with paymentMethod='UPI'.
//   Pay on Pickup — POSTs /accept-bill with paymentMethod='POP'.
// Either way the bill becomes a real Order on the server, surfacing in
// OrdersPage like a normal order.
export default function ParchiBillModal({ open, onClose, user }) {
  const toast = useToast();
  const [parchis, setParchis] = useState([]);
  const [addresses, setAddresses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actingId, setActingId] = useState(null);

  const refresh = useCallback(async () => {
    if (!user?._id) return;
    setLoading(true);
    try {
      const [res, addrRes] = await Promise.all([
        userFetch(user, `/parchis/user/${user._id}/all`),
        userFetch(user, `/users/${user._id}/addresses`),
      ]);
      const data = res.ok ? await res.json() : [];
      const addrData = addrRes.ok ? await addrRes.json() : [];
      setParchis(Array.isArray(data) ? data : []);
      setAddresses(Array.isArray(addrData) ? addrData : []);
    } catch { /* keep previous list */ }
    finally { setLoading(false); }
  }, [user]);

  useEffect(() => { 
    if (!open || !user?._id) return;
    refresh(); 
    
    // Connect to SSE while modal is open so it auto-refreshes when shop sends the bill
    const token = user.token || user.sessionToken || (user.sessionTokens && user.sessionTokens[0]?.token);
    if (!token) return;
    
    const sseUrl = `${BASE_URL.replace(/\/api$/, '')}/user-events/${user._id}?token=${token}`;
    const eventSource = new EventSource(sseUrl);
    
    let sseTimeout;
    const debouncedRefresh = () => {
      clearTimeout(sseTimeout);
      sseTimeout = setTimeout(refresh, 500);
    };

    // The shop sending a bill creates a Notification, which fires this event
    eventSource.addEventListener('new_notification', debouncedRefresh);
    // Also listen for any explicit parchi refresh events just in case
    eventSource.addEventListener('refresh_parchis', debouncedRefresh);
    
    return () => {
      clearTimeout(sseTimeout);
      eventSource.close();
    };
  }, [open, refresh, user]);

  if (!open) return null;

  const payViaUpi = (parchi, deliveryFee = 0) => {
    const bill = parchi.bill || {};
    if (!bill.shopUpiId) { toast('Shop has not set a UPI ID yet.', 'error'); return; }
    const shortId = parchi._id.slice(-5).toUpperCase();
    const note = `Zeepzy Parchi #${shortId}`;
    const totalPay = Number(bill.totalAmount || 0) + Number(deliveryFee || 0);
    const upiUrl = buildUpiDeepLink({
      upiId: bill.shopUpiId,
      payeeName: bill.shopName || 'Shop',
      amount: totalPay,
      note,
    });
    if (!upiUrl) { toast('Invalid shop UPI ID.', 'error'); return; }
    // Deep link opens any installed UPI app; if none, the browser falls back.
    window.location.href = upiUrl;
  };

  const confirmUpiPaid = async (parchi, deliveryOpts = {}) => {
    if (!window.confirm('Confirm only after the UPI payment is successful. Continue?')) return;
    await accept(parchi, 'UPI', deliveryOpts);
  };

  const acceptPop = async (parchi, deliveryOpts = {}) => {
    const msg = deliveryOpts.fulfillmentType === 'DELIVERY'
      ? 'Confirm Cash on Delivery? You will pay the delivery partner upon receiving your order.'
      : 'Confirm pay-on-pickup? You will pay the shop directly when you collect your order.';
    if (!window.confirm(msg)) return;
    await accept(parchi, 'POP', deliveryOpts);
  };

  const accept = async (parchi, method, deliveryOpts = {}) => {
    setActingId(parchi._id);
    try {
      const res = await userFetch(user, `/parchis/${parchi._id}/accept-bill`, {
        method: 'POST',
        body: JSON.stringify({
          paymentMethod: method,
          ...(deliveryOpts.fulfillmentType === 'DELIVERY'
            ? { fulfillmentType: 'DELIVERY', deliveryAddress: deliveryOpts.deliveryAddress }
            : { fulfillmentType: 'PICKUP' }),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast(err.error || 'Could not confirm bill', 'error');
        return;
      }
      toast('Order placed! Check My Orders for status.');
      await refresh();
    } catch { toast('Network error.', 'error'); }
    finally { setActingId(null); }
  };

  const quoted = parchis.filter(p => p.status === 'quoted');
  const otherRecent = parchis.filter(p => p.status !== 'quoted').slice(0, 6);

  return createPortal(
    <div onClick={onClose} style={overlayStyle} role="dialog" aria-modal="true">
      <div onClick={e => e.stopPropagation()} style={sheetStyle}>
        <div style={{ padding: '18px 20px 8px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, color: '#0f172a', fontSize: '1.15rem', fontWeight: 800 }}>🧾 My Parchi Bills</h3>
          <button onClick={onClose} aria-label="Close" style={{ border: 'none', background: 'transparent', fontSize: '1.4rem', color: '#64748b', cursor: 'pointer' }}>×</button>
        </div>

        <div style={{ overflowY: 'auto', padding: 14 }}>
          {loading ? (
            <div style={{ color: '#94a3b8', padding: 30, textAlign: 'center' }}>Loading…</div>
          ) : quoted.length === 0 && otherRecent.length === 0 ? (
            <EmptyState />
          ) : (
            <>
              {quoted.length > 0 && (
                <>
                  <SectionLabel>Awaiting Your Payment</SectionLabel>
                  {quoted.map(p => (
                    <QuotedBillCard
                      key={p._id}
                      parchi={p}
                      addresses={addresses}
                      busy={actingId === p._id}
                      onPayUpi={(fee) => payViaUpi(p, fee)}
                      onConfirmUpiPaid={(opts) => confirmUpiPaid(p, opts)}
                      onAcceptPop={(opts) => acceptPop(p, opts)}
                    />
                  ))}
                </>
              )}
              {otherRecent.length > 0 && (
                <>
                  <SectionLabel>Recent</SectionLabel>
                  {otherRecent.map(p => <RecentParchiRow key={p._id} parchi={p} />)}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

const SectionLabel = ({ children }) => (
  <div style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.5, margin: '4px 0 8px' }}>{children}</div>
);

const EmptyState = () => (
  <div style={{ padding: 40, textAlign: 'center', color: '#64748b' }}>
    <div style={{ fontSize: '2.5rem', marginBottom: 8 }}>🧾</div>
    No parchi bills yet. Upload a handwritten list from the shop page and the shop will send you a bill here.
  </div>
);

function QuotedBillCard({ parchi, addresses = [], busy, onPayUpi, onConfirmUpiPaid, onAcceptPop }) {
  const bill = parchi.bill || {};
  const sd = parchi.shopDelivery;
  const supportsDelivery = Boolean(sd?.deliveryEnabledByAdmin && sd?.deliveryActive);
  const [fulfillmentType, setFulfillmentType] = useState('PICKUP');
  const [selectedAddrId, setSelectedAddrId] = useState(() => {
    const def = addresses.find(a => a.isDefault) || addresses[0];
    return def?._id || '';
  });

  useEffect(() => {
    if (!selectedAddrId && addresses.length > 0) {
      const def = addresses.find(a => a.isDefault) || addresses[0];
      if (def?._id) setSelectedAddrId(def._id);
    }
  }, [addresses, selectedAddrId]);

  const selectedAddr = addresses.find(a => String(a._id) === String(selectedAddrId)) || addresses[0] || null;
  const isDelivery = supportsDelivery && fulfillmentType === 'DELIVERY';
  const itemTotal = Number(bill.totalAmount || 0);
  const minOrder = Number(sd?.deliveryMinOrder || 0);
  const deliveryFee = isDelivery ? Number(sd?.deliveryFee || 0) : 0;
  const belowMin = isDelivery && minOrder > 0 && itemTotal < minOrder;
  const missingGps = isDelivery && (!selectedAddr || !hasGpsCoords(selectedAddr));
  const shopCoords = Array.isArray(sd?.location?.coordinates) ? sd.location.coordinates : null;
  const distKm = (isDelivery && shopCoords?.length === 2 && hasGpsCoords(selectedAddr))
    ? calcDistanceKm(Number(shopCoords[1]), Number(shopCoords[0]), Number(selectedAddr.latitude), Number(selectedAddr.longitude))
    : null;
  const maxKm = Number(sd?.deliveryMaxDistanceKm || 3);
  const outOfRange = isDelivery && distKm !== null && distKm > maxKm;
  const deliveryBlocked = isDelivery && (belowMin || missingGps || outOfRange);
  const totalPayable = itemTotal + deliveryFee;
  const deliveryOpts = isDelivery
    ? { fulfillmentType: 'DELIVERY', deliveryAddress: selectedAddr }
    : { fulfillmentType: 'PICKUP' };

  return (
    <div style={{ background: 'white', border: '2px solid #bbf7d0', borderRadius: 16, padding: 14, marginBottom: 14, boxShadow: '0 4px 12px rgba(22,163,74,0.06)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
        {parchi.imageUrl && (
          <img src={cdnImage(parchi.imageUrl, 160)} alt="parchi" style={{ width: 48, height: 48, borderRadius: 10, objectFit: 'cover', border: '1px solid #e2e8f0' }} />
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.95rem' }}>{bill.shopName || 'Shop'}</div>
          <div style={{ color: '#64748b', fontSize: '0.78rem' }}>Bill sent {bill.sentAt ? new Date(bill.sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</div>
        </div>
        <div style={{ fontSize: '1.3rem', color: '#16a34a', fontWeight: 900 }}>₹{totalPayable}</div>
      </div>

      <div style={{ background: '#f8fafc', borderRadius: 10, padding: 10, marginBottom: 12 }}>
        {(bill.items || []).map((it, i) => (
          <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', color: '#334155', padding: '3px 0' }}>
            <span>{it.emoji ? `${it.emoji} ` : ''}{it.name} × {it.qty}</span>
            <span style={{ fontWeight: 700 }}>₹{it.price * it.qty}</span>
          </div>
        ))}
        {isDelivery && (
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', color: '#16a34a', paddingTop: 6, marginTop: 4, borderTop: '1px dashed #cbd5e1', fontWeight: 700 }}>
            <span>🛵 Delivery Fee</span>
            <span>{deliveryFee === 0 ? 'FREE' : `₹${deliveryFee}`}</span>
          </div>
        )}
      </div>

      {supportsDelivery && (
        <div style={{ marginBottom: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, background: '#f1f5f9', padding: 4, borderRadius: 10, marginBottom: isDelivery ? 8 : 0 }}>
            <button
              type="button"
              onClick={() => setFulfillmentType('PICKUP')}
              style={{
                padding: '7px 8px', borderRadius: 8, border: 'none', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer',
                background: fulfillmentType === 'PICKUP' ? '#fff' : 'transparent', color: '#0f172a',
              }}
            >
              🏃‍♂️ Store Pickup
            </button>
            <button
              type="button"
              onClick={() => setFulfillmentType('DELIVERY')}
              style={{
                padding: '7px 8px', borderRadius: 8, border: 'none', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer',
                background: fulfillmentType === 'DELIVERY' ? '#16a34a' : 'transparent',
                color: fulfillmentType === 'DELIVERY' ? '#fff' : '#475569',
              }}
            >
              🛵 Delivery {Number(sd?.deliveryFee || 0) === 0 ? '(FREE)' : `(₹${sd.deliveryFee})`}
            </button>
          </div>

          {isDelivery && (
            <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: 10, fontSize: '0.78rem' }}>
              {addresses.length > 0 ? (
                <>
                  <select
                    value={selectedAddr?._id || ''}
                    onChange={e => setSelectedAddrId(e.target.value)}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: '0.8rem', fontWeight: 700, marginBottom: 4 }}
                  >
                    {addresses.map(a => (
                      <option key={a._id} value={a._id}>
                        {a.label || 'Home'} - {a.line1} {hasGpsCoords(a) ? '📍' : '[Needs GPS]'}
                      </option>
                    ))}
                  </select>
                  {missingGps && (
                    <div style={{ color: '#b45309', fontWeight: 800, marginTop: 4 }}>
                      ⚠️ Selected address needs a GPS/map pin. Add GPS in Profile → My Addresses.
                    </div>
                  )}
                  {outOfRange && (
                    <div style={{ color: '#b91c1c', fontWeight: 800, marginTop: 4 }}>
                      🚫 Address is {distKm.toFixed(1)} km away (max {maxKm} km).
                    </div>
                  )}
                  {belowMin && (
                    <div style={{ color: '#b45309', fontWeight: 800, marginTop: 4 }}>
                      🛵 Min order for delivery is ₹{minOrder}.
                    </div>
                  )}
                </>
              ) : (
                <div style={{ color: '#b91c1c', fontWeight: 800 }}>
                  📍 Add a GPS-pinned address in Profile → My Addresses for delivery.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <button onClick={() => onPayUpi(deliveryFee)} disabled={busy || deliveryBlocked} style={{ ...primaryBtn('#3b82f6'), opacity: (busy || deliveryBlocked) ? 0.55 : 1 }}>
          💸 Open UPI App
        </button>
        <button onClick={() => onAcceptPop(deliveryOpts)} disabled={busy || deliveryBlocked} style={{ ...primaryBtn('#0f172a'), opacity: (busy || deliveryBlocked) ? 0.55 : 1 }}>
          {isDelivery ? '💵 Cash on Delivery' : '🛍️ Pay on Pickup'}
        </button>
      </div>
      <button onClick={() => onConfirmUpiPaid(deliveryOpts)} disabled={busy || deliveryBlocked} style={{ width: '100%', marginTop: 8, padding: 10, background: '#dcfce7', color: '#15803d', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: '0.85rem', cursor: (busy || deliveryBlocked) ? 'not-allowed' : 'pointer', opacity: (busy || deliveryBlocked) ? 0.55 : 1 }}>
        ✅ I have paid via UPI — confirm order
      </button>
      <div style={{ marginTop: 6, fontSize: '0.7rem', color: '#94a3b8', textAlign: 'center' }}>
        Pay to: <strong>{bill.shopUpiId}</strong>
      </div>
    </div>
  );
}

function RecentParchiRow({ parchi }) {
  const bill = parchi.bill || {};
  const label = parchi.status === 'accepted'
    ? `Paid via ${parchi.acceptedPaymentMethod === 'UPI' ? 'UPI' : 'Pay on Pickup'}`
    : parchi.status === 'pending' ? 'Awaiting shop quote'
    : parchi.status;
  return (
    <div style={{ position: 'relative', overflow: 'hidden', background: 'white', border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <div style={{ position: 'relative', zIndex: 1 }}>
        <div style={{ fontWeight: 700, color: '#0f172a', fontSize: '0.9rem' }}>{bill.shopName || 'Shop'}</div>
        <div style={{ color: '#64748b', fontSize: '0.78rem' }}>{label}</div>
      </div>
      {bill.totalAmount ? <div style={{ fontWeight: 800, color: '#16a34a', position: 'relative', zIndex: 1 }}>₹{bill.totalAmount}</div> : null}
      
      {parchi.status === 'accepted' && (
        <div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%) rotate(-15deg)', color: 'rgba(22, 163, 74, 0.1)', border: '3px solid rgba(22, 163, 74, 0.1)', padding: '4px 10px', borderRadius: '8px', fontSize: '1.2rem', fontWeight: '900', letterSpacing: '2px', zIndex: 0, pointerEvents: 'none', textTransform: 'uppercase' }}>
          VERIFIED
        </div>
      )}
    </div>
  );
}

const primaryBtn = (bg) => ({ padding: 12, background: bg, color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: '0.88rem', cursor: 'pointer' });

const overlayStyle = { position: 'fixed', inset: 0, backgroundColor: 'rgba(15,23,42,0.55)', backdropFilter: 'blur(4px)', zIndex: 2147483646, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' };
const sheetStyle = { backgroundColor: 'white', width: '100%', maxWidth: 520, maxHeight: '92vh', borderTopLeftRadius: 24, borderTopRightRadius: 24, display: 'flex', flexDirection: 'column', fontFamily: 'system-ui, sans-serif' };
