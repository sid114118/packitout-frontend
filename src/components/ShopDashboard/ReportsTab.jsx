import React, { useState, useEffect, useMemo } from 'react';
import { shopFetch } from '../../utils/api.js';
import { useToast, useConfirm } from '../../ui/DialogProvider.jsx';
import { exportCaReportsWorkbook, exportArchiveBundle } from '../../utils/gstCalculator.js';
import { hashPosPinLocal, getIstDateKeyClient } from '../../utils/posPin.js';

export default function ReportsTab({
  shopData,
  posMetaState = null,
  onOpenShopProfile = null,
}) {
  const toast = useToast();
  const confirmDialog = useConfirm();
  const todayKey = useMemo(() => getIstDateKeyClient(), []);
  const monthStartKey = `${todayKey.slice(0, 7)}-01`;

  const [fromDate, setFromDate] = useState(monthStartKey);
  const [toDate, setToDate] = useState(todayKey);
  const [sourceFilter, setSourceFilter] = useState('BOTH'); // 'BOTH' | 'POS' | 'ONLINE'
  const [subTab, setSubTab] = useState('sales'); // 'sales' | 'hsn' | 'items' | 'dead' | 'purchases' | 'archive'
  const [reportData, setReportData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [ownerPinUnlock, setOwnerPinUnlock] = useState('');
  const [unlockedForSession, setUnlockedForSession] = useState(false);

  // Phase 4C: Archive-to-PC & Prune state
  const [archiveMonthsAge, setArchiveMonthsAge] = useState(6);
  const [archivePreview, setArchivePreview] = useState(null);
  const [loadingArchivePreview, setLoadingArchivePreview] = useState(false);
  const [archiveDownloadedForMonths, setArchiveDownloadedForMonths] = useState(null);
  const [isExportingArchive, setIsExportingArchive] = useState(false);
  const [isPruningArchive, setIsPruningArchive] = useState(false);

  // Respect Cashier restrictions from Batch 3B
  const activeCashier = useMemo(() => {
    try {
      const raw = sessionStorage.getItem(`pos_active_cashier_${shopData?._id}`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }, [shopData?._id]);

  const ownerPinSet = Boolean(posMetaState?.ownerPinSet && posMetaState?.ownerPosPinHash);
  const ownerPosPinHash = posMetaState?.ownerPosPinHash || '';
  const needsOwnerUnlock = Boolean(
    activeCashier &&
    !activeCashier.canViewProfit &&
    !unlockedForSession
  );

  const fetchReport = async (f = fromDate, t = toDate, s = sourceFilter) => {
    if (!shopData?._id || needsOwnerUnlock) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ from: f, to: t, source: s }).toString();
      const res = await shopFetch(shopData, `/shops/${shopData._id}/reports/overview?${qs}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Could not load reports', 'error');
      } else {
        setReportData(data);
      }
    } catch {
      toast('Network error while loading reports', 'error');
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchReport(fromDate, toDate, sourceFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopData?._id, sourceFilter, needsOwnerUnlock]);

  const fetchArchivePreview = async (months = archiveMonthsAge) => {
    if (!shopData?._id || needsOwnerUnlock) return;
    setLoadingArchivePreview(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/archive/preview?olderThanMonths=${months}`);
      const d = await res.json().catch(() => null);
      if (res.ok && d) setArchivePreview(d);
    } catch { /* ignore */ }
    setLoadingArchivePreview(false);
  };

  useEffect(() => {
    if (subTab === 'archive') {
      fetchArchivePreview(archiveMonthsAge);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab, archiveMonthsAge, shopData?._id, needsOwnerUnlock]);

  const handleDownloadPcArchive = async () => {
    if (!shopData?._id || isExportingArchive) return;
    setIsExportingArchive(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/archive/export?olderThanMonths=${archiveMonthsAge}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Failed to prepare archive export', 'error');
      } else {
        exportArchiveBundle({
          shopName: shopData.name || 'Store',
          cutoffDateKey: data.cutoffDateKey,
          orders: data.orders || [],
          purchases: data.purchases || [],
          registers: data.registers || [],
        });
        setArchiveDownloadedForMonths(archiveMonthsAge);
        toast(`📥 Downloaded Excel + JSON archive (${(data.orders || []).length} bills)!`);
      }
    } catch {
      toast('Network error exporting archive', 'error');
    }
    setIsExportingArchive(false);
  };

  const handlePruneArchivedData = async () => {
    if (!shopData?._id || isPruningArchive) return;
    if (archiveDownloadedForMonths !== archiveMonthsAge) {
      return toast('Download your PC Archive backup (Step 1) first!', 'error');
    }
    const ok = await confirmDialog({
      title: 'Save Monthly Totals & Free Cloud DB?',
      message: `This will permanently save monthly summaries in your dashboard and remove ${archivePreview?.totalRecords || 0} old settled records (before ${archivePreview?.cutoffDateKey}) from MongoDB. Unpaid Khata & active orders are NEVER removed. Continue?`,
      confirmText: 'Free DB Space',
      danger: true,
    });
    if (!ok) return;

    setIsPruningArchive(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/archive/prune`, {
        method: 'POST',
        body: JSON.stringify({ olderThanMonths: archiveMonthsAge, confirmExported: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Failed to archive & prune', 'error');
      } else {
        toast(`🧹 Freed ${data.deletedOrders} bills, ${data.deletedPurchases} purchases, ${data.deletedRegisters} registers (Monthly summaries saved!)`);
        setArchiveDownloadedForMonths(null);
        fetchArchivePreview(archiveMonthsAge);
        fetchReport(fromDate, toDate, sourceFilter);
      }
    } catch {
      toast('Network error while freeing DB space', 'error');
    }
    setIsPruningArchive(false);
  };

  const applyDatePreset = (preset) => {
    const now = new Date();
    const tKey = getIstDateKeyClient(now);
    let fKey = tKey;
    let endKey = tKey;
    if (preset === 'today') {
      fKey = tKey;
    } else if (preset === '7d') {
      fKey = getIstDateKeyClient(new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000));
    } else if (preset === 'month') {
      fKey = `${tKey.slice(0, 7)}-01`;
    } else if (preset === 'last_month') {
      const ms = now.getTime() + 5.5 * 60 * 60 * 1000;
      const d = new Date(ms);
      const y = d.getUTCFullYear();
      const m = d.getUTCMonth(); // 0..11
      const prevY = m === 0 ? y - 1 : y;
      const prevM = m === 0 ? 11 : m - 1;
      const lastDay = new Date(Date.UTC(prevY, prevM + 1, 0)).getUTCDate();
      fKey = `${prevY}-${String(prevM + 1).padStart(2, '0')}-01`;
      endKey = `${prevY}-${String(prevM + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    }
    setFromDate(fKey);
    setToDate(endKey);
    fetchReport(fKey, endKey, sourceFilter);
  };

  const handleDownloadExcel = () => {
    if (!reportData) return toast('Load report data first', 'error');
    try {
      const fname = exportCaReportsWorkbook({
        shopName: shopData?.name || 'Store',
        gstin: shopData?.gst || '',
        range: reportData.range || { from: fromDate, to: toDate, source: sourceFilter },
        summary: reportData.summary || {},
        salesRows: reportData.salesRows || [],
        hsnSummary: reportData.hsnSummary || [],
        taxRateSummary: reportData.taxRateSummary || [],
        topItems: reportData.topItems || [],
        deadStock: reportData.deadStock || [],
        purchaseRows: reportData.purchaseRows || [],
        expenseRows: reportData.expenseRows || [],
      });
      toast(`📥 Downloaded ${fname}`);
    } catch {
      toast('Could not export Excel file', 'error');
    }
  };

  const handlePrintReport = () => {
    if (!reportData) return;
    const s = reportData.summary || {};
    const w = window.open('', '_blank', 'width=780,height=900');
    if (!w) return toast('Allow popups to print summary report', 'error');
    const slabRows = (reportData.taxRateSummary || [])
      .map(sl => `<tr><td>${sl.rate}%</td><td>₹${sl.totalValue}</td><td>₹${sl.taxableValue}</td><td>₹${sl.cgstAmount}</td><td>₹${sl.sgstAmount}</td><td>₹${sl.totalTax}</td></tr>`)
      .join('');
    w.document.write(`<!doctype html><html><head><title>Store Report ${fromDate} to ${toDate}</title><style>
      body{font-family:system-ui,sans-serif;padding:24px;color:#0f172a}
      h2,h3{margin:4px 0}
      table{width:100%;border-collapse:collapse;margin:12px 0;font-size:13px}
      th,td{border:1px solid #cbd5e1;padding:7px 9px;text-align:left}
      th{background:#f1f5f9}
      .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:12px 0}
      .card{border:1px solid #cbd5e1;border-radius:8px;padding:10px}
      @media print{.noprint{display:none}}
    </style></head><body>
      <h2>${shopData?.name || 'Store'} — Business &amp; GST Summary</h2>
      <div>Period: <strong>${fromDate}</strong> to <strong>${toDate}</strong> (${sourceFilter}) ${shopData?.gst ? `• GSTIN: ${shopData.gst}` : ''}</div>
      <div class="grid">
        <div class="card"><div>Total Net Sales</div><strong>₹${s.totalSales || 0}</strong> (${s.billCount || 0} bills)</div>
        <div class="card"><div>Est. Gross Profit</div><strong>₹${s.estimatedProfit || 0}</strong></div>
        <div class="card"><div>Net Operating Profit</div><strong>₹${s.netOperatingProfit || 0}</strong></div>
        <div class="card"><div>Counter POS vs Online</div><strong>₹${s.posSales || 0} / ₹${s.onlineSales || 0}</strong></div>
        <div class="card"><div>Taxable + GST Total</div><strong>₹${s.taxableTotal || 0} + ₹${s.gstTotal || 0}</strong></div>
        <div class="card"><div>Purchases / Expenses</div><strong>₹${s.totalPurchases || 0} / ₹${s.totalExpenses || 0}</strong></div>
      </div>
      ${slabRows ? `<h3>GST Tax Slabs</h3><table><tr><th>Rate</th><th>Gross</th><th>Taxable</th><th>CGST</th><th>SGST</th><th>Total GST</th></tr>${slabRows}</table>` : ''}
      <div class="noprint" style="margin-top:16px"><button onclick="window.print()" style="padding:9px 16px;font-weight:bold;cursor:pointer">🖨️ Print / Save PDF</button></div>
    </body></html>`);
    w.document.close();
  };

  if (needsOwnerUnlock) {
    return (
      <div style={{ maxWidth: '420px', margin: '30px auto', background: '#fff', padding: '24px', borderRadius: '16px', border: '1.5px solid #cbd5e1', textAlign: 'center', fontFamily: 'system-ui, sans-serif' }}>
        <div style={{ fontSize: '2.2rem', marginBottom: '8px' }}>🔐</div>
        <h3 style={{ margin: '0 0 6px', fontWeight: 900, color: '#0f172a' }}>Owner / Manager Reports Locked</h3>
        <p style={{ margin: '0 0 14px', fontSize: '0.84rem', color: '#475569' }}>
          Signed in as <strong>{activeCashier?.name}</strong> (Profit &amp; CA Reports restricted). Enter Owner PIN to view.
        </p>
        {ownerPinSet ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (hashPosPinLocal(shopData?._id, ownerPinUnlock) === ownerPosPinHash) {
                setUnlockedForSession(true);
                setOwnerPinUnlock('');
              } else {
                toast('Invalid Owner Master PIN', 'error');
              }
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}
          >
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              placeholder="Enter Owner PIN"
              value={ownerPinUnlock}
              onChange={(e) => setOwnerPinUnlock(e.target.value.replace(/\D/g, '').slice(0, 6))}
              style={{ padding: '10px 12px', borderRadius: '10px', border: '2px solid #6d28d9', fontSize: '1.05rem', textAlign: 'center', letterSpacing: '4px', fontWeight: 900 }}
            />
            <button type="submit" style={{ padding: '10px', borderRadius: '10px', border: 'none', background: '#6d28d9', color: '#fff', fontWeight: 900, cursor: 'pointer' }}>
              Unlock Reports
            </button>
          </form>
        ) : (
          <button type="button" onClick={() => setUnlockedForSession(true)} style={{ padding: '10px 16px', borderRadius: '10px', border: 'none', background: '#0f172a', color: '#fff', fontWeight: 800, cursor: 'pointer' }}>
            Open Reports (No Owner PIN Set)
          </button>
        )}
      </div>
    );
  }

  const s = reportData?.summary || {};
  const gstMode = reportData?.shopGst?.mode || shopData?.gstBillingMode || 'NONE';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
      {/* HEADER + FILTERS + EXPORTS */}
      <div style={{ background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)', color: '#fff', padding: '16px 18px', borderRadius: '18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 900 }}>📊 Business Reports, GST &amp; CA Export</h2>
            <div style={{ fontSize: '0.76rem', color: '#94a3b8', marginTop: '3px', display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <span>GST Mode: <strong style={{ color: gstMode === 'REGULAR' ? '#6ee7b7' : '#fbbf24' }}>{gstMode}</strong></span>
              {shopData?.gst && <span>• GSTIN: <strong>{shopData.gst}</strong></span>}
              {onOpenShopProfile && (
                <button
                  type="button"
                  onClick={onOpenShopProfile}
                  style={{ background: 'rgba(255,255,255,0.12)', color: '#e2e8f0', border: '1px solid rgba(255,255,255,0.2)', borderRadius: '6px', padding: '2px 8px', fontSize: '0.7rem', fontWeight: 800, cursor: 'pointer' }}
                >
                  ⚙️ Change GST Mode
                </button>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={handleDownloadExcel}
              disabled={!reportData}
              style={{ padding: '9px 14px', borderRadius: '10px', border: 'none', background: '#10b981', color: '#052e16', fontWeight: 900, fontSize: '0.8rem', cursor: 'pointer' }}
            >
              📥 Download CA Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={handlePrintReport}
              disabled={!reportData}
              style={{ padding: '9px 13px', borderRadius: '10px', border: '1px solid rgba(255,255,255,0.25)', background: 'rgba(255,255,255,0.1)', color: '#fff', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' }}
            >
              🖨️ Print Summary
            </button>
          </div>
        </div>

        {/* Date Presets, Date Inputs, Channel Filter */}
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
            {[
              { id: 'today', label: 'Today' },
              { id: '7d', label: 'Last 7d' },
              { id: 'month', label: 'This Month' },
              { id: 'last_month', label: 'Last Month' },
            ].map(p => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyDatePreset(p.id)}
                style={{ padding: '5px 10px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(255,255,255,0.08)', color: '#e2e8f0', fontSize: '0.74rem', fontWeight: 800, cursor: 'pointer' }}
              >
                {p.label}
              </button>
            ))}
            <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)} style={{ padding: '5px 8px', borderRadius: '7px', border: 'none', fontSize: '0.76rem', fontWeight: 700 }} />
            <span style={{ fontSize: '0.74rem', color: '#94a3b8' }}>to</span>
            <input type="date" value={toDate} onChange={e => setToDate(e.target.value)} style={{ padding: '5px 8px', borderRadius: '7px', border: 'none', fontSize: '0.76rem', fontWeight: 700 }} />
            <button
              type="button"
              onClick={() => fetchReport(fromDate, toDate, sourceFilter)}
              style={{ padding: '6px 11px', borderRadius: '8px', border: 'none', background: '#38bdf8', color: '#0f172a', fontWeight: 900, fontSize: '0.76rem', cursor: 'pointer' }}
            >
              {loading ? 'Loading…' : 'Apply'}
            </button>
          </div>

          <div style={{ display: 'flex', gap: '5px' }}>
            {[
              { id: 'BOTH', label: '🔄 POS + Online' },
              { id: 'POS', label: '⚡ POS Only' },
              { id: 'ONLINE', label: '🛒 Online Only' },
            ].map(ch => (
              <button
                key={ch.id}
                type="button"
                onClick={() => setSourceFilter(ch.id)}
                style={{
                  padding: '6px 10px',
                  borderRadius: '8px',
                  border: sourceFilter === ch.id ? '1.5px solid #34d399' : '1px solid rgba(255,255,255,0.2)',
                  background: sourceFilter === ch.id ? '#059669' : 'rgba(255,255,255,0.08)',
                  color: '#fff',
                  fontSize: '0.74rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                {ch.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* KPI SUMMARY CARDS */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
        <div style={{ background: '#fff', padding: '14px', borderRadius: '14px', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>Total Net Sales</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 900, color: '#0f172a', marginTop: '3px' }}>₹{s.totalSales || 0}</div>
          <div style={{ fontSize: '0.72rem', color: '#475569' }}>POS ₹{s.posSales || 0} ({s.posCount || 0}) • Online ₹{s.onlineSales || 0} ({s.onlineCount || 0})</div>
        </div>
        <div style={{ background: '#fff', padding: '14px', borderRadius: '14px', border: '1px solid #bbf7d0' }}>
          <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#15803d', textTransform: 'uppercase' }}>Est. Gross Profit</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 900, color: '#16a34a', marginTop: '3px' }}>₹{s.estimatedProfit || 0}</div>
          <div style={{ fontSize: '0.72rem', color: '#475569' }}>Net After Expenses: <strong>₹{s.netOperatingProfit || 0}</strong></div>
        </div>
        <div style={{ background: '#fff', padding: '14px', borderRadius: '14px', border: '1px solid #c7d2fe' }}>
          <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#4338ca', textTransform: 'uppercase' }}>GST Summary ({gstMode})</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 900, color: '#3730a3', marginTop: '3px' }}>₹{s.gstTotal || 0}</div>
          <div style={{ fontSize: '0.72rem', color: '#475569' }}>Taxable ₹{s.taxableTotal || 0} • CGST ₹{s.cgstTotal || 0} + SGST ₹{s.sgstTotal || 0}</div>
        </div>
        <div style={{ background: '#fff', padding: '14px', borderRadius: '14px', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: '0.7rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>Stock-In &amp; Expenses</div>
          <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#0f766e', marginTop: '3px' }}>Buy ₹{s.totalPurchases || 0}</div>
          <div style={{ fontSize: '0.72rem', color: '#dc2626', fontWeight: 700 }}>Petty Expenses: ₹{s.totalExpenses || 0}</div>
        </div>
      </div>

      {/* REPORT SUB-TABS */}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        {[
          { id: 'sales', label: `🧾 Sales Register (${reportData?.salesRows?.length || 0})` },
          { id: 'hsn', label: `📋 GSTR-1 HSN (${reportData?.hsnSummary?.length || 0})` },
          { id: 'items', label: `🏆 Top Items & Profit (${reportData?.topItems?.length || 0})` },
          { id: 'dead', label: `🕸️ Dead Stock 45d (${reportData?.deadStock?.length || 0})` },
          { id: 'purchases', label: `🚚 Purchases & Expenses` },
          { id: 'archive', label: `💾 Archive & Free Space` },
        ].map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            style={{
              padding: '8px 13px',
              borderRadius: '10px',
              border: subTab === t.id ? '2px solid #0f172a' : '1px solid #cbd5e1',
              background: subTab === t.id ? '#0f172a' : '#fff',
              color: subTab === t.id ? '#fff' : '#334155',
              fontWeight: 800,
              fontSize: '0.78rem',
              cursor: 'pointer',
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* SUB-TAB PANELS */}
      <div style={{ background: '#fff', borderRadius: '16px', padding: '14px', border: '1px solid #e2e8f0', overflowX: 'auto' }}>
        {loading && !reportData ? (
          <div style={{ padding: '30px', textAlign: 'center', color: '#64748b' }}>Loading report data…</div>
        ) : subTab === 'sales' ? (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', minWidth: '680px' }}>
            <thead>
              <tr style={{ background: '#f8fafc', textAlign: 'left', color: '#475569' }}>
                <th style={thStyle}>Date</th>
                <th style={thStyle}>Invoice</th>
                <th style={thStyle}>Channel</th>
                <th style={thStyle}>Customer</th>
                <th style={thStyle}>Pay</th>
                <th style={thStyle}>Taxable</th>
                <th style={thStyle}>GST (C+S)</th>
                <th style={thStyle}>Net Total</th>
                <th style={thStyle}>Profit</th>
              </tr>
            </thead>
            <tbody>
              {(reportData?.salesRows || []).length === 0 ? (
                <tr><td colSpan={9} style={{ padding: '20px', textAlign: 'center', color: '#64748b' }}>No bills found in this date range.</td></tr>
              ) : (reportData.salesRows || []).map(r => (
                <tr key={r._id} style={{ borderTop: '1px solid #f1f5f9' }}>
                  <td style={tdStyle}>{r.date}</td>
                  <td style={{ ...tdStyle, fontWeight: 800 }}>{r.invoiceNumber}</td>
                  <td style={tdStyle}>{r.orderSource}</td>
                  <td style={tdStyle}>{r.customerName}</td>
                  <td style={tdStyle}>{r.paymentMethod}</td>
                  <td style={tdStyle}>₹{r.taxableAmount}</td>
                  <td style={tdStyle}>₹{r.totalGstAmount}</td>
                  <td style={{ ...tdStyle, fontWeight: 900 }}>₹{r.netTotal}</td>
                  <td style={{ ...tdStyle, fontWeight: 800, color: r.profit > 0 ? '#16a34a' : '#64748b' }}>₹{r.profit || 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : subTab === 'hsn' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div>
              <h4 style={{ margin: '0 0 8px', fontSize: '0.9rem', fontWeight: 900 }}>GST Rate Slabs</h4>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', minWidth: '500px' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', textAlign: 'left' }}>
                    <th style={thStyle}>GST Rate</th>
                    <th style={thStyle}>Gross Value</th>
                    <th style={thStyle}>Taxable Value</th>
                    <th style={thStyle}>CGST</th>
                    <th style={thStyle}>SGST</th>
                    <th style={thStyle}>Total Tax</th>
                  </tr>
                </thead>
                <tbody>
                  {(reportData?.taxRateSummary || []).map((sl, i) => (
                    <tr key={i} style={{ borderTop: '1px solid #f1f5f9' }}>
                      <td style={{ ...tdStyle, fontWeight: 900 }}>{sl.rate}%</td>
                      <td style={tdStyle}>₹{sl.totalValue}</td>
                      <td style={tdStyle}>₹{sl.taxableValue}</td>
                      <td style={tdStyle}>₹{sl.cgstAmount}</td>
                      <td style={tdStyle}>₹{sl.sgstAmount}</td>
                      <td style={{ ...tdStyle, fontWeight: 900 }}>₹{sl.totalTax}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <h4 style={{ margin: '0 0 8px', fontSize: '0.9rem', fontWeight: 900 }}>GSTR-1 HSN-Wise Summary</h4>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', minWidth: '580px' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', textAlign: 'left' }}>
                    <th style={thStyle}>HSN</th>
                    <th style={thStyle}>Rate</th>
                    <th style={thStyle}>Total Qty</th>
                    <th style={thStyle}>Gross Value</th>
                    <th style={thStyle}>Taxable Value</th>
                    <th style={thStyle}>CGST</th>
                    <th style={thStyle}>SGST</th>
                  </tr>
                </thead>
                <tbody>
                  {(reportData?.hsnSummary || []).map((h, i) => (
                    <tr key={i} style={{ borderTop: '1px solid #f1f5f9' }}>
                      <td style={{ ...tdStyle, fontWeight: 900 }}>{h.hsnCode}</td>
                      <td style={tdStyle}>{h.gstRate}%</td>
                      <td style={tdStyle}>{h.totalQty}</td>
                      <td style={tdStyle}>₹{h.totalValue}</td>
                      <td style={tdStyle}>₹{h.taxableValue}</td>
                      <td style={tdStyle}>₹{h.cgstAmount}</td>
                      <td style={tdStyle}>₹{h.sgstAmount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : subTab === 'items' ? (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', minWidth: '520px' }}>
            <thead>
              <tr style={{ background: '#f8fafc', textAlign: 'left' }}>
                <th style={thStyle}>#</th>
                <th style={thStyle}>Item</th>
                <th style={thStyle}>Category</th>
                <th style={thStyle}>Qty Sold</th>
                <th style={thStyle}>Revenue</th>
                <th style={thStyle}>Est. Profit</th>
              </tr>
            </thead>
            <tbody>
              {(reportData?.topItems || []).map((it, i) => (
                <tr key={it.productId || i} style={{ borderTop: '1px solid #f1f5f9' }}>
                  <td style={tdStyle}>{i + 1}</td>
                  <td style={{ ...tdStyle, fontWeight: 800 }}>{it.name} {it.qnty ? `(${it.qnty})` : ''}</td>
                  <td style={tdStyle}>{it.category || '—'}</td>
                  <td style={{ ...tdStyle, fontWeight: 800 }}>{it.qtySold}</td>
                  <td style={{ ...tdStyle, fontWeight: 900 }}>₹{it.revenue}</td>
                  <td style={{ ...tdStyle, fontWeight: 800, color: it.profit > 0 ? '#16a34a' : '#64748b' }}>₹{it.profit || 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : subTab === 'dead' ? (
          <div>
            <div style={{ fontSize: '0.76rem', color: '#64748b', marginBottom: '8px', fontWeight: 700 }}>
              Showing stocked items with <strong>0 sales since {reportData?.range?.deadStockSince || 'last 45 days'}</strong>.
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', minWidth: '540px' }}>
              <thead>
                <tr style={{ background: '#fef2f2', textAlign: 'left', color: '#991b1b' }}>
                  <th style={thStyle}>Unsold Item (45+ Days)</th>
                  <th style={thStyle}>Category</th>
                  <th style={thStyle}>Stock Qty</th>
                  <th style={thStyle}>Cost ₹</th>
                  <th style={thStyle}>Sell ₹</th>
                  <th style={thStyle}>Locked Cash Value</th>
                </tr>
              </thead>
              <tbody>
                {(reportData?.deadStock || []).length === 0 ? (
                  <tr><td colSpan={6} style={{ padding: '20px', textAlign: 'center', color: '#16a34a', fontWeight: 800 }}>🎉 Every stocked item had sales in the last 45+ days!</td></tr>
                ) : (reportData.deadStock || []).map((d, i) => (
                  <tr key={d.productId || i} style={{ borderTop: '1px solid #f1f5f9' }}>
                    <td style={{ ...tdStyle, fontWeight: 800 }}>{d.name} {d.qnty ? `(${d.qnty})` : ''}</td>
                    <td style={tdStyle}>{d.category || '—'}</td>
                    <td style={tdStyle}>{d.isManualQty ? 'Manual (1 est.)' : d.stockCount}</td>
                    <td style={tdStyle}>{d.purchasePrice ? `₹${d.purchasePrice}` : '—'}</td>
                    <td style={tdStyle}>₹{d.sellingPrice}</td>
                    <td style={{ ...tdStyle, fontWeight: 900, color: '#dc2626' }}>
                      ₹{d.lockedValue} {d.isSellEstimate && <span style={{ fontSize: '0.68rem', color: '#64748b', fontWeight: 700 }}>(Sell Est.)</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : subTab === 'archive' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ background: '#f8fafc', border: '1.5px solid #cbd5e1', borderRadius: '14px', padding: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
                <div>
                  <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 900, color: '#0f172a' }}>💾 Export Old Records to PC &amp; Free Cloud Database</h4>
                  <div style={{ fontSize: '0.76rem', color: '#475569', marginTop: '3px' }}>
                    Downloads a permanent <strong>Excel + JSON</strong> backup onto your PC/Drive, saves monthly revenue/profit/GST summaries in cloud, and safely removes old settled bills. Unpaid Khata &amp; live orders are <strong>never touched</strong>.
                  </div>
                </div>
                <select
                  value={archiveMonthsAge}
                  onChange={(e) => {
                    setArchiveMonthsAge(Number(e.target.value));
                    setArchiveDownloadedForMonths(null);
                  }}
                  style={{ padding: '8px 10px', borderRadius: '9px', border: '1.5px solid #0f172a', fontWeight: 800, fontSize: '0.82rem', background: '#fff' }}
                >
                  <option value={3}>Older than 3 Months</option>
                  <option value={6}>Older than 6 Months</option>
                  <option value={12}>Older than 12 Months</option>
                  <option value={24}>Older than 24 Months</option>
                </select>
              </div>

              {loadingArchivePreview ? (
                <div style={{ fontSize: '0.82rem', color: '#64748b', padding: '10px 0' }}>Checking eligible records…</div>
              ) : archivePreview && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px', marginBottom: '12px' }}>
                  <div style={{ background: '#fff', padding: '10px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                    <div style={{ fontSize: '0.68rem', color: '#64748b', fontWeight: 800 }}>SETTLED BILLS (&lt; {archivePreview.cutoffDateKey})</div>
                    <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#0f172a' }}>{archivePreview.ordersCount}</div>
                  </div>
                  <div style={{ background: '#fff', padding: '10px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                    <div style={{ fontSize: '0.68rem', color: '#64748b', fontWeight: 800 }}>PAID PURCHASE BILLS</div>
                    <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#0f172a' }}>{archivePreview.purchasesCount}</div>
                  </div>
                  <div style={{ background: '#fff', padding: '10px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                    <div style={{ fontSize: '0.68rem', color: '#64748b', fontWeight: 800 }}>CLOSED DAY REGISTERS</div>
                    <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#0f172a' }}>{archivePreview.registersCount}</div>
                  </div>
                  <div style={{ background: '#ecfdf5', padding: '10px', borderRadius: '10px', border: '1px solid #a7f3d0' }}>
                    <div style={{ fontSize: '0.68rem', color: '#065f46', fontWeight: 800 }}>EST. CLOUD SPACE SAVED</div>
                    <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#047857' }}>~{archivePreview.estimatedSavedKb} KB</div>
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  disabled={isExportingArchive || !archivePreview || archivePreview.totalRecords === 0}
                  onClick={handleDownloadPcArchive}
                  style={{
                    padding: '10px 16px',
                    borderRadius: '10px',
                    border: 'none',
                    background: !archivePreview || archivePreview.totalRecords === 0 ? '#94a3b8' : '#0284c7',
                    color: '#fff',
                    fontWeight: 900,
                    fontSize: '0.84rem',
                    cursor: !archivePreview || archivePreview.totalRecords === 0 ? 'not-allowed' : 'pointer',
                  }}
                >
                  {isExportingArchive ? 'Exporting…' : '📥 1. Download Backup to PC (Excel + JSON)'}
                </button>
                <button
                  type="button"
                  disabled={isPruningArchive || archiveDownloadedForMonths !== archiveMonthsAge || !archivePreview || archivePreview.totalRecords === 0}
                  onClick={handlePruneArchivedData}
                  style={{
                    padding: '10px 16px',
                    borderRadius: '10px',
                    border: 'none',
                    background: archiveDownloadedForMonths === archiveMonthsAge ? '#dc2626' : '#cbd5e1',
                    color: archiveDownloadedForMonths === archiveMonthsAge ? '#fff' : '#475569',
                    fontWeight: 900,
                    fontSize: '0.84rem',
                    cursor: archiveDownloadedForMonths === archiveMonthsAge ? 'pointer' : 'not-allowed',
                  }}
                >
                  {isPruningArchive ? 'Archiving…' : '🧹 2. Save Monthly Rollup & Free Cloud DB'}
                </button>
              </div>
            </div>

            {Array.isArray(archivePreview?.archivedMonths) && archivePreview.archivedMonths.length > 0 && (
              <div>
                <h4 style={{ margin: '0 0 8px', fontSize: '0.9rem', fontWeight: 900 }}>📅 Preserved Monthly Summaries (Archived Months)</h4>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem', minWidth: '520px' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', textAlign: 'left' }}>
                      <th style={thStyle}>Month</th>
                      <th style={thStyle}>Bills</th>
                      <th style={thStyle}>Total Sales</th>
                      <th style={thStyle}>POS / Online</th>
                      <th style={thStyle}>GST</th>
                      <th style={thStyle}>Est. Profit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {archivePreview.archivedMonths.map(am => (
                      <tr key={am.monthKey} style={{ borderTop: '1px solid #f1f5f9' }}>
                        <td style={{ ...tdStyle, fontWeight: 900 }}>{am.monthKey}</td>
                        <td style={tdStyle}>{am.billCount}</td>
                        <td style={{ ...tdStyle, fontWeight: 900 }}>₹{am.totalSales}</td>
                        <td style={tdStyle}>₹{am.posSales} / ₹{am.onlineSales}</td>
                        <td style={tdStyle}>₹{am.gstTotal}</td>
                        <td style={{ ...tdStyle, fontWeight: 800, color: '#16a34a' }}>₹{am.estimatedProfit}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '14px' }}>
            <div>
              <h4 style={{ margin: '0 0 8px', fontSize: '0.9rem', fontWeight: 900 }}>🚚 Purchase Stock-In Bills ({reportData?.purchaseRows?.length || 0})</h4>
              {(reportData?.purchaseRows || []).map(p => (
                <div key={p._id} style={{ padding: '8px 10px', borderRadius: '8px', background: '#f8fafc', border: '1px solid #e2e8f0', marginBottom: '6px', display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem' }}>
                  <span><strong>{p.invoiceNumber}</strong> • {p.supplierName} ({p.date})</span>
                  <strong>₹{p.totalAmount}</strong>
                </div>
              ))}
            </div>
            <div>
              <h4 style={{ margin: '0 0 8px', fontSize: '0.9rem', fontWeight: 900 }}>💸 Petty Expenses ({reportData?.expenseRows?.length || 0})</h4>
              {(reportData?.expenseRows || []).map((ex, i) => (
                <div key={i} style={{ padding: '8px 10px', borderRadius: '8px', background: '#f8fafc', border: '1px solid #e2e8f0', marginBottom: '6px', display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem' }}>
                  <span><strong>{ex.title}</strong> ({ex.category} • {ex.date})</span>
                  <strong style={{ color: '#dc2626' }}>−₹{ex.amount}</strong>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const thStyle = { padding: '8px 10px', fontWeight: 800, fontSize: '0.74rem' };
const tdStyle = { padding: '8px 10px' };
