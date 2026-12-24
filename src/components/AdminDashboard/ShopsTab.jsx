import React, { useState } from 'react';
import { adminFetch } from '../../utils/api.js';
import { useToast } from '../../ui/DialogProvider.jsx';

export default function ShopsTab({ shops, shopForm, setShopForm, handleShopSubmit, isSavingShop = false, editingShopId, startEditingShop, cancelEditShop, onShopsChanged }) {
  const toast = useToast();
  const [togglingKey, setTogglingKey] = useState(null);

  const handleQuickTogglePermission = async (shop, field, label) => {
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
        toast(`${label} ${nextVal ? 'ENABLED' : 'DISABLED'} for ${shop.name}!`);
        if (onShopsChanged) onShopsChanged();
      }
    } catch {
      toast('Network error while updating shop permission', 'error');
    }
    setTogglingKey(null);
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
        <h3 style={{ color: '#0f172a', margin: 0 }}>
          {editingShopId ? "✏️ Edit Shop Partner" : "🏪 Register New Shop Partner"}
        </h3>
        {editingShopId && (
          <button 
            type="button"
            disabled={isSavingShop}
            onClick={cancelEditShop} 
            style={{ 
              backgroundColor: isSavingShop ? '#94a3b8' : '#ef4444', 
              color: 'white', 
              border: 'none', 
              padding: '8px 16px', 
              borderRadius: '8px', 
              cursor: isSavingShop ? 'not-allowed' : 'pointer', 
              fontWeight: 'bold' 
            }}
          >
            Cancel Edit
          </button>
        )}
      </div>

      <form onSubmit={handleShopSubmit} style={{ backgroundColor: 'white', padding: '25px', borderRadius: '12px', boxShadow: '0 4px 6px rgba(0,0,0,0.05)', marginBottom: '30px', border: editingShopId ? '2px solid #3b82f6' : 'none' }}>
        
        <h4 style={sectionTitleStyle}>1. Basic Login Details</h4>
        <div style={gridStyle}>
          <input required type="text" placeholder="Store Name (e.g., Gupta General Store)" value={shopForm.name} onChange={e => setShopForm({...shopForm, name: e.target.value})} style={inputStyle} />
          <input required type="text" placeholder="Phone Number (Login ID)" value={shopForm.phone} onChange={e => setShopForm({...shopForm, phone: e.target.value})} style={inputStyle} />
          <input required={!editingShopId} type="text" placeholder={editingShopId ? "New Password (leave blank to keep current)" : "Password"} value={shopForm.password} onChange={e => setShopForm({...shopForm, password: e.target.value})} style={inputStyle} />
          <input type="text" placeholder="Store Image URL" value={shopForm.shopImage} onChange={e => setShopForm({...shopForm, shopImage: e.target.value})} style={inputStyle} />
        </div>

        <h4 style={sectionTitleStyle}>2. Location & Operations</h4>
        <div style={gridStyle}>
          <input required type="text" placeholder="Pincode" value={shopForm.pincode} onChange={e => setShopForm({...shopForm, pincode: e.target.value})} style={inputStyle} />
          <input type="text" placeholder="Operating Hours (e.g., 9AM - 10PM)" value={shopForm.operatingHours} onChange={e => setShopForm({...shopForm, operatingHours: e.target.value})} style={inputStyle} />
          <textarea placeholder="Full Store Address" value={shopForm.fullAddress} onChange={e => setShopForm({...shopForm, fullAddress: e.target.value})} style={{ ...inputStyle, gridColumn: '1 / -1', minHeight: '60px' }} />
        </div>

        <h4 style={sectionTitleStyle}>3. Legal & Compliance (Recommended)</h4>
        <div style={gridStyle}>
          <input type="text" placeholder="Owner Name" value={shopForm.ownerName} onChange={e => setShopForm({...shopForm, ownerName: e.target.value})} style={inputStyle} />
          <input type="text" placeholder="FSSAI License No." value={shopForm.fssai} onChange={e => setShopForm({...shopForm, fssai: e.target.value})} style={inputStyle} />
          <input type="text" placeholder="GST Number" value={shopForm.gst} onChange={e => setShopForm({...shopForm, gst: e.target.value})} style={inputStyle} />
          <input type="text" placeholder="PAN Number" value={shopForm.panNumber} onChange={e => setShopForm({...shopForm, panNumber: e.target.value})} style={inputStyle} />
        </div>

        <h4 style={sectionTitleStyle}>4. App Settings & SaaS Feature Permissions</h4>
        <div style={gridStyle}>
          <select value={shopForm.inventoryMode} onChange={e => setShopForm({...shopForm, inventoryMode: e.target.value})} style={inputStyle}>
            <option value="manual">Inventory Mode: Manual Toggle (In/Out of Stock)</option>
            <option value="stock_count">Inventory Mode: Strict Number Counting (SaaS Mode)</option>
          </select>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', ...inputStyle, gridColumn: '1 / -1' }}>
            <input 
              type="checkbox" 
              checked={shopForm.canAddMasterProducts || false} 
              onChange={e => setShopForm({...shopForm, canAddMasterProducts: e.target.checked})} 
              style={{ transform: 'scale(1.2)' }}
            />
            <span style={{ fontWeight: 'bold', color: '#475569' }}>✨ Allow this shop to add custom products to the Master Catalog</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', ...inputStyle, gridColumn: '1 / -1', backgroundColor: shopForm.canUseBarcodeScanner ? '#eff6ff' : '#fff', borderColor: shopForm.canUseBarcodeScanner ? '#3b82f6' : '#cbd5e1' }}>
            <input 
              type="checkbox" 
              checked={shopForm.canUseBarcodeScanner || false} 
              onChange={e => setShopForm({...shopForm, canUseBarcodeScanner: e.target.checked})} 
              style={{ transform: 'scale(1.2)' }}
            />
            <span style={{ fontWeight: 'bold', color: '#1e3a8a' }}>🔫 Enable Barcode Scanner (USB / Bluetooth Gun + Camera Scan + Scan-to-Link)</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', ...inputStyle, gridColumn: '1 / -1', backgroundColor: shopForm.canReassignBarcode ? '#fffbeb' : '#fff', borderColor: shopForm.canReassignBarcode ? '#f59e0b' : '#cbd5e1' }}>
            <input 
              type="checkbox" 
              checked={shopForm.canReassignBarcode || false} 
              onChange={e => setShopForm({...shopForm, canReassignBarcode: e.target.checked})} 
              style={{ transform: 'scale(1.2)' }}
            />
            <span style={{ fontWeight: 'bold', color: '#92400e' }}>🔄 Allow Replacing Wrong Barcodes (Unlink / Reassign existing barcode to another product)</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', ...inputStyle, gridColumn: '1 / -1', backgroundColor: shopForm.canRequestCatalogItems !== false ? '#f0fdfa' : '#fff', borderColor: shopForm.canRequestCatalogItems !== false ? '#14b8a6' : '#cbd5e1' }}>
            <input 
              type="checkbox" 
              checked={shopForm.canRequestCatalogItems !== false} 
              onChange={e => setShopForm({...shopForm, canRequestCatalogItems: e.target.checked})} 
              style={{ transform: 'scale(1.2)' }}
            />
            <span style={{ fontWeight: 'bold', color: '#0f766e' }}>📩 Allow Send New Item + Barcode to Admin</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', ...inputStyle, gridColumn: '1 / -1', backgroundColor: shopForm.canEditMrp !== false ? '#fffbeb' : '#fff', borderColor: shopForm.canEditMrp !== false ? '#f59e0b' : '#cbd5e1' }}>
            <input 
              type="checkbox" 
              checked={shopForm.canEditMrp !== false} 
              onChange={e => setShopForm({...shopForm, canEditMrp: e.target.checked})} 
              style={{ transform: 'scale(1.2)' }}
            />
            <span style={{ fontWeight: 'bold', color: '#92400e' }}>🏷️ Allow Change Global MRP (Old/New MRP Update)</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', ...inputStyle, gridColumn: '1 / -1', backgroundColor: shopForm.canUseCombos !== false ? '#fff7ed' : '#fff', borderColor: shopForm.canUseCombos !== false ? '#f97316' : '#cbd5e1' }}>
            <input 
              type="checkbox" 
              checked={shopForm.canUseCombos !== false} 
              onChange={e => setShopForm({...shopForm, canUseCombos: e.target.checked})} 
              style={{ transform: 'scale(1.2)' }}
            />
            <span style={{ fontWeight: 'bold', color: '#c2410c' }}>🎁 Enable Combos Offers Tab (Shop Dashboard)</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', ...inputStyle, gridColumn: '1 / -1', backgroundColor: shopForm.canUseCounterPos ? '#ecfdf5' : '#fff', borderColor: shopForm.canUseCounterPos ? '#10b981' : '#cbd5e1' }}>
            <input 
              type="checkbox" 
              checked={shopForm.canUseCounterPos || false} 
              onChange={e => setShopForm({...shopForm, canUseCounterPos: e.target.checked})} 
              style={{ transform: 'scale(1.2)' }}
            />
            <span style={{ fontWeight: 'bold', color: '#065f46' }}>⚡ Enable Fast Counter POS Billing (Walk-in Counter Billing + Offline-to-Online Customer Converter)</span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', ...inputStyle, gridColumn: '1 / -1', backgroundColor: shopForm.coinsRedeemEnabled !== false ? '#fffbeb' : '#fff', borderColor: shopForm.coinsRedeemEnabled !== false ? '#f59e0b' : '#cbd5e1' }}>
            <input 
              type="checkbox" 
              checked={shopForm.coinsRedeemEnabled !== false} 
              onChange={e => setShopForm({...shopForm, coinsRedeemEnabled: e.target.checked})} 
              style={{ transform: 'scale(1.2)' }}
            />
            <span style={{ fontWeight: 'bold', color: '#92400e' }}>🪙 Allow Coin Discounts (Customers can redeem coins at this shop)</span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', ...inputStyle, gridColumn: '1 / -1', backgroundColor: shopForm.coinsEarnEnabled !== false ? '#fffbeb' : '#fff', borderColor: shopForm.coinsEarnEnabled !== false ? '#f59e0b' : '#cbd5e1' }}>
            <input 
              type="checkbox" 
              checked={shopForm.coinsEarnEnabled !== false} 
              onChange={e => setShopForm({...shopForm, coinsEarnEnabled: e.target.checked})} 
              style={{ transform: 'scale(1.2)' }}
            />
            <span style={{ fontWeight: 'bold', color: '#92400e' }}>🎁 Award Loyalty Coins (Customers earn coins on orders at this shop)</span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', ...inputStyle, gridColumn: '1 / -1', backgroundColor: shopForm.deliveryEnabledByAdmin ? '#f0fdf4' : '#fff', borderColor: shopForm.deliveryEnabledByAdmin ? '#16a34a' : '#cbd5e1' }}>
            <input 
              type="checkbox" 
              checked={shopForm.deliveryEnabledByAdmin || false} 
              onChange={e => setShopForm({...shopForm, deliveryEnabledByAdmin: e.target.checked})} 
              style={{ transform: 'scale(1.2)' }}
            />
            <span style={{ fontWeight: 'bold', color: '#166534' }}>🛵 Allow Home Delivery Feature (Admin Verified & Approved)</span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', ...inputStyle, gridColumn: '1 / -1', backgroundColor: shopForm.canUseDeliveryStaff ? '#eff6ff' : '#fff', borderColor: shopForm.canUseDeliveryStaff ? '#2563eb' : '#cbd5e1' }}>
            <input 
              type="checkbox" 
              checked={shopForm.canUseDeliveryStaff || false} 
              onChange={e => setShopForm({...shopForm, canUseDeliveryStaff: e.target.checked})} 
              style={{ transform: 'scale(1.2)' }}
            />
            <span style={{ fontWeight: 'bold', color: '#1e40af' }}>👥 Allow Delivery Staff & Rider Login Portal (Add Riders, Track Cash & History)</span>
          </label>

          {shopForm.deliveryEnabledByAdmin && (
            <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', background: '#f8fafc', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
              <div>
                <label style={{ fontSize: '0.78rem', fontWeight: 'bold', color: '#475569', display: 'block', marginBottom: '4px' }}>Min Order for Delivery (₹)</label>
                <input 
                  type="number" 
                  min="0"
                  value={shopForm.deliveryMinOrder ?? 0}
                  onChange={e => setShopForm({...shopForm, deliveryMinOrder: Number(e.target.value) || 0})}
                  style={inputStyle}
                  placeholder="e.g. 199"
                />
              </div>
              <div>
                <label style={{ fontSize: '0.78rem', fontWeight: 'bold', color: '#475569', display: 'block', marginBottom: '4px' }}>Delivery Fee (₹)</label>
                <input 
                  type="number" 
                  min="0"
                  value={shopForm.deliveryFee ?? 0}
                  onChange={e => setShopForm({...shopForm, deliveryFee: Number(e.target.value) || 0})}
                  style={inputStyle}
                  placeholder="0 for free"
                />
              </div>
              <div>
                <label style={{ fontSize: '0.78rem', fontWeight: 'bold', color: '#475569', display: 'block', marginBottom: '4px' }}>Max Distance (KM)</label>
                <input 
                  type="number" 
                  min="1"
                  max="20"
                  value={shopForm.deliveryMaxDistanceKm ?? 3}
                  onChange={e => setShopForm({...shopForm, deliveryMaxDistanceKm: Number(e.target.value) || 3})}
                  style={inputStyle}
                  placeholder="e.g. 3"
                />
              </div>
              <div>
                <label style={{ fontSize: '0.78rem', fontWeight: 'bold', color: '#475569', display: 'block', marginBottom: '4px' }}>Estimated Time (Mins)</label>
                <input 
                  type="number" 
                  min="5"
                  value={shopForm.deliveryEstimatedMins ?? 30}
                  onChange={e => setShopForm({...shopForm, deliveryEstimatedMins: Number(e.target.value) || 30})}
                  style={inputStyle}
                  placeholder="e.g. 30"
                />
              </div>
            </div>
          )}
        </div>

        <button 
          type="submit" 
          disabled={isSavingShop}
          style={{ 
            width: '100%', 
            padding: '15px', 
            marginTop: '15px', 
            backgroundColor: isSavingShop ? '#94a3b8' : (editingShopId ? '#3b82f6' : '#10b981'), 
            color: 'white', 
            border: 'none', 
            borderRadius: '8px', 
            fontWeight: 'bold', 
            fontSize: '1.1rem', 
            cursor: isSavingShop ? 'not-allowed' : 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px'
          }}
        >
          {isSavingShop ? (
            <>
              <div className="pio-spinner" style={{ width: '18px', height: '18px', border: '2px solid white', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
              <span>Saving Shop...</span>
            </>
          ) : (
            editingShopId ? "💾 Save Shop Updates" : "🏪 Register Shop Partner"
          )}
        </button>
      </form>

      {/* SHOP PREVIEW CARDS */}
      <h3 style={{ color: '#0f172a', marginBottom: '15px' }}>Active Partners ({shops.length})</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '15px' }}>
        {shops.map(shop => {
          const isTogglingScanner = togglingKey === `${shop._id}_canUseBarcodeScanner`;
          const isTogglingPos = togglingKey === `${shop._id}_canUseCounterPos`;
          const isTogglingDelivery = togglingKey === `${shop._id}_deliveryEnabledByAdmin`;
          const isTogglingDeliveryStaff = togglingKey === `${shop._id}_canUseDeliveryStaff`;
          const isTogglingCoinRedeem = togglingKey === `${shop._id}_coinsRedeemEnabled`;
          const isTogglingCoinEarn = togglingKey === `${shop._id}_coinsEarnEnabled`;
          return (
            <div key={shop._id} style={{ backgroundColor: 'white', padding: '15px', borderRadius: '10px', boxShadow: '0 2px 4px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div>
                <strong style={{ fontSize: '1.1rem', color: '#0f172a' }}>{shop.name}</strong>
                <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '2px', fontFamily: 'monospace' }}>ID: {shop._id}</div>
                <div style={{ fontSize: '0.85rem', color: '#64748b', marginTop: '4px' }}>📍 {shop.pincode} | 📞 {shop.phone}</div>
                <div style={{ margin: '10px 0', padding: '8px', backgroundColor: '#f8fafc', borderRadius: '6px', fontSize: '0.8rem', color: '#475569' }}>
                  <div><strong>FSSAI:</strong> {shop.fssai || 'Not Provided'}</div>
                  <div><strong>Inventory:</strong> {shop.inventoryMode === 'stock_count' ? '📊 Strict Count' : '🔘 Manual Toggle'}</div>
                  {shop.canAddMasterProducts && (
                    <div style={{ marginTop: '5px', color: '#16a34a', fontWeight: 'bold' }}>✅ Can Add Master Products</div>
                  )}

                  {/* 1-Click Barcode Scanner Toggle */}
                  <div style={{ marginTop: '6px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: '6px', borderTop: '1px dashed #e2e8f0' }}>
                    <span style={{ fontWeight: 'bold', color: shop.canUseBarcodeScanner ? '#1d4ed8' : '#64748b' }}>
                      🔫 Scanner: {shop.canUseBarcodeScanner ? 'ENABLED' : 'OFF'}
                    </span>
                    <button
                      type="button"
                      disabled={isTogglingScanner}
                      onClick={() => handleQuickTogglePermission(shop, 'canUseBarcodeScanner', '🔫 Barcode Scanner')}
                      style={{
                        padding: '4px 10px',
                        borderRadius: '6px',
                        border: 'none',
                        fontWeight: 'bold',
                        fontSize: '0.75rem',
                        cursor: isTogglingScanner ? 'wait' : 'pointer',
                        backgroundColor: shop.canUseBarcodeScanner ? '#fee2e2' : '#dbeafe',
                        color: shop.canUseBarcodeScanner ? '#b91c1c' : '#1e40af',
                      }}
                    >
                      {isTogglingScanner ? '...' : (shop.canUseBarcodeScanner ? 'Turn OFF' : 'Enable 🔫')}
                    </button>
                  </div>

                  {/* 1-Click Counter POS Toggle */}
                  <div style={{ marginTop: '6px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: '6px', borderTop: '1px dashed #e2e8f0' }}>
                    <span style={{ fontWeight: 'bold', color: shop.canUseCounterPos ? '#047857' : '#64748b' }}>
                      ⚡ Counter POS: {shop.canUseCounterPos ? 'ENABLED' : 'OFF'}
                    </span>
                    <button
                      type="button"
                      disabled={isTogglingPos}
                      onClick={() => handleQuickTogglePermission(shop, 'canUseCounterPos', '⚡ Counter POS')}
                      style={{
                        padding: '4px 10px',
                        borderRadius: '6px',
                        border: 'none',
                        fontWeight: 'bold',
                        fontSize: '0.75rem',
                        cursor: isTogglingPos ? 'wait' : 'pointer',
                        backgroundColor: shop.canUseCounterPos ? '#fee2e2' : '#dcfce7',
                        color: shop.canUseCounterPos ? '#b91c1c' : '#15803d',
                      }}
                    >
                      {isTogglingPos ? '...' : (shop.canUseCounterPos ? 'Turn OFF' : 'Enable ⚡')}
                    </button>
                  </div>

                  {/* 1-Click Coin Discount & Earn Toggles */}
                  <div style={{ marginTop: '6px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: '6px', borderTop: '1px dashed #e2e8f0' }}>
                    <span style={{ fontWeight: 'bold', color: shop.coinsRedeemEnabled !== false ? '#b45309' : '#64748b' }}>
                      🪙 Coin Discount: {shop.coinsRedeemEnabled !== false ? 'ON' : 'OFF'}
                    </span>
                    <button
                      type="button"
                      disabled={isTogglingCoinRedeem}
                      onClick={() => handleQuickTogglePermission(shop, 'coinsRedeemEnabled', '🪙 Coin Discount')}
                      style={{
                        padding: '4px 10px',
                        borderRadius: '6px',
                        border: 'none',
                        fontWeight: 'bold',
                        fontSize: '0.75rem',
                        cursor: isTogglingCoinRedeem ? 'wait' : 'pointer',
                        backgroundColor: shop.coinsRedeemEnabled !== false ? '#fee2e2' : '#fef3c7',
                        color: shop.coinsRedeemEnabled !== false ? '#b91c1c' : '#92400e',
                      }}
                    >
                      {isTogglingCoinRedeem ? '...' : (shop.coinsRedeemEnabled !== false ? 'Turn OFF' : 'Enable 🪙')}
                    </button>
                  </div>

                  <div style={{ marginTop: '6px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: '6px', borderTop: '1px dashed #e2e8f0' }}>
                    <span style={{ fontWeight: 'bold', color: shop.coinsEarnEnabled !== false ? '#b45309' : '#64748b' }}>
                      🎁 Coin Reward: {shop.coinsEarnEnabled !== false ? 'ON' : 'OFF'}
                    </span>
                    <button
                      type="button"
                      disabled={isTogglingCoinEarn}
                      onClick={() => handleQuickTogglePermission(shop, 'coinsEarnEnabled', '🎁 Coin Reward')}
                      style={{
                        padding: '4px 10px',
                        borderRadius: '6px',
                        border: 'none',
                        fontWeight: 'bold',
                        fontSize: '0.75rem',
                        cursor: isTogglingCoinEarn ? 'wait' : 'pointer',
                        backgroundColor: shop.coinsEarnEnabled !== false ? '#fee2e2' : '#fef3c7',
                        color: shop.coinsEarnEnabled !== false ? '#b91c1c' : '#92400e',
                      }}
                    >
                      {isTogglingCoinEarn ? '...' : (shop.coinsEarnEnabled !== false ? 'Turn OFF' : 'Enable 🎁')}
                    </button>
                  </div>

                  {/* 1-Click Home Delivery Toggle */}
                  <div style={{ marginTop: '6px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: '6px', borderTop: '1px dashed #e2e8f0' }}>
                    <div>
                      <span style={{ fontWeight: 'bold', color: shop.deliveryEnabledByAdmin ? '#166534' : '#64748b', fontSize: '0.82rem' }}>
                        🛵 Delivery: {shop.deliveryEnabledByAdmin ? 'ALLOWED' : 'DISABLED'}
                      </span>
                      {shop.deliveryEnabledByAdmin && (
                        <div style={{ fontSize: '0.7rem', color: shop.deliveryActive ? '#16a34a' : '#d97706', fontWeight: 'bold' }}>
                          {shop.deliveryActive ? '🟢 Live (Shop Active)' : '🟡 Paused (Shop OFF)'}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={isTogglingDelivery}
                      onClick={() => handleQuickTogglePermission(shop, 'deliveryEnabledByAdmin', '🛵 Home Delivery')}
                      style={{
                        padding: '4px 10px',
                        borderRadius: '6px',
                        border: 'none',
                        fontWeight: 'bold',
                        fontSize: '0.75rem',
                        cursor: isTogglingDelivery ? 'wait' : 'pointer',
                        backgroundColor: shop.deliveryEnabledByAdmin ? '#fee2e2' : '#dcfce7',
                        color: shop.deliveryEnabledByAdmin ? '#b91c1c' : '#15803d',
                      }}
                    >
                      {isTogglingDelivery ? '...' : (shop.deliveryEnabledByAdmin ? 'Disable 🛵' : 'Allow 🛵')}
                    </button>
                  </div>

                  {/* 1-Click Delivery Staff / Rider Portal Toggle */}
                  <div style={{ marginTop: '6px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: '6px', borderTop: '1px dashed #e2e8f0' }}>
                    <span style={{ fontWeight: 'bold', color: shop.canUseDeliveryStaff ? '#1e40af' : '#64748b', fontSize: '0.82rem' }}>
                      👥 Delivery Staff: {shop.canUseDeliveryStaff ? `ON (${shop.deliveryPartners?.length || 0})` : 'LOCKED'}
                    </span>
                    <button
                      type="button"
                      disabled={isTogglingDeliveryStaff}
                      onClick={() => handleQuickTogglePermission(shop, 'canUseDeliveryStaff', '👥 Delivery Staff')}
                      style={{
                        padding: '4px 10px',
                        borderRadius: '6px',
                        border: 'none',
                        fontWeight: 'bold',
                        fontSize: '0.75rem',
                        cursor: isTogglingDeliveryStaff ? 'wait' : 'pointer',
                        backgroundColor: shop.canUseDeliveryStaff ? '#fee2e2' : '#dbeafe',
                        color: shop.canUseDeliveryStaff ? '#b91c1c' : '#1e40af',
                      }}
                    >
                      {isTogglingDeliveryStaff ? '...' : (shop.canUseDeliveryStaff ? 'Disable 👥' : 'Allow 👥')}
                    </button>
                  </div>
                </div>
              </div>
              <button onClick={() => startEditingShop(shop)} style={{ width: '100%', padding: '8px', backgroundColor: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}>
                ✏️ Edit Partner Info
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const sectionTitleStyle = { color: '#10b981', marginTop: '20px', borderBottom: '1px solid #e2e8f0', paddingBottom: '8px', fontSize: '1rem' };
const gridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '15px' };
const inputStyle = { padding: '10px', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '0.9rem', width: '100%', boxSizing: 'border-box' };
