import React, { useState, useEffect, useMemo, useRef } from 'react';
import { shopFetch } from '../../utils/api.js';
import { cdnImage, handleImageError } from '../../utils/cloudinaryUrl.js';
import { useToast } from '../../ui/DialogProvider.jsx';
import CameraBarcodeModal from './CameraBarcodeModal.jsx';
import {
  isPosDbSupported,
  generateClientId,
  getLocalInventory,
  findLocalByBarcode,
  applyPurchaseStockInLocal,
} from '../../utils/posDb.js';
import { flushPosOutbox } from '../../utils/posSync.js';
import { openWhatsAppChat, toWhatsAppPhone } from '../../utils/whatsappShare.js';

export default function PurchaseStockTab({
  shopData,
  masterCatalog = [],
  posSyncState = null,
  initialSuppliers = [],
  onInventoryUpdatedFromPurchase = null,
  onSuppliersUpdated = null,
}) {
  const toast = useToast();
  const isOnline = posSyncState ? posSyncState.online : (typeof navigator !== 'undefined' ? navigator.onLine !== false : true);

  const [subTab, setSubTab] = useState('stock_in'); // 'stock_in' | 'suppliers' | 'history' | 'alerts'
  const [suppliers, setSuppliers] = useState(Array.isArray(initialSuppliers) ? initialSuppliers : []);
  const [recentPayments, setRecentPayments] = useState([]);
  const [purchaseInvoices, setPurchaseInvoices] = useState([]);
  const [loadingData, setLoadingData] = useState(false);

  // Stock-In Form State
  const [selectedSupplierId, setSelectedSupplierId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [discountAmount, setDiscountAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState('CASH'); // 'CASH' | 'UPI' | 'CREDIT'
  const [paidAmount, setPaidAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [purchaseItems, setPurchaseItems] = useState([]);
  const [isSavingPurchase, setIsSavingPurchase] = useState(false);

  // Search & Barcode Scanner for Stock-In
  const [searchQuery, setSearchQuery] = useState('');
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [localInvFallback, setLocalInvFallback] = useState([]);
  const searchInputRef = useRef(null);

  // Supplier Add & Pay Modals
  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [supplierForm, setSupplierForm] = useState({ name: '', phone: '', gstin: '', address: '', openingBalance: '' });
  const [isSavingSupplier, setIsSavingSupplier] = useState(false);
  const [paySupplierTarget, setPaySupplierTarget] = useState(null);
  const [paySupplierForm, setPaySupplierForm] = useState({ amount: '', paymentMode: 'CASH', note: '' });
  const [isPayingSupplier, setIsPayingSupplier] = useState(false);

  // Hydrate offline fallback inventory
  useEffect(() => {
    if (!shopData?._id || !isPosDbSupported()) return;
    getLocalInventory(shopData._id).then(rows => {
      if (Array.isArray(rows) && rows.length > 0) setLocalInvFallback(rows);
    });
  }, [shopData?._id]);

  useEffect(() => {
    if (Array.isArray(initialSuppliers) && initialSuppliers.length > 0 && suppliers.length === 0) {
      setSuppliers(initialSuppliers);
    }
  }, [initialSuppliers]);

  const fetchSuppliersAndPurchases = async () => {
    if (!shopData?._id || !isOnline) return;
    setLoadingData(true);
    try {
      const [supRes, purRes] = await Promise.all([
        shopFetch(shopData, `/shops/${shopData._id}/suppliers`),
        shopFetch(shopData, `/shops/${shopData._id}/purchases`),
      ]);
      if (supRes.ok) {
        const sData = await supRes.json().catch(() => null);
        if (Array.isArray(sData?.suppliers)) {
          setSuppliers(sData.suppliers);
          onSuppliersUpdated?.(sData.suppliers);
        }
        if (Array.isArray(sData?.recentPayments)) setRecentPayments(sData.recentPayments);
      }
      if (purRes.ok) {
        const pData = await purRes.json().catch(() => null);
        if (Array.isArray(pData?.invoices)) setPurchaseInvoices(pData.invoices);
      }
    } catch { /* keep cached */ }
    setLoadingData(false);
  };

  useEffect(() => {
    fetchSuppliersAndPurchases();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopData?._id, isOnline]);

  // Combined inventory pool
  const validInventory = useMemo(() => {
    const live = (shopData?.inventory || []).filter(i => i && i.product && typeof i.product === 'object' && i.product._id);
    return live.length > 0 ? live : localInvFallback;
  }, [shopData?.inventory, localInvFallback]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return validInventory.slice(0, 12).map(inv => ({ source: 'shop', inv }));
    const tokens = q.split(/\s+/).filter(Boolean);
    const seen = new Set();
    const results = [];

    for (const inv of validInventory) {
      const p = inv.product;
      const pid = String(p._id || '');
      const hay = `${p.name || ''} ${p.brand || ''} ${p.category || ''} ${p.barcode || ''}`.toLowerCase();
      if (tokens.every(t => hay.includes(t))) {
        seen.add(pid);
        results.push({ source: 'shop', inv });
        if (results.length >= 20) return results;
      }
    }

    for (const mp of masterCatalog || []) {
      const pid = String(mp._id || '');
      if (!pid || seen.has(pid)) continue;
      const hay = `${mp.name || ''} ${mp.brand || ''} ${mp.category || ''} ${mp.barcode || ''}`.toLowerCase();
      if (tokens.every(t => hay.includes(t))) {
        results.push({
          source: 'catalog',
          inv: {
            product: mp,
            sellingPrice: Number(mp.mrp || 0),
            purchasePrice: 0,
            stockCount: 0,
            inStock: false,
          },
        });
        if (results.length >= 24) break;
      }
    }
    return results;
  }, [validInventory, masterCatalog, searchQuery]);

  const addItemToPurchase = (inv, extraQty = 1) => {
    if (!inv?.product?._id) return;
    const p = inv.product;
    const pid = String(p._id);
    setPurchaseItems(prev => {
      const existing = prev.find(x => x.productId === pid);
      if (existing) {
        return prev.map(x => (x.productId === pid ? { ...x, qty: Math.round(((Number(x.qty) || 0) + extraQty) * 1000) / 1000 } : x));
      }
      const existingCost = Number(inv.purchasePrice) || 0;
      const existingSell = Number(inv.sellingPrice ?? p.mrp ?? 0);
      return [
        {
          productId: pid,
          isLocalBarcodeItem: Boolean(inv.isLocalBarcodeItem || p.isLocalBarcodeItem),
          name: p.name || 'Item',
          brand: p.brand || '',
          qnty: p.qnty || '1 unit',
          image: p.image || '',
          emoji: p.emoji || '🛒',
          barcode: p.barcode || '',
          mrp: Number(p.mrp || existingSell || 0),
          qty: extraQty,
          purchasePrice: existingCost > 0 ? String(existingCost) : '',
          sellingPrice: existingSell > 0 ? String(existingSell) : '',
          expiryDate: '',
          currentStock: Number(inv.stockCount) || 0,
        },
        ...prev,
      ];
    });
  };

  const handleBarcodeLookupForPurchase = async (rawCode) => {
    const clean = String(rawCode || '').trim();
    if (!clean) return;

    const inShop = validInventory.find(i => String(i.product?.barcode || '').trim().toLowerCase() === clean.toLowerCase());
    if (inShop) {
      addItemToPurchase(inShop, 1);
      toast(`📦 Added "${inShop.product.name}" to Stock-In`);
      return;
    }

    const inMaster = (masterCatalog || []).find(p => String(p?.barcode || '').trim().toLowerCase() === clean.toLowerCase());
    if (inMaster) {
      addItemToPurchase({ product: inMaster, sellingPrice: inMaster.mrp, purchasePrice: 0, stockCount: 0 }, 1);
      toast(`📦 Added "${inMaster.name}" from Master Catalog`);
      return;
    }

    if (shopData?._id && isPosDbSupported()) {
      const localMatch = await findLocalByBarcode(shopData._id, clean);
      if (localMatch?.product) {
        addItemToPurchase(localMatch, 1);
        toast(`📦 Added "${localMatch.product.name}"`);
        return;
      }
    }

    if (isOnline && shopData?._id) {
      try {
        const res = await shopFetch(shopData, `/shops/${shopData._id}/barcode-lookup?code=${encodeURIComponent(clean)}`);
        if (res.ok) {
          const d = await res.json().catch(() => null);
          if (d?.status === 'in_shop' && d.invItem?.product) {
            addItemToPurchase(d.invItem, 1);
            toast(`📦 Added "${d.invItem.product.name}"`);
            return;
          }
          if (d?.status === 'in_catalog' && d.masterItem?._id) {
            addItemToPurchase({ product: d.masterItem, sellingPrice: d.masterItem.mrp, purchasePrice: 0, stockCount: 0 }, 1);
            toast(`📦 Added "${d.masterItem.name}"`);
            return;
          }
        }
      } catch { /* ignore */ }
    }

    toast(`Barcode "${clean}" not found in catalog. Add it first in Manage Inventory or Learn-As-You-Bill in POS.`, 'error');
  };

  const totals = useMemo(() => {
    let subtotal = 0;
    let totalUnits = 0;
    for (const line of purchaseItems) {
      const q = Math.max(0, Number(line.qty) || 0);
      const c = Math.max(0, Number(line.purchasePrice) || 0);
      subtotal += q * c;
      totalUnits += q;
    }
    subtotal = Math.round(subtotal * 100) / 100;
    const disc = Math.max(0, Math.min(subtotal, Math.round((Number(discountAmount) || 0) * 100) / 100));
    const totalAmount = Math.max(0, Math.round((subtotal - disc) * 100) / 100);
    return { subtotal, discountAmount: disc, totalAmount, totalUnits: Math.round(totalUnits * 1000) / 1000 };
  }, [purchaseItems, discountAmount]);

  const handleSavePurchaseInvoice = async () => {
    if (purchaseItems.length === 0) {
      return toast('Add at least 1 item to Stock-In first!', 'error');
    }
    const invalidQty = purchaseItems.some(it => !(Number(it.qty) > 0));
    if (invalidQty) return toast('Every item must have Qty > 0', 'error');

    const selectedSup = suppliers.find(s => String(s._id) === String(selectedSupplierId)) || null;
    if (paymentMode === 'CREDIT' && !selectedSup) {
      return toast('Select a Supplier/Wholesaler to put this bill on Supplier Credit (Udhaar)!', 'error');
    }

    const clientMutationId = generateClientId('pur');
    const resolvedPaid = paymentMode === 'CREDIT'
      ? Math.max(0, Math.min(totals.totalAmount, Number(paidAmount) || 0))
      : totals.totalAmount;

    const payload = {
      clientMutationId,
      supplierId: selectedSup ? selectedSup._id : null,
      supplierName: selectedSup ? selectedSup.name : 'Cash / Walk-in Distributor',
      supplierPhone: selectedSup ? selectedSup.phone : '',
      invoiceNumber: invoiceNumber.trim(),
      invoiceDate,
      discountAmount: totals.discountAmount,
      paymentMode,
      paidAmount: resolvedPaid,
      notes: notes.trim(),
      items: purchaseItems.map(it => ({
        productId: it.productId,
        isLocalBarcodeItem: Boolean(it.isLocalBarcodeItem),
        name: it.name,
        brand: it.brand || '',
        qnty: it.qnty,
        barcode: it.barcode,
        mrp: Number(it.mrp) || 0,
        qty: Math.round((Number(it.qty) || 0) * 1000) / 1000,
        purchasePrice: Math.max(0, Math.round((Number(it.purchasePrice) || 0) * 100) / 100),
        sellingPrice: Number(it.sellingPrice) > 0 ? Math.round(Number(it.sellingPrice) * 100) / 100 : 0,
        expiryDate: it.expiryDate || null,
      })),
    };

    setIsSavingPurchase(true);
    try {
      if (isOnline) {
        const res = await shopFetch(shopData, `/shops/${shopData._id}/purchases`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast(data.error || 'Could not save Purchase Stock-In', 'error');
          setIsSavingPurchase(false);
          return;
        }
        onInventoryUpdatedFromPurchase?.(data.inventoryUpdates || [], purchaseItems);
        if (data.invoice) setPurchaseInvoices(prev => [data.invoice, ...prev]);
        if (data.supplier) {
          setSuppliers(prev => {
            const next = prev.map(s => (String(s._id) === String(data.supplier._id) ? data.supplier : s));
            onSuppliersUpdated?.(next);
            return next;
          });
        }
        toast(`✅ Stock-In Saved (${data.invoice?.invoiceNumber || 'Done'})! ${purchaseItems.length} item(s) restocked.`);
      } else if (isPosDbSupported() && shopData?._id) {
        const localRes = await applyPurchaseStockInLocal(shopData._id, {
          clientMutationId,
          purchasePayload: payload,
        });
        onInventoryUpdatedFromPurchase?.(localRes?.inventoryUpdates || [], purchaseItems);
        toast(`📴 Stock-In Saved Offline (${purchaseItems.length} item(s)) — inventory updated & queued to sync!`, 'info');
      }

      setPurchaseItems([]);
      setInvoiceNumber('');
      setDiscountAmount('');
      setPaidAmount('');
      setNotes('');
    } catch {
      toast('Error while saving purchase bill', 'error');
    }
    setIsSavingPurchase(false);
  };

  const handleAddSupplierSubmit = async (e) => {
    e.preventDefault();
    if (!supplierForm.name.trim()) return toast('Supplier name is required', 'error');
    if (!isOnline) return toast('Internet required to add a new Supplier', 'error');
    setIsSavingSupplier(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/suppliers`, {
        method: 'POST',
        body: JSON.stringify({
          name: supplierForm.name.trim(),
          phone: supplierForm.phone.trim(),
          gstin: supplierForm.gstin.trim(),
          address: supplierForm.address.trim(),
          openingBalance: Number(supplierForm.openingBalance) || 0,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Could not add supplier', 'error');
      } else if (data.supplier) {
        const next = [data.supplier, ...suppliers];
        setSuppliers(next);
        onSuppliersUpdated?.(next);
        setSelectedSupplierId(String(data.supplier._id));
        setSupplierForm({ name: '', phone: '', gstin: '', address: '', openingBalance: '' });
        setShowAddSupplier(false);
        toast(`🚚 Supplier "${data.supplier.name}" added!`);
      }
    } catch {
      toast('Network error saving supplier', 'error');
    }
    setIsSavingSupplier(false);
  };

  const handlePaySupplierSubmit = async (e) => {
    e.preventDefault();
    if (!paySupplierTarget) return;
    if (!isOnline) return toast('Internet required to record supplier payment', 'error');
    const amt = Math.round((Number(paySupplierForm.amount) || 0) * 100) / 100;
    if (amt <= 0) return toast('Enter valid amount > ₹0', 'error');

    setIsPayingSupplier(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/suppliers/${paySupplierTarget._id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          amount: amt,
          paymentMode: paySupplierForm.paymentMode,
          note: paySupplierForm.note.trim(),
          clientMutationId: generateClientId('suppay'),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Failed to record payment', 'error');
      } else {
        if (data.supplier) {
          setSuppliers(prev => {
            const next = prev.map(s => (String(s._id) === String(data.supplier._id) ? data.supplier : s));
            onSuppliersUpdated?.(next);
            return next;
          });
        }
        if (data.payment) setRecentPayments(prev => [data.payment, ...prev]);
        toast(`✅ Paid ₹${amt} to ${paySupplierTarget.name}!`);
        setPaySupplierTarget(null);
        setPaySupplierForm({ amount: '', paymentMode: 'CASH', note: '' });
      }
    } catch {
      toast('Network error recording supplier payment', 'error');
    }
    setIsPayingSupplier(false);
  };

  // Expiry & Low Stock Alerts
  const { expiringSoonItems, lowStockItems } = useMemo(() => {
    const nowMs = Date.now();
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
    const expList = [];
    const lowList = [];

    for (const inv of validInventory) {
      if (inv.expiryDate) {
        const expMs = new Date(inv.expiryDate).getTime();
        if (!Number.isNaN(expMs) && expMs <= nowMs + thirtyDaysMs) {
          const daysLeft = Math.ceil((expMs - nowMs) / (24 * 60 * 60 * 1000));
          expList.push({ inv, daysLeft, expMs });
        }
      }
      const stock = Number(inv.stockCount) || 0;
      const minLvl = Number(inv.minStockLevel ?? 5);
      if (stock <= minLvl) {
        lowList.push({ inv, stock, minLvl });
      }
    }

    expList.sort((a, b) => a.expMs - b.expMs);
    lowList.sort((a, b) => a.stock - b.stock);
    return { expiringSoonItems: expList, lowStockItems: lowList };
  }, [validInventory]);

  const totalSupplierPayable = useMemo(
    () => Math.round(suppliers.reduce((s, sp) => s + (Number(sp.currentBalance) || 0), 0) * 100) / 100,
    [suppliers]
  );

  const handleSendReorderWhatsApp = (supplierObj = null) => {
    if (lowStockItems.length === 0) return toast('No low-stock items to reorder right now!', 'info');
    const lines = [
      `📦 *STOCK REORDER LIST — ${shopData?.name || 'Store'}*`,
      `Date: ${new Date().toLocaleDateString('en-IN')}`,
      ``,
      ...lowStockItems.slice(0, 40).map(({ inv, stock }, i) => {
        const p = inv.product || {};
        return `${i + 1}. ${p.name}${p.qnty ? ` (${p.qnty})` : ''} — Current Stock: ${stock}`;
      }),
      ``,
      `Please confirm availability & rate. Thank you!`,
    ];
    const cleanPhone = supplierObj?.phone ? toWhatsAppPhone(supplierObj.phone) : '';
    openWhatsAppChat(cleanPhone, lines.join('\n'));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
      {/* TOP SUMMARY & SUB-TABS */}
      <div style={{
        background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
        color: '#fff',
        padding: '16px 20px',
        borderRadius: '18px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '12px',
      }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.18rem', fontWeight: 900, color: '#f8fafc' }}>
            🚚 Purchase Stock-In, Suppliers &amp; Expiry
          </h2>
          <div style={{ fontSize: '0.78rem', color: '#94a3b8', marginTop: '3px' }}>
            Scan wholesaler bills to add stock + cost prices • Suppliers Payable:{' '}
            <strong style={{ color: totalSupplierPayable > 0 ? '#fbbf24' : '#6ee7b7' }}>₹{totalSupplierPayable}</strong>
            {' '}• ⚠️ Expiring: <strong style={{ color: expiringSoonItems.length > 0 ? '#fca5a5' : '#6ee7b7' }}>{expiringSoonItems.length}</strong>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {[
            { id: 'stock_in', label: `📥 Stock-In (${purchaseItems.length})` },
            { id: 'suppliers', label: `🏢 Suppliers (${suppliers.length})` },
            { id: 'history', label: `📜 Bills (${purchaseInvoices.length})` },
            { id: 'alerts', label: `⚠️ Expiry & Reorder (${expiringSoonItems.length + lowStockItems.length})` },
          ].map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              style={{
                padding: '8px 13px',
                borderRadius: '10px',
                border: subTab === t.id ? '1.5px solid #34d399' : '1px solid rgba(255,255,255,0.18)',
                background: subTab === t.id ? '#059669' : 'rgba(255,255,255,0.08)',
                color: '#fff',
                fontWeight: 800,
                fontSize: '0.78rem',
                cursor: 'pointer',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* 1️⃣ SUB-TAB: SCAN TO RESTOCK / PURCHASE ENTRY */}
      {subTab === 'stock_in' && (
        <div className="purchase-workspace-grid">
          {/* LEFT: SEARCH + SCANNER PICKER */}
          <div style={{ background: '#fff', borderRadius: '16px', padding: '14px', border: '1px solid #e2e8f0', boxShadow: '0 4px 16px rgba(15,23,42,0.05)', minWidth: 0, boxSizing: 'border-box' }}>
            <div style={{ display: 'flex', gap: '8px', marginBottom: '12px', flexWrap: 'wrap' }}>
              <input
                ref={searchInputRef}
                type="text"
                placeholder="🔍 Scan barcode or search item name..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchQuery.trim()) {
                    e.preventDefault();
                    const q = searchQuery.trim();
                    if (/^\d{4,}$/.test(q) || searchMatches.length === 0) {
                      handleBarcodeLookupForPurchase(q);
                      setSearchQuery('');
                    } else if (searchMatches[0]) {
                      addItemToPurchase(searchMatches[0].inv, 1);
                      setSearchQuery('');
                    }
                  }
                }}
                style={{ flex: 1, minWidth: 0, padding: '10px 12px', borderRadius: '10px', border: '2px solid #cbd5e1', fontSize: '0.88rem', fontWeight: 700, boxSizing: 'border-box' }}
              />
              <button
                type="button"
                onClick={() => setIsCameraOpen(true)}
                style={{ padding: '10px 14px', borderRadius: '10px', border: 'none', background: '#0f172a', color: '#fff', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer', flexShrink: 0 }}
              >
                📷 Scan
              </button>
            </div>

            <div className="purchase-product-grid">
              {searchMatches.map((entry, idx) => {
                const inv = entry?.inv;
                const source = entry?.source || 'shop';
                const p = inv?.product;
                if (!p) return null;
                return (
                  <button
                    key={`${source}_${p._id || idx}`}
                    type="button"
                    onClick={() => addItemToPurchase(inv, 1)}
                    style={{
                      textAlign: 'left',
                      padding: '9px',
                      borderRadius: '12px',
                      border: '1px solid #e2e8f0',
                      background: source === 'catalog' ? '#f8fafc' : '#fff',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '5px',
                      minWidth: 0,
                      boxSizing: 'border-box',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                      {p.image ? (
                        <img
                          src={cdnImage(p.image, 80)}
                          onError={handleImageError}
                          alt={p.name}
                          style={{ width: '36px', height: '36px', borderRadius: '8px', objectFit: 'cover', flexShrink: 0, background: '#f8fafc', border: '1px solid #f1f5f9' }}
                        />
                      ) : (
                        <div style={{ width: '36px', height: '36px', borderRadius: '8px', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.15rem', flexShrink: 0 }}>
                          {p.emoji || '🛒'}
                        </div>
                      )}
                      <div style={{ fontWeight: 800, fontSize: '0.78rem', color: '#0f172a', lineHeight: 1.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', minWidth: 0 }}>
                        {p.name}
                      </div>
                    </div>
                    <div style={{ fontSize: '0.69rem', color: '#64748b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {p.qnty || '1 unit'} • Sell ₹{inv.sellingPrice || p.mrp || 0}
                    </div>
                    <div style={{ fontSize: '0.69rem', fontWeight: 800, color: Number(inv.stockCount) <= 5 ? '#dc2626' : '#059669', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {source === 'catalog' ? '+ Add to Store' : `Stock: ${Number(inv.stockCount) || 0}`}
                      {Number(inv.purchasePrice) > 0 ? ` • Cost ₹${inv.purchasePrice}` : ''}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* RIGHT: PURCHASE INVOICE CART & SETTLEMENT */}
          <div style={{ background: '#fff', borderRadius: '16px', padding: '14px', border: '1px solid #e2e8f0', boxShadow: '0 4px 16px rgba(15,23,42,0.05)', minWidth: 0, boxSizing: 'border-box', overflow: 'hidden' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', gap: '8px', flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 900, color: '#0f172a' }}>
                🧾 Distributor Purchase Entry ({purchaseItems.length} items)
              </h3>
              <button
                type="button"
                onClick={() => setShowAddSupplier(true)}
                style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #059669', background: '#ecfdf5', color: '#065f46', fontWeight: 800, fontSize: '0.74rem', cursor: 'pointer', flexShrink: 0 }}
              >
                + New Supplier
              </button>
            </div>

            {/* Supplier + Bill No + Date (Responsive, never overflows PC or phone) */}
            <div className="purchase-meta-grid">
              <div className="purchase-meta-supplier" style={{ minWidth: 0 }}>
                <label style={{ display: 'block', fontSize: '0.67rem', fontWeight: 800, color: '#64748b', marginBottom: '3px' }}>Supplier / Distributor</label>
                <select
                  value={selectedSupplierId}
                  onChange={(e) => setSelectedSupplierId(e.target.value)}
                  style={{ width: '100%', minWidth: 0, padding: '8px 9px', borderRadius: '9px', border: '1.5px solid #cbd5e1', fontSize: '0.8rem', fontWeight: 700, boxSizing: 'border-box', background: '#fff' }}
                >
                  <option value="">Cash / Direct Wholesaler</option>
                  {suppliers.map(s => (
                    <option key={s._id} value={s._id}>
                      {s.name} {s.currentBalance > 0 ? `(Due ₹${s.currentBalance})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ minWidth: 0 }}>
                <label style={{ display: 'block', fontSize: '0.67rem', fontWeight: 800, color: '#64748b', marginBottom: '3px' }}>Bill / Inv No.</label>
                <input
                  type="text"
                  placeholder="Bill / Inv No."
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  style={{ width: '100%', minWidth: 0, padding: '8px 9px', borderRadius: '9px', border: '1px solid #cbd5e1', fontSize: '0.8rem', boxSizing: 'border-box' }}
                />
              </div>
              <div style={{ minWidth: 0 }}>
                <label style={{ display: 'block', fontSize: '0.67rem', fontWeight: 800, color: '#64748b', marginBottom: '3px' }}>Bill Date</label>
                <input
                  type="date"
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                  style={{ width: '100%', minWidth: 0, padding: '7px 8px', borderRadius: '9px', border: '1px solid #cbd5e1', fontSize: '0.78rem', boxSizing: 'border-box' }}
                />
              </div>
            </div>

            {/* Purchase Rows */}
            {purchaseItems.length === 0 ? (
              <div style={{ padding: '28px 16px', textAlign: 'center', background: '#f8fafc', borderRadius: '12px', color: '#64748b', fontSize: '0.84rem', marginBottom: '12px' }}>
                Scan a barcode or tap products on the left to build a Purchase Stock-In bill.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '380px', overflowY: 'auto', marginBottom: '12px' }}>
                {purchaseItems.map((it, idx) => {
                  const qtyNum = Number(it.qty) || 0;
                  const costNum = Number(it.purchasePrice) || 0;
                  const sellNum = Number(it.sellingPrice) || 0;
                  const lineTotal = Math.round(qtyNum * costNum * 100) / 100;
                  const margin = sellNum > 0 && costNum > 0 ? Math.round((sellNum - costNum) * 100) / 100 : null;
                  return (
                    <div key={it.productId} style={{ padding: '10px', borderRadius: '12px', background: '#f8fafc', border: '1px solid #e2e8f0', minWidth: 0, boxSizing: 'border-box' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', gap: '8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '7px', minWidth: 0 }}>
                          {it.image && (
                            <img
                              src={cdnImage(it.image, 60)}
                              onError={handleImageError}
                              alt={it.name}
                              style={{ width: '28px', height: '28px', borderRadius: '6px', objectFit: 'cover', flexShrink: 0 }}
                            />
                          )}
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 900, fontSize: '0.83rem', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.name}</div>
                            <div style={{ fontSize: '0.7rem', color: '#64748b' }}>Curr Stock: {it.currentStock}</div>
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                          <span style={{ fontWeight: 900, fontSize: '0.84rem', color: '#0f766e' }}>₹{lineTotal}</span>
                          <button
                            type="button"
                            onClick={() => setPurchaseItems(prev => prev.filter((_, i) => i !== idx))}
                            style={{ border: 'none', background: 'transparent', color: '#dc2626', fontWeight: 900, cursor: 'pointer' }}
                          >
                            ✕
                          </button>
                        </div>
                      </div>

                      <div className="purchase-item-fields-grid">
                        <div style={{ minWidth: 0 }}>
                          <label style={{ display: 'block', fontSize: '0.66rem', fontWeight: 800, color: '#475569' }}>+Qty Bought *</label>
                          <input
                            type="number"
                            min="0.01"
                            step="any"
                            value={it.qty}
                            onChange={(e) => setPurchaseItems(prev => prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r)))}
                            style={{ width: '100%', minWidth: 0, padding: '6px', borderRadius: '7px', border: '1.5px solid #2563eb', fontWeight: 900, fontSize: '0.82rem', boxSizing: 'border-box' }}
                          />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <label style={{ display: 'block', fontSize: '0.66rem', fontWeight: 800, color: '#0f766e' }}>Cost Rate ₹</label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            placeholder="0"
                            value={it.purchasePrice}
                            onChange={(e) => setPurchaseItems(prev => prev.map((r, i) => (i === idx ? { ...r, purchasePrice: e.target.value } : r)))}
                            style={{ width: '100%', minWidth: 0, padding: '6px', borderRadius: '7px', border: '1.5px solid #14b8a6', fontWeight: 800, fontSize: '0.82rem', boxSizing: 'border-box' }}
                          />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <label style={{ display: 'block', fontSize: '0.66rem', fontWeight: 800, color: '#16a34a' }}>Sell ₹ {margin !== null ? `(+₹${margin})` : ''}</label>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={it.sellingPrice}
                            onChange={(e) => setPurchaseItems(prev => prev.map((r, i) => (i === idx ? { ...r, sellingPrice: e.target.value } : r)))}
                            style={{ width: '100%', minWidth: 0, padding: '6px', borderRadius: '7px', border: '1px solid #cbd5e1', fontWeight: 800, fontSize: '0.82rem', boxSizing: 'border-box' }}
                          />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <label style={{ display: 'block', fontSize: '0.66rem', fontWeight: 800, color: '#475569' }}>Expiry (Opt.)</label>
                          <input
                            type="date"
                            value={it.expiryDate}
                            onChange={(e) => setPurchaseItems(prev => prev.map((r, i) => (i === idx ? { ...r, expiryDate: e.target.value } : r)))}
                            style={{ width: '100%', minWidth: 0, padding: '5px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '0.74rem', boxSizing: 'border-box' }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Totals & Payment */}
            <div style={{ background: '#f8fafc', borderRadius: '12px', padding: '12px', border: '1px solid #cbd5e1', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ fontSize: '0.76rem', fontWeight: 800, color: '#475569' }}>Disc ₹:</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="0"
                    value={discountAmount}
                    onChange={(e) => setDiscountAmount(e.target.value)}
                    style={{ width: '74px', padding: '5px 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontWeight: 800, fontSize: '0.82rem' }}
                  />
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '0.72rem', color: '#64748b' }}>Total Units: {totals.totalUnits}</div>
                  <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#0f172a' }}>Bill Total: ₹{totals.totalAmount}</div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' }}>
                {[
                  { id: 'CASH', label: '💵 Paid Cash' },
                  { id: 'UPI', label: '📱 Paid UPI' },
                  { id: 'CREDIT', label: '📒 Supplier Udhaar' },
                ].map(m => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPaymentMode(m.id)}
                    style={{
                      padding: '8px 6px',
                      borderRadius: '8px',
                      border: paymentMode === m.id ? '2px solid #059669' : '1px solid #cbd5e1',
                      background: paymentMode === m.id ? '#ecfdf5' : '#fff',
                      color: paymentMode === m.id ? '#065f46' : '#334155',
                      fontWeight: 800,
                      fontSize: '0.75rem',
                      cursor: 'pointer',
                    }}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {paymentMode === 'CREDIT' && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', background: '#fffbeb', padding: '8px 10px', borderRadius: '8px', border: '1px solid #fde68a' }}>
                  <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#92400e' }}>Paid Upfront Now (₹):</span>
                  <input
                    type="number"
                    min="0"
                    max={totals.totalAmount}
                    step="any"
                    placeholder="0"
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(e.target.value)}
                    style={{ width: '90px', padding: '5px 8px', borderRadius: '7px', border: '1px solid #f59e0b', fontWeight: 900, fontSize: '0.84rem' }}
                  />
                  <span style={{ fontSize: '0.75rem', fontWeight: 900, color: '#b45309' }}>
                    Due: ₹{Math.max(0, Math.round((totals.totalAmount - (Number(paidAmount) || 0)) * 100) / 100)}
                  </span>
                </div>
              )}

              <input
                type="text"
                placeholder="Optional note (e.g. Batch / Delivery challan)"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.8rem' }}
              />

              <button
                type="button"
                disabled={isSavingPurchase}
                onClick={handleSavePurchaseInvoice}
                style={{
                  padding: '12px',
                  borderRadius: '10px',
                  border: 'none',
                  background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                  color: '#fff',
                  fontWeight: 900,
                  fontSize: '0.92rem',
                  cursor: isSavingPurchase ? 'wait' : 'pointer',
                }}
              >
                {isSavingPurchase ? 'Updating Inventory…' : `✅ Save Stock-In & Update Inventory (${purchaseItems.length} Items)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2️⃣ SUB-TAB: SUPPLIERS & WHOLESALER UDHAAR */}
      {subTab === 'suppliers' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', background: '#fff', padding: '14px 16px', borderRadius: '14px', border: '1px solid #e2e8f0' }}>
            <div>
              <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#64748b' }}>TOTAL PENDING WHOLESALER UDHAAR</div>
              <div style={{ fontSize: '1.4rem', fontWeight: 900, color: totalSupplierPayable > 0 ? '#dc2626' : '#16a34a' }}>
                ₹{totalSupplierPayable}
              </div>
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                onClick={fetchSuppliersAndPurchases}
                style={{ padding: '8px 12px', borderRadius: '9px', border: '1px solid #cbd5e1', background: '#f8fafc', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' }}
              >
                🔄 Refresh
              </button>
              <button
                type="button"
                onClick={() => setShowAddSupplier(true)}
                style={{ padding: '8px 14px', borderRadius: '9px', border: 'none', background: '#059669', color: '#fff', fontWeight: 900, fontSize: '0.82rem', cursor: 'pointer' }}
              >
                + Add Supplier / Distributor
              </button>
            </div>
          </div>

          {suppliers.length === 0 ? (
            <div style={{ background: '#fff', padding: '32px', borderRadius: '14px', textAlign: 'center', color: '#64748b', border: '1px solid #e2e8f0' }}>
              No wholesalers added yet. Click <strong>+ Add Supplier</strong> to track purchase bills and pending dues.
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '12px' }}>
              {suppliers.map(sp => (
                <div key={sp._id} style={{ background: '#fff', borderRadius: '14px', padding: '14px', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: '8px' }}>
                    <div>
                      <div style={{ fontWeight: 900, fontSize: '0.96rem', color: '#0f172a' }}>{sp.name}</div>
                      <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                        {sp.phone ? `📞 ${sp.phone}` : 'No phone'} {sp.gstin ? `• GST: ${sp.gstin}` : ''}
                      </div>
                    </div>
                    <span style={{
                      padding: '4px 10px',
                      borderRadius: '999px',
                      fontWeight: 900,
                      fontSize: '0.78rem',
                      background: sp.currentBalance > 0 ? '#fee2e2' : '#dcfce7',
                      color: sp.currentBalance > 0 ? '#b91c1c' : '#166534',
                    }}>
                      {sp.currentBalance > 0 ? `Due ₹${sp.currentBalance}` : 'All Clear ✓'}
                    </span>
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#475569', display: 'flex', gap: '12px' }}>
                    <span>Bought: <strong>₹{sp.totalPurchased || 0}</strong></span>
                    <span>Paid: <strong>₹{sp.totalPaid || 0}</strong></span>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', marginTop: '4px', flexWrap: 'wrap' }}>
                    {sp.currentBalance > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setPaySupplierTarget(sp);
                          setPaySupplierForm({ amount: String(sp.currentBalance), paymentMode: 'CASH', note: '' });
                        }}
                        style={{ flex: 1, padding: '7px 10px', borderRadius: '8px', border: 'none', background: '#0f172a', color: '#fff', fontWeight: 800, fontSize: '0.76rem', cursor: 'pointer' }}
                      >
                        💸 Pay Udhaar
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSupplierId(String(sp._id));
                        setSubTab('stock_in');
                      }}
                      style={{ flex: 1, padding: '7px 10px', borderRadius: '8px', border: '1px solid #059669', background: '#ecfdf5', color: '#065f46', fontWeight: 800, fontSize: '0.76rem', cursor: 'pointer' }}
                    >
                      📥 New Stock-In
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSendReorderWhatsApp(sp)}
                      style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#16a34a', fontWeight: 800, fontSize: '0.74rem', cursor: 'pointer' }}
                      title="Send Low-Stock Reorder List on WhatsApp"
                    >
                      📲 Reorder
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {recentPayments.length > 0 && (
            <div style={{ background: '#fff', borderRadius: '14px', padding: '14px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontWeight: 900, fontSize: '0.88rem', marginBottom: '8px', color: '#0f172a' }}>💸 Recent Supplier Payments</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {recentPayments.slice(0, 12).map(pm => (
                  <div key={pm._id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', padding: '6px 10px', background: '#f8fafc', borderRadius: '8px' }}>
                    <span><strong>{pm.supplierName}</strong> • {pm.note} ({pm.paymentMode})</span>
                    <span><strong style={{ color: '#059669' }}>₹{pm.amount}</strong> • {new Date(pm.createdAt).toLocaleDateString('en-IN')}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3️⃣ SUB-TAB: PURCHASE HISTORY */}
      {subTab === 'history' && (
        <div style={{ background: '#fff', borderRadius: '16px', padding: '16px', border: '1px solid #e2e8f0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 900 }}>📜 Recent Purchase Invoices</h3>
            <button
              type="button"
              onClick={fetchSuppliersAndPurchases}
              style={{ padding: '6px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#f8fafc', fontWeight: 800, fontSize: '0.76rem', cursor: 'pointer' }}
            >
              {loadingData ? 'Loading…' : '🔄 Refresh'}
            </button>
          </div>
          {purchaseInvoices.length === 0 ? (
            <div style={{ padding: '24px', textAlign: 'center', color: '#64748b', fontSize: '0.84rem' }}>No purchase invoices recorded yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {purchaseInvoices.map(inv => (
                <div key={inv._id} style={{ padding: '10px 12px', borderRadius: '10px', background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                    <div>
                      <strong style={{ fontSize: '0.88rem', color: '#0f172a' }}>{inv.invoiceNumber} • {inv.supplierName}</strong>
                      <div style={{ fontSize: '0.73rem', color: '#64748b' }}>
                        {new Date(inv.invoiceDate || inv.createdAt).toLocaleDateString('en-IN')} • {inv.items?.length || 0} SKUs •{' '}
                        {(inv.items || []).slice(0, 3).map(x => `${x.qty}x ${x.name}`).join(', ')}
                        {inv.items?.length > 3 ? ` +${inv.items.length - 3} more` : ''}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: 900, fontSize: '0.9rem', color: '#0f172a' }}>₹{inv.totalAmount}</div>
                      <div style={{ fontSize: '0.7rem', fontWeight: 800, color: inv.balanceAdded > 0 ? '#dc2626' : '#059669' }}>
                        {inv.paymentMode} {inv.balanceAdded > 0 ? `(Due ₹${inv.balanceAdded})` : 'Paid ✓'}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4️⃣ SUB-TAB: EXPIRY TRACKER & REORDER LIST */}
      {subTab === 'alerts' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '16px' }}>
          <div style={{ background: '#fff', borderRadius: '16px', padding: '16px', border: '1px solid #fecaca' }}>
            <h3 style={{ margin: '0 0 10px', fontSize: '0.98rem', fontWeight: 900, color: '#991b1b' }}>
              ⏰ Expired / Expiring Within 30 Days ({expiringSoonItems.length})
            </h3>
            {expiringSoonItems.length === 0 ? (
              <div style={{ padding: '20px', textAlign: 'center', color: '#64748b', fontSize: '0.82rem' }}>
                No expiring batches tracked in the next 30 days. Set Expiry dates during Purchase Stock-In or in Manage Inventory.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '7px', maxHeight: '360px', overflowY: 'auto' }}>
                {expiringSoonItems.map(({ inv, daysLeft }) => (
                  <div key={inv.product._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', borderRadius: '9px', background: daysLeft <= 0 ? '#fef2f2' : '#fffbeb', border: `1px solid ${daysLeft <= 0 ? '#fca5a5' : '#fde68a'}` }}>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: '0.82rem', color: '#0f172a' }}>{inv.product.name}</div>
                      <div style={{ fontSize: '0.7rem', color: '#64748b' }}>
                        Stock: {Number(inv.stockCount) || 0} • Exp: {new Date(inv.expiryDate).toLocaleDateString('en-IN')}
                      </div>
                    </div>
                    <span style={{ fontWeight: 900, fontSize: '0.74rem', color: daysLeft <= 0 ? '#b91c1c' : '#b45309' }}>
                      {daysLeft <= 0 ? 'EXPIRED!' : `${daysLeft}d left`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={{ background: '#fff', borderRadius: '16px', padding: '16px', border: '1px solid #fed7aa' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', gap: '8px', flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 900, color: '#9a3412' }}>
                📉 Low Stock Reorder ({lowStockItems.length})
              </h3>
              <button
                type="button"
                onClick={() => handleSendReorderWhatsApp(suppliers.find(s => String(s._id) === String(selectedSupplierId)) || null)}
                style={{ padding: '6px 11px', borderRadius: '8px', border: 'none', background: '#16a34a', color: '#fff', fontWeight: 900, fontSize: '0.74rem', cursor: 'pointer' }}
              >
                📲 WhatsApp Reorder List
              </button>
            </div>
            {lowStockItems.length === 0 ? (
              <div style={{ padding: '20px', textAlign: 'center', color: '#64748b', fontSize: '0.82rem' }}>All products are above their minimum stock threshold!</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '7px', maxHeight: '360px', overflowY: 'auto' }}>
                {lowStockItems.map(({ inv, stock, minLvl }) => (
                  <div key={inv.product._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', borderRadius: '9px', background: '#fff7ed', border: '1px solid #fed7aa' }}>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: '0.82rem', color: '#0f172a' }}>{inv.product.name}</div>
                      <div style={{ fontSize: '0.7rem', color: '#64748b' }}>{inv.product.qnty} • Min Alert: {minLvl}</div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontWeight: 900, fontSize: '0.76rem', color: stock <= 0 ? '#dc2626' : '#c2410c' }}>
                        Left: {stock}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          addItemToPurchase(inv, 10);
                          setSubTab('stock_in');
                        }}
                        style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #059669', background: '#ecfdf5', color: '#065f46', fontWeight: 800, fontSize: '0.7rem', cursor: 'pointer' }}
                      >
                        + Restock
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ADD SUPPLIER MODAL */}
      {showAddSupplier && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.72)', zIndex: 10050, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}
          onClick={() => setShowAddSupplier(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleAddSupplierSubmit}
            style={{ background: '#fff', width: '100%', maxWidth: '420px', borderRadius: '16px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '10px' }}
          >
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900 }}>🏢 Add Wholesaler / Supplier</h3>
            <input type="text" required placeholder="Supplier / Distributor Name *" value={supplierForm.name} onChange={(e) => setSupplierForm(p => ({ ...p, name: e.target.value }))} style={{ padding: '9px 11px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '0.86rem' }} />
            <input type="tel" placeholder="Mobile / WhatsApp Number" value={supplierForm.phone} onChange={(e) => setSupplierForm(p => ({ ...p, phone: e.target.value }))} style={{ padding: '9px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.86rem' }} />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <input type="text" placeholder="GSTIN (Optional)" value={supplierForm.gstin} onChange={(e) => setSupplierForm(p => ({ ...p, gstin: e.target.value }))} style={{ padding: '9px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.84rem' }} />
              <input type="number" min="0" step="any" placeholder="Opening Due ₹" value={supplierForm.openingBalance} onChange={(e) => setSupplierForm(p => ({ ...p, openingBalance: e.target.value }))} style={{ padding: '9px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.84rem' }} />
            </div>
            <input type="text" placeholder="Address / Market Area" value={supplierForm.address} onChange={(e) => setSupplierForm(p => ({ ...p, address: e.target.value }))} style={{ padding: '9px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.84rem' }} />
            <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
              <button type="submit" disabled={isSavingSupplier} style={{ flex: 1, padding: '10px', borderRadius: '9px', border: 'none', background: '#059669', color: '#fff', fontWeight: 900, cursor: 'pointer' }}>
                {isSavingSupplier ? 'Saving…' : 'Save Supplier'}
              </button>
              <button type="button" onClick={() => setShowAddSupplier(false)} style={{ padding: '10px 14px', borderRadius: '9px', border: 'none', background: '#f1f5f9', fontWeight: 800, cursor: 'pointer' }}>
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PAY SUPPLIER UDHAAR MODAL */}
      {paySupplierTarget && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.72)', zIndex: 10050, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}
          onClick={() => setPaySupplierTarget(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handlePaySupplierSubmit}
            style={{ background: '#fff', width: '100%', maxWidth: '380px', borderRadius: '16px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '10px' }}
          >
            <h3 style={{ margin: 0, fontSize: '1.02rem', fontWeight: 900 }}>💸 Pay {paySupplierTarget.name}</h3>
            <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Pending Udhaar: <strong style={{ color: '#dc2626' }}>₹{paySupplierTarget.currentBalance}</strong></div>
            <input type="number" required min="1" step="any" placeholder="Amount ₹" value={paySupplierForm.amount} onChange={(e) => setPaySupplierForm(p => ({ ...p, amount: e.target.value }))} style={{ padding: '9px 11px', borderRadius: '8px', border: '2px solid #059669', fontWeight: 900, fontSize: '0.94rem' }} />
            <select value={paySupplierForm.paymentMode} onChange={(e) => setPaySupplierForm(p => ({ ...p, paymentMode: e.target.value }))} style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontWeight: 800 }}>
              <option value="CASH">💵 Cash</option>
              <option value="UPI">📱 UPI / Bank Transfer</option>
            </select>
            <input type="text" placeholder="Ref / UTR / Note (Optional)" value={paySupplierForm.note} onChange={(e) => setPaySupplierForm(p => ({ ...p, note: e.target.value }))} style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem' }} />
            <div style={{ display: 'flex', gap: '8px' }}>
              <button type="submit" disabled={isPayingSupplier} style={{ flex: 1, padding: '10px', borderRadius: '9px', border: 'none', background: '#0f172a', color: '#fff', fontWeight: 900, cursor: 'pointer' }}>
                {isPayingSupplier ? 'Recording…' : 'Confirm Payment'}
              </button>
              <button type="button" onClick={() => setPaySupplierTarget(null)} style={{ padding: '10px 14px', borderRadius: '9px', border: 'none', background: '#f1f5f9', fontWeight: 800, cursor: 'pointer' }}>
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {isCameraOpen && (
        <CameraBarcodeModal
          isOpen={isCameraOpen}
          onClose={() => setIsCameraOpen(false)}
          onScanSuccess={(code) => {
            setIsCameraOpen(false);
            handleBarcodeLookupForPurchase(code);
          }}
        />
      )}

      <style>{`
        .purchase-workspace-grid {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 16px;
          align-items: start;
        }
        .purchase-product-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(min(135px, 100%), 1fr));
          gap: 8px;
          max-height: 440px;
          overflow-y: auto;
        }
        .purchase-meta-grid {
          display: grid;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
          gap: 8px;
          margin-bottom: 12px;
        }
        .purchase-meta-supplier {
          grid-column: 1 / -1;
        }
        .purchase-item-fields-grid {
          display: grid;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
          gap: 6px;
          align-items: end;
        }
        @media (min-width: 600px) {
          .purchase-meta-grid {
            grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 1fr);
          }
          .purchase-meta-supplier {
            grid-column: auto;
          }
          .purchase-item-fields-grid {
            grid-template-columns: minmax(0, 0.85fr) minmax(0, 0.9fr) minmax(0, 1fr) minmax(0, 1.25fr);
          }
        }
        @media (min-width: 900px) {
          .purchase-workspace-grid {
            grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
          }
          .purchase-product-grid {
            max-height: 520px;
          }
        }
      `}</style>
    </div>
  );
}
