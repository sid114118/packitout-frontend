import React, { useState, useMemo, useEffect } from 'react';
import { cdnImage } from '../../utils/cloudinaryUrl.js';

function ProductThumb({ image, name, size = 44 }) {
  const [imgBroken, setImgBroken] = useState(false);

  useEffect(() => {
    setImgBroken(false);
  }, [image]);

  return (
    <div
      style={{
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: '8px',
        backgroundColor: '#f8fafc',
        border: '1px solid #e2e8f0',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        flexShrink: 0,
        padding: '3px',
        boxSizing: 'border-box',
      }}
    >
      {image && !imgBroken ? (
        <img
          src={cdnImage(image, size * 2)}
          alt={name || 'Product'}
          loading="lazy"
          decoding="async"
          onError={() => setImgBroken(true)}
          style={{ width: '100%', height: '100%', objectFit: 'contain' }}
        />
      ) : (
        <svg
          width={Math.round(size * 0.52)}
          height={Math.round(size * 0.52)}
          viewBox="0 0 24 24"
          fill="none"
          stroke="#94a3b8"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
          <path d="m3.3 7 8.7 5 8.7-5" />
          <path d="M12 22V12" />
        </svg>
      )}
    </div>
  );
}

export default function ParchiTab({
  parchiRequests,
  selectedParchi,
  setSelectedParchi,
  parchiBill,
  setParchiBill,
  handleAddToBill,
  handleSendBill,
  shopData,
  isInventoryLoading = false,
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [customerPhoneInput, setCustomerPhoneInput] = useState("");
  const [isSending, setIsSending] = useState(false);

  useEffect(() => {
    setCustomerPhoneInput(selectedParchi?.customerPhone || "");
  }, [selectedParchi]);

  // Real shop inventory items only
  const validInventory = useMemo(() => {
    return (shopData?.inventory || []).filter(
      (i) => i && i.product && typeof i.product === 'object' && i.product._id && i.product.name
    );
  }, [shopData?.inventory]);

  const billQtyByProductId = useMemo(() => {
    const map = new Map();
    for (const item of parchiBill) {
      const pid = String(item.productId || item._id || '');
      if (pid) map.set(pid, item.qty || 1);
    }
    return map;
  }, [parchiBill]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return validInventory
        .filter((i) => i.inStock !== false)
        .slice(0, 24);
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    const inStockMatches = [];
    const outOfStockMatches = [];
    for (const inv of validInventory) {
      const p = inv.product;
      const tagsStr = Array.isArray(p.searchTags) ? p.searchTags.join(' ') : (p.searchTags || '');
      const hay = `${p.name || ''} ${p.brand || ''} ${p.category || ''} ${p.subCategory || ''} ${p.qnty || ''} ${p.barcode || ''} ${tagsStr}`.toLowerCase();
      if (tokens.every((t) => hay.includes(t))) {
        if (inv.inStock === false) {
          outOfStockMatches.push(inv);
        } else {
          inStockMatches.push(inv);
        }
        if (inStockMatches.length + outOfStockMatches.length >= 40) break;
      }
    }
    return [...inStockMatches, ...outOfStockMatches].slice(0, 40);
  }, [validInventory, searchQuery]);

  // --- 🛠️ CART MANAGEMENT HELPERS ---
  const updateItemQty = (itemId, change) => {
    setParchiBill((prev) =>
      prev.flatMap((item) => {
        if (String(item.productId || item._id) !== String(itemId)) return [item];
        const newQty = item.qty + change;
        return newQty > 0 ? [{ ...item, qty: newQty }] : [];
      })
    );
  };

  const removeItem = (itemId) => {
    setParchiBill((prev) =>
      prev.filter((item) => String(item.productId || item._id) !== String(itemId))
    );
  };

  const onSendClick = async () => {
    if (parchiBill.length === 0 || isSending) return;
    setIsSending(true);
    try {
      const ok = await handleSendBill(customerPhoneInput);
      if (ok) setSearchQuery("");
    } finally {
      setIsSending(false);
    }
  };

  const billTotal = parchiBill.reduce((sum, i) => sum + (Number(i.price || 0) * Number(i.qty || 1)), 0);

  return (
    <div>
      {/* --- PENDING PARCHI LIST --- */}
      <h3 style={{ marginTop: 0, color: '#0f172a', fontSize: '1.4rem' }}>Pending Parchi Lists</h3>

      {parchiRequests.length === 0 ? (
        <div style={{ padding: '60px 20px', textAlign: 'center', backgroundColor: 'white', borderRadius: '16px', color: '#94a3b8', border: '2px dashed #cbd5e1' }}>
          <span style={{ fontSize: '3.5rem' }}>📭</span>
          <h3 style={{ color: '#475569', margin: '10px 0 5px 0' }}>All Caught Up!</h3>
          <p style={{ margin: 0, fontSize: '0.9rem' }}>No pending parchis right now.</p>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '15px' }}>
          {parchiRequests.map((req) => (
            <div key={req._id} style={{ backgroundColor: 'white', padding: '20px', borderRadius: '16px', boxShadow: '0 4px 15px rgba(0,0,0,0.03)', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '15px', marginBottom: '15px' }}>
                <div style={{ width: '50px', height: '50px', borderRadius: '10px', backgroundColor: '#f1f5f9', overflow: 'hidden', flexShrink: 0 }}>
                  <img src={cdnImage(req.imageUrl, 150)} alt="Parchi Thumbnail" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                </div>
                <div>
                  <div style={{ fontWeight: '800', color: '#0f172a', fontSize: '1.1rem' }}>{req.customerName || "Customer"}</div>
                  {req.customerPhone && (
                    <div style={{ fontSize: '0.78rem', color: '#16a34a', fontWeight: '700' }}>
                      WhatsApp: {req.customerPhone}
                    </div>
                  )}
                  <div style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: '500' }}>
                    Uploaded at {new Date(req.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </div>
                </div>
              </div>
              <button
                onClick={() => setSelectedParchi(req)}
                style={{ width: '100%', backgroundColor: '#0f172a', color: 'white', border: 'none', padding: '12px', borderRadius: '10px', fontWeight: 'bold', cursor: 'pointer', transition: '0.2s', fontSize: '0.95rem' }}
              >
                Process List ➡️
              </button>
            </div>
          ))}
        </div>
      )}

      {/* --------------------------------------------------- */}
      {/* 🚀 FULL-SCREEN PARCHI PROCESSING WORKSPACE          */}
      {/* --------------------------------------------------- */}
      {selectedParchi && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#f8fafc', zIndex: 10000, display: 'flex', flexDirection: 'column', animation: 'fadeIn 0.2s ease-out' }}>

          <style>{`@keyframes fadeIn { from { opacity: 0; transform: scale(0.98); } to { opacity: 1; transform: scale(1); } }`}</style>

          {/* 🔝 WORKSPACE HEADER */}
          <div style={{ padding: '15px 25px', backgroundColor: '#0f172a', color: 'white', display: 'flex', justifyContent: 'space-between', alignItems: 'center', boxShadow: '0 4px 15px rgba(0,0,0,0.1)', zIndex: 10 }}>
            <div>
              <span style={{ fontSize: '0.75rem', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 'bold' }}>DIGITAL POS TERMINAL</span>
              <h2 style={{ margin: 0, fontSize: '1.3rem', color: '#f8fafc' }}>
                Building Bill for <span style={{ color: '#38bdf8' }}>{selectedParchi.customerName || "Customer"}</span>
                {selectedParchi.customerPhone && (
                  <span style={{ fontSize: '0.85rem', color: '#86efac', marginLeft: '10px', fontWeight: '700' }}>
                    ({selectedParchi.customerPhone})
                  </span>
                )}
              </h2>
            </div>
            <button
              onClick={() => { setSelectedParchi(null); setParchiBill([]); setSearchQuery(""); }}
              style={{ background: 'rgba(255,255,255,0.1)', border: 'none', color: 'white', width: '40px', height: '40px', borderRadius: '50%', fontSize: '1.2rem', cursor: 'pointer', display: 'flex', justifyContent: 'center', alignItems: 'center', transition: 'background 0.2s' }}
            >
              ✕
            </button>
          </div>

          {/* 🔀 MAIN SPLIT SCREEN */}
          <div style={{ display: 'flex', flex: 1, overflow: 'hidden', flexDirection: window.innerWidth < 1024 ? 'column' : 'row' }}>

            {/* 📸 LEFT SIDE: DARK MODE IMAGE VIEWER */}
            <div style={{ flex: '1 1 42%', backgroundColor: '#1e293b', padding: '20px', display: 'flex', flexDirection: 'column', overflowY: 'auto', borderRight: '1px solid #334155' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
                <h4 style={{ margin: 0, color: '#e2e8f0', fontSize: '1.1rem' }}>Original List</h4>
                <a href={selectedParchi.imageUrl} target="_blank" rel="noreferrer" style={{ fontSize: '0.85rem', color: '#38bdf8', textDecoration: 'none', backgroundColor: 'rgba(56, 189, 248, 0.1)', padding: '6px 12px', borderRadius: '20px', fontWeight: 'bold' }}>
                  Open Full Size ↗
                </a>
              </div>
              <div style={{ flex: 1, display: 'flex', justifyContent: 'center', alignItems: 'flex-start' }}>
                <img src={cdnImage(selectedParchi.imageUrl, 800)} alt="Parchi" decoding="async" style={{ maxWidth: '100%', borderRadius: '12px', boxShadow: '0 10px 30px rgba(0,0,0,0.5)' }} />
              </div>
            </div>

            {/* 💻 RIGHT SIDE: POS SYSTEM */}
            <div style={{ flex: '1 1 58%', display: 'flex', flexDirection: 'column', backgroundColor: '#f8fafc', minHeight: 0 }}>

              {/* --- TOP HALF: INVENTORY SEARCH & TAP --- */}
              <div style={{ padding: '16px 20px', backgroundColor: 'white', borderBottom: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', height: '50%', minHeight: 0 }}>

                {/* 🔍 SEARCH BAR */}
                <div style={{ position: 'relative', marginBottom: '10px' }}>
                  <span style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', fontSize: '1.1rem' }}>🔍</span>
                  <input
                    type="text"
                    placeholder={`Search your ${validInventory.length} shop items by name, brand, or barcode...`}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    style={{ width: '100%', padding: '12px 38px 12px 42px', borderRadius: '12px', border: '2px solid #e2e8f0', fontSize: '0.98rem', boxSizing: 'border-box', outline: 'none', transition: 'border-color 0.2s', backgroundColor: '#f8fafc', fontWeight: 600 }}
                    onFocus={(e) => { e.target.style.borderColor = '#3b82f6'; }}
                    onBlur={(e) => { e.target.style.borderColor = '#e2e8f0'; }}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label="Clear search"
                      style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: '#e2e8f0', border: 'none', color: '#475569', width: '24px', height: '24px', borderRadius: '50%', cursor: 'pointer', fontWeight: 800, fontSize: '0.75rem' }}
                    >
                      ✕
                    </button>
                  )}
                </div>

                {/* 📦 REAL SHOP INVENTORY GRID */}
                <div className="hide-scroll" style={{ flex: 1, overflowY: 'auto', alignContent: 'flex-start' }}>
                  {isInventoryLoading && validInventory.length === 0 ? (
                    <div style={{ padding: '40px 20px', textAlign: 'center', color: '#64748b', fontWeight: 600 }}>
                      Loading your store inventory...
                    </div>
                  ) : searchResults.length === 0 ? (
                    <div style={{ padding: '36px 20px', color: '#94a3b8', fontSize: '0.95rem', textAlign: 'center', backgroundColor: '#f8fafc', borderRadius: '12px', border: '1px dashed #ef4444' }}>
                      {searchQuery.trim()
                        ? <>No items in your shop inventory matching <strong>"{searchQuery}"</strong></>
                        : <>Your store has no active inventory items yet.</>}
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(155px, 1fr))', gap: '10px', paddingBottom: '10px' }}>
                      {searchResults.map((item) => {
                        const p = item.product;
                        const pid = String(p._id);
                        const price = Number(item.sellingPrice || p.mrp || 0);
                        const mrp = Number(p.mrp || price);
                        const isOutOfStock = item.inStock === false;
                        const qtyInBill = billQtyByProductId.get(pid) || 0;

                        return (
                          <button
                            key={pid}
                            type="button"
                            disabled={isOutOfStock}
                            onClick={() => handleAddToBill(item)}
                            style={{
                              padding: '10px',
                              backgroundColor: isOutOfStock ? '#f8fafc' : qtyInBill > 0 ? '#f0fdf4' : 'white',
                              border: qtyInBill > 0 ? '2px solid #16a34a' : '1px solid #cbd5e1',
                              borderRadius: '12px',
                              cursor: isOutOfStock ? 'not-allowed' : 'pointer',
                              opacity: isOutOfStock ? 0.6 : 1,
                              display: 'flex',
                              flexDirection: 'column',
                              justifyContent: 'space-between',
                              textAlign: 'left',
                              gap: '6px',
                              position: 'relative',
                              transition: 'all 0.1s',
                              boxShadow: '0 2px 4px rgba(0,0,0,0.02)',
                            }}
                          >
                            {qtyInBill > 0 && (
                              <span style={{ position: 'absolute', top: '6px', right: '6px', backgroundColor: '#16a34a', color: 'white', fontSize: '0.68rem', fontWeight: 900, padding: '2px 7px', borderRadius: '999px' }}>
                                ×{qtyInBill}
                              </span>
                            )}
                            {isOutOfStock && (
                              <span style={{ position: 'absolute', top: '6px', right: '6px', backgroundColor: '#fee2e2', color: '#b91c1c', fontSize: '0.65rem', fontWeight: 800, padding: '2px 6px', borderRadius: '999px' }}>
                                Out of Stock
                              </span>
                            )}

                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <ProductThumb image={p.image} name={p.name} size={42} />
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#0f172a', lineHeight: 1.2, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                                  {p.name}
                                </div>
                                {(p.qnty || p.brand) && (
                                  <div style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 600, marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {[p.brand, p.qnty].filter(Boolean).join(' • ')}
                                  </div>
                                )}
                              </div>
                            </div>

                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                              <span style={{ fontSize: '0.88rem', fontWeight: 900, color: isOutOfStock ? '#94a3b8' : '#15803d' }}>
                                ₹{price}
                                {mrp > price && (
                                  <span style={{ color: '#94a3b8', textDecoration: 'line-through', fontSize: '0.7rem', marginLeft: '4px', fontWeight: 600 }}>
                                    ₹{mrp}
                                  </span>
                                )}
                              </span>
                              {!isOutOfStock && (
                                <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#0284c7', backgroundColor: '#e0f2fe', padding: '2px 7px', borderRadius: '6px' }}>
                                  + Add
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* --- BOTTOM HALF: LIVE CART --- */}
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0 }}>

                {/* 🛒 CART LIST */}
                <div className="hide-scroll" style={{ flex: 1, padding: '16px 20px', overflowY: 'auto', backgroundColor: '#f8fafc' }}>
                  <h4 style={{ margin: '0 0 12px 0', color: '#0f172a', fontSize: '1.05rem', borderBottom: '2px solid #e2e8f0', paddingBottom: '8px' }}>
                    Current Bill ({parchiBill.reduce((s, i) => s + (i.qty || 1), 0)} items)
                  </h4>

                  {parchiBill.length === 0 ? (
                    <div style={{ color: '#94a3b8', fontSize: '0.95rem', fontStyle: 'italic', textAlign: 'center', marginTop: '30px' }}>
                      Your bill is empty. Tap items above to add them.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {parchiBill.map((item) => {
                        const rowKey = String(item.productId || item._id);
                        return (
                          <div key={rowKey} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'white', padding: '10px 12px', borderRadius: '12px', boxShadow: '0 2px 5px rgba(0,0,0,0.02)', border: '1px solid #e2e8f0', gap: '10px' }}>
                            <ProductThumb image={item.image} name={item.name} size={36} />

                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontWeight: '700', color: '#1e293b', fontSize: '0.9rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {item.name}
                              </div>
                              <div style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: '600' }}>
                                {item.qnty ? `${item.qnty} • ` : ''}₹{item.price} each
                              </div>
                            </div>

                            {/* 🎛️ CART CONTROLS */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <button onClick={() => updateItemQty(rowKey, -1)} style={cartBtnStyle}>-</button>
                              <span style={{ fontWeight: '800', minWidth: '20px', textAlign: 'center' }}>{item.qty}</span>
                              <button onClick={() => updateItemQty(rowKey, 1)} style={cartBtnStyle}>+</button>
                            </div>

                            <div style={{ minWidth: '60px', textAlign: 'right', fontWeight: '900', color: '#0f172a', fontSize: '1rem' }}>
                              ₹{item.price * item.qty}
                            </div>

                            <button onClick={() => removeItem(rowKey)} style={{ background: '#fee2e2', color: '#ef4444', border: 'none', width: '30px', height: '30px', borderRadius: '8px', cursor: 'pointer', display: 'flex', justifyContent: 'center', alignItems: 'center', fontSize: '0.9rem', flexShrink: 0 }}>
                              ✕
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 💳 CHECKOUT FOOTER */}
                <div style={{ padding: '14px 20px', backgroundColor: 'white', borderTop: '1px solid #e2e8f0', boxShadow: '0 -10px 20px rgba(0,0,0,0.02)', zIndex: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginBottom: '10px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 220px' }}>
                      <span style={{ fontSize: '0.78rem', fontWeight: 800, color: '#475569', whiteSpace: 'nowrap' }}>
                        WhatsApp No:
                      </span>
                      <input
                        type="tel"
                        placeholder={selectedParchi?.customerPhone ? selectedParchi.customerPhone : "Customer 10-digit WhatsApp (optional)"}
                        value={customerPhoneInput}
                        onChange={(e) => setCustomerPhoneInput(e.target.value)}
                        style={{ flex: 1, padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.85rem', fontWeight: 700, outline: 'none', minWidth: '150px' }}
                      />
                    </div>

                    <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px' }}>
                      <span style={{ fontSize: '0.9rem', fontWeight: 'bold', color: '#64748b', textTransform: 'uppercase' }}>Total</span>
                      <span style={{ fontSize: '1.75rem', fontWeight: '900', color: '#10b981', lineHeight: '1' }}>
                        ₹{billTotal}
                      </span>
                    </div>
                  </div>

                  <button
                    onClick={onSendClick}
                    disabled={parchiBill.length === 0 || isSending}
                    style={{
                      width: '100%',
                      padding: '15px',
                      backgroundColor: parchiBill.length > 0 && !isSending ? '#0c831f' : '#cbd5e1',
                      color: 'white',
                      border: 'none',
                      borderRadius: '12px',
                      fontSize: '1.08rem',
                      fontWeight: '900',
                      cursor: parchiBill.length > 0 && !isSending ? 'pointer' : 'not-allowed',
                      boxShadow: parchiBill.length > 0 && !isSending ? '0 8px 20px rgba(12, 131, 31, 0.25)' : 'none',
                      transition: 'all 0.2s',
                    }}
                  >
                    {isSending
                      ? "Sending Bill & Opening WhatsApp..."
                      : parchiBill.length > 0
                        ? "Send Digital Bill & Open WhatsApp 🚀"
                        : "Add items to send bill"}
                  </button>
                </div>

              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Helper style for the + and - cart buttons
const cartBtnStyle = {
  width: '30px',
  height: '30px',
  borderRadius: '8px',
  border: '1px solid #cbd5e1',
  backgroundColor: '#f8fafc',
  color: '#0f172a',
  fontWeight: 'bold',
  fontSize: '1.1rem',
  cursor: 'pointer',
  display: 'flex',
  justifyContent: 'center',
  alignItems: 'center',
};
