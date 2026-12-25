import React, { useState, useEffect } from 'react';
import { useToast } from '../../ui/DialogProvider.jsx';
import { useOrderAlarm } from '../../utils/orderAlarm.js';
import { adminFetch } from '../../utils/api.js';

// Admin alarm only fires once an order has been Pending this long — short enough
// to escalate before the customer gives up, long enough that the shop gets a fair
// window to accept on their own without admin noise.
const STALLED_THRESHOLD_MS = 2 * 60 * 1000;

export default function GlobalOrdersTab({ orders }) {
  const toast = useToast();
  const [pingingOrderId, setPingingOrderId] = useState(null);
  const [filterType, setFilterType] = useState('ALL'); // 'ALL' | 'DELIVERY' | 'PICKUP'

  // Re-evaluate "is this order stalled now?" every 15s. The `orders` prop only
  // refreshes on tab mount, but the threshold check is purely time-based — this
  // tick re-runs the filter without needing a refetch.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);

  const stalledOrders = (orders || []).filter(o =>
    o.status === 'Pending' && (now - new Date(o.createdAt).getTime()) > STALLED_THRESHOLD_MS
  );
  const stalledCount = stalledOrders.length;
  const { muted, setMuted, needsUnlock, unlock } = useOrderAlarm(stalledCount > 0, { intervalMs: 3500 });

  // --- 🔔 THE PING FUNCTION ---
  const handlePingShop = async (shopId, orderId) => {
    // Failsafe: Handle populated shop objects vs raw string IDs
    const targetShopId = typeof shopId === 'object' ? shopId?._id : shopId;
    if (!targetShopId) {
      toast("Shop ID is missing from this order.", 'error');
      return;
    }

    setPingingOrderId(orderId); // Show loading state on button

    try {
      const res = await adminFetch(`/admin/ping-shop`, {
        method: "POST",
        body: JSON.stringify({ shopId: targetShopId, orderId })
      });

      if (res.ok) {
        toast("🔔 Urgent ping sent! Shop's phone is buzzing now.");
      } else {
        toast("Failed to send ping. Check server connection.", 'error');
      }
    } catch (err) {
      console.error(err);
      toast("Network error.", 'error');
    }
    setPingingOrderId(null); // Reset loading state
  };

  const allOrders = Array.isArray(orders) ? orders : [];
  const deliveryOrdersCount = allOrders.filter(o => o.fulfillmentType === 'DELIVERY').length;
  const activeDeliveryCount = allOrders.filter(
    o => o.fulfillmentType === 'DELIVERY' && !o.status?.includes('✅') && !o.status?.includes('❌')
  ).length;
  const pickupOrdersCount = allOrders.length - deliveryOrdersCount;

  const visibleOrders = allOrders.filter(o => {
    if (filterType === 'DELIVERY') return o.fulfillmentType === 'DELIVERY';
    if (filterType === 'PICKUP') return o.fulfillmentType !== 'DELIVERY';
    return true;
  });

  const buildMapsUrl = (addr) => {
    if (addr?.latitude && addr?.longitude) {
      return `https://www.google.com/maps/search/?api=1&query=${addr.latitude},${addr.longitude}`;
    }
    const q = [addr?.line1, addr?.line2, addr?.landmark, addr?.pincode].filter(Boolean).join(', ');
    return q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : null;
  };

  return (
    <div style={cardStyle}>
      {/* 🚨 STALLED ORDER ALARM — fires when shops aren't responding */}
      {stalledCount > 0 && (
        <div style={{
          marginBottom: '15px',
          background: 'linear-gradient(90deg, #ef4444, #dc2626)', color: '#fff',
          padding: '14px 16px', borderRadius: '12px',
          boxShadow: '0 10px 25px rgba(239, 68, 68, 0.35)',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px',
          animation: 'adminAlarmPulse 1.2s ease-in-out infinite',
        }}>
          <style>{`@keyframes adminAlarmPulse { 0%, 100% { box-shadow: 0 10px 25px rgba(239, 68, 68, 0.35); } 50% { box-shadow: 0 10px 35px rgba(239, 68, 68, 0.7); } }`}</style>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
            <span style={{ fontSize: '1.4rem' }}>🚨</span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 900, fontSize: '0.95rem' }}>
                {stalledCount} order{stalledCount > 1 ? 's' : ''} stalled &gt; 2 min — shop not responding
              </div>
              <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>Use 🔔 Ping Shop in the table to escalate</div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
            {needsUnlock && !muted && (
              <button
                onClick={unlock}
                style={{ background: '#fff', color: '#dc2626', border: 'none', padding: '8px 12px', borderRadius: '8px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' }}
              >
                🔔 Enable sound
              </button>
            )}
            <button
              onClick={() => setMuted(!muted)}
              style={{ background: 'rgba(255,255,255,0.2)', color: '#fff', border: '1px solid rgba(255,255,255,0.4)', padding: '8px 12px', borderRadius: '8px', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
            >
              {muted ? '🔈 Unmute' : '🔇 Mute'}
            </button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '15px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0 }}>Global Order Pulse ({visibleOrders.length})</h3>
          {activeDeliveryCount > 0 && (
            <span style={{ backgroundColor: '#dcfce7', color: '#15803d', border: '1px solid #86efac', padding: '3px 10px', borderRadius: '999px', fontSize: '0.76rem', fontWeight: '800' }}>
              🛵 {activeDeliveryCount} Live Delivery
            </span>
          )}
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {[
            { key: 'ALL', label: `All (${allOrders.length})` },
            { key: 'DELIVERY', label: `🛵 Home Delivery (${deliveryOrdersCount})` },
            { key: 'PICKUP', label: `🏃‍♂️ Pickup (${pickupOrdersCount})` },
          ].map(tab => {
            const active = filterType === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilterType(tab.key)}
                style={{
                  padding: '6px 12px',
                  borderRadius: '999px',
                  border: active ? '1px solid #0f172a' : '1px solid #cbd5e1',
                  backgroundColor: active ? '#0f172a' : '#f8fafc',
                  color: active ? '#ffffff' : '#334155',
                  fontWeight: '700',
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>
      
      <div style={{ overflowX: 'auto' }}>
        <table style={tableStyle}>
          <thead>
            <tr style={tableHeaderStyle}>
              <th style={{ padding: '12px' }}>Order ID</th>
              <th style={{ padding: '12px' }}>Type</th>
              <th style={{ padding: '12px' }}>Customer</th>
              <th style={{ padding: '12px' }}>Shop</th>
              <th style={{ padding: '12px' }}>Delivery Address</th>
              <th style={{ padding: '12px' }}>Amount</th>
              <th style={{ padding: '12px' }}>Status</th>
              <th style={{ padding: '12px', textAlign: 'center' }}>Admin Actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleOrders.map(o => {
              // Check if the order is still active (not delivered, not cancelled)
              const isActive = !o.status?.includes('✅') && !o.status?.includes('❌');
              const isDelivery = o.fulfillmentType === 'DELIVERY';
              const addr = o.deliveryAddress || {};
              const addrLine = [addr.line1, addr.line2].filter(Boolean).join(', ');
              const mapsUrl = isDelivery ? buildMapsUrl(addr) : null;
              const fee = Number(o.deliveryFee || 0);
              const createdStr = o.createdAt
                ? new Date(o.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                : '';

              return (
                <tr key={o._id} style={{ borderBottom: '1px solid #f1f5f9', backgroundColor: isDelivery && isActive ? '#f0fdf4' : 'transparent', transition: 'background 0.2s' }} onMouseOver={e => e.currentTarget.style.backgroundColor = '#f8fafc'} onMouseOut={e => e.currentTarget.style.backgroundColor = isDelivery && isActive ? '#f0fdf4' : 'transparent'}>
                  <td style={{ padding: '12px', fontSize: '0.85rem', color: '#64748b' }}>
                    <div style={{ fontWeight: '700', color: '#334155' }}>...{o._id.slice(-6).toUpperCase()}</div>
                    {createdStr && <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{createdStr}</div>}
                  </td>
                  <td style={{ padding: '12px' }}>
                    <span style={{
                      display: 'inline-block',
                      padding: '4px 9px',
                      borderRadius: '999px',
                      fontSize: '0.75rem',
                      fontWeight: '800',
                      backgroundColor: isDelivery ? '#dcfce7' : '#f1f5f9',
                      color: isDelivery ? '#15803d' : '#475569',
                      border: isDelivery ? '1px solid #86efac' : '1px solid #e2e8f0',
                    }}>
                      {isDelivery ? '🛵 Delivery' : '🏃‍♂️ Pickup'}
                    </span>
                    <div style={{ fontSize: '0.7rem', color: '#64748b', marginTop: '3px', fontWeight: '700' }}>
                      {o.paymentMethod === 'POP' && isDelivery ? 'COD' : o.paymentMethod}
                      {o.upiTransactionId ? ` · UTR: ${o.upiTransactionId}` : ''}
                    </div>
                  </td>
                  <td style={{ padding: '12px' }}>
                    <div style={{ fontWeight: '800', color: '#0f172a' }}>{o.userId?.name || "Unknown"}</div>
                    {o.userId?.phone && (
                      <a href={`tel:${o.userId.phone}`} style={{ fontSize: '0.76rem', color: '#2563eb', textDecoration: 'none', fontWeight: '600' }}>
                        📞 {o.userId.phone}
                      </a>
                    )}
                  </td>
                  <td style={{ padding: '12px', color: '#475569' }}>
                    <div style={{ fontWeight: '700', color: '#1e293b' }}>{o.shopId?.name || "Unknown"}</div>
                    {o.shopId?.phone && (
                      <a href={`tel:${o.shopId.phone}`} style={{ fontSize: '0.76rem', color: '#64748b', textDecoration: 'none', fontWeight: '600' }}>
                        📞 {o.shopId.phone}
                      </a>
                    )}
                  </td>
                  <td style={{ padding: '12px', whiteSpace: 'normal', minWidth: '190px', maxWidth: '270px', fontSize: '0.8rem', color: '#334155' }}>
                    {isDelivery ? (
                      <div>
                        <div style={{ fontWeight: '700', color: '#0f172a', lineHeight: 1.35 }}>
                          {addrLine || 'Address not provided'}
                        </div>
                        {addr.landmark && (
                          <div style={{ fontSize: '0.73rem', color: '#475569' }}>Near {addr.landmark}</div>
                        )}
                        {addr.phone && (
                          <div style={{ fontSize: '0.73rem', color: '#15803d', fontWeight: '700' }}>📞 {addr.phone}</div>
                        )}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '3px', flexWrap: 'wrap' }}>
                          {addr.pincode && (
                            <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: '700' }}>
                              PIN: {addr.pincode}
                            </span>
                          )}
                          {mapsUrl && (
                            <a
                              href={mapsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ fontSize: '0.72rem', color: '#16a34a', fontWeight: '800', textDecoration: 'none' }}
                            >
                              🗺️ Map ↗
                            </a>
                          )}
                        </div>
                      </div>
                    ) : (
                      <span style={{ color: '#94a3b8', fontSize: '0.78rem' }}>Store Pickup</span>
                    )}
                  </td>
                  <td style={{ padding: '12px', fontWeight: '900', color: '#0f172a' }}>
                    <div>₹{o.totalAmount}</div>
                    {isDelivery && (
                      <div style={{ fontSize: '0.7rem', fontWeight: '700', color: fee === 0 ? '#16a34a' : '#64748b' }}>
                        {fee === 0 ? 'Free Delivery' : `incl. ₹${fee} deliv`}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '12px' }}>
                    <span style={{ 
                      padding: '6px 10px', borderRadius: '8px', fontSize: '0.8rem', fontWeight: 'bold', 
                      backgroundColor: isActive ? '#eff6ff' : (o.status?.includes('✅') ? '#d1fae5' : '#fee2e2'), 
                      color: isActive ? '#2563eb' : (o.status?.includes('✅') ? '#059669' : '#ef4444') 
                    }}>
                      {o.status}
                    </span>
                  </td>
                  <td style={{ padding: '12px', textAlign: 'center' }}>
                    {/* 🔥 ONLY SHOW PING BUTTON FOR ACTIVE ORDERS */}
                    {isActive ? (
                      <button 
                        onClick={() => handlePingShop(o.shopId, o._id)}
                        disabled={pingingOrderId === o._id}
                        style={{ 
                          padding: '6px 12px', 
                          backgroundColor: pingingOrderId === o._id ? '#fef3c7' : '#fffbeb', 
                          color: '#d97706', 
                          border: '1px solid #fcd34d', 
                          borderRadius: '6px', 
                          fontWeight: 'bold', 
                          cursor: pingingOrderId === o._id ? 'wait' : 'pointer',
                          fontSize: '0.85rem',
                          transition: '0.2s',
                          width: '110px'
                        }}
                      >
                        {pingingOrderId === o._id ? 'Pinging...' : '🔔 Ping Shop'}
                      </button>
                    ) : (
                      <span style={{ fontSize: '0.85rem', color: '#cbd5e1', fontStyle: 'italic' }}>Closed</span>
                    )}
                  </td>
                </tr>
              );
            })}
            
            {visibleOrders.length === 0 && (
              <tr>
                <td colSpan="8" style={{ textAlign: 'center', padding: '30px', color: '#94a3b8' }}>
                  {filterType === 'DELIVERY' ? 'No home delivery orders found yet.' : filterType === 'PICKUP' ? 'No pickup orders found yet.' : 'No orders found on the platform yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Styling Helpers
const cardStyle = { backgroundColor: 'white', padding: '25px', borderRadius: '16px', boxShadow: '0 4px 15px rgba(0,0,0,0.03)', border: '1px solid #e2e8f0' };
const tableStyle = { width: '100%', borderCollapse: 'collapse', textAlign: 'left', whiteSpace: 'nowrap' };
const tableHeaderStyle = { backgroundColor: '#f1f5f9', color: '#475569', fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.5px' };
