import React, { useState, useEffect } from 'react';
import { adminFetch } from '../../utils/api.js';
import { useToast, useConfirm } from '../../ui/DialogProvider.jsx';

export default function StorageHealthTab() {
  const toast = useToast();
  const confirmDialog = useConfirm();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [cleaning, setCleaning] = useState(false);

  const fetchHealth = async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/admin/storage-health');
      const d = await res.json().catch(() => null);
      if (res.ok && d) {
        setData(d);
      } else {
        toast(d?.error || 'Failed to load DB storage health', 'error');
      }
    } catch {
      toast('Network error loading storage health', 'error');
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchHealth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCleanupStale = async () => {
    const staleMsgs = data?.cleanupAvailable?.staleMessages90d || 0;
    const staleNotifs = data?.cleanupAvailable?.staleNotifications30d || 0;
    if (staleMsgs === 0 && staleNotifs === 0) {
      return toast('No stale messages or notifications to clean!', 'info');
    }
    const ok = await confirmDialog({
      title: 'Clean Stale Chats & Notifications?',
      message: `Remove ${staleMsgs} order chat messages (>90 days old) and ${staleNotifs} notifications (>30 days old)? Active bills, shops, and Khata ledgers are never touched.`,
      confirmText: 'Run Safe Cleanup',
      danger: true,
    });
    if (!ok) return;

    setCleaning(true);
    try {
      const res = await adminFetch('/admin/storage-cleanup', { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(d.error || 'Cleanup failed', 'error');
      } else {
        toast(`🧹 Cleaned ${d.deletedMessages} old chats & ${d.deletedNotifications} old notifications!`);
        fetchHealth();
      }
    } catch {
      toast('Network error during cleanup', 'error');
    }
    setCleaning(false);
  };

  if (loading && !data) {
    return <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>Inspecting MongoDB collections…</div>;
  }

  const db = data?.db || {};
  const limitMb = db.freeTierLimitMb || 512;
  const usedMb = Number(db.storageSizeMb || db.dataSizeMb || 0);
  const pct = Math.min(100, Math.round((usedMb / limitMb) * 100));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
      {/* TOP STORAGE GAUGE */}
      <div style={{ background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)', color: '#fff', padding: '18px 20px', borderRadius: '18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '14px' }}>
        <div style={{ flex: 1, minWidth: '250px' }}>
          <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 900 }}>💾 MongoDB Storage Health Monitor</h2>
          <div style={{ fontSize: '0.8rem', color: '#94a3b8', marginTop: '4px' }}>
            Data Size: <strong style={{ color: '#fff' }}>{db.dataSizeMb || 0} MB</strong> • Storage On Disk:{' '}
            <strong style={{ color: pct >= 80 ? '#fca5a5' : '#6ee7b7' }}>{usedMb} MB</strong> / {limitMb} MB Free Tier ({pct}%) • Indexes: {db.indexSizeMb || 0} MB
          </div>
          <div style={{ marginTop: '10px', height: '10px', borderRadius: '999px', background: 'rgba(255,255,255,0.14)', overflow: 'hidden', maxWidth: '480px' }}>
            <div style={{ width: `${pct}%`, height: '100%', background: pct >= 80 ? '#ef4444' : pct >= 55 ? '#f59e0b' : '#10b981', transition: 'width 0.3s' }} />
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={fetchHealth}
            style={{ padding: '9px 13px', borderRadius: '10px', border: '1px solid rgba(255,255,255,0.25)', background: 'rgba(255,255,255,0.1)', color: '#fff', fontWeight: 800, cursor: 'pointer', fontSize: '0.8rem' }}
          >
            🔄 Refresh
          </button>
          <button
            type="button"
            disabled={cleaning}
            onClick={handleCleanupStale}
            style={{ padding: '9px 14px', borderRadius: '10px', border: 'none', background: '#f59e0b', color: '#0f172a', fontWeight: 900, cursor: 'pointer', fontSize: '0.8rem' }}
          >
            {cleaning ? 'Cleaning…' : `🧹 Clean Stale Logs (${(data?.cleanupAvailable?.staleMessages90d || 0) + (data?.cleanupAvailable?.staleNotifications30d || 0)})`}
          </button>
        </div>
      </div>

      {/* COLLECTIONS & HEAVY SHOPS GRID */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '16px' }}>
        <div style={{ background: '#fff', borderRadius: '16px', padding: '16px', border: '1px solid #e2e8f0', overflowX: 'auto' }}>
          <h3 style={{ margin: '0 0 10px', fontSize: '0.98rem', fontWeight: 900, color: '#0f172a' }}>📦 Collections Breakdown</h3>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
            <thead>
              <tr style={{ background: '#f8fafc', textAlign: 'left', color: '#475569' }}>
                <th style={{ padding: '8px' }}>Collection</th>
                <th style={{ padding: '8px' }}>Documents</th>
                <th style={{ padding: '8px' }}>Data MB</th>
                <th style={{ padding: '8px' }}>Disk MB</th>
              </tr>
            </thead>
            <tbody>
              {(data?.collections || []).map(c => (
                <tr key={c.key} style={{ borderTop: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '8px', fontWeight: 800, color: '#0f172a' }}>{c.label}</td>
                  <td style={{ padding: '8px' }}>{c.count.toLocaleString('en-IN')}</td>
                  <td style={{ padding: '8px', fontWeight: 700 }}>{c.dataSizeMb} MB</td>
                  <td style={{ padding: '8px', color: '#64748b' }}>{c.storageSizeMb} MB</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div style={{ background: '#fff', borderRadius: '16px', padding: '16px', border: '1px solid #e2e8f0', overflowX: 'auto' }}>
          <h3 style={{ margin: '0 0 10px', fontSize: '0.98rem', fontWeight: 900, color: '#0f172a' }}>🏪 Top Shops by Order &amp; POS Volume</h3>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
            <thead>
              <tr style={{ background: '#f8fafc', textAlign: 'left', color: '#475569' }}>
                <th style={{ padding: '8px' }}>Shop</th>
                <th style={{ padding: '8px' }}>Total Bills</th>
                <th style={{ padding: '8px' }}>POS / Online</th>
                <th style={{ padding: '8px' }}>Oldest Bill</th>
              </tr>
            </thead>
            <tbody>
              {(data?.heavyShops || []).length === 0 ? (
                <tr><td colSpan={4} style={{ padding: '18px', textAlign: 'center', color: '#64748b' }}>No orders recorded yet.</td></tr>
              ) : (data.heavyShops || []).map(hs => (
                <tr key={hs.shopId} style={{ borderTop: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '8px', fontWeight: 800, color: '#0f172a' }}>
                    {hs.shopName}
                    {hs.pincode && <span style={{ fontSize: '0.7rem', color: '#64748b', marginLeft: '5px' }}>({hs.pincode})</span>}
                  </td>
                  <td style={{ padding: '8px', fontWeight: 900 }}>{hs.totalOrders.toLocaleString('en-IN')}</td>
                  <td style={{ padding: '8px' }}>{hs.posCount} / {hs.onlineCount}</td>
                  <td style={{ padding: '8px', color: '#64748b' }}>{hs.oldestAt ? new Date(hs.oldestAt).toLocaleDateString('en-IN') : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
