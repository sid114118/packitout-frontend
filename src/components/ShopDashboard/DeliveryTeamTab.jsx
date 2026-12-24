import React, { useState, useEffect, useCallback } from 'react';
import { shopFetch } from '../../utils/api.js';
import { useToast, useConfirm } from '../../ui/DialogProvider.jsx';
import { openWhatsAppChat } from '../../utils/whatsappShare.js';

export default function DeliveryTeamTab({ shopData, orders = [], refreshOrders }) {
  const toast = useToast();
  const confirm = useConfirm();

  const [loading, setLoading] = useState(true);
  const [riders, setRiders] = useState([]);
  const [canUseDeliveryStaff, setCanUseDeliveryStaff] = useState(Boolean(shopData?.canUseDeliveryStaff));
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    name: '',
    phone: '',
    pin: '',
    vehicle: 'Bike',
  });

  const [editingRiderId, setEditingRiderId] = useState(null);
  const [editForm, setEditForm] = useState({ name: '', phone: '', vehicle: 'Bike', pin: '' });
  const [busyRiderId, setBusyRiderId] = useState(null);
  const [assigningOrderId, setAssigningOrderId] = useState(null);

  const riderPortalUrl = typeof window !== 'undefined'
    ? `${window.location.origin}/#rider`
    : '/#rider';

  const fetchRiders = useCallback(async () => {
    if (!shopData?._id) return;
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/riders?t=${Date.now()}`);
      if (!res.ok) return;
      const data = await res.json();
      setRiders(Array.isArray(data.riders) ? data.riders : []);
      setCanUseDeliveryStaff(Boolean(data.canUseDeliveryStaff));
    } catch {
      /* transient */
    } finally {
      setLoading(false);
    }
  }, [shopData]);

  useEffect(() => {
    fetchRiders();
  }, [fetchRiders, shopData?.canUseDeliveryStaff]);

  const handleAddRider = async (e) => {
    e.preventDefault();
    if (saving) return;
    const cleanPhone = form.phone.replace(/\D/g, '').slice(-10);
    const cleanPin = form.pin.replace(/\D/g, '');
    if (form.name.trim().length < 2) {
      return toast('Enter delivery boy name (at least 2 chars)', 'error');
    }
    if (cleanPhone.length !== 10) {
      return toast('Enter valid 10-digit mobile number', 'error');
    }
    if (!/^\d{4}$/.test(cleanPin)) {
      return toast('PIN must be exactly 4 digits', 'error');
    }

    setSaving(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/riders`, {
        method: 'POST',
        body: JSON.stringify({
          name: form.name.trim(),
          phone: cleanPhone,
          pin: cleanPin,
          vehicle: form.vehicle.trim() || 'Bike',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return toast(data.error || 'Could not add delivery boy', 'error');
      }
      toast(`✅ Added ${data.rider?.name} to your Delivery Team!`, 'success');
      setForm({ name: '', phone: '', pin: '', vehicle: 'Bike' });
      await fetchRiders();
    } catch {
      toast('Network error adding delivery boy', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (riderId) => {
    const cleanPhone = editForm.phone.replace(/\D/g, '').slice(-10);
    if (editForm.name.trim().length < 2) return toast('Enter a valid name', 'error');
    if (cleanPhone.length !== 10) return toast('Enter a valid 10-digit phone', 'error');
    if (editForm.pin && !/^\d{4}$/.test(editForm.pin)) {
      return toast('New PIN must be exactly 4 digits (or leave blank)', 'error');
    }

    setBusyRiderId(riderId);
    try {
      const payload = {
        name: editForm.name.trim(),
        phone: cleanPhone,
        vehicle: editForm.vehicle.trim() || 'Bike',
      };
      if (editForm.pin) payload.pin = editForm.pin;

      const res = await shopFetch(shopData, `/shops/${shopData._id}/riders/${riderId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return toast(data.error || 'Failed to update rider', 'error');
      toast('Rider updated successfully', 'success');
      setEditingRiderId(null);
      await fetchRiders();
      refreshOrders?.();
    } catch {
      toast('Network error updating rider', 'error');
    } finally {
      setBusyRiderId(null);
    }
  };

  const handleToggleActive = async (rider) => {
    setBusyRiderId(rider._id);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/riders/${rider._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !rider.isActive }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return toast(data.error || 'Failed to update status', 'error');
      toast(rider.isActive ? `${rider.name} paused` : `${rider.name} activated`, 'success');
      await fetchRiders();
    } catch {
      toast('Network error', 'error');
    } finally {
      setBusyRiderId(null);
    }
  };

  const handleDeleteRider = async (rider) => {
    const ok = await confirm({
      title: `Remove ${rider.name}?`,
      message: `Remove ${rider.name} (${rider.phone}) from your delivery staff? Past delivery order records will stay preserved.`,
      confirmText: 'Remove',
      cancelText: 'Cancel',
      danger: true,
    });
    if (!ok) return;

    setBusyRiderId(rider._id);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/riders/${rider._id}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return toast(data.error || 'Could not remove rider', 'error');
      toast(`Removed ${rider.name}`, 'success');
      await fetchRiders();
    } catch {
      toast('Network error removing rider', 'error');
    } finally {
      setBusyRiderId(null);
    }
  };

  const handleSettleCod = async (rider) => {
    const amount = Number(rider.stats?.codUnsettledAmount) || 0;
    if (amount <= 0) return;

    const ok = await confirm({
      title: 'Confirm COD Cash Received?',
      message: `Mark ₹${amount} COD cash collected by ${rider.name} (${rider.stats?.codUnsettledCount || 0} order(s)) as received by the shop?`,
      confirmText: `Confirm ₹${amount} Received`,
      cancelText: 'Cancel',
    });
    if (!ok) return;

    setBusyRiderId(rider._id);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/riders/${rider._id}/settle-cod`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return toast(data.error || 'Could not settle cash', 'error');
      toast(`✅ Marked ₹${data.settledAmount} COD cash received from ${rider.name}`, 'success');
      await fetchRiders();
      refreshOrders?.();
    } catch {
      toast('Network error settling COD cash', 'error');
    } finally {
      setBusyRiderId(null);
    }
  };

  const handleAssignOrderRider = async (orderId, riderId) => {
    setAssigningOrderId(orderId);
    try {
      const res = await shopFetch(shopData, `/orders/${orderId}/assign-rider`, {
        method: 'POST',
        body: JSON.stringify({ riderId: riderId || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return toast(data.error || 'Could not assign delivery boy', 'error');
      toast(riderId ? '🛵 Delivery boy assigned!' : 'Rider unassigned', 'success');
      await fetchRiders();
      refreshOrders?.();
    } catch {
      toast('Network error assigning rider', 'error');
    } finally {
      setAssigningOrderId(null);
    }
  };

  const shareRiderInvite = (rider) => {
    const msg =
      `🛵 *${shopData.name} — Delivery Partner Login*\n\n` +
      `Hi ${rider.name}, log in to view your assigned deliveries & collect OTP:\n` +
      `🔗 Link: ${riderPortalUrl}\n` +
      `📱 Mobile: ${rider.phone}\n` +
      `🔐 PIN: Ask shopkeeper (set by store)\n\n` +
      `Keep this link bookmarked on your phone!`;
    openWhatsAppChat(rider.phone, msg);
  };

  if (loading) {
    return (
      <div style={{ padding: '40px', textAlign: 'center', backgroundColor: '#fff', borderRadius: '14px', color: '#64748b', fontWeight: 700 }}>
        Loading Delivery Team...
      </div>
    );
  }

  if (!canUseDeliveryStaff) {
    return (
      <div style={{
        backgroundColor: '#fff',
        borderRadius: '16px',
        padding: '32px 24px',
        border: '1px solid #cbd5e1',
        textAlign: 'center',
      }}>
        <div style={{ fontSize: '2.8rem', marginBottom: '10px' }}>🔒</div>
        <h3 style={{ margin: '0 0 8px', color: '#0f172a', fontWeight: 900 }}>
          Delivery Team & Rider Portal Not Enabled Yet
        </h3>
        <p style={{ margin: '0 auto 14px', maxWidth: '520px', color: '#475569', fontSize: '0.92rem', lineHeight: 1.5 }}>
          Adding delivery boys, giving them a dedicated Rider Login portal, and tracking their COD cash requires Admin permission first (just like Counter POS & Home Delivery).
        </p>
        <div style={{
          display: 'inline-block',
          padding: '10px 16px',
          borderRadius: '10px',
          backgroundColor: '#eff6ff',
          border: '1px solid #bfdbfe',
          color: '#1e40af',
          fontSize: '0.84rem',
          fontWeight: 700,
        }}>
          Ask the Admin to enable <strong>"🛵 Delivery Staff"</strong> permission for <strong>{shopData.name}</strong>.
        </div>
      </div>
    );
  }

  const activeDeliveryOrders = (orders || []).filter(
    o => o.fulfillmentType === 'DELIVERY' && !o.status?.includes('✅') && !o.status?.includes('❌')
  );
  const activeRiders = riders.filter(r => r.isActive);
  const totalCodToday = riders.reduce((sum, r) => sum + (r.stats?.codTodayAmount || 0), 0);
  const totalUnsettledCash = riders.reduce((sum, r) => sum + (r.stats?.codUnsettledAmount || 0), 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* SUMMARY KPI BAR */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
        <div style={statCard('#ecfdf5', '#a7f3d0')}>
          <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#047857' }}>ACTIVE DELIVERY STAFF</div>
          <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#065f46' }}>{activeRiders.length} / {riders.length}</div>
        </div>
        <div style={statCard('#eff6ff', '#bfdbfe')}>
          <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#1d4ed8' }}>ACTIVE DELIVERIES NOW</div>
          <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#1e3a8a' }}>{activeDeliveryOrders.length}</div>
        </div>
        <div style={statCard('#fefce8', '#fde047')}>
          <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#a16207' }}>TODAY'S RIDER COD CASH</div>
          <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#854d0e' }}>₹{totalCodToday}</div>
        </div>
        <div style={statCard(totalUnsettledCash > 0 ? '#fff7ed' : '#f0fdf4', totalUnsettledCash > 0 ? '#fdba74' : '#86efac')}>
          <div style={{ fontSize: '0.72rem', fontWeight: 800, color: totalUnsettledCash > 0 ? '#c2410c' : '#15803d' }}>CASH WITH RIDERS (DUE)</div>
          <div style={{ fontSize: '1.5rem', fontWeight: 900, color: totalUnsettledCash > 0 ? '#9a3412' : '#166534' }}>₹{totalUnsettledCash}</div>
        </div>
      </div>

      {/* RIDER LOGIN PORTAL SHARE BANNER */}
      <div style={{
        backgroundColor: '#0f172a',
        color: '#fff',
        borderRadius: '14px',
        padding: '14px 16px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '12px',
        flexWrap: 'wrap',
      }}>
        <div>
          <div style={{ fontWeight: 900, fontSize: '0.95rem', color: '#34d399' }}>
            🛵 Rider Login Link for Your Delivery Boys
          </div>
          <div style={{ fontSize: '0.8rem', color: '#cbd5e1', marginTop: '3px' }}>
            Share <code style={{ color: '#fde68a' }}>{riderPortalUrl}</code> — riders log in with their mobile number + 4-digit PIN.
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(riderPortalUrl);
            toast('Rider login link copied!', 'success');
          }}
          style={{
            padding: '9px 14px',
            borderRadius: '10px',
            border: 'none',
            backgroundColor: '#10b981',
            color: '#fff',
            fontWeight: 800,
            fontSize: '0.82rem',
            cursor: 'pointer',
          }}
        >
          📋 Copy Rider Login URL
        </button>
      </div>

      {/* ADD DELIVERY BOY FORM */}
      <form
        onSubmit={handleAddRider}
        style={{
          backgroundColor: '#fff',
          borderRadius: '14px',
          padding: '16px',
          border: '1px solid #cbd5e1',
        }}
      >
        <div style={{ fontWeight: 900, color: '#0f172a', fontSize: '1rem', marginBottom: '12px' }}>
          ➕ Add Delivery Boy
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px', alignItems: 'end' }}>
          <div>
            <label style={labelStyle}>Full Name *</label>
            <input
              type="text"
              placeholder="e.g. Raju Kumar"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              style={inputStyle}
              required
            />
          </div>
          <div>
            <label style={labelStyle}>Mobile Number (10-digit) *</label>
            <input
              type="tel"
              inputMode="numeric"
              placeholder="9876543210"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })}
              maxLength={10}
              style={inputStyle}
              required
            />
          </div>
          <div>
            <label style={labelStyle}>4-Digit Login PIN *</label>
            <input
              type="text"
              inputMode="numeric"
              placeholder="e.g. 1234"
              value={form.pin}
              onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, '').slice(0, 4) })}
              maxLength={4}
              style={{ ...inputStyle, letterSpacing: '3px', fontWeight: 800 }}
              required
            />
          </div>
          <div>
            <label style={labelStyle}>Vehicle</label>
            <select
              value={form.vehicle}
              onChange={(e) => setForm({ ...form, vehicle: e.target.value })}
              style={inputStyle}
            >
              <option value="Bike">🏍️ Bike</option>
              <option value="Scooter">🛵 Scooter</option>
              <option value="EV Scooter">⚡ EV Scooter</option>
              <option value="Cycle">🚲 Cycle</option>
              <option value="On Foot">🚶 On Foot</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={saving}
            style={{
              padding: '10px 16px',
              borderRadius: '9px',
              border: 'none',
              backgroundColor: '#059669',
              color: '#fff',
              fontWeight: 900,
              cursor: saving ? 'not-allowed' : 'pointer',
              height: '40px',
            }}
          >
            {saving ? 'Adding...' : '+ Add Rider'}
          </button>
        </div>
      </form>

      {/* DELIVERY BOYS LIST & CASH SETTLEMENT */}
      <div style={{
        backgroundColor: '#fff',
        borderRadius: '14px',
        padding: '16px',
        border: '1px solid #cbd5e1',
      }}>
        <div style={{ fontWeight: 900, color: '#0f172a', fontSize: '1rem', marginBottom: '12px' }}>
          👥 Delivery Staff ({riders.length})
        </div>

        {riders.length === 0 ? (
          <div style={{ padding: '24px', textAlign: 'center', color: '#64748b', backgroundColor: '#f8fafc', borderRadius: '12px' }}>
            No delivery boys added yet. Add your first delivery boy above!
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {riders.map((rider) => {
              const st = rider.stats || {};
              const isEditing = editingRiderId === rider._id;
              const isBusy = busyRiderId === rider._id;

              return (
                <div
                  key={rider._id}
                  style={{
                    borderRadius: '12px',
                    padding: '14px',
                    border: rider.isActive ? '1px solid #cbd5e1' : '1px dashed #fca5a5',
                    backgroundColor: rider.isActive ? '#f8fafc' : '#fef2f2',
                  }}
                >
                  {isEditing ? (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px', alignItems: 'end' }}>
                      <div>
                        <label style={labelStyle}>Name</label>
                        <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} style={inputStyle} />
                      </div>
                      <div>
                        <label style={labelStyle}>Phone</label>
                        <input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} style={inputStyle} />
                      </div>
                      <div>
                        <label style={labelStyle}>Vehicle</label>
                        <input value={editForm.vehicle} onChange={(e) => setEditForm({ ...editForm, vehicle: e.target.value })} style={inputStyle} />
                      </div>
                      <div>
                        <label style={labelStyle}>New 4-Digit PIN (Optional)</label>
                        <input value={editForm.pin} placeholder="Keep old" onChange={(e) => setEditForm({ ...editForm, pin: e.target.value.replace(/\D/g, '').slice(0, 4) })} style={inputStyle} />
                      </div>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button type="button" disabled={isBusy} onClick={() => handleSaveEdit(rider._id)} style={smallBtn('#059669', '#fff')}>Save</button>
                        <button type="button" onClick={() => setEditingRiderId(null)} style={smallBtn('#e2e8f0', '#334155')}>Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', flexWrap: 'wrap' }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 900, fontSize: '1rem', color: '#0f172a' }}>{rider.name}</span>
                            <span style={{
                              fontSize: '0.72rem',
                              fontWeight: 800,
                              padding: '2px 8px',
                              borderRadius: '99px',
                              backgroundColor: rider.isActive ? '#dcfce7' : '#fee2e2',
                              color: rider.isActive ? '#166534' : '#b91c1c',
                            }}>
                              {rider.isActive ? 'Active' : 'Paused'}
                            </span>
                            <span style={{ fontSize: '0.75rem', color: '#475569', fontWeight: 700 }}>
                              {rider.vehicle || 'Bike'}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.84rem', color: '#334155', marginTop: '3px', fontWeight: 600 }}>
                            📱 {rider.phone}
                          </div>
                        </div>

                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          {(st.codUnsettledAmount || 0) > 0 && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleSettleCod(rider)}
                              style={smallBtn('#ea580c', '#fff')}
                            >
                              💰 Mark Cash Received (₹{st.codUnsettledAmount})
                            </button>
                          )}
                          <button type="button" onClick={() => shareRiderInvite(rider)} style={smallBtn('#16a34a', '#fff')}>
                            💬 WhatsApp Link
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRiderId(rider._id);
                              setEditForm({ name: rider.name, phone: rider.phone, vehicle: rider.vehicle || 'Bike', pin: '' });
                            }}
                            style={smallBtn('#e2e8f0', '#0f172a')}
                          >
                            ✏️ Edit / PIN
                          </button>
                          <button type="button" disabled={isBusy} onClick={() => handleToggleActive(rider)} style={smallBtn('#fef3c7', '#92400e')}>
                            {rider.isActive ? '⏸️ Pause' : '▶️ Activate'}
                          </button>
                          <button type="button" disabled={isBusy} onClick={() => handleDeleteRider(rider)} style={smallBtn('#fee2e2', '#b91c1c')}>
                            🗑️
                          </button>
                        </div>
                      </div>

                      <div style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
                        gap: '8px',
                        marginTop: '10px',
                        paddingTop: '10px',
                        borderTop: '1px solid #e2e8f0',
                        fontSize: '0.78rem',
                      }}>
                        <div><span style={{ color: '#64748b' }}>Active:</span> <strong>{st.activeCount || 0}</strong></div>
                        <div><span style={{ color: '#64748b' }}>Today Delivered:</span> <strong>{st.deliveredTodayCount || 0}</strong></div>
                        <div><span style={{ color: '#64748b' }}>Total Delivered:</span> <strong>{st.totalDeliveredCount || 0}</strong></div>
                        <div><span style={{ color: '#64748b' }}>Today COD Cash:</span> <strong>₹{st.codTodayAmount || 0}</strong></div>
                        <div>
                          <span style={{ color: '#64748b' }}>Unsettled Cash:</span>{' '}
                          <strong style={{ color: (st.codUnsettledAmount || 0) > 0 ? '#c2410c' : '#15803d' }}>
                            ₹{st.codUnsettledAmount || 0}
                          </strong>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* LIVE HOME DELIVERY ASSIGNMENT QUEUE */}
      <div style={{
        backgroundColor: '#fff',
        borderRadius: '14px',
        padding: '16px',
        border: '1px solid #cbd5e1',
      }}>
        <div style={{ fontWeight: 900, color: '#0f172a', fontSize: '1rem', marginBottom: '10px' }}>
          📦 Active Home Delivery Orders ({activeDeliveryOrders.length})
        </div>
        {activeDeliveryOrders.length === 0 ? (
          <div style={{ padding: '20px', textAlign: 'center', color: '#64748b', backgroundColor: '#f8fafc', borderRadius: '10px', fontSize: '0.88rem' }}>
            No active Home Delivery orders right now.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {activeDeliveryOrders.map((o) => {
              const shortId = String(o._id || '').slice(-5).toUpperCase();
              const addr = o.deliveryAddress || {};
              return (
                <div
                  key={o._id}
                  style={{
                    padding: '12px',
                    borderRadius: '10px',
                    border: '1px solid #e2e8f0',
                    backgroundColor: '#f8fafc',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '10px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 900, color: '#0f172a', fontSize: '0.9rem' }}>
                      #{shortId} · ₹{o.totalAmount} · {o.paymentMethod === 'POP' ? '💵 COD' : '📱 UPI'}
                    </div>
                    <div style={{ fontSize: '0.8rem', color: '#334155', marginTop: '2px' }}>
                      {o.userName || 'Customer'} — {addr.line1}{addr.pincode ? `, ${addr.pincode}` : ''}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: '#2563eb', fontWeight: 700, marginTop: '2px' }}>
                      Status: {o.status}
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <select
                      disabled={assigningOrderId === o._id}
                      value={o.assignedRiderId || ''}
                      onChange={(e) => handleAssignOrderRider(o._id, e.target.value)}
                      style={{
                        padding: '8px 10px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        backgroundColor: '#fff',
                        fontWeight: 700,
                        fontSize: '0.82rem',
                      }}
                    >
                      <option value="">-- Assign Delivery Boy --</option>
                      {activeRiders.map((r) => (
                        <option key={r._id} value={r._id}>
                          🛵 {r.name} ({r.phone})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

const statCard = (bg, border) => ({
  backgroundColor: bg,
  border: `1px solid ${border}`,
  borderRadius: '12px',
  padding: '12px 14px',
});

const labelStyle = {
  display: 'block',
  fontSize: '0.74rem',
  fontWeight: 800,
  color: '#334155',
  marginBottom: '4px',
};

const inputStyle = {
  width: '100%',
  padding: '9px 10px',
  borderRadius: '8px',
  border: '1px solid #cbd5e1',
  fontSize: '0.88rem',
  boxSizing: 'border-box',
  backgroundColor: '#fff',
};

const smallBtn = (bg, color) => ({
  padding: '6px 10px',
  borderRadius: '8px',
  border: 'none',
  backgroundColor: bg,
  color,
  fontWeight: 800,
  fontSize: '0.76rem',
  cursor: 'pointer',
});
