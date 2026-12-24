import React, { useState, useMemo } from 'react';
import { adminFetch } from '../../utils/api.js';
import { useToast, useConfirm } from '../../ui/DialogProvider.jsx';
import { cdnImage, handleImageError } from '../../utils/cloudinaryUrl.js';
import {
  CANONICAL_CATEGORIES,
  normalizeCategoryKey,
  normalizeBrandKey,
} from '../../utils/adminProductHelpers.js';

export default function CatalogCleanupTab({
  products = [],
  CATEGORIES = CANONICAL_CATEGORIES,
  onCatalogChanged,
  onEditProduct,
}) {
  const toast = useToast();
  const confirmDialog = useConfirm();

  const [section, setSection] = useState('categories'); // 'categories' | 'subcategories' | 'brands' | 'health'
  const [busyKey, setBusyKey] = useState('');

  // Merge Category states
  const [catFrom, setCatFrom] = useState('');
  const [catTo, setCatTo] = useState('');

  // Merge Subcategory states
  const [subFrom, setSubFrom] = useState('');
  const [subTo, setSubTo] = useState('');

  // Merge Brand states
  const [brandFrom, setBrandFrom] = useState('');
  const [brandTo, setBrandTo] = useState('');

  // Health filter
  const [healthFilter, setHealthFilter] = useState('dup_names'); // 'dup_names' | 'no_mrp' | 'no_image' | 'no_brand' | 'no_sub' | 'no_barcode'

  const canonicalSet = useMemo(() => new Set(CATEGORIES), [CATEGORIES]);

  // 1. Category counts
  const categoryStats = useMemo(() => {
    const map = new Map();
    for (const p of products || []) {
      const c = p?.category === undefined || p?.category === null ? '' : String(p.category);
      map.set(c, (map.get(c) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({
        name,
        count,
        isCanonical: canonicalSet.has(name),
        suggestedTarget:
          CATEGORIES.find((c) => normalizeCategoryKey(c) === normalizeCategoryKey(name)) || '',
      }))
      .sort((a, b) => Number(a.isCanonical) - Number(b.isCanonical) || b.count - a.count);
  }, [products, canonicalSet, CATEGORIES]);

  // 2. Subcategory counts + near-duplicate groups
  const { subStats, subDupGroups } = useMemo(() => {
    const counts = new Map();
    for (const p of products || []) {
      const s = String(p?.subCategory || '').trim();
      if (!s) continue;
      counts.set(s, (counts.get(s) || 0) + 1);
    }
    const stats = Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    const normGroups = new Map();
    for (const p of products || []) {
      const raw = p?.subCategory === undefined || p?.subCategory === null ? '' : String(p.subCategory);
      if (!raw.trim()) continue;
      const k = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!k) continue;
      if (!normGroups.has(k)) normGroups.set(k, new Map());
      normGroups.get(k).set(raw, (normGroups.get(k).get(raw) || 0) + 1);
    }
    const dups = [];
    for (const variantMap of normGroups.values()) {
      if (variantMap.size > 1) {
        const variants = Array.from(variantMap.entries())
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count);
        dups.push({ variants, suggested: variants[0].name });
      }
    }
    return { subStats: stats, subDupGroups: dups };
  }, [products]);

  // 3. Brand counts + near-duplicate groups
  const { brandStats, brandDupGroups } = useMemo(() => {
    const counts = new Map();
    for (const p of products || []) {
      const b = p?.brand === undefined || p?.brand === null ? '' : String(p.brand);
      if (!b.trim()) continue;
      counts.set(b, (counts.get(b) || 0) + 1);
    }
    const stats = Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    const normGroups = new Map();
    for (const [raw, count] of counts.entries()) {
      const k = normalizeBrandKey(raw);
      if (!k) continue;
      if (!normGroups.has(k)) normGroups.set(k, []);
      normGroups.get(k).push({ name: raw, count });
    }
    const dups = [];
    for (const list of normGroups.values()) {
      if (list.length > 1) {
        list.sort((a, b) => b.count - a.count);
        dups.push({ variants: list, suggested: list[0].name });
      }
    }
    dups.sort((a, b) => b.variants.length - a.variants.length);
    return { brandStats: stats, brandDupGroups: dups };
  }, [products]);

  // 4. Data Health & Duplicate Products
  const healthData = useMemo(() => {
    const byNameQnty = new Map();
    const noMrp = [];
    const noImage = [];
    const noBrand = [];
    const noSub = [];
    const noBarcode = [];

    for (const p of products || []) {
      if (!p) continue;
      const k = `${String(p.name || '').trim().toLowerCase()}||${String(p.qnty || '').trim().toLowerCase()}`;
      if (k !== '||') {
        if (!byNameQnty.has(k)) byNameQnty.set(k, []);
        byNameQnty.get(k).push(p);
      }
      if (!p.mrp || Number(p.mrp) <= 0) noMrp.push(p);
      if (!String(p.image || '').trim()) noImage.push(p);
      if (!String(p.brand || '').trim()) noBrand.push(p);
      if (!String(p.subCategory || '').trim()) noSub.push(p);
      if (!String(p.barcode || '').trim()) noBarcode.push(p);
    }

    const dupNames = Array.from(byNameQnty.values()).filter((g) => g.length > 1);
    return { dupNames, noMrp, noImage, noBrand, noSub, noBarcode };
  }, [products]);

  const runMergeField = async (field, fromValues, toValue, labelKey) => {
    const cleanTo = String(toValue || '').trim();
    const validFrom = (fromValues || []).filter((v) => v !== cleanTo);
    if (!cleanTo || validFrom.length === 0) {
      toast('Select both source and a different target value.', 'warn');
      return;
    }

    const ok = await confirmDialog({
      title: `Merge ${field}`,
      message: `Update all products from [${validFrom.map((v) => `"${v || '(empty)'}"`).join(', ')}] → "${cleanTo}"?\n\nNo products or shop inventories will be deleted.`,
      confirmText: 'Merge Safely',
    });
    if (!ok) return;

    setBusyKey(labelKey);
    try {
      const res = await adminFetch('/admin/catalog-cleanup/merge-field', {
        method: 'POST',
        body: JSON.stringify({ field, fromValues: validFrom, toValue: cleanTo }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Merge failed', 'error');
      } else {
        toast(`✅ Updated ${data.modifiedCount || 0} products to "${cleanTo}"!`);
        if (onCatalogChanged) await onCatalogChanged();
      }
    } catch {
      toast('Network error while merging', 'error');
    } finally {
      setBusyKey('');
    }
  };

  const handleDeduplicateGroup = async (group, keepId) => {
    const keepProd = group.find((p) => String(p._id) === String(keepId));
    const removeIds = group.filter((p) => String(p._id) !== String(keepId)).map((p) => p._id);
    if (!keepProd || removeIds.length === 0) return;

    const ok = await confirmDialog({
      title: 'Merge Duplicate Products',
      message: `Keep "${keepProd.name}" (${keepProd.qnty || 'no size'}) and remove ${removeIds.length} duplicate entry?\n\nAll shop inventories & combos pointing to the duplicate will be moved safely to the kept product first.`,
      confirmText: 'Merge & Keep Selected',
    });
    if (!ok) return;

    setBusyKey(`dedup_${keepId}`);
    try {
      const res = await adminFetch('/admin/catalog-cleanup/deduplicate-products', {
        method: 'POST',
        body: JSON.stringify({ keepId, removeIds }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Failed to merge duplicate products', 'error');
      } else {
        toast(`✅ Merged ${data.removedCount} duplicate(s); updated ${data.shopsUpdated || 0} shop(s) safely!`);
        if (onCatalogChanged) await onCatalogChanged();
      }
    } catch {
      toast('Network error while deduplicating', 'error');
    } finally {
      setBusyKey('');
    }
  };

  const nonCanonicalCats = categoryStats.filter((c) => !c.isCanonical);

  return (
    <div style={{ maxWidth: '1150px', margin: '0 auto' }}>
      <div style={{ marginBottom: '16px' }}>
        <h3 style={{ margin: 0, color: '#0f172a', fontWeight: 900, fontSize: '1.3rem' }}>
          🧹 Catalog Cleanup &amp; Merge Control Center
        </h3>
        <div style={{ fontSize: '0.84rem', color: '#64748b', marginTop: '4px' }}>
          Safely merge misspelled categories, duplicate subcategories, brand variants, and duplicate items without losing shop inventory links ({products.length} total master products).
        </div>
      </div>

      {/* Section Switch */}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '18px' }}>
        {[
          { id: 'categories', label: `📁 Categories (${nonCanonicalCats.length} non-standard)` },
          { id: 'subcategories', label: `🏷️ Subcategories (${subDupGroups.length} duplicate groups)` },
          { id: 'brands', label: `🏢 Brands (${brandDupGroups.length} duplicate groups)` },
          { id: 'health', label: `🩺 Data Health (${healthData.dupNames.length} dup products)` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSection(tab.id)}
            style={{
              padding: '9px 15px',
              borderRadius: '10px',
              border: 'none',
              fontWeight: 800,
              fontSize: '0.85rem',
              cursor: 'pointer',
              backgroundColor: section === tab.id ? '#0f172a' : '#e2e8f0',
              color: section === tab.id ? '#fff' : '#334155',
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 1. CATEGORIES */}
      {section === 'categories' && (
        <div style={{ background: '#fff', borderRadius: '14px', border: '1px solid #e2e8f0', padding: '18px' }}>
          <h4 style={{ margin: '0 0 10px 0', color: '#0f172a' }}>Merge Categories</h4>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '18px', padding: '12px', backgroundColor: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
            <select value={catFrom} onChange={(e) => setCatFrom(e.target.value)} style={{ ...ctrlStyle, flex: '1 1 220px' }}>
              <option value="">Select Category to Merge FROM...</option>
              {categoryStats.map((c) => (
                <option key={c.name || '__empty__'} value={c.name}>
                  {c.name ? `"${c.name}"` : '(Empty)'} — {c.count} items {c.isCanonical ? '' : '⚠️ Non-standard'}
                </option>
              ))}
            </select>
            <span style={{ fontWeight: 900, color: '#64748b' }}>→</span>
            <select value={catTo} onChange={(e) => setCatTo(e.target.value)} style={{ ...ctrlStyle, flex: '1 1 220px' }}>
              <option value="">Select Standard Category TO...</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!catFrom || !catTo || catFrom === catTo || busyKey === 'manual_cat'}
              onClick={async () => {
                await runMergeField('category', [catFrom], catTo, 'manual_cat');
                setCatFrom('');
              }}
              style={{ padding: '9px 16px', backgroundColor: '#0f766e', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}
            >
              {busyKey === 'manual_cat' ? 'Merging...' : 'Merge Category'}
            </button>
          </div>

          {nonCanonicalCats.length > 0 && (
            <div>
              <div style={{ fontWeight: 800, fontSize: '0.85rem', color: '#b45309', marginBottom: '8px' }}>
                ⚠️ Non-Standard / Misspelled Categories Found ({nonCanonicalCats.length}):
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {nonCanonicalCats.map((c) => (
                  <div key={c.name || '__empty__'} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', padding: '10px 12px', backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px' }}>
                    <div>
                      <strong style={{ color: '#0f172a' }}>{c.name ? `"${c.name}"` : '(Empty Category)'}</strong>{' '}
                      <span style={{ fontSize: '0.8rem', color: '#64748b' }}>({c.count} items)</span>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                      {c.suggestedTarget ? (
                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() => runMergeField('category', [c.name], c.suggestedTarget, `cat_${c.name}`)}
                          style={{ padding: '6px 12px', backgroundColor: '#16a34a', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' }}
                        >
                          ✅ Fix → "{c.suggestedTarget}"
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setCatFrom(c.name)}
                          style={{ padding: '6px 12px', backgroundColor: '#2563eb', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' }}
                        >
                          Select to Merge
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. SUBCATEGORIES */}
      {section === 'subcategories' && (
        <div style={{ background: '#fff', borderRadius: '14px', border: '1px solid #e2e8f0', padding: '18px' }}>
          <h4 style={{ margin: '0 0 10px 0', color: '#0f172a' }}>Merge Subcategories</h4>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '18px', padding: '12px', backgroundColor: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
            <select value={subFrom} onChange={(e) => setSubFrom(e.target.value)} style={{ ...ctrlStyle, flex: '1 1 220px' }}>
              <option value="">Select Subcategory to Merge FROM...</option>
              {subStats.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name} ({s.count} items)
                </option>
              ))}
            </select>
            <span style={{ fontWeight: 900, color: '#64748b' }}>→</span>
            <input
              type="text"
              placeholder="Target Subcategory name..."
              value={subTo}
              onChange={(e) => setSubTo(e.target.value)}
              list="cleanup-sub-targets"
              style={{ ...ctrlStyle, flex: '1 1 220px' }}
            />
            <datalist id="cleanup-sub-targets">
              {subStats.map((s) => (
                <option key={s.name} value={s.name} />
              ))}
            </datalist>
            <button
              type="button"
              disabled={!subFrom || !subTo || subFrom === subTo || busyKey === 'manual_sub'}
              onClick={async () => {
                await runMergeField('subCategory', [subFrom], subTo, 'manual_sub');
                setSubFrom('');
              }}
              style={{ padding: '9px 16px', backgroundColor: '#0f766e', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}
            >
              Merge Subcategory
            </button>
          </div>

          {subDupGroups.length === 0 ? (
            <div style={{ color: '#16a34a', fontWeight: 700, padding: '12px' }}>✅ No spelling/spacing duplicate subcategories detected!</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {subDupGroups.map((g, idx) => (
                <div key={idx} style={{ padding: '12px', backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                  <div>
                    <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#92400e' }}>Near-Duplicate Subcategories:</div>
                    <div style={{ fontSize: '0.86rem', color: '#0f172a', marginTop: '3px' }}>
                      {g.variants.map((v) => `"${v.name}" (${v.count})`).join('  •  ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(busyKey)}
                    onClick={() =>
                      runMergeField(
                        'subCategory',
                        g.variants.filter((v) => v.name !== g.suggested).map((v) => v.name),
                        g.suggested,
                        `subdup_${idx}`
                      )
                    }
                    style={{ padding: '7px 14px', backgroundColor: '#16a34a', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' }}
                  >
                    ✅ Merge all → "{g.suggested}"
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3. BRANDS */}
      {section === 'brands' && (
        <div style={{ background: '#fff', borderRadius: '14px', border: '1px solid #e2e8f0', padding: '18px' }}>
          <h4 style={{ margin: '0 0 10px 0', color: '#0f172a' }}>Merge Multiple Brand Names</h4>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '18px', padding: '12px', backgroundColor: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
            <select value={brandFrom} onChange={(e) => setBrandFrom(e.target.value)} style={{ ...ctrlStyle, flex: '1 1 220px' }}>
              <option value="">Select Brand to Merge FROM...</option>
              {brandStats.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name} ({b.count} items)
                </option>
              ))}
            </select>
            <span style={{ fontWeight: 900, color: '#64748b' }}>→</span>
            <input
              type="text"
              placeholder="Target Brand name..."
              value={brandTo}
              onChange={(e) => setBrandTo(e.target.value)}
              list="cleanup-brand-targets"
              style={{ ...ctrlStyle, flex: '1 1 220px' }}
            />
            <datalist id="cleanup-brand-targets">
              {brandStats.map((b) => (
                <option key={b.name} value={b.name} />
              ))}
            </datalist>
            <button
              type="button"
              disabled={!brandFrom || !brandTo || brandFrom === brandTo || busyKey === 'manual_brand'}
              onClick={async () => {
                await runMergeField('brand', [brandFrom], brandTo, 'manual_brand');
                setBrandFrom('');
              }}
              style={{ padding: '9px 16px', backgroundColor: '#0f766e', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}
            >
              Merge Brand
            </button>
          </div>

          {brandDupGroups.length === 0 ? (
            <div style={{ color: '#16a34a', fontWeight: 700, padding: '12px' }}>✅ No duplicate brand groups detected!</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {brandDupGroups.map((g, idx) => (
                <div key={idx} style={{ padding: '12px', backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                  <div>
                    <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#92400e' }}>Duplicate Brand Variants:</div>
                    <div style={{ fontSize: '0.86rem', color: '#0f172a', marginTop: '3px' }}>
                      {g.variants.map((v) => `"${v.name}" (${v.count})`).join('  •  ')}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {g.variants.map((targetVar) => (
                      <button
                        key={targetVar.name}
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() =>
                          runMergeField(
                            'brand',
                            g.variants.filter((v) => v.name !== targetVar.name).map((v) => v.name),
                            targetVar.name,
                            `branddup_${idx}_${targetVar.name}`
                          )
                        }
                        style={{
                          padding: '6px 12px',
                          backgroundColor: targetVar.name === g.suggested ? '#16a34a' : '#fff',
                          color: targetVar.name === g.suggested ? '#fff' : '#334155',
                          border: '1px solid #cbd5e1',
                          borderRadius: '8px',
                          fontWeight: 800,
                          fontSize: '0.78rem',
                          cursor: 'pointer',
                        }}
                      >
                        Keep "{targetVar.name}"
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4. DATA HEALTH & DUPLICATE PRODUCTS */}
      {section === 'health' && (
        <div style={{ background: '#fff', borderRadius: '14px', border: '1px solid #e2e8f0', padding: '18px' }}>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '16px' }}>
            {[
              { id: 'dup_names', label: `👯 Duplicate Products (${healthData.dupNames.length})` },
              { id: 'no_mrp', label: `💰 Zero/Missing MRP (${healthData.noMrp.length})` },
              { id: 'no_image', label: `🖼️ Missing Image (${healthData.noImage.length})` },
              { id: 'no_brand', label: `🏢 Missing Brand (${healthData.noBrand.length})` },
              { id: 'no_sub', label: `🏷️ Missing SubCategory (${healthData.noSub.length})` },
              { id: 'no_barcode', label: `🔫 Missing Barcode (${healthData.noBarcode.length})` },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setHealthFilter(f.id)}
                style={{
                  padding: '6px 12px',
                  borderRadius: '16px',
                  border: 'none',
                  fontWeight: 800,
                  fontSize: '0.78rem',
                  cursor: 'pointer',
                  backgroundColor: healthFilter === f.id ? '#0f766e' : '#f1f5f9',
                  color: healthFilter === f.id ? '#fff' : '#475569',
                }}
              >
                {f.label}
              </button>
            ))}
          </div>

          {healthFilter === 'dup_names' ? (
            healthData.dupNames.length === 0 ? (
              <div style={{ color: '#16a34a', fontWeight: 700, padding: '16px' }}>✅ No duplicate name+size products found!</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {healthData.dupNames.slice(0, 60).map((group, idx) => (
                  <div key={idx} style={{ padding: '12px', borderRadius: '10px', border: '1px solid #e2e8f0', backgroundColor: '#f8fafc' }}>
                    <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#92400e', marginBottom: '8px' }}>
                      Duplicate Group ({group.length} entries) — Choose which one to keep (shop inventories merge automatically):
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {group.map((p) => (
                        <div key={p._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', backgroundColor: '#fff', padding: '8px 10px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <div style={{ width: '34px', height: '34px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              {p.image ? <img src={cdnImage(p.image, 80)} onError={handleImageError} alt="" style={{ maxWidth: '32px', maxHeight: '32px', objectFit: 'contain' }} /> : (p.emoji || '📦')}
                            </div>
                            <div>
                              <div style={{ fontWeight: 800, fontSize: '0.86rem', color: '#0f172a' }}>{p.name}</div>
                              <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                                {p.qnty || '-'} • ₹{p.mrp} • {p.category || 'No Cat'} • {p.barcode ? `Barcode: ${p.barcode}` : 'No barcode'}
                              </div>
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            {onEditProduct && (
                              <button
                                type="button"
                                onClick={() => onEditProduct(p)}
                                style={{ padding: '6px 10px', backgroundColor: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: '6px', fontWeight: 700, fontSize: '0.76rem', cursor: 'pointer' }}
                              >
                                ✏️ Edit
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={Boolean(busyKey)}
                              onClick={() => handleDeduplicateGroup(group, p._id)}
                              style={{ padding: '6px 12px', backgroundColor: '#16a34a', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 800, fontSize: '0.76rem', cursor: 'pointer' }}
                            >
                              Keep This &amp; Merge
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : (
            (() => {
              const listMap = {
                no_mrp: healthData.noMrp,
                no_image: healthData.noImage,
                no_brand: healthData.noBrand,
                no_sub: healthData.noSub,
                no_barcode: healthData.noBarcode,
              };
              const list = listMap[healthFilter] || [];
              if (list.length === 0) {
                return <div style={{ color: '#16a34a', fontWeight: 700, padding: '16px' }}>✅ No issues in this category!</div>;
              }
              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {list.slice(0, 80).map((p) => (
                    <div key={p._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', padding: '10px 12px', borderRadius: '10px', border: '1px solid #e2e8f0', backgroundColor: '#f8fafc' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.88rem' }}>{p.name}</div>
                        <div style={{ fontSize: '0.76rem', color: '#64748b' }}>
                          {p.brand || 'No Brand'} • {p.qnty || '-'} • MRP ₹{p.mrp || 0} • {p.category || 'No Cat'} / {p.subCategory || 'No Sub'}
                        </div>
                      </div>
                      {onEditProduct && (
                        <button
                          type="button"
                          onClick={() => onEditProduct(p)}
                          style={{ padding: '7px 12px', backgroundColor: '#2563eb', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer', flexShrink: 0 }}
                        >
                          ✏️ Edit &amp; Fix
                        </button>
                      )}
                    </div>
                  ))}
                  {list.length > 80 && (
                    <div style={{ fontSize: '0.8rem', color: '#64748b', textAlign: 'center', padding: '8px' }}>
                      Showing first 80 of {list.length} items.
                    </div>
                  )}
                </div>
              );
            })()
          )}
        </div>
      )}
    </div>
  );
}

const ctrlStyle = {
  padding: '9px 10px',
  border: '1px solid #cbd5e1',
  borderRadius: '8px',
  fontSize: '0.85rem',
  backgroundColor: '#fff',
  boxSizing: 'border-box',
};
