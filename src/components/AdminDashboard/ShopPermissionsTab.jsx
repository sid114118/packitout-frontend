import React, { useMemo, useState } from 'react';
import { adminFetch } from '../../utils/api.js';
import { useToast } from '../../ui/DialogProvider.jsx';

const PERMISSIONS = [
  {
    field: 'canUseBarcodeScanner',
    label: '🔫 Barcode Scanner & Link',
    desc: 'Gun + Camera barcode lookup & scan-to-link',
    defaultOn: false,
    onBg: '#dbeafe',
    onColor: '#1e40af',
  },
  {
    field: 'canReassignBarcode',
    label: '🔄 Replace Wrong Barcode',
    desc: 'Allow shop to unlink/replace barcodes already on another item',
    defaultOn: false,
    onBg: '#fef3c7',
    onColor: '#92400e',
  },
  {
    field: 'canRequestCatalogItems',
    label: '📩 Send Item to Admin',
    desc: 'Submit missing items + barcodes for Master Catalog',
    defaultOn: true,
    onBg: '#ccfbf1',
    onColor: '#0f766e',
  },
  {
    field: 'canEditMrp',
    label: '🏷️ Change Global MRP',
    desc: 'Allow updating Master Catalog MRP (old/new MRP)',
    defaultOn: true,
    onBg: '#fef3c7',
    onColor: '#b45309',
  },
  {
    field: 'canUseCombos',
    label: '🎁 Combos Section',
    desc: 'Show/hide Combos Offers tab in Shop Dashboard',
    defaultOn: true,
    onBg: '#ffedd5',
    onColor: '#c2410c',
  },
  {
    field: 'canAddMasterProducts',
    label: '✨ Direct Master Add',
    desc: 'Create Master Catalog items without Admin review',
    defaultOn: false,
    onBg: '#fae8ff',
    onColor: '#86198f',
  },
  {
    field: 'canUseCounterPos',
    label: '⚡ Counter POS',
    desc: 'Walk-in fast counter billing & POS',
    defaultOn: false,
    onBg: '#dcfce7',
    onColor: '#15803d',
  },
  {
    field: 'coinsRedeemEnabled',
    label: '🪙 Coin Discount',
    desc: 'Customers can redeem coins at this shop',
    defaultOn: true,
    onBg: '#fef3c7',
    onColor: '#92400e',
  },
  {
    field: 'coinsEarnEnabled',
    label: '🎁 Coin Reward',
    desc: 'Customers earn loyalty coins on orders',
    defaultOn: true,
    onBg: '#fef3c7',
    onColor: '#92400e',
  },
  {
    field: 'deliveryEnabledByAdmin',
    label: '🛵 Home Delivery',
    desc: 'Allow shop to offer home delivery',
    defaultOn: false,
    onBg: '#dcfce7',
    onColor: '#166534',
  },
  {
    field: 'canUseDeliveryStaff',
    label: '👥 Delivery Staff & Rider App',
    desc: 'Add delivery boys with Rider PIN login & COD cash tracking',
    defaultOn: false,
    onBg: '#dbeafe',
    onColor: '#1e40af',
  },
];

const isPermEnabled = (shop, perm) => {
  return perm.defaultOn ? shop?.[perm.field] !== false : Boolean(shop?.[perm.field]);
};

export default function ShopPermissionsTab({ shops = [], onShopsChanged }) {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState('all');
  const [togglingKey, setTogglingKey] = useState(null);

  const filteredShops = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (shops || []).filter((shop) => {
      if (!shop) return false;
      if (q) {
        const hay = `${shop.name || ''} ${shop.phone || ''} ${shop.pincode || ''} ${shop.ownerName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filterMode === 'scanner_on') return Boolean(shop.canUseBarcodeScanner);
      if (filterMode === 'reassign_on') return Boolean(shop.canReassignBarcode);
      if (filterMode === 'combos_off') return shop.canUseCombos === false;
      if (filterMode === 'mrp_off') return shop.canEditMrp === false;
      if (filterMode === 'req_off') return shop.canRequestCatalogItems === false;
      if (filterMode === 'pos_on') return Boolean(shop.canUseCounterPos);
      if (filterMode === 'delivery_staff_on') return Boolean(shop.canUseDeliveryStaff);
      return true;
    });
  }, [shops, search, filterMode]);

  const handleToggle = async (shop, perm) => {
    const current = isPermEnabled(shop, perm);
    const nextVal = !current;
    const key = `${shop._id}_${perm.field}`;
    setTogglingKey(key);
    try {
      const res = await adminFetch(`/shops/${shop._id}/admin-edit`, {
        method: 'PATCH',
        body: JSON.stringify({ [perm.field]: nextVal }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast(err.error || `Failed to update ${perm.label}`, 'error');
      } else {
        toast(`${perm.label} ${nextVal ? 'ON' : 'OFF'} for ${shop.name}`);
        if (onShopsChanged) await onShopsChanged();
      }
    } catch {
      toast('Network error while updating permission', 'error');
    } finally {
      setTogglingKey(null);
    }
  };

  return (
    <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '18px' }}>
        <div>
          <h3 style={{ margin: 0, color: '#0f172a', fontSize: '1.3rem', fontWeight: 900 }}>
            🔐 Shop Permissions Control Center
          </h3>
          <div style={{ fontSize: '0.85rem', color: '#64748b', marginTop: '3px' }}>
            One-click ON/OFF toggles for every feature across all {shops.length} shop partners.
          </div>
        </div>
        <input
          type="text"
          placeholder="🔍 Search shop by name, phone, or pincode..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{
            padding: '10px 14px',
            borderRadius: '10px',
            border: '1px solid #cbd5e1',
            minWidth: '260px',
            fontSize: '0.9rem',
            backgroundColor: '#fff',
          }}
        />
      </div>

      {/* Quick Filters */}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '18px' }}>
        {[
          { id: 'all', label: `All Shops (${shops.length})` },
          { id: 'scanner_on', label: '🔫 Barcode Scanner ON' },
          { id: 'reassign_on', label: '🔄 Replace Barcode ON' },
          { id: 'combos_off', label: '🎁 Combos OFF' },
          { id: 'mrp_off', label: '🏷️ Change MRP OFF' },
          { id: 'req_off', label: '📩 Send-to-Admin OFF' },
          { id: 'pos_on', label: '⚡ Counter POS ON' },
          { id: 'delivery_staff_on', label: '👥 Delivery Staff ON' },
        ].map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilterMode(f.id)}
            style={{
              padding: '7px 14px',
              borderRadius: '20px',
              border: 'none',
              fontWeight: 800,
              fontSize: '0.82rem',
              cursor: 'pointer',
              backgroundColor: filterMode === f.id ? '#0f172a' : '#e2e8f0',
              color: filterMode === f.id ? '#fff' : '#334155',
            }}
          >
            {f.label}
          </button>
        ))}
      </div>

      {filteredShops.length === 0 ? (
        <div style={{ backgroundColor: '#fff', padding: '40px', borderRadius: '14px', textAlign: 'center', color: '#64748b', fontWeight: 700 }}>
          No shops match your search or filter.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {filteredShops.map((shop) => (
            <div
              key={shop._id}
              style={{
                backgroundColor: '#fff',
                borderRadius: '14px',
                padding: '18px',
                border: '1px solid #e2e8f0',
                boxShadow: '0 2px 6px rgba(0,0,0,0.04)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '14px', paddingBottom: '10px', borderBottom: '1px solid #f1f5f9' }}>
                <div>
                  <div style={{ fontWeight: 900, fontSize: '1.08rem', color: '#0f172a' }}>{shop.name}</div>
                  <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '2px' }}>
                    📞 {shop.phone} • 📍 {shop.pincode} {shop.ownerName ? `• 👤 ${shop.ownerName}` : ''}
                  </div>
                </div>
                <span style={{ fontSize: '0.75rem', fontFamily: 'monospace', color: '#94a3b8' }}>ID: {shop._id}</span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: '10px' }}>
                {PERMISSIONS.map((perm) => {
                  const enabled = isPermEnabled(shop, perm);
                  const busy = togglingKey === `${shop._id}_${perm.field}`;
                  return (
                    <div
                      key={perm.field}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '10px 12px',
                        borderRadius: '10px',
                        backgroundColor: enabled ? perm.onBg : '#f8fafc',
                        border: enabled ? `1px solid ${perm.onColor}33` : '1px solid #e2e8f0',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 800, fontSize: '0.82rem', color: enabled ? perm.onColor : '#475569' }}>
                          {perm.label}
                        </div>
                        <div style={{ fontSize: '0.7rem', color: '#64748b', marginTop: '2px', lineHeight: 1.25 }}>
                          {perm.desc}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleToggle(shop, perm)}
                        style={{
                          padding: '6px 12px',
                          borderRadius: '8px',
                          border: 'none',
                          fontWeight: 900,
                          fontSize: '0.76rem',
                          cursor: busy ? 'wait' : 'pointer',
                          flexShrink: 0,
                          backgroundColor: enabled ? '#16a34a' : '#cbd5e1',
                          color: enabled ? '#fff' : '#334155',
                          minWidth: '54px',
                        }}
                      >
                        {busy ? '...' : enabled ? 'ON' : 'OFF'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
