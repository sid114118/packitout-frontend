import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { adminFetch } from '../../utils/api.js';
import { useToast } from '../../ui/DialogProvider.jsx';
import { useCoinConfig, DEFAULT_COIN_CONFIG } from '../../ui/CoinConfigProvider.jsx';

const RANGE_OPTIONS = [
  { key: 'all', label: 'All Time' },
  { key: 'today', label: 'Today' },
  { key: '7d', label: 'Last 7 Days' },
  { key: '30d', label: 'Last 30 Days' },
];

/**
 * Admin tab for controlling global coin calculation formulas, toggling
 * per-shop coin earn/redeem permissions, and tracking per-shop coin flow.
 */
export default function CoinsTab({ onShopsChanged }) {
  const toast = useToast();
  const { refresh: refreshGlobalConfig } = useCoinConfig();

  const [range, setRange] = useState('all');
  const [loading, setLoading] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [togglingKey, setTogglingKey] = useState(null);

  const [form, setForm] = useState(DEFAULT_COIN_CONFIG);
  const [summary, setSummary] = useState({
    totalCoinsIssued: 0,
    totalCoinsRedeemed: 0,
    totalDiscountRupees: 0,
    netCoinsDelta: 0,
    totalUserWalletCoins: 0,
    usersWithCoins: 0,
    ordersWithEarn: 0,
    ordersWithRedeem: 0,
    totalOrdersAnalyzed: 0,
  });
  const [shops, setShops] = useState([]);

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const loadAnalytics = useCallback(async (selectedRange = range, syncForm = false) => {
    setLoading(true);
    try {
      const res = await adminFetch(`/admin/coins/analytics?range=${encodeURIComponent(selectedRange)}`);
      if (!res.ok) {
        toast('Failed to load coin analytics', 'error');
        setLoading(false);
        return;
      }
      const data = await res.json();
      if (data.summary) setSummary(data.summary);
      if (Array.isArray(data.shops)) setShops(data.shops);
      if (syncForm && data.config) {
        setForm({ ...DEFAULT_COIN_CONFIG, ...data.config });
      }
    } catch {
      toast('Network error loading coin analytics', 'error');
    }
    setLoading(false);
  }, [range, toast]);

  useEffect(() => {
    loadAnalytics(range, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRangeChange = (nextRange) => {
    setRange(nextRange);
    loadAnalytics(nextRange, false);
  };

  const handleSaveConfig = async (e) => {
    e.preventDefault();
    if (savingConfig) return;
    setSavingConfig(true);
    try {
      const res = await adminFetch('/coin-config', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Failed to save coin settings', 'error');
      } else {
        setForm({ ...DEFAULT_COIN_CONFIG, ...data });
        refreshGlobalConfig();
        toast('Coin distribution rules updated!');
        loadAnalytics(range, false);
      }
    } catch {
      toast('Network error saving coin settings', 'error');
    }
    setSavingConfig(false);
  };

  const handleToggleShopCoin = async (shop, field, label) => {
    const nextVal = !shop[field];
    const key = `${shop._id}_${field}`;
    setTogglingKey(key);
    try {
      const res = await adminFetch(`/shops/${shop._id}/admin-edit`, {
        method: 'PATCH',
        body: JSON.stringify({ [field]: nextVal }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast(err.error || `Failed to update ${label}`, 'error');
      } else {
        setShops(prev => prev.map(s => (String(s._id) === String(shop._id) ? { ...s, [field]: nextVal } : s)));
        toast(`${label} ${nextVal ? 'ENABLED' : 'DISABLED'} for ${shop.name}`);
        if (onShopsChanged) onShopsChanged();
      }
    } catch {
      toast('Network error updating shop permission', 'error');
    }
    setTogglingKey(null);
  };

  const livePreview = useMemo(() => {
    const sample = 500;
    const coinsPerRupee = Math.max(1, Number(form.coinsPerRupee) || 10);
    const maxDiscPct = Math.max(0, Math.min(100, Number(form.maxDiscountPercent) || 0));
    const onlineRate = Math.max(1, Number(form.onlineEarnRupeesPerCoin) || 10);
    const posRate = Math.max(1, Number(form.posEarnRupeesPerCoin) || 20);
    const posMin = Math.max(0, Math.floor(Number(form.posMinEarnCoins) || 0));
    const minEarn = Math.max(0, Number(form.minOrderToEarn) || 0);
    const minRedeem = Math.max(0, Number(form.minOrderToRedeem) || 0);

    const onlineEarn = (!form.enabled || sample < minEarn) ? 0 : Math.floor(sample / onlineRate);
    const posEarn = (!form.enabled || sample < minEarn) ? 0 : Math.max(posMin, Math.floor(sample / posRate));
    const maxRedeemCoins = (!form.enabled || sample < minRedeem) ? 0 : Math.floor((sample * (maxDiscPct / 100)) * coinsPerRupee);
    const maxRedeemRupees = Number((maxRedeemCoins / coinsPerRupee).toFixed(2));
    const earnBackPct = Number((((1 / onlineRate) / coinsPerRupee) * 100).toFixed(2));

    return { onlineEarn, posEarn, maxRedeemCoins, maxRedeemRupees, earnBackPct, coinsPerRupee };
  }, [form]);

  const filteredShops = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return shops.filter(s => {
      if (statusFilter === 'redeem_on' && !s.coinsRedeemEnabled) return false;
      if (statusFilter === 'redeem_off' && s.coinsRedeemEnabled) return false;
      if (statusFilter === 'earn_off' && s.coinsEarnEnabled) return false;
      if (!q) return true;
      return (
        String(s.name || '').toLowerCase().includes(q) ||
        String(s.pincode || '').toLowerCase().includes(q) ||
        String(s.phone || '').toLowerCase().includes(q)
      );
    });
  }, [shops, searchTerm, statusFilter]);

  const redeemEnabledCount = shops.filter(s => s.coinsRedeemEnabled).length;
  const earnEnabledCount = shops.filter(s => s.coinsEarnEnabled).length;

  return (
    <div style={{ maxWidth: '1200px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>

      {/* 1. HEADER + KPI SUMMARY */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <h2 style={{ margin: 0, color: '#0f172a', fontSize: '1.35rem', fontWeight: 900 }}>
            🪙 Loyalty Coins Management
          </h2>
          <p style={{ margin: '4px 0 0', color: '#64748b', fontSize: '0.85rem' }}>
            Configure coin distribution formulas, toggle shop coin discounts ON/OFF, and track coin flow per store.
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadAnalytics(range, false)}
          disabled={loading}
          style={{
            padding: '8px 14px',
            borderRadius: '8px',
            border: '1px solid #cbd5e1',
            backgroundColor: '#fff',
            color: '#0f172a',
            fontWeight: 700,
            cursor: loading ? 'wait' : 'pointer',
            fontSize: '0.85rem',
          }}
        >
          {loading ? 'Refreshing...' : '↻ Refresh'}
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px' }}>
        <SummaryCard
          label="Coins Given (Orders)"
          value={summary.totalCoinsIssued.toLocaleString()}
          sub={`${summary.ordersWithEarn} orders rewarded`}
          accent="#16a34a"
          bg="#f0fdf4"
        />
        <SummaryCard
          label="Coins Used (Redeemed)"
          value={summary.totalCoinsRedeemed.toLocaleString()}
          sub={`₹${summary.totalDiscountRupees.toLocaleString()} discount • ${summary.ordersWithRedeem} orders`}
          accent="#d97706"
          bg="#fffbeb"
        />
        <SummaryCard
          label="Customer Wallet Pool"
          value={summary.totalUserWalletCoins.toLocaleString()}
          sub={`${summary.usersWithCoins} customers hold coins`}
          accent="#2563eb"
          bg="#eff6ff"
        />
        <SummaryCard
          label="Participating Shops"
          value={`${redeemEnabledCount} / ${shops.length}`}
          sub={`Redeem ON: ${redeemEnabledCount} • Earn ON: ${earnEnabledCount}`}
          accent="#0f172a"
          bg="#f8fafc"
        />
      </div>

      {/* 2. GLOBAL COIN DISTRIBUTION & CALCULATION RULES */}
      <form
        onSubmit={handleSaveConfig}
        style={{
          backgroundColor: '#fff',
          borderRadius: '14px',
          padding: '22px',
          boxShadow: '0 2px 8px rgba(15,23,42,0.05)',
          border: '1px solid #e2e8f0',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px', paddingBottom: '14px', borderBottom: '1px solid #f1f5f9' }}>
          <div>
            <h3 style={{ margin: 0, color: '#0f172a', fontSize: '1.08rem', fontWeight: 800 }}>
              ⚙️ Global Distribution & Discount Formula
            </h3>
            <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '3px' }}>
              Changes apply immediately across Cart, Checkout, Counter POS, and Referrals.
            </div>
          </div>

          <label style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '8px 14px',
            borderRadius: '999px',
            backgroundColor: form.enabled ? '#dcfce7' : '#fee2e2',
            color: form.enabled ? '#166534' : '#991b1b',
            fontWeight: 800,
            fontSize: '0.84rem',
            cursor: 'pointer',
            border: `1px solid ${form.enabled ? '#86efac' : '#fecaca'}`,
          }}>
            <input
              type="checkbox"
              checked={Boolean(form.enabled)}
              onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
              style={{ transform: 'scale(1.15)', cursor: 'pointer' }}
            />
            <span>{form.enabled ? '🟢 Coins System ACTIVE' : '🔴 Coins System PAUSED'}</span>
          </label>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
          <FieldInput
            label="Coin Value (Coins per ₹1)"
            hint="e.g. 10 means 10 coins = ₹1"
            value={form.coinsPerRupee}
            min={1}
            onChange={(v) => setForm({ ...form, coinsPerRupee: v })}
          />
          <FieldInput
            label="Max Coin Discount per Order (%)"
            hint="Cap of order subtotal (0–100%)"
            value={form.maxDiscountPercent}
            min={0}
            max={100}
            onChange={(v) => setForm({ ...form, maxDiscountPercent: v })}
          />
          <FieldInput
            label="Min Order to Redeem (₹)"
            hint="0 = no minimum"
            value={form.minOrderToRedeem}
            min={0}
            onChange={(v) => setForm({ ...form, minOrderToRedeem: v })}
          />
          <FieldInput
            label="Online Earn: ₹ Spent per 1 Coin"
            hint="e.g. 10 = 1 coin per ₹10 spent"
            value={form.onlineEarnRupeesPerCoin}
            min={1}
            onChange={(v) => setForm({ ...form, onlineEarnRupeesPerCoin: v })}
          />
          <FieldInput
            label="Min Order to Earn Coins (₹)"
            hint="0 = earn on any order"
            value={form.minOrderToEarn}
            min={0}
            onChange={(v) => setForm({ ...form, minOrderToEarn: v })}
          />
          <FieldInput
            label="POS Earn: ₹ Spent per 1 Coin"
            hint="e.g. 20 = 1 coin per ₹20 spent"
            value={form.posEarnRupeesPerCoin}
            min={1}
            onChange={(v) => setForm({ ...form, posEarnRupeesPerCoin: v })}
          />
          <FieldInput
            label="POS Min Coins (Qualifying Bill)"
            hint="Minimum coins on POS bill"
            value={form.posMinEarnCoins}
            min={0}
            onChange={(v) => setForm({ ...form, posMinEarnCoins: v })}
          />
          <FieldInput
            label="POS New Walk-in Welcome Bonus"
            hint="Extra coins on first POS bill"
            value={form.posWelcomeBonus}
            min={0}
            onChange={(v) => setForm({ ...form, posWelcomeBonus: v })}
          />
          <FieldInput
            label="Referral Bonus Coins (Each)"
            hint="Given to referrer & new user"
            value={form.referralBonusCoins}
            min={0}
            onChange={(v) => setForm({ ...form, referralBonusCoins: v })}
          />
        </div>

        {/* Live Math Preview */}
        <div style={{
          marginTop: '16px',
          padding: '12px 16px',
          borderRadius: '10px',
          backgroundColor: '#fffbeb',
          border: '1px solid #fde68a',
          color: '#78350f',
          fontSize: '0.84rem',
          display: 'flex',
          flexWrap: 'wrap',
          gap: '14px',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}>
          <div>
            <strong>Live Preview on ₹500 Order:</strong>{' '}
            Online earns <strong>+{livePreview.onlineEarn} coins</strong> ({livePreview.earnBackPct}% value back) •{' '}
            POS earns <strong>+{livePreview.posEarn} coins</strong> •{' '}
            Max redeemable: <strong>{livePreview.maxRedeemCoins} coins (₹{livePreview.maxRedeemRupees})</strong>
          </div>
          <button
            type="submit"
            disabled={savingConfig}
            style={{
              padding: '10px 20px',
              borderRadius: '8px',
              border: 'none',
              backgroundColor: savingConfig ? '#94a3b8' : '#16a34a',
              color: '#fff',
              fontWeight: 800,
              fontSize: '0.9rem',
              cursor: savingConfig ? 'wait' : 'pointer',
              boxShadow: '0 2px 6px rgba(22, 163, 74, 0.25)',
            }}
          >
            {savingConfig ? 'Saving...' : '💾 Save Coin Rules'}
          </button>
        </div>
      </form>

      {/* 3. PER-SHOP COIN CONTROLS & TRACKING */}
      <div style={{
        backgroundColor: '#fff',
        borderRadius: '14px',
        padding: '22px',
        boxShadow: '0 2px 8px rgba(15,23,42,0.05)',
        border: '1px solid #e2e8f0',
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '14px' }}>
          <div>
            <h3 style={{ margin: 0, color: '#0f172a', fontSize: '1.08rem', fontWeight: 800 }}>
              🏪 Shop-Wise Coin Controls & Tracking
            </h3>
            <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '3px' }}>
              Turn coin discounts (Redeem) or coin rewards (Earn) ON/OFF for each shop and track exact coin volume.
            </div>
          </div>

          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {RANGE_OPTIONS.map(opt => (
              <button
                key={opt.key}
                type="button"
                onClick={() => handleRangeChange(opt.key)}
                style={{
                  padding: '6px 12px',
                  borderRadius: '999px',
                  border: range === opt.key ? '1px solid #0f172a' : '1px solid #e2e8f0',
                  backgroundColor: range === opt.key ? '#0f172a' : '#f8fafc',
                  color: range === opt.key ? '#fff' : '#475569',
                  fontWeight: 700,
                  fontSize: '0.78rem',
                  cursor: 'pointer',
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Search + Filter Bar */}
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '14px', alignItems: 'center' }}>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search shop name, pincode, or phone..."
            style={{
              flex: '1 1 240px',
              padding: '9px 12px',
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              fontSize: '0.88rem',
              outline: 'none',
            }}
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            style={{
              padding: '9px 12px',
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              fontSize: '0.85rem',
              fontWeight: 700,
              backgroundColor: '#f8fafc',
              color: '#0f172a',
            }}
          >
            <option value="all">All Shops ({shops.length})</option>
            <option value="redeem_on">Redeem ON ({redeemEnabledCount})</option>
            <option value="redeem_off">Redeem OFF ({shops.length - redeemEnabledCount})</option>
            <option value="earn_off">Earn OFF ({shops.length - earnEnabledCount})</option>
          </select>
        </div>

        {/* Table */}
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', minWidth: '760px' }}>
            <thead>
              <tr style={{ backgroundColor: '#f8fafc', borderBottom: '2px solid #e2e8f0', textAlign: 'left', color: '#475569' }}>
                <th style={thStyle}>Shop</th>
                <th style={thStyle}>Coin Discount (Redeem)</th>
                <th style={thStyle}>Coin Reward (Earn)</th>
                <th style={thStyle}>Coins Given</th>
                <th style={thStyle}>Coins Used</th>
                <th style={thStyle}>Net Flow</th>
              </tr>
            </thead>
            <tbody>
              {filteredShops.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: '30px', textAlign: 'center', color: '#94a3b8', fontWeight: 600 }}>
                    No shops match your filter.
                  </td>
                </tr>
              ) : filteredShops.map((shop) => {
                const isTogglingRedeem = togglingKey === `${shop._id}_coinsRedeemEnabled`;
                const isTogglingEarn = togglingKey === `${shop._id}_coinsEarnEnabled`;
                return (
                  <tr key={shop._id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={tdStyle}>
                      <div style={{ fontWeight: 800, color: '#0f172a' }}>{shop.name}</div>
                      <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                        📍 {shop.pincode || '—'} • 📞 {shop.phone || '—'}
                      </div>
                    </td>

                    <td style={tdStyle}>
                      <button
                        type="button"
                        disabled={isTogglingRedeem}
                        onClick={() => handleToggleShopCoin(shop, 'coinsRedeemEnabled', '🪙 Coin Discount')}
                        style={{
                          padding: '6px 12px',
                          borderRadius: '999px',
                          border: 'none',
                          fontWeight: 800,
                          fontSize: '0.75rem',
                          cursor: isTogglingRedeem ? 'wait' : 'pointer',
                          backgroundColor: shop.coinsRedeemEnabled ? '#dcfce7' : '#fee2e2',
                          color: shop.coinsRedeemEnabled ? '#166534' : '#b91c1c',
                        }}
                      >
                        {isTogglingRedeem ? '...' : (shop.coinsRedeemEnabled ? '✅ ON (Tap to OFF)' : '⛔ OFF (Tap to ON)')}
                      </button>
                    </td>

                    <td style={tdStyle}>
                      <button
                        type="button"
                        disabled={isTogglingEarn}
                        onClick={() => handleToggleShopCoin(shop, 'coinsEarnEnabled', '🪙 Coin Reward')}
                        style={{
                          padding: '6px 12px',
                          borderRadius: '999px',
                          border: 'none',
                          fontWeight: 800,
                          fontSize: '0.75rem',
                          cursor: isTogglingEarn ? 'wait' : 'pointer',
                          backgroundColor: shop.coinsEarnEnabled ? '#dcfce7' : '#fee2e2',
                          color: shop.coinsEarnEnabled ? '#166534' : '#b91c1c',
                        }}
                      >
                        {isTogglingEarn ? '...' : (shop.coinsEarnEnabled ? '✅ ON (Tap to OFF)' : '⛔ OFF (Tap to ON)')}
                      </button>
                    </td>

                    <td style={tdStyle}>
                      <div style={{ fontWeight: 800, color: '#16a34a' }}>+{shop.coinsGiven.toLocaleString()}</div>
                      <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                        Online: {shop.onlineCoinsGiven} • POS: {shop.posCoinsGiven} ({shop.earnOrdersCount} orders)
                      </div>
                    </td>

                    <td style={tdStyle}>
                      <div style={{ fontWeight: 800, color: '#d97706' }}>-{shop.coinsUsed.toLocaleString()}</div>
                      <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                        ₹{shop.discountRupees.toLocaleString()} off ({shop.redeemOrdersCount} orders)
                      </div>
                    </td>

                    <td style={tdStyle}>
                      <span style={{
                        fontWeight: 800,
                        color: shop.netCoinsDelta >= 0 ? '#0f172a' : '#b91c1c',
                      }}>
                        {shop.netCoinsDelta >= 0 ? `+${shop.netCoinsDelta.toLocaleString()}` : shop.netCoinsDelta.toLocaleString()}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function SummaryCard({ label, value, sub, accent, bg }) {
  return (
    <div style={{ backgroundColor: '#fff', borderRadius: '12px', padding: '16px', border: '1px solid #e2e8f0', boxShadow: '0 1px 4px rgba(15,23,42,0.04)' }}>
      <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
        {label}
      </div>
      <div style={{ fontSize: '1.6rem', fontWeight: 900, color: accent, margin: '6px 0 4px', backgroundColor: bg, display: 'inline-block', padding: '2px 10px', borderRadius: '8px' }}>
        {value}
      </div>
      <div style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 600 }}>{sub}</div>
    </div>
  );
}

function FieldInput({ label, hint, value, min = 0, max, onChange }) {
  return (
    <div style={{ backgroundColor: '#f8fafc', padding: '10px 12px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
      <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: '#0f172a', marginBottom: '4px' }}>
        {label}
      </label>
      <input
        type="number"
        min={min}
        {...(max !== undefined ? { max } : {})}
        value={value}
        onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
        style={{
          width: '100%',
          padding: '8px 10px',
          borderRadius: '6px',
          border: '1px solid #cbd5e1',
          fontSize: '0.92rem',
          fontWeight: 700,
          backgroundColor: '#fff',
          boxSizing: 'border-box',
        }}
      />
      {hint && <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '4px' }}>{hint}</div>}
    </div>
  );
}

const thStyle = { padding: '10px 12px', fontWeight: 800, fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.3px' };
const tdStyle = { padding: '12px', verticalAlign: 'middle' };
