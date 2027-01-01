import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from '../../ui/DialogProvider.jsx';
import { shopFetch } from '../../utils/api.js';

// Shop self-service profile editor. Covers the fields exposed by the
// SHOP_SELF_WRITABLE whitelist on the server (name, ownerName, address,
// hours, UPI ID, FSSAI/GST/PAN). UPI ID is mandatory for parchi billing
// — without it /parchis/:id/send-bill returns 400.
export default function ShopProfileModal({ open, shop, onClose, onShopUpdated }) {
  const toast = useToast();
  const [form, setForm] = useState({
    name: '', ownerName: '', fullAddress: '', operatingHours: '',
    upiId: '', fssai: '', gst: '', gstBillingMode: 'NONE', panNumber: '', inventoryMode: 'manual',
    deliveryActive: false, deliveryMinOrder: 0, deliveryFee: 0, deliveryMaxDistanceKm: 3, deliveryEstimatedMins: 30,
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !shop) return;
    setForm({
      name: shop.name || '',
      ownerName: shop.ownerName || '',
      fullAddress: shop.fullAddress || '',
      operatingHours: shop.operatingHours || '09:00 AM - 10:00 PM',
      upiId: shop.upiId || '',
      fssai: shop.fssai || '',
      gst: shop.gst || '',
      gstBillingMode: shop.gstBillingMode || 'NONE',
      panNumber: shop.panNumber || '',
      inventoryMode: shop.inventoryMode || 'manual',
      deliveryActive: Boolean(shop.deliveryActive),
      deliveryMinOrder: Number(shop.deliveryMinOrder) || 0,
      deliveryFee: Number(shop.deliveryFee) || 0,
      deliveryMaxDistanceKm: Number(shop.deliveryMaxDistanceKm) || 3,
      deliveryEstimatedMins: Number(shop.deliveryEstimatedMins) || 30,
    });
  }, [open, shop]);

  if (!open) return null;

  const submit = async (e) => {
    e.preventDefault();
    if (form.upiId && !form.upiId.includes('@')) {
      toast('UPI ID should look like name@bank (e.g. shopname@oksbi)', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await shopFetch(shop, `/shops/${shop._id}`, {
        method: 'PATCH',
        body: JSON.stringify(form),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast(err.error || 'Could not update profile', 'error');
        return;
      }
      const updated = await res.json();
      if (onShopUpdated) onShopUpdated({ ...updated, sessionToken: shop.sessionToken });
      toast('Profile updated!');
      onClose();
    } catch { toast('Network error.', 'error'); }
    finally { setSaving(false); }
  };

  return createPortal(
    <div
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15,23,42,0.55)', backdropFilter: 'blur(4px)', zIndex: 2147483646, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
      role="dialog" aria-modal="true"
    >
      <div onClick={e => e.stopPropagation()} style={{ backgroundColor: 'white', width: '100%', maxWidth: 520, maxHeight: '92vh', borderTopLeftRadius: 24, borderTopRightRadius: 24, display: 'flex', flexDirection: 'column', fontFamily: 'system-ui, sans-serif' }}>
        <div style={{ padding: '18px 20px 8px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, color: '#0f172a', fontSize: '1.15rem', fontWeight: 800 }}>⚙️ Shop Profile</h3>
          <button onClick={onClose} aria-label="Close" style={{ border: 'none', background: 'transparent', fontSize: '1.4rem', color: '#64748b', cursor: 'pointer' }}>×</button>
        </div>

        <form onSubmit={submit} style={{ padding: '12px 18px 18px', overflowY: 'auto' }}>
          <Field label="Shop name" value={form.name} onChange={v => setForm({ ...form, name: v })} required />
          <Field label="Owner name" value={form.ownerName} onChange={v => setForm({ ...form, ownerName: v })} />
          <Field label="Full address" value={form.fullAddress} onChange={v => setForm({ ...form, fullAddress: v })} multiline />
          <Field label="Operating hours" value={form.operatingHours} onChange={v => setForm({ ...form, operatingHours: v })} placeholder="09:00 AM - 10:00 PM" />

          <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: 12, margin: '12px 0' }}>
            <div style={{ fontSize: '0.78rem', color: '#15803d', fontWeight: 800, marginBottom: 6 }}>💸 UPI ID — required to accept UPI payments</div>
            <input
              type="text"
              value={form.upiId}
              onChange={e => setForm({ ...form, upiId: e.target.value.trim() })}
              placeholder="yourshop@okhdfcbank"
              style={{ ...inputStyle, background: 'white' }}
              autoCapitalize="none"
              autoCorrect="off"
            />
            <div style={{ fontSize: '0.72rem', color: '#15803d', marginTop: 6 }}>
              Money lands directly in your bank. Leave blank to accept only Pay-on-Shop orders.
            </div>
          </div>

          <Field label="FSSAI" value={form.fssai} onChange={v => setForm({ ...form, fssai: v })} />
          <Field label="GST number" value={form.gst} onChange={v => setForm({ ...form, gst: v })} />
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: '0.78rem', color: '#475569', fontWeight: 700, marginBottom: 4 }}>GST Billing Mode (Receipts &amp; CA Reports)</div>
            <select
              value={form.gstBillingMode}
              onChange={e => setForm({ ...form, gstBillingMode: e.target.value })}
              style={{ ...inputStyle, background: 'white' }}
            >
              <option value="NONE">⚪ Off — Normal Kirana Receipt (No GST Breakup)</option>
              <option value="REGULAR">🧾 Regular GST — Tax Invoice (MRP-Inclusive CGST + SGST)</option>
              <option value="COMPOSITION">📄 Composition Scheme — Bill of Supply (0% Tax)</option>
            </select>
          </div>
          <Field label="PAN number" value={form.panNumber} onChange={v => setForm({ ...form, panNumber: v })} />

          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: '0.78rem', color: '#475569', fontWeight: 700, marginBottom: 4 }}>Inventory Mode</div>
            <select
              value={form.inventoryMode}
              onChange={e => setForm({ ...form, inventoryMode: e.target.value })}
              style={{ ...inputStyle, background: 'white' }}
            >
              <option value="manual">🟢 Manual (In Stock / Out of Stock switch)</option>
              <option value="stock_count">📊 Auto Stock Count (Deduct on POS & Online Orders)</option>
            </select>
          </div>

          {/* 🛵 LOCAL HOME DELIVERY SETTINGS */}
          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 14, margin: '14px 0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <div style={{ fontWeight: 800, fontSize: '0.9rem', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span>🛵</span> Local Home Delivery
              </div>
              {shop.deliveryEnabledByAdmin ? (
                <span style={{ fontSize: '0.7rem', background: '#dcfce7', color: '#15803d', padding: '2px 8px', borderRadius: '6px', fontWeight: 800 }}>
                  Admin Approved ✅
                </span>
              ) : (
                <span style={{ fontSize: '0.7rem', background: '#fee2e2', color: '#b91c1c', padding: '2px 8px', borderRadius: '6px', fontWeight: 800 }}>
                  Admin Locked 🔒
                </span>
              )}
            </div>

            {!shop.deliveryEnabledByAdmin ? (
              <div style={{ fontSize: '0.78rem', color: '#64748b', lineHeight: 1.5 }}>
                Home Delivery permission has not been unlocked for your shop by Admin. If you have a delivery boy and want to offer home delivery to customers, please call or WhatsApp Admin at <strong>8546075545</strong>.
              </div>
            ) : (
              <div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', marginBottom: 12, padding: '8px 10px', background: form.deliveryActive ? '#dcfce7' : '#ffffff', border: form.deliveryActive ? '1.5px solid #16a34a' : '1px solid #cbd5e1', borderRadius: 8 }}>
                  <input
                    type="checkbox"
                    checked={form.deliveryActive}
                    onChange={e => setForm({ ...form, deliveryActive: e.target.checked })}
                    style={{ transform: 'scale(1.2)', accentColor: '#16a34a' }}
                  />
                  <div>
                    <div style={{ fontWeight: 800, fontSize: '0.84rem', color: '#0f172a' }}>
                      {form.deliveryActive ? '🟢 Delivery Service is ACTIVE' : '🔴 Delivery Service is PAUSED'}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#475569' }}>
                      Turn OFF on busy counter days or when delivery partner is on leave.
                    </div>
                  </div>
                </label>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label style={{ fontSize: '0.72rem', fontWeight: 800, color: '#475569', display: 'block', marginBottom: 4 }}>
                      Min Order for Delivery (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={form.deliveryMinOrder}
                      onChange={e => setForm({ ...form, deliveryMinOrder: Number(e.target.value) || 0 })}
                      style={{ ...inputStyle, background: 'white' }}
                      placeholder="e.g. 199"
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: '0.72rem', fontWeight: 800, color: '#475569', display: 'block', marginBottom: 4 }}>
                      Delivery Fee (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={form.deliveryFee}
                      onChange={e => setForm({ ...form, deliveryFee: Number(e.target.value) || 0 })}
                      style={{ ...inputStyle, background: 'white' }}
                      placeholder="0 for free"
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: '0.72rem', fontWeight: 800, color: '#475569', display: 'block', marginBottom: 4 }}>
                      Max Delivery Radius (KM)
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="20"
                      value={form.deliveryMaxDistanceKm}
                      onChange={e => setForm({ ...form, deliveryMaxDistanceKm: Number(e.target.value) || 3 })}
                      style={{ ...inputStyle, background: 'white' }}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: '0.72rem', fontWeight: 800, color: '#475569', display: 'block', marginBottom: 4 }}>
                      Est. Delivery Time (Mins)
                    </label>
                    <input
                      type="number"
                      min="5"
                      value={form.deliveryEstimatedMins}
                      onChange={e => setForm({ ...form, deliveryEstimatedMins: Number(e.target.value) || 30 })}
                      style={{ ...inputStyle, background: 'white' }}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          <button type="submit" disabled={saving} style={{ width: '100%', marginTop: 12, padding: 14, background: '#0f172a', color: 'white', border: 'none', borderRadius: 12, fontSize: '1rem', fontWeight: 800, cursor: saving ? 'wait' : 'pointer', opacity: saving ? 0.7 : 1 }}>
            {saving ? 'Saving…' : 'Save Profile'}
          </button>
        </form>
      </div>
    </div>,
    document.body
  );
}

const Field = ({ label, value, onChange, required, placeholder, multiline }) => (
  <label style={{ display: 'block', marginBottom: 10 }}>
    <div style={{ fontSize: '0.78rem', color: '#475569', fontWeight: 700, marginBottom: 4 }}>{label}{required && ' *'}</div>
    {multiline ? (
      <textarea value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} required={required} rows={2} style={{ ...inputStyle, resize: 'vertical' }} />
    ) : (
      <input type="text" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} required={required} style={inputStyle} />
    )}
  </label>
);

const inputStyle = { width: '100%', padding: 10, borderRadius: 8, border: '1px solid #cbd5e1', boxSizing: 'border-box', outline: 'none', fontSize: '0.92rem', fontFamily: 'inherit' };
