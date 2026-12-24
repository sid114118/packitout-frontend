import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { adminFetch } from '../../utils/api.js';
import { useToast } from '../../ui/DialogProvider.jsx';

const formatTime = (iso) => {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export default function DeliveryStaffTab({ onShopsChanged }) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState({
    kpis: {
      totalShopsWithDelivery: 0,
      totalShopsWithStaff: 0,
      totalRiders: 0,
      activeRiders: 0,
      activeDeliveriesNow: 0,
      deliveredToday: 0,
      codCollectedToday: 0,
      codUnsettledTotal: 0,
    },
    shops: [],
    recentOrders: [],
  });
  const [search, setSearch] = useState('');
  const [shopFilter, setShopFilter] = useState('all');
  const [orderFilter, setOrderFilter] = useState('all');
  const [togglingKey, setTogglingKey] = useState(null);

  const fetchOverview = useCallback(async () => {
    try {
      const res = await adminFetch(`/admin/delivery-overview?t=${Date.now()}`);
      if (!res.ok) return;
      const data = await res.json();
      setOverview(data);
    } catch {
      /* transient */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  const handleTogglePermission = async (shop, field, label) => {
    const key = `${shop._id}_${field}`;
    setTogglingKey(key);
    try {
      const nextVal = !Boolean(shop[field]);
      const res = await adminFetch(`/shops/${shop._id}/admin-edit`, {
        method: 'PATCH',
        body: JSON.stringify({ [field]: nextVal }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast(err.error || `Failed to update ${label}`, 'error');
        return;
      }
      toast(`${label} ${nextVal ? 'ENABLED' : 'DISABLED'} for ${shop.name}`);
      await fetchOverview();
      onShopsChanged?.();
    } catch {
      toast('Network error updating permission', 'error');
    } finally {
      setTogglingKey(null);
    }
  };

  const filteredShops = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (overview.shops || []).filter((s) => {
      if (shopFilter === 'staff_on' && !s.canUseDeliveryStaff) return false;
      if (shopFilter === 'delivery_on' && !s.deliveryEnabledByAdmin) return false;
      if (shopFilter === 'has_riders' && (!s.riders || s.riders.length === 0)) return false;

      if (q) {
        const riderHay = (s.riders || []).map(r => `${r.name} ${r.phone}`).join(' ');
        const hay = `${s.name || ''} ${s.ownerName || ''} ${s.phone || ''} ${s.pincode || ''} ${riderHay}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [overview.shops, search, shopFilter]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (overview.recentOrders || []).filter((o) => {
      const status = String(o.status || '');
      if (orderFilter === 'active' && (status.includes('✅') || status.includes('❌'))) return false;
      if (orderFilter === 'delivered' && status !== 'Delivered ✅') return false;
      if (orderFilter === 'unsettled_cod' && !(status === 'Delivered ✅' && o.paymentMethod === 'POP' && !o.codSettledWithShop && o.assignedRiderId)) {
        return false;
      }
      if (q) {
        const hay = `${o.shopName || ''} ${o.userName || ''} ${o.assignedRiderName || ''} ${o.assignedRiderPhone || ''} ${o._id || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [overview.recentOrders, search, orderFilter]);

  const { kpis } = overview;

  if (loading) {
    return (
      <div style={{ padding: '50px', textAlign: 'center', color: '#64748b', fontWeight: 700 }}>
        Loading Platform Delivery & Rider Overview...
      </div>
    );
  }

  return (
    <div style={{ maxWidth: '1260px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* HEADER */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h3 style={{ margin: 0, color: '#0f172a', fontSize: '1.35rem', fontWeight: 900 }}>
            🛵 Platform Delivery & Staff Control Center
          </h3>
          <div style={{ fontSize: '0.85rem', color: '#64748b', marginTop: '3px' }}>
            Approve shops for Home Delivery & Delivery Staff, monitor every shop's riders, and track COD settlements.
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="text"
            placeholder="🔍 Search shop, rider name, phone, pincode..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{
              padding: '10px 14px',
              borderRadius: '10px',
              border: '1px solid #cbd5e1',
              minWidth: '280px',
              fontSize: '0.88rem',
              backgroundColor: '#fff',
            }}
          />
          <button
            type="button"
            onClick={fetchOverview}
            style={{
              padding: '10px 14px',
              borderRadius: '10px',
              border: '1px solid #cbd5e1',
              backgroundColor: '#fff',
              color: '#0f172a',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            🔄 Refresh
          </button>
        </div>
      </div>

      {/* PLATFORM KPI GRID */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: '12px' }}>
        <div style={kpiCard('#ecfdf5', '#a7f3d0')}>
          <div style={kpiLabel('#047857')}>SHOPS DELIVERY ALLOWED</div>
          <div style={kpiValue('#065f46')}>{kpis.totalShopsWithDelivery}</div>
        </div>
        <div style={kpiCard('#eff6ff', '#bfdbfe')}>
          <div style={kpiLabel('#1d4ed8')}>SHOPS WITH STAFF ENABLED</div>
          <div style={kpiValue('#1e3a8a')}>{kpis.totalShopsWithStaff}</div>
        </div>
        <div style={kpiCard('#f0f9ff', '#bae6fd')}>
          <div style={kpiLabel('#0369a1')}>ACTIVE / TOTAL RIDERS</div>
          <div style={kpiValue('#0c4a6e')}>{kpis.activeRiders} / {kpis.totalRiders}</div>
        </div>
        <div style={kpiCard('#faf5ff', '#e9d5ff')}>
          <div style={kpiLabel('#7e22ce')}>ACTIVE DELIVERIES NOW</div>
          <div style={kpiValue('#581c87')}>{kpis.activeDeliveriesNow}</div>
        </div>
        <div style={kpiCard('#dcfce7', '#86efac')}>
          <div style={kpiLabel('#15803d')}>DELIVERED TODAY</div>
          <div style={kpiValue('#14532d')}>{kpis.deliveredToday}</div>
        </div>
        <div style={kpiCard('#fefce8', '#fde047')}>
          <div style={kpiLabel('#a16207')}>TODAY COD / UNSETTLED</div>
          <div style={kpiValue('#854d0e')}>₹{kpis.codCollectedToday}</div>
          <div style={{ fontSize: '0.73rem', color: '#b45309', fontWeight: 800 }}>Pending: ₹{kpis.codUnsettledTotal}</div>
        </div>
      </div>

      {/* SHOP FILTER CHIPS */}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        {[
          { id: 'all', label: `All Shops (${(overview.shops || []).length})` },
          { id: 'staff_on', label: `🛵 Delivery Staff ON (${kpis.totalShopsWithStaff})` },
          { id: 'has_riders', label: `👥 Has Riders (${(overview.shops || []).filter(s => s.riders?.length > 0).length})` },
          { id: 'delivery_on', label: `✅ Home Delivery Approved (${kpis.totalShopsWithDelivery})` },
        ].map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setShopFilter(f.id)}
            style={{
              padding: '7px 14px',
              borderRadius: '20px',
              border: 'none',
              fontWeight: 800,
              fontSize: '0.82rem',
              cursor: 'pointer',
              backgroundColor: shopFilter === f.id ? '#0f172a' : '#e2e8f0',
              color: shopFilter === f.id ? '#fff' : '#334155',
            }}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* SHOPS & THEIR DELIVERY RIDERS */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {filteredShops.map((shop) => {
          const isTogglingDelivery = togglingKey === `${shop._id}_deliveryEnabledByAdmin`;
          const isTogglingStaff = togglingKey === `${shop._id}_canUseDeliveryStaff`;

          return (
            <div
              key={shop._id}
              style={{
                backgroundColor: '#fff',
                borderRadius: '14px',
                padding: '16px',
                border: '1px solid #cbd5e1',
                boxShadow: '0 2px 6px rgba(15, 23, 42, 0.04)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '1.08rem', fontWeight: 900, color: '#0f172a' }}>🏪 {shop.name}</span>
                    <span style={{
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      padding: '2px 8px',
                      borderRadius: '99px',
                      backgroundColor: shop.isOpen ? '#dcfce7' : '#fee2e2',
                      color: shop.isOpen ? '#166534' : '#b91c1c',
                    }}>
                      {shop.isOpen ? 'Open' : 'Closed'}
                    </span>
                    <span style={{
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      padding: '2px 8px',
                      borderRadius: '99px',
                      backgroundColor: shop.hasLocation ? '#dbeafe' : '#fef3c7',
                      color: shop.hasLocation ? '#1e40af' : '#92400e',
                    }}>
                      {shop.hasLocation ? '📍 Map Pin Set' : '⚠️ No Map Pin'}
                    </span>
                  </div>
                  <div style={{ fontSize: '0.82rem', color: '#475569', marginTop: '3px' }}>
                    👤 {shop.ownerName || 'Owner'} · 📱 {shop.phone} · Pincode: {shop.pincode || 'N/A'}
                  </div>
                  <div style={{ fontSize: '0.76rem', color: '#64748b', marginTop: '4px' }}>
                    Delivery Config: {shop.deliveryActive ? '🟢 Shop ON' : '🟡 Shop OFF'} · Fee ₹{shop.deliveryFee} · Min ₹{shop.deliveryMinOrder} · Radius {shop.deliveryMaxDistanceKm} km · Est {shop.deliveryEstimatedMins} mins
                    {' · '}Active: <strong>{shop.deliveryStats?.activeDeliveries || 0}</strong> · Today: <strong>{shop.deliveryStats?.deliveredToday || 0}</strong> · Total: <strong>{shop.deliveryStats?.totalDeliveries || 0}</strong>
                  </div>
                </div>

                {/* 1-CLICK ADMIN APPROVAL CONTROLS */}
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    disabled={isTogglingDelivery}
                    onClick={() => handleTogglePermission(shop, 'deliveryEnabledByAdmin', '🛵 Home Delivery')}
                    style={{
                      padding: '8px 12px',
                      borderRadius: '9px',
                      border: 'none',
                      fontWeight: 800,
                      fontSize: '0.78rem',
                      cursor: isTogglingDelivery ? 'wait' : 'pointer',
                      backgroundColor: shop.deliveryEnabledByAdmin ? '#dcfce7' : '#f1f5f9',
                      color: shop.deliveryEnabledByAdmin ? '#166534' : '#475569',
                    }}
                  >
                    {isTogglingDelivery ? '...' : (shop.deliveryEnabledByAdmin ? '✅ Home Delivery ON' : '🔒 Allow Home Delivery')}
                  </button>

                  <button
                    type="button"
                    disabled={isTogglingStaff}
                    onClick={() => handleTogglePermission(shop, 'canUseDeliveryStaff', '🛵 Delivery Staff')}
                    style={{
                      padding: '8px 12px',
                      borderRadius: '9px',
                      border: 'none',
                      fontWeight: 800,
                      fontSize: '0.78rem',
                      cursor: isTogglingStaff ? 'wait' : 'pointer',
                      backgroundColor: shop.canUseDeliveryStaff ? '#dbeafe' : '#fef3c7',
                      color: shop.canUseDeliveryStaff ? '#1e40af' : '#92400e',
                    }}
                  >
                    {isTogglingStaff ? '...' : (shop.canUseDeliveryStaff ? '✅ Delivery Staff ON' : '🔒 Allow Delivery Staff')}
                  </button>
                </div>
              </div>

              {/* RIDERS UNDER THIS SHOP */}
              <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px dashed #e2e8f0' }}>
                {(!shop.riders || shop.riders.length === 0) ? (
                  <div style={{ fontSize: '0.8rem', color: '#94a3b8', fontStyle: 'italic' }}>
                    {shop.canUseDeliveryStaff
                      ? 'No delivery boys added by this shop yet.'
                      : 'Delivery Staff not enabled for this shop.'}
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '10px' }}>
                    {shop.riders.map((rider) => {
                      const st = rider.stats || {};
                      return (
                        <div
                          key={rider._id}
                          style={{
                            padding: '10px 12px',
                            borderRadius: '10px',
                            backgroundColor: rider.isActive ? '#f8fafc' : '#fef2f2',
                            border: rider.isActive ? '1px solid #cbd5e1' : '1px dashed #fca5a5',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                            <span style={{ fontWeight: 900, fontSize: '0.9rem', color: '#0f172a' }}>🛵 {rider.name}</span>
                            <span style={{
                              fontSize: '0.68rem',
                              fontWeight: 800,
                              padding: '2px 7px',
                              borderRadius: '99px',
                              backgroundColor: rider.isActive ? '#dcfce7' : '#fee2e2',
                              color: rider.isActive ? '#166534' : '#b91c1c',
                            }}>
                              {rider.isActive ? 'Active' : 'Paused'}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.78rem', color: '#475569', marginBottom: '6px' }}>
                            📱 {rider.phone} · {rider.vehicle || 'Bike'}
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px', fontSize: '0.75rem', color: '#334155' }}>
                            <div>Active: <strong>{st.activeCount || 0}</strong></div>
                            <div>Today: <strong>{st.deliveredTodayCount || 0}</strong> (All: {st.totalDeliveredCount || 0})</div>
                            <div>Today COD: <strong>₹{st.codTodayAmount || 0}</strong></div>
                            <div>
                              Pending Cash:{' '}
                              <strong style={{ color: (st.codUnsettledAmount || 0) > 0 ? '#c2410c' : '#15803d' }}>
                                ₹{st.codUnsettledAmount || 0}
                              </strong>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* RECENT PLATFORM DELIVERY ORDERS */}
      <div style={{
        backgroundColor: '#fff',
        borderRadius: '14px',
        padding: '16px',
        border: '1px solid #cbd5e1',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
          <h4 style={{ margin: 0, color: '#0f172a', fontSize: '1.05rem', fontWeight: 900 }}>
            📦 Platform Delivery Orders ({filteredOrders.length})
          </h4>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {[
              { id: 'all', label: 'All' },
              { id: 'active', label: 'Active Now' },
              { id: 'delivered', label: 'Delivered' },
              { id: 'unsettled_cod', label: 'Unsettled Rider COD' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setOrderFilter(f.id)}
                style={{
                  padding: '6px 12px',
                  borderRadius: '99px',
                  border: 'none',
                  fontSize: '0.76rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                  backgroundColor: orderFilter === f.id ? '#0f172a' : '#f1f5f9',
                  color: orderFilter === f.id ? '#fff' : '#475569',
                }}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {filteredOrders.length === 0 ? (
          <div style={{ padding: '24px', textAlign: 'center', color: '#64748b' }}>
            No delivery orders match the current filter.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
              <thead>
                <tr style={{ backgroundColor: '#f8fafc', textAlign: 'left', color: '#475569', borderBottom: '1px solid #e2e8f0' }}>
                  <th style={thStyle}>Order</th>
                  <th style={thStyle}>Shop</th>
                  <th style={thStyle}>Customer / Address</th>
                  <th style={thStyle}>Delivery Boy</th>
                  <th style={thStyle}>Amount & COD</th>
                  <th style={thStyle}>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredOrders.map((o) => {
                  const shortId = String(o._id || '').slice(-5).toUpperCase();
                  const isCod = o.paymentMethod === 'POP';
                  const isDelivered = o.status === 'Delivered ✅';
                  return (
                    <tr key={o._id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={tdStyle}>
                        <strong>#{shortId}</strong>
                        <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{formatTime(o.createdAt)}</div>
                      </td>
                      <td style={tdStyle}>
                        <strong>{o.shopName}</strong>
                        <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{o.shopPhone}</div>
                      </td>
                      <td style={tdStyle}>
                        <div>{o.userName || 'Customer'}</div>
                        <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                          {o.deliveryAddress?.line1}{o.deliveryAddress?.pincode ? `, ${o.deliveryAddress.pincode}` : ''}
                        </div>
                      </td>
                      <td style={tdStyle}>
                        {o.assignedRiderName ? (
                          <div>
                            <strong>🛵 {o.assignedRiderName}</strong>
                            <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{o.assignedRiderPhone}</div>
                          </div>
                        ) : (
                          <span style={{ color: '#94a3b8' }}>Unassigned</span>
                        )}
                      </td>
                      <td style={tdStyle}>
                        <strong>₹{o.totalAmount}</strong>
                        <div style={{ fontSize: '0.72rem', fontWeight: 700, color: !isCod ? '#047857' : o.codSettledWithShop ? '#15803d' : '#c2410c' }}>
                          {!isCod
                            ? `UPI (${o.paymentStatus})`
                            : isDelivered
                              ? (o.codSettledWithShop ? 'COD Settled ✓' : 'COD w/ Rider ⏳')
                              : 'COD'}
                        </div>
                      </td>
                      <td style={tdStyle}>
                        <span style={{
                          padding: '3px 8px',
                          borderRadius: '99px',
                          fontSize: '0.72rem',
                          fontWeight: 800,
                          backgroundColor: isDelivered ? '#dcfce7' : o.status?.includes('❌') ? '#fee2e2' : '#dbeafe',
                          color: isDelivered ? '#166534' : o.status?.includes('❌') ? '#b91c1c' : '#1e40af',
                          whiteSpace: 'nowrap',
                        }}>
                          {o.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

const kpiCard = (bg, border) => ({
  backgroundColor: bg,
  border: `1px solid ${border}`,
  borderRadius: '12px',
  padding: '12px 14px',
});

const kpiLabel = (color) => ({
  fontSize: '0.7rem',
  fontWeight: 800,
  color,
  textTransform: 'uppercase',
});

const kpiValue = (color) => ({
  fontSize: '1.5rem',
  fontWeight: 900,
  color,
  marginTop: '2px',
});

const thStyle = { padding: '10px 8px', fontWeight: 800 };
const tdStyle = { padding: '10px 8px', verticalAlign: 'top' };
