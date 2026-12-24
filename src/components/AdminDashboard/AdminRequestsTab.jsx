import React, { useState, useEffect, useMemo } from 'react';
import { adminFetch } from '../../utils/api.js';
import { useToast, usePrompt, useConfirm } from '../../ui/DialogProvider.jsx';
import { cdnImage, handleImageError } from '../../utils/cloudinaryUrl.js';
import {
  CANONICAL_CATEGORIES,
  uploadAdminProductImage,
  exportRequestsToExcel,
} from '../../utils/adminProductHelpers.js';
import SubCategorySelect from '../ui/SubCategorySelect.jsx';
import BrandSelect from '../ui/BrandSelect.jsx';
import ExtraCategoryTags from '../ui/ExtraCategoryTags.jsx';

const DEFAULT_CATEGORIES = CANONICAL_CATEGORIES;

export default function AdminRequestsTab({ CATEGORIES = DEFAULT_CATEGORIES, products = [] }) {
  const toast = useToast();
  const askForValue = usePrompt();
  const confirmDialog = useConfirm();

  const [section, setSection] = useState('shop_catalog'); // 'shop_catalog' | 'customer'
  const [statusFilter, setStatusFilter] = useState('Pending'); // 'Pending' | 'Approved' | 'Rejected' | 'All'

  const [catalogRequests, setCatalogRequests] = useState([]);
  const [customerRequests, setCustomerRequests] = useState([]);
  const [loading, setLoading] = useState(true);

  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [processingId, setProcessingId] = useState(null);
  const [isUploadingEditImg, setIsUploadingEditImg] = useState(false);
  const [exportScope, setExportScope] = useState('pending_shop');

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [shopRes, custRes] = await Promise.all([
        adminFetch('/admin/catalog-requests'),
        adminFetch('/admin/product-requests'),
      ]);
      const shopData = shopRes.ok ? await shopRes.json().catch(() => []) : [];
      const custData = custRes.ok ? await custRes.json().catch(() => []) : [];
      setCatalogRequests(Array.isArray(shopData) ? shopData : []);
      setCustomerRequests(Array.isArray(custData) ? custData : []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, []);

  const pendingShopCount = useMemo(
    () => catalogRequests.filter(r => r.status === 'Pending').length,
    [catalogRequests]
  );

  const filteredShopRequests = useMemo(() => {
    if (statusFilter === 'All') return catalogRequests;
    return catalogRequests.filter(r => r.status === statusFilter);
  }, [catalogRequests, statusFilter]);

  const startEdit = (req) => {
    setEditingId(req._id);
    setIsUploadingEditImg(false);
    setEditForm({
      name: req.name || '',
      brand: req.brand || '',
      category: req.category || '',
      subCategory: req.subCategory || '',
      extraCategories: Array.isArray(req.extraCategories) ? req.extraCategories : [],
      extraSubCategories: Array.isArray(req.extraSubCategories) ? req.extraSubCategories : [],
      mrp: String(req.mrp ?? ''),
      qnty: req.qnty || '',
      barcode: req.barcode || '',
      emoji: req.emoji || '',
      image: req.image || '',
      searchTags: '',
    });
  };

  const handleEditImageUpload = async (e) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file) return;
    setIsUploadingEditImg(true);
    try {
      const url = await uploadAdminProductImage(file);
      setEditForm((prev) => ({ ...prev, image: url }));
      toast('✅ Image uploaded to Cloudinary!');
    } catch (err) {
      console.error(err);
      toast(err.message || 'Image upload failed', 'error');
    } finally {
      inputEl.value = '';
      setIsUploadingEditImg(false);
    }
  };

  const handleExportExcel = (overrideScope = null) => {
    const scope = overrideScope || exportScope;
    try {
      const count = exportRequestsToExcel({
        shopRequests: catalogRequests,
        customerRequests,
        scope,
      });
      if (!count) {
        toast('No matching requests to export.', 'warn');
        return;
      }
      toast(`📥 Exported ${count} request${count === 1 ? '' : 's'} to Excel!`);
    } catch (err) {
      console.error(err);
      toast('Failed to generate Excel file.', 'error');
    }
  };

  const handleApprove = async (req, customBody = null) => {
    setProcessingId(req._id);
    try {
      const payload = customBody || {
        name: req.name,
        brand: req.brand,
        category: req.category,
        subCategory: req.subCategory,
        mrp: req.mrp,
        qnty: req.qnty,
        barcode: req.barcode,
        emoji: req.emoji,
        image: req.image,
      };
      let res = await adminFetch(`/admin/catalog-requests/${req._id}/approve`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      let data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.existingProduct) {
        const ok = await confirmDialog({
          title: 'Barcode Already Linked',
          message: `Barcode "${payload.barcode}" currently belongs to "${data.existingProduct.name}"${data.existingProduct.qnty ? ` (${data.existingProduct.qnty})` : ''}.\n\nReplace/move this barcode onto "${payload.name}" instead?`,
          confirmText: 'Replace Barcode',
        });
        if (!ok) return;
        res = await adminFetch(`/admin/catalog-requests/${req._id}/approve`, {
          method: 'POST',
          body: JSON.stringify({ ...payload, replaceExistingBarcode: true }),
        });
        data = await res.json().catch(() => ({}));
      }
      if (!res.ok) {
        toast(data.error || 'Failed to approve request', 'error');
      } else {
        toast(`✅ Added "${data?.product?.name || payload.name}" to Master Catalog!`);
        setEditingId(null);
        await fetchAll();
      }
    } catch {
      toast('Network error while approving request', 'error');
    } finally {
      setProcessingId(null);
    }
  };

  const handleReject = async (req) => {
    const reason = await askForValue({
      title: 'Reject Catalog Request',
      message: `Optional reason for rejecting "${req.name}" (shown to the shop):`,
      defaultValue: '',
      placeholder: 'e.g. Already exists under another name / invalid MRP',
      confirmText: 'Reject Request',
    });
    if (reason === null) return;
    setProcessingId(req._id);
    try {
      const res = await adminFetch(`/admin/catalog-requests/${req._id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Failed to reject request', 'error');
      } else {
        toast(`Rejected "${req.name}"`);
        if (editingId === req._id) setEditingId(null);
        await fetchAll();
      }
    } catch {
      toast('Network error while rejecting request', 'error');
    } finally {
      setProcessingId(null);
    }
  };

  if (loading) {
    return <div style={{ textAlign: 'center', color: '#64748b', padding: '40px' }}>Loading requests...</div>;
  }

  return (
    <div style={{ maxWidth: '1100px', margin: '0 auto' }}>
      {/* Top Section Switch */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '18px' }}>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setSection('shop_catalog')}
            style={{
              padding: '10px 16px',
              borderRadius: '10px',
              border: 'none',
              fontWeight: 900,
              cursor: 'pointer',
              backgroundColor: section === 'shop_catalog' ? '#0f766e' : '#e2e8f0',
              color: section === 'shop_catalog' ? '#fff' : '#334155',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <span>🏪 Shop New Item &amp; Barcode Requests</span>
            {pendingShopCount > 0 && (
              <span style={{ backgroundColor: '#ef4444', color: '#fff', borderRadius: '999px', padding: '2px 8px', fontSize: '0.75rem' }}>
                {pendingShopCount} Pending
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSection('customer')}
            style={{
              padding: '10px 16px',
              borderRadius: '10px',
              border: 'none',
              fontWeight: 900,
              cursor: 'pointer',
              backgroundColor: section === 'customer' ? '#0f172a' : '#e2e8f0',
              color: section === 'customer' ? '#fff' : '#334155',
            }}
          >
            👤 Customer Product Requests ({customerRequests.length})
          </button>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          {section === 'shop_catalog' ? (
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
              <select
                value={exportScope}
                onChange={(e) => setExportScope(e.target.value)}
                aria-label="Excel export scope"
                style={{
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  backgroundColor: '#fff',
                  fontWeight: 700,
                  fontSize: '0.84rem',
                  color: '#334155',
                  cursor: 'pointer',
                }}
              >
                <option value="pending_shop">Pending Shop Requests ({pendingShopCount})</option>
                <option value="all_shop">All Shop Requests ({catalogRequests.length})</option>
                <option value="approved_shop">Approved Shop Requests</option>
                <option value="rejected_shop">Rejected Shop Requests</option>
                <option value="all_combined">All (Shop + Customer Sheets)</option>
              </select>
              <button
                type="button"
                onClick={() => handleExportExcel()}
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#15803d',
                  color: '#fff',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                📥 Export Excel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => handleExportExcel('customer_only')}
              style={{
                padding: '8px 14px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: '#15803d',
                color: '#fff',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              📥 Export Excel ({customerRequests.length})
            </button>
          )}

          <button
            type="button"
            onClick={fetchAll}
            style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', backgroundColor: '#fff', fontWeight: 800, cursor: 'pointer', color: '#334155' }}
          >
            🔄 Refresh
          </button>
        </div>
      </div>

      {section === 'shop_catalog' ? (
        <div style={{ background: '#fff', borderRadius: '16px', border: '1px solid #e2e8f0', padding: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '16px' }}>
            <div>
              <h3 style={{ margin: 0, color: '#0f172a', fontWeight: 900 }}>
                🏪 Shop-Submitted Items &amp; Barcodes
              </h3>
              <div style={{ fontSize: '0.82rem', color: '#64748b', marginTop: '3px' }}>
                Approving adds the item directly to the Master Catalog so all shops can scan &amp; add it.
              </div>
            </div>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {['Pending', 'Approved', 'Rejected', 'All'].map(st => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '16px',
                    border: 'none',
                    fontWeight: 800,
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                    backgroundColor: statusFilter === st ? '#0f172a' : '#f1f5f9',
                    color: statusFilter === st ? '#fff' : '#475569',
                  }}
                >
                  {st} ({st === 'All' ? catalogRequests.length : catalogRequests.filter(r => r.status === st).length})
                </button>
              ))}
            </div>
          </div>

          {filteredShopRequests.length === 0 ? (
            <div style={{ padding: '40px', textAlign: 'center', color: '#64748b', fontWeight: 700 }}>
              No {statusFilter === 'All' ? '' : statusFilter.toLowerCase()} shop item requests.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {filteredShopRequests.map((req) => {
                const isEditing = editingId === req._id;
                const isBusy = processingId === req._id;
                return (
                  <div
                    key={req._id}
                    style={{
                      border: req.status === 'Pending' ? '1.5px solid #99f6e4' : '1px solid #e2e8f0',
                      backgroundColor: req.status === 'Pending' ? '#f0fdfa' : '#f8fafc',
                      borderRadius: '14px',
                      padding: '16px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
                      <div style={{ display: 'flex', gap: '14px', alignItems: 'flex-start', flex: 1, minWidth: '240px' }}>
                        <div style={{ width: '60px', height: '60px', borderRadius: '10px', backgroundColor: '#fff', border: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '26px', flexShrink: 0 }}>
                          {req.image ? (
                            <img src={cdnImage(req.image, 140)} alt="" style={{ maxWidth: '52px', maxHeight: '52px', objectFit: 'contain' }} />
                          ) : (
                            req.emoji || '📦'
                          )}
                        </div>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 900, fontSize: '1.02rem', color: '#0f172a' }}>{req.name}</span>
                            <span
                              style={{
                                padding: '2px 8px',
                                borderRadius: '6px',
                                fontSize: '0.74rem',
                                fontWeight: 800,
                                backgroundColor: req.status === 'Approved' ? '#dcfce7' : req.status === 'Rejected' ? '#fee2e2' : '#fef3c7',
                                color: req.status === 'Approved' ? '#166534' : req.status === 'Rejected' ? '#b91c1c' : '#92400e',
                              }}
                            >
                              {req.status}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.84rem', color: '#334155', fontWeight: 700, marginTop: '4px' }}>
                            MRP: ₹{req.mrp} {req.qnty ? `• Pack: ${req.qnty}` : ''} {req.brand ? `• Brand: ${req.brand}` : ''} {req.category ? `• ${req.category}` : ''}
                          </div>
                          <div style={{ fontSize: '0.8rem', color: '#0f766e', fontWeight: 800, marginTop: '4px' }}>
                            {req.barcode ? `🔫 Barcode: ${req.barcode}` : 'No barcode provided'}
                          </div>
                          <div style={{ fontSize: '0.76rem', color: '#64748b', marginTop: '4px' }}>
                            🏪 From: <strong>{req.shopId?.name || 'Unknown Shop'}</strong> {req.shopId?.phone ? `(${req.shopId.phone})` : ''} • {new Date(req.createdAt).toLocaleString()}
                          </div>
                          {req.notes && (
                            <div style={{ fontSize: '0.78rem', color: '#475569', marginTop: '4px', fontStyle: 'italic' }}>
                              Note: "{req.notes}"
                            </div>
                          )}
                          {req.status === 'Rejected' && req.rejectionReason && (
                            <div style={{ fontSize: '0.78rem', color: '#b91c1c', fontWeight: 700, marginTop: '4px' }}>
                              Rejection reason: {req.rejectionReason}
                            </div>
                          )}
                        </div>
                      </div>

                      {req.status === 'Pending' && !isEditing && (
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleApprove(req)}
                            style={{ padding: '8px 14px', backgroundColor: '#16a34a', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, cursor: isBusy ? 'wait' : 'pointer' }}
                          >
                            {isBusy ? '⏳...' : '✅ Approve & Add to Catalog'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => startEdit(req)}
                            style={{ padding: '8px 12px', backgroundColor: '#2563eb', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}
                          >
                            ✏️ Edit &amp; Approve
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleReject(req)}
                            style={{ padding: '8px 12px', backgroundColor: '#fee2e2', color: '#b91c1c', border: '1px solid #fecaca', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}
                          >
                            ❌ Reject
                          </button>
                        </div>
                      )}
                    </div>

                    {isEditing && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleApprove(req, {
                            ...editForm,
                            mrp: Number(editForm.mrp),
                            searchTags: editForm.searchTags
                              ? editForm.searchTags.split(',').map(s => s.trim()).filter(Boolean)
                              : [],
                          });
                        }}
                        style={{ marginTop: '14px', padding: '14px', backgroundColor: '#fff', borderRadius: '10px', border: '1.5px solid #3b82f6', display: 'flex', flexDirection: 'column', gap: '10px' }}
                      >
                        <div style={{ fontWeight: 800, color: '#1e3a8a', fontSize: '0.88rem' }}>
                          ✏️ Review / Edit Details Before Adding to Master Catalog
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: '10px' }}>
                          <input required type="text" placeholder="Product Name *" value={editForm.name} onChange={e => setEditForm({ ...editForm, name: e.target.value })} style={inputStyle} />
                          <BrandSelect
                            value={editForm.brand}
                            onChange={(val) => setEditForm({ ...editForm, brand: val })}
                            products={products}
                            style={inputStyle}
                            placeholder="Brand (Search or add)"
                          />
                          <select value={editForm.category} onChange={e => setEditForm({ ...editForm, category: e.target.value })} style={inputStyle}>
                            <option value="">Select Category</option>
                            {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                          </select>
                          <SubCategorySelect
                            category={editForm.category}
                            value={editForm.subCategory}
                            onChange={(val) => setEditForm({ ...editForm, subCategory: val })}
                            products={products}
                            style={inputStyle}
                            placeholder="Select Sub Category"
                          />
                          <input required type="number" step="any" min="0.01" placeholder="MRP (₹) *" value={editForm.mrp} onChange={e => setEditForm({ ...editForm, mrp: e.target.value })} style={inputStyle} />
                          <input type="text" placeholder="Pack Size (e.g. 100g)" value={editForm.qnty} onChange={e => setEditForm({ ...editForm, qnty: e.target.value })} style={inputStyle} />
                          <input type="text" placeholder="Barcode" value={editForm.barcode} onChange={e => setEditForm({ ...editForm, barcode: e.target.value })} style={inputStyle} />
                          <input type="text" placeholder="Emoji" value={editForm.emoji} onChange={e => setEditForm({ ...editForm, emoji: e.target.value })} style={inputStyle} />
                          <input type="text" placeholder="Search Tags (comma separated)" value={editForm.searchTags} onChange={e => setEditForm({ ...editForm, searchTags: e.target.value })} style={inputStyle} />
                        </div>
                        <ExtraCategoryTags
                          primaryCategory={editForm.category}
                          primarySubCategory={editForm.subCategory}
                          extraCategories={editForm.extraCategories || []}
                          extraSubCategories={editForm.extraSubCategories || []}
                          onChangeExtraCategories={(next) => setEditForm({ ...editForm, extraCategories: next })}
                          onChangeExtraSubCategories={(next) => setEditForm({ ...editForm, extraSubCategories: next })}
                          categories={CATEGORIES}
                          products={products}
                          disabled={isBusy}
                        />
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', padding: '10px', backgroundColor: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                          {editForm.image ? (
                            <div style={{ position: 'relative', width: '48px', height: '48px', borderRadius: '8px', border: '1px solid #cbd5e1', backgroundColor: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, overflow: 'hidden' }}>
                              <img src={cdnImage(editForm.image, 120)} onError={handleImageError} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                            </div>
                          ) : null}
                          <input
                            type="text"
                            placeholder="Image URL (Optional — or upload from desktop)"
                            value={editForm.image}
                            onChange={e => setEditForm({ ...editForm, image: e.target.value })}
                            style={{ ...inputStyle, flex: '1 1 220px' }}
                          />
                          <label
                            style={{
                              cursor: isUploadingEditImg ? 'wait' : 'pointer',
                              padding: '9px 14px',
                              backgroundColor: isUploadingEditImg ? '#94a3b8' : '#0f766e',
                              color: '#fff',
                              borderRadius: '8px',
                              fontSize: '0.84rem',
                              fontWeight: 800,
                              whiteSpace: 'nowrap',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                            }}
                          >
                            {isUploadingEditImg ? '⏳ Uploading...' : '📁 Upload from Desktop'}
                            <input
                              type="file"
                              accept="image/*"
                              onChange={handleEditImageUpload}
                              disabled={isUploadingEditImg || isBusy}
                              style={{ display: 'none' }}
                            />
                          </label>
                          {editForm.image && (
                            <button
                              type="button"
                              onClick={() => setEditForm({ ...editForm, image: '' })}
                              disabled={isUploadingEditImg}
                              title="Remove image"
                              style={{ padding: '9px 10px', backgroundColor: '#fee2e2', color: '#b91c1c', border: '1px solid #fecaca', borderRadius: '8px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' }}
                            >
                              ✕ Clear
                            </button>
                          )}
                        </div>
                        <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                          <button type="button" onClick={() => setEditingId(null)} disabled={isUploadingEditImg} style={{ padding: '8px 14px', backgroundColor: '#f1f5f9', border: 'none', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}>
                            Cancel
                          </button>
                          <button type="submit" disabled={isBusy || isUploadingEditImg} style={{ padding: '8px 16px', backgroundColor: (isBusy || isUploadingEditImg) ? '#94a3b8' : '#16a34a', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, cursor: (isBusy || isUploadingEditImg) ? 'wait' : 'pointer' }}>
                            {isUploadingEditImg ? 'Uploading Image...' : isBusy ? 'Saving...' : '✅ Save & Add to Master Catalog'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div style={{ background: '#fff', borderRadius: '16px', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
          <h3 style={{ padding: '20px', margin: 0, borderBottom: '1px solid #e2e8f0', color: '#0f172a', fontWeight: '900' }}>User Product Requests</h3>

          {customerRequests.length === 0 ? (
            <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>No customer requests yet.</div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', color: '#475569' }}>
                    <th style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0' }}>Product Name</th>
                    <th style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0' }}>Brand</th>
                    <th style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0' }}>User</th>
                    <th style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0' }}>Target Shop</th>
                    <th style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0' }}>Pincode</th>
                    <th style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0' }}>Date</th>
                    <th style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0' }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {customerRequests.map(req => (
                    <tr key={req._id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '12px 16px', fontWeight: 'bold', color: '#0f172a' }}>{req.productName}</td>
                      <td style={{ padding: '12px 16px', color: '#334155' }}>{req.brand || '-'}</td>
                      <td style={{ padding: '12px 16px', color: '#334155' }}>
                        {req.userId ? (
                          <div>
                            <div>{req.userId.name || "Customer"}</div>
                            <div style={{ fontSize: '0.8rem', color: '#64748b' }}>{req.userId.phone}</div>
                          </div>
                        ) : 'Unknown'}
                      </td>
                      <td style={{ padding: '12px 16px', color: '#334155' }}>
                        {req.shopId ? req.shopId.name : <span style={{ color: '#94a3b8', fontStyle: 'italic' }}>Any shop</span>}
                      </td>
                      <td style={{ padding: '12px 16px', color: '#64748b' }}>{req.pincode || '-'}</td>
                      <td style={{ padding: '12px 16px', color: '#64748b' }}>{new Date(req.createdAt).toLocaleDateString()}</td>
                      <td style={{ padding: '12px 16px' }}>
                        <span style={{
                          background: req.status === 'Added' ? '#dcfce7' : '#fef3c7',
                          color: req.status === 'Added' ? '#166534' : '#92400e',
                          padding: '4px 8px', borderRadius: '6px', fontSize: '0.8rem', fontWeight: 'bold'
                        }}>
                          {req.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const inputStyle = {
  padding: '9px 10px',
  border: '1px solid #cbd5e1',
  borderRadius: '8px',
  fontSize: '0.86rem',
  width: '100%',
  boxSizing: 'border-box',
};
