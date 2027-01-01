import React, { useState, useEffect } from 'react';
import { useToast, useConfirm } from './ui/DialogProvider.jsx';
import { adminFetch, clearAdminToken } from './utils/api.js';
import { CANONICAL_CATEGORIES } from './utils/adminProductHelpers.js';
import ProductsTab from './components/AdminDashboard/ProductsTab';
import CatalogCleanupTab from './components/AdminDashboard/CatalogCleanupTab.jsx';
import ShopsTab from './components/AdminDashboard/ShopsTab';
import ShopPermissionsTab from './components/AdminDashboard/ShopPermissionsTab';
import DeliveryStaffTab from './components/AdminDashboard/DeliveryStaffTab.jsx';
import UsersTab from './components/AdminDashboard/UsersTab';
import GlobalOrdersTab from './components/AdminDashboard/GlobalOrdersTab';
import LiveOpsTab from './components/AdminDashboard/LiveOpsTab';
import AdminParchiManager from './components/AdminDashboard/AdminParchiManager'; // 🌟 Your Master POS!
import ComplaintsTab from './components/AdminDashboard/ComplaintsTab';
import MissedSearchesTab from './components/AdminDashboard/MissedSearchesTab';
import BrandRankingTab from './components/AdminDashboard/BrandRankingTab';
import AnalyticsTab from './components/AdminDashboard/AnalyticsTab';
import AdminRequestsTab from './components/AdminDashboard/AdminRequestsTab.jsx';
import CampaignsTab from './components/AdminDashboard/CampaignsTab.jsx';
import CoinsTab from './components/AdminDashboard/CoinsTab.jsx';
import StorageHealthTab from './components/AdminDashboard/StorageHealthTab.jsx';
import ZeepzyWordmark from './ui/ZeepzyWordmark.jsx';

export default function AdminDashboard({ onExit }) {
  const toast = useToast();
  const confirmDialog = useConfirm();
  const [activeTab, setActiveTab] = useState("shops");
  
  const [products, setProducts] = useState([]);
  const [shops, setShops] = useState([]);
  const [users, setUsers] = useState([]);
  const [orders, setOrders] = useState([]);
  const [globalParchis, setGlobalParchis] = useState([]); 
  const [loading, setLoading] = useState(true);

  const initialProductForm = { 
    name: "", brand: "", category: "", subCategory: "", extraCategories: [], extraSubCategories: [], barcode: "", mrp: "", qnty: "", emoji: "", image: "", searchTags: "", 
    description: "", manufacturer: "", energy: "", protein: "", carbs: "", sugar: "", fat: "",
    itemGroupId: "", relatedProducts: [], substitutes: [] 
  };
  const [form, setForm] = useState(initialProductForm);
  const [editingProductId, setEditingProductId] = useState(null); 
  const [isSavingProduct, setIsSavingProduct] = useState(false);
  const [isSavingShop, setIsSavingShop] = useState(false); 
  
  const initialShopForm = { 
    name: "", phone: "", password: "", pincode: "",
    ownerName: "", fullAddress: "", operatingHours: "", shopImage: "",
    fssai: "", gst: "", panNumber: "", inventoryMode: "manual", canAddMasterProducts: false, canUseBarcodeScanner: false, canReassignBarcode: false, canUseCounterPos: false,
    canUseCombos: true, canRequestCatalogItems: true, canEditMrp: true,
    coinsRedeemEnabled: true, coinsEarnEnabled: true,
    deliveryEnabledByAdmin: false, deliveryActive: false, deliveryMinOrder: 0, deliveryFee: 0, deliveryMaxDistanceKm: 3, deliveryEstimatedMins: 30,
    canUseDeliveryStaff: false
  };
  const [shopForm, setShopForm] = useState(initialShopForm);
  const [editingShopId, setEditingShopId] = useState(null);

  const [userForm, setUserForm] = useState({ name: "", phone: "", password: "", pincode: "" });

  const BASE_URL = (import.meta.env.VITE_API_BASE || "https://darkslategrey-snail-415133.hostingersite.com");
  const CATEGORIES = CANONICAL_CATEGORIES;

  useEffect(() => {
    let cancelled = false;
    fetchData(cancelled);
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Keep the global orders board live so the stalled-order alarm in
  // GlobalOrdersTab actually sees new orders without the admin re-clicking the tab.
  useEffect(() => {
    if (activeTab !== "orders") return;
    const poll = setInterval(async () => {
      try {
        const res = await adminFetch(`/orders`);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data)) setOrders(data);
        }
      } catch (err) { /* swallow — next tick will retry */ }
    }, 15000);
    return () => clearInterval(poll);
  }, [activeTab]);

  // Defensive: every list endpoint now returns an array on success. If the
  // server returns an error object (or anything non-array), default to [].
  // Old behaviour was to store the error object as state, then crash on .map().
  const safeArray = async (res) => {
    if (!res || !res.ok) return [];
    try {
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    } catch { return []; }
  };

  const fetchData = async (cancelled = false) => {
    setLoading(true);
    try {
      let result = null;
      if (activeTab === "products" || activeTab === "cleanup") {
        result = await safeArray(await fetch(`${BASE_URL}/master-products`));
        if (!cancelled) setProducts(result);
      } else if (activeTab === "requests" && products.length === 0) {
        result = await safeArray(await fetch(`${BASE_URL}/master-products`));
        if (!cancelled) setProducts(result);
      } else if (activeTab === "shops" || activeTab === "permissions") {
        // GET /shops is admin-gated (used to leak phone/upi/fssai/gst/pan to
        // every unauthenticated visitor). Send the admin token.
        result = await safeArray(await adminFetch(`/shops`));
        if (!cancelled) setShops(result);
      } else if (activeTab === "users") {
        result = await safeArray(await adminFetch(`/users`));
        if (!cancelled) setUsers(result);
      } else if (activeTab === "orders") {
        result = await safeArray(await adminFetch(`/orders`));
        if (!cancelled) setOrders(result);
      } else if (activeTab === "parchis") {
        result = await safeArray(await adminFetch(`/admin/all-parchis`));
        if (!cancelled) setGlobalParchis(result);
      }
    } catch (err) { console.log(err); }
    if (!cancelled) setLoading(false);
  };

  const handleLogout = () => {
    clearAdminToken();
    if (onExit) onExit();
  };

  // --- UPGRADED PRODUCT LOGIC --- 
  const handleProductSubmit = async (e) => {
    e.preventDefault(); 
    if (isSavingProduct) return;
    setIsSavingProduct(true);

    try {
      // searchTags is a comma-separated string in the form but the backend
      // expects an array — normalise here so /master-products/* stores the
      // tags as a proper array (the tag-based search in SearchPage was
      // silently returning no matches because of this).
      const payload = {
        ...form,
        searchTags: typeof form.searchTags === 'string'
          ? form.searchTags.split(',').map(s => s.trim()).filter(Boolean)
          : (Array.isArray(form.searchTags) ? form.searchTags : []),
      };
      const endpoint = editingProductId ? `/master-products/${editingProductId}` : `/master-products`;
      const method = editingProductId ? "PATCH" : "POST";

      let res = await adminFetch(endpoint, {
        method,
        body: JSON.stringify(payload),
      });

      if (res.status === 409) {
        const conflictData = await res.json().catch(() => ({}));
        if (conflictData.existingProduct) {
          const ok = await confirmDialog({
            title: 'Barcode Already Linked',
            message: `Barcode "${payload.barcode}" is currently assigned to "${conflictData.existingProduct.name}"${conflictData.existingProduct.qnty ? ` (${conflictData.existingProduct.qnty})` : ''}.\n\nReplace/move this barcode to "${payload.name}" instead?`,
            confirmText: 'Replace Barcode',
          });
          if (!ok) return;
          res = await adminFetch(endpoint, {
            method,
            body: JSON.stringify({ ...payload, replaceExistingBarcode: true }),
          });
        } else {
          return toast(conflictData.error || "Barcode conflict", 'error');
        }
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        return toast(errData.error || (editingProductId ? "Failed to update product" : "Failed to create product"), 'error');
      }
      toast(editingProductId ? "Product updated!" : "New product added to master catalog!");

      setForm(initialProductForm);
      setEditingProductId(null);
      fetchData();
    } catch (err) {
      console.error(err);
      toast("Failed to save product. Check your connection.", 'error');
    } finally {
      setIsSavingProduct(false);
    }
  };

  const startEditingProduct = (product) => {
    setForm({
      name: product.name || "",
      brand: product.brand || "",
      category: product.category || "",
      subCategory: product.subCategory || "",
      extraCategories: Array.isArray(product.extraCategories) ? product.extraCategories : [],
      extraSubCategories: Array.isArray(product.extraSubCategories) ? product.extraSubCategories : [],
      barcode: product.barcode || "",
      mrp: product.mrp || "",
      qnty: product.qnty || "",
      emoji: product.emoji || "",
      image: product.image || "",
      searchTags: Array.isArray(product.searchTags) ? product.searchTags.join(', ') : (product.searchTags || ""),
      description: product.description || "",
      manufacturer: product.manufacturer || "",
      energy: product.energy || "",
      protein: product.protein || "",
      carbs: product.carbs || "",
      sugar: product.sugar || "",
      fat: product.fat || "",
      itemGroupId: product.itemGroupId || "",
      relatedProducts: product.relatedProducts || [],
      substitutes: product.substitutes || []
    });
    setEditingProductId(product._id);
    window.scrollTo({ top: 0, behavior: 'smooth' }); 
  };

  const cancelEditProduct = () => { 
    setForm(initialProductForm); 
    setEditingProductId(null); 
  };

  // --- SHOP LOGIC ---
  const handleShopSubmit = async (e) => {
    e.preventDefault();
    if (isSavingShop) return;
    setIsSavingShop(true);
    try {
      if (editingShopId) {
        const res = await adminFetch(`/shops/${editingShopId}/admin-edit`, {
          method: "PATCH", body: JSON.stringify(shopForm.password?.trim() ? shopForm : (() => { const p = { ...shopForm }; delete p.password; return p; })()),
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          return toast(errData.error || "Failed to update shop", 'error');
        }
        toast("Shop updated!");
      } else {
        const res = await adminFetch(`/shops`, {
          method: "POST", body: JSON.stringify(shopForm),
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          return toast(errData.error || "Failed to create shop", 'error');
        }
        toast("Shop partner registered!");
      }
      setShopForm(initialShopForm);
      setEditingShopId(null);
      fetchData();
    } catch (err) { toast("Something went wrong.", 'error'); }
    finally {
      setIsSavingShop(false);
    }
  };

  const startEditingShop = (shop) => {
    setShopForm({
      name: shop.name || "", phone: shop.phone || "", password: shop.password || "", pincode: shop.pincode || "",
      ownerName: shop.ownerName || "", fullAddress: shop.fullAddress || "", operatingHours: shop.operatingHours || "", 
      shopImage: shop.shopImage || "", fssai: shop.fssai || "", gst: shop.gst || "", panNumber: shop.panNumber || "", 
      inventoryMode: shop.inventoryMode || "manual", canAddMasterProducts: shop.canAddMasterProducts || false, canUseBarcodeScanner: shop.canUseBarcodeScanner || false, canReassignBarcode: shop.canReassignBarcode || false, canUseCounterPos: shop.canUseCounterPos || false,
      canUseCombos: shop.canUseCombos !== false, canRequestCatalogItems: shop.canRequestCatalogItems !== false, canEditMrp: shop.canEditMrp !== false,
      coinsRedeemEnabled: shop.coinsRedeemEnabled !== false, coinsEarnEnabled: shop.coinsEarnEnabled !== false,
      deliveryEnabledByAdmin: shop.deliveryEnabledByAdmin || false, deliveryActive: shop.deliveryActive || false,
      deliveryMinOrder: shop.deliveryMinOrder || 0, deliveryFee: shop.deliveryFee || 0,
      deliveryMaxDistanceKm: shop.deliveryMaxDistanceKm || 3, deliveryEstimatedMins: shop.deliveryEstimatedMins || 30,
      canUseDeliveryStaff: shop.canUseDeliveryStaff || false
    });
    setEditingShopId(shop._id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const cancelEditShop = () => { setShopForm(initialShopForm); setEditingShopId(null); };

  return (
    <div style={{ backgroundColor: '#f1f5f9', minHeight: '100vh', fontFamily: 'sans-serif', paddingBottom: '50px' }}>
      <nav style={{ backgroundColor: '#0f172a', color: 'white', padding: '12px 25px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'sticky', top: 0, zIndex: 20, boxShadow: '0 2px 10px rgba(0,0,0,0.15)' }}>
        <h2 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '8px', color: '#10b981', fontSize: '1.1rem', fontWeight: 800, letterSpacing: '0.5px' }}>
          <ZeepzyWordmark height={22} />
          <span>ADMIN</span>
        </h2>
        <button onClick={handleLogout} style={{ background: '#ef4444', color: 'white', border: 'none', padding: '6px 14px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.85rem' }}>Logout</button>
      </nav>

      {/* 🌟 FULL-WIDTH TAB NAVIGATION BAR — Fits all 12 tabs with smooth horizontal scroll */}
      <div style={{ backgroundColor: '#1e293b', borderBottom: '1px solid #334155', position: 'sticky', top: '50px', zIndex: 15, padding: '10px 20px', display: 'flex', gap: '8px', overflowX: 'auto', whiteSpace: 'nowrap' }}>
        <button onClick={() => setActiveTab("products")} style={tabButtonStyle(activeTab === "products")}>📦 Catalog</button>
        <button onClick={() => setActiveTab("cleanup")} style={tabButtonStyle(activeTab === "cleanup")}>🧹 Cleanup</button>
        <button onClick={() => setActiveTab("shops")} style={tabButtonStyle(activeTab === "shops")}>🏪 Shops</button>
        <button onClick={() => setActiveTab("permissions")} style={tabButtonStyle(activeTab === "permissions")}>🔐 Permissions</button>
        <button onClick={() => setActiveTab("delivery_staff")} style={{ ...tabButtonStyle(activeTab === "delivery_staff"), backgroundColor: activeTab === "delivery_staff" ? '#0284c7' : '#0c4a6e', color: '#fff', border: '1px solid #38bdf8' }}>🛵 Delivery & Riders</button>
        <button onClick={() => setActiveTab("users")} style={tabButtonStyle(activeTab === "users")}>👤 Users</button>
        <button onClick={() => setActiveTab("orders")} style={tabButtonStyle(activeTab === "orders")}>🛒 Orders</button>
        <button onClick={() => setActiveTab("liveops")} style={tabButtonStyle(activeTab === "liveops")}>🛡️ Live Ops</button>
        <button onClick={() => setActiveTab("parchis")} style={tabButtonStyle(activeTab === "parchis")}>🧾 Master POS</button>
        <button onClick={() => setActiveTab("complaints")} style={tabButtonStyle(activeTab === "complaints")}>📣 Complaints</button>
        <button onClick={() => setActiveTab("requests")} style={tabButtonStyle(activeTab === "requests")}>🛎️ Requests</button>
        <button onClick={() => setActiveTab("campaigns")} style={{ ...tabButtonStyle(activeTab === "campaigns"), backgroundColor: activeTab === "campaigns" ? '#15803d' : '#065f46', color: '#fff', border: '1px solid #34d399' }}>🌍 Campaigns ✨</button>
        <button onClick={() => setActiveTab("missed")} style={tabButtonStyle(activeTab === "missed")}>🔎 Missed Searches</button>
        <button onClick={() => setActiveTab("ranking")} style={tabButtonStyle(activeTab === "ranking")}>🎯 Ranking</button>
        <button onClick={() => setActiveTab("coins")} style={tabButtonStyle(activeTab === "coins")}>🪙 Coins</button>
        <button onClick={() => setActiveTab("storage")} style={{ ...tabButtonStyle(activeTab === "storage"), backgroundColor: activeTab === "storage" ? '#0d9488' : '#134e4a', color: '#fff', border: '1px solid #2dd4bf' }}>💾 DB Storage</button>
        <button onClick={() => setActiveTab("analytics")} style={tabButtonStyle(activeTab === "analytics")}>📈 Analytics</button>
      </div>

      <div style={{ padding: '30px' }}>
        {loading ? <div style={{ textAlign: 'center', marginTop: '50px', color: '#64748b' }}>Loading data...</div> : (
          <>
            {/* 🔀 ROUTING: This tells React which component to show based on the active tab */}
            {activeTab === "products" && <ProductsTab products={products} form={form} setForm={setForm} handleProductSubmit={handleProductSubmit} isSavingProduct={isSavingProduct} CATEGORIES={CATEGORIES} editingProductId={editingProductId} startEditingProduct={startEditingProduct} cancelEdit={cancelEditProduct} onProductsChanged={fetchData} />}

            {activeTab === "cleanup" && (
              <CatalogCleanupTab
                products={products}
                CATEGORIES={CATEGORIES}
                onCatalogChanged={fetchData}
                onEditProduct={(prod) => {
                  startEditingProduct(prod);
                  setActiveTab("products");
                }}
              />
            )}

            {activeTab === "shops" && <ShopsTab shops={shops} shopForm={shopForm} setShopForm={setShopForm} handleShopSubmit={handleShopSubmit} isSavingShop={isSavingShop} editingShopId={editingShopId} startEditingShop={startEditingShop} cancelEditShop={cancelEditShop} onShopsChanged={fetchData} />}

            {activeTab === "permissions" && <ShopPermissionsTab shops={shops} onShopsChanged={fetchData} />}

            {activeTab === "delivery_staff" && <DeliveryStaffTab onShopsChanged={fetchData} />}

            {activeTab === "users" && <UsersTab users={users} onUsersChanged={fetchData} />}
            
            {/* 🌟 NEW: Render the Orders and Master POS components */}
            {activeTab === "orders" && <GlobalOrdersTab orders={orders} />}

            {activeTab === "liveops" && <LiveOpsTab />}
            
            {activeTab === "parchis" && <AdminParchiManager />}

            {activeTab === "complaints" && <ComplaintsTab />}

            {activeTab === "requests" && <AdminRequestsTab CATEGORIES={CATEGORIES} products={products} />}
            {activeTab === "campaigns" && <CampaignsTab adminToken={localStorage.getItem("packitout_admin_token")} />}
            {activeTab === "missed" && <MissedSearchesTab />}

            {activeTab === "ranking" && <BrandRankingTab />}

            {activeTab === "coins" && <CoinsTab onShopsChanged={fetchData} />}
            {activeTab === "storage" && <StorageHealthTab />}
            
            {activeTab === "analytics" && <AnalyticsTab />}
          </>
        )}
      </div>
    </div>
  );
}

const tabButtonStyle = (isActive) => ({ 
  backgroundColor: isActive ? '#334155' : 'transparent', 
  color: isActive ? '#10b981' : '#94a3b8', 
  border: 'none', 
  padding: '8px 15px', 
  borderRadius: '6px', 
  fontWeight: 'bold', 
  cursor: 'pointer',
  whiteSpace: 'nowrap' // Prevents buttons from squishing on small screens
});
