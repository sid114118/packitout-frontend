import React, { useState, useEffect } from 'react';
import { useToast, useConfirm } from './ui/DialogProvider.jsx';

// 🔗 IMPORTING YOUR WORKERS!
import OrdersTab from './components/ShopDashboard/OrdersTab';
import ParchiTab from './components/ShopDashboard/ParchiTab';
import InventoryTab from './components/ShopDashboard/InventoryTab';
import NotificationBell from './NotificationBell';
// 🌟 IMPORT THE NEW REVIEWS COMPONENT
import ShopReviews from './components/ShopDashboard/ShopReviews';
import ComplaintsTab from './components/ShopDashboard/ComplaintsTab';
import ShopPhotoModal from './components/ShopDashboard/ShopPhotoModal';
import ShopProfileModal from './components/ShopDashboard/ShopProfileModal';
import ShopLocationBanner from './components/ShopDashboard/ShopLocationBanner';
import RequestsTab from './components/ShopDashboard/RequestsTab.jsx';
import CombosTab from './components/ShopDashboard/CombosTab.jsx';
import CounterPosTab from './components/ShopDashboard/CounterPosTab.jsx';
import KhataTab from './components/ShopDashboard/KhataTab.jsx';
import PurchaseStockTab from './components/ShopDashboard/PurchaseStockTab.jsx';
import ReportsTab from './components/ShopDashboard/ReportsTab.jsx';
import DeliveryTeamTab from './components/ShopDashboard/DeliveryTeamTab.jsx';
import { cdnImage } from './utils/cloudinaryUrl.js';
import { shopFetch, BASE_URL } from './utils/api.js';
import { playArrivalBell, useOrderAlarm } from './utils/orderAlarm.js';
import { buildParchiBillWhatsApp, openWhatsAppChat } from './utils/whatsappShare.js';
import {
  isPosDbSupported,
  getLocalInventory,
  getLocalBills,
  getOutboxSummary,
  getSyncMeta,
} from './utils/posDb.js';
import {
  syncShopPosBootstrap,
  flushPosOutbox,
  onPosSyncEvent,
} from './utils/posSync.js';

// ⚡ PERFORMANCE: Cache only lightweight item fields in sessionStorage
// instead of serializing 6+ MB of full MongoDB BSON documents which blocks the main thread.
const toSlimInventoryItem = (item) => ({
  product: {
    _id: item?.product?._id || item?.product,
    name: item?.product?.name,
    brand: item?.product?.brand,
    qnty: item?.product?.qnty,
    mrp: item?.product?.mrp,
    emoji: item?.product?.emoji,
    image: item?.product?.image,
    category: item?.product?.category,
    subCategory: item?.product?.subCategory,
    barcode: item?.product?.barcode,
    ...(Array.isArray(item?.product?.searchTags) && item.product.searchTags.length > 0
      ? { searchTags: item.product.searchTags.slice(0, 12) }
      : {}),
  },
  sellingPrice: item?.sellingPrice,
  purchasePrice: item?.purchasePrice ?? 0,
  stockCount: item?.stockCount ?? 0,
  minStockLevel: item?.minStockLevel ?? 5,
  expiryDate: item?.expiryDate || null,
  gstRate: (item?.gstRate !== null && item?.gstRate !== undefined) ? item.gstRate : null,
  hsnCode: item?.hsnCode || '',
  inStock: item?.inStock,
  isFeatured: item?.isFeatured,
  featuredRank: item?.featuredRank,
});

const cacheSlimInventory = (shopId, inventory) => {
  if (!shopId || !Array.isArray(inventory)) return;
  const key = `shop_inventory_${shopId}`;
  if (inventory.length === 0) {
    try { sessionStorage.removeItem(key); } catch { }
    return;
  }
  const caps = [3000, 1000, 250];
  for (const cap of caps) {
    try {
      const slim = inventory.slice(0, cap).map(toSlimInventoryItem);
      sessionStorage.setItem(key, JSON.stringify(slim));
      return;
    } catch {
      // Retry with smaller cap if sessionStorage quota is tight
    }
  }
};

export default function ShopDashboard({ user, onExit }) {
  const toast = useToast();
  const confirmDialog = useConfirm();
  // --- STATE WITH INSTANT CACHE (0ms First Paint) ---
  const [activeTab, setActiveTab] = useState("orders");
  const [orders, setOrders] = useState(() => {
    try {
      const cached = sessionStorage.getItem(`shop_orders_${user?._id}`);
      return cached ? JSON.parse(cached) : [];
    } catch { return []; }
  });
  const [masterCatalog, setMasterCatalog] = useState(() => {
    try {
      const cached = sessionStorage.getItem(`shop_master_catalog`);
      return cached ? JSON.parse(cached) : [];
    } catch { return []; }
  });
  const [masterCatalogTotal, setMasterCatalogTotal] = useState(() => {
    try {
      const cached = sessionStorage.getItem(`shop_master_catalog_total`);
      return cached ? Number(cached) : 0;
    } catch { return 0; }
  });
  const [isCatalogLoading, setIsCatalogLoading] = useState(() => {
    try {
      const cached = sessionStorage.getItem(`shop_master_catalog`);
      return !cached || JSON.parse(cached).length === 0;
    } catch { return true; }
  });
  const [catalogError, setCatalogError] = useState(null);
  const [isInventoryLoading, setIsInventoryLoading] = useState(() => {
    const inv = user?.inventory;
    if (Array.isArray(inv) && inv.some(i => i && i.product && typeof i.product === 'object' && i.product._id)) {
      return false;
    }
    try {
      const cached = sessionStorage.getItem(`shop_inventory_${user?._id}`);
      return !cached;
    } catch { return true; }
  });
  const [shopData, setShopData] = useState(() => {
    let initial = user;
    try {
      const cached = sessionStorage.getItem(`shop_inventory_${user?._id}`);
      if (cached) {
        const parsedInv = JSON.parse(cached);
        if (Array.isArray(parsedInv) && parsedInv.length > 0) {
          initial = { ...user, inventory: parsedInv };
        }
      }
    } catch { }
    return initial;
  });

  // Safely merge updated shop payloads while always preserving the sessionToken
  // and the populated inventory in memory. The server now returns slim docs for
  // most PATCH endpoints (no inventory populate) so we keep prev.inventory
  // unless the update explicitly includes one.
  const updateShopDataSafe = (updated) => {
    if (!updated) return;
    setShopData(prev => ({
      ...prev,
      ...updated,
      // Keep existing populated inventory if the new payload doesn't include one
      inventory: (updated.inventory && updated.inventory.length > 0) ? updated.inventory : (prev?.inventory ?? []),
      sessionToken: updated.sessionToken || prev?.sessionToken || user?.sessionToken,
    }));
  };

  const [parchiRequests, setParchiRequests] = useState([]);
  const [selectedParchi, setSelectedParchi] = useState(null);
  const [parchiBill, setParchiBill] = useState([]);
  const [photoModalOpen, setPhotoModalOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [khataSummary, setKhataSummary] = useState(null);
  const [khataFocusPhone, setKhataFocusPhone] = useState('');
  const [khataRefreshSignal, setKhataRefreshSignal] = useState(0);
  const [posSyncState, setPosSyncState] = useState(() => ({
    online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
    pendingCount: 0,
    failedCount: 0,
    syncing: false,
    lastSyncAt: null,
    idbSupported: isPosDbSupported(),
    swUpdateReg: null,
  }));
  const [posMetaState, setPosMetaState] = useState({
    todayRegister: null,
    todayKhataCollections: { cash: 0, upi: 0 },
    posStaff: [],
    ownerPinSet: false,
    ownerPosPinHash: '',
    posInvoiceConfig: null,
    suppliers: [],
  });

  const handleManualPosSync = async ({ retryFailed = true } = {}) => {
    if (!shopData?._id) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      toast('You are offline. Bills are safely saved on this device and will sync when internet returns.', 'info');
      return;
    }
    setPosSyncState(prev => ({ ...prev, syncing: true }));
    const res = await flushPosOutbox(shopData, { retryFailed });
    if (res?.authExpired) {
      toast('Session expired. Please log in again to sync offline bills.', 'error');
      setPosSyncState(prev => ({ ...prev, syncing: false }));
      return;
    }
    await syncShopPosBootstrap(shopData);
    const summary = await getOutboxSummary(shopData._id);
    const meta = await getSyncMeta(shopData._id);
    setPosSyncState(prev => ({
      ...prev,
      syncing: false,
      pendingCount: summary.pendingCount,
      failedCount: summary.failedCount,
      lastSyncAt: meta?.lastSyncAt || prev.lastSyncAt,
    }));
    if ((res?.syncedCount || 0) > 0) {
      toast(`✅ Synced ${res.syncedCount} offline item${res.syncedCount > 1 ? 's' : ''}!`);
      fetchOrders();
      fetchKhataSummary();
    } else if (summary.failedCount > 0) {
      toast(`${summary.failedCount} offline item(s) could not sync. Check details in Recent Bills.`, 'error');
    } else {
      toast('All POS data is up to date ✅');
    }
  };

  const handleSafeExit = async () => {
    const unsynced = posSyncState.pendingCount + posSyncState.failedCount;
    if (unsynced > 0) {
      const ok = await confirmDialog({
        title: 'Unsynced Offline Bills!',
        message: `You still have ${unsynced} offline bill(s)/payment(s) waiting to sync to the server. Wait for internet & sync before logging out if possible.`,
        confirmText: 'Logout Anyway',
        danger: true,
      });
      if (!ok) return;
    }
    onExit?.();
  };

  // 🚨 Global pending-order alarm: keeps ringing across POS, Khata, Inventory, etc.
  const pendingOnlineOrdersCount = orders.filter(o => o && o.status === 'Pending').length;
  const orderAlarm = useOrderAlarm(pendingOnlineOrdersCount > 0);

  const fetchKhataSummary = async () => {
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/khata`);
      if (!res.ok) return;
      const data = await res.json();
      if (data?.summary) setKhataSummary(data.summary);
    } catch (err) { console.log(err); }
  };

  const fetchOrders = async () => {
    try {
      const res = await shopFetch(shopData, `/orders/shop/${shopData._id}`);
      if (!res.ok) return;
      const data = await res.json();
      const list = Array.isArray(data) ? data : [];
      setOrders(list);
      try { sessionStorage.setItem(`shop_orders_${shopData._id}`, JSON.stringify(list)); } catch { }
    } catch (err) { console.log(err); }
  };

  const fetchParchis = async () => {
    try {
      const res = await shopFetch(shopData, `/parchis/${shopData._id}`);
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data)) setParchiRequests(data);
    } catch (err) { console.log(err); }
  };

  const refreshShopData = async () => {
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/menu`);
      if (res.ok) {
        const updated = await res.json();
        updateShopDataSafe(updated);
        cacheSlimInventory(shopData._id, updated.inventory);
      }
    } catch (err) {
      console.log(err);
    } finally {
      setIsInventoryLoading(false);
    }
  };

  const fetchMasterCatalog = async () => {
    setCatalogError(null);
    try {
      // ⚡ Safe limit so it loads in ~100ms instead of 40 seconds
      const res = await fetch(`${BASE_URL}/master-products?limit=150`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const items = Array.isArray(data) ? data : (data?.items || []);
      setMasterCatalog(items);
      if (typeof data?.total === 'number') {
        setMasterCatalogTotal(data.total);
        try { sessionStorage.setItem(`shop_master_catalog_total`, String(data.total)); } catch { }
      }
      try { sessionStorage.setItem(`shop_master_catalog`, JSON.stringify(items)); } catch { }
    } catch (err) {
      console.log(err);
      setCatalogError(err.message || "Failed to load catalog");
    } finally {
      setIsCatalogLoading(false);
    }
  };

  // ⚡ Stop sequential waterfall: load Orders, Parchis, Khata, and Menu simultaneously in parallel
  const fetchAllData = () => {
    Promise.allSettled([
      fetchOrders(),
      fetchParchis(),
      fetchKhataSummary(),
      refreshShopData(),
    ]);
    fetchMasterCatalog();
  };

  // --- DATA FETCHING ---
  useEffect(() => {
    fetchAllData();

    // Setup Server-Sent Events for real-time updates instead of polling
    // Native EventSource doesn't support custom headers, so we pass the token in the query string
    const sseUrl = `${BASE_URL}/shop-events/${shopData._id}?token=${shopData.sessionToken || ''}`;
    const eventSource = new EventSource(sseUrl);
    let khataTimeout;
    eventSource.addEventListener('refresh_khata', () => {
      clearTimeout(khataTimeout);
      khataTimeout = setTimeout(() => {
        fetchKhataSummary();
        fetchOrders();
        setKhataRefreshSignal(s => s + 1);
      }, 400);
    });

    let ordersTimeout;
    let parchisTimeout;

    eventSource.addEventListener('refresh_orders', () => {
      clearTimeout(ordersTimeout);
      ordersTimeout = setTimeout(fetchOrders, 500);
    });
    eventSource.addEventListener('order_chat_update', () => {
      clearTimeout(ordersTimeout);
      ordersTimeout = setTimeout(fetchOrders, 400);
    });
    eventSource.addEventListener('customer_arrived', () => {
      playArrivalBell();
      toast("🚨 Customer has reached the counter!", "info");
      clearTimeout(ordersTimeout);
      ordersTimeout = setTimeout(fetchOrders, 200);
    });
    eventSource.addEventListener('refresh_parchis', () => {
      clearTimeout(parchisTimeout);
      parchisTimeout = setTimeout(fetchParchis, 500);
    });

    eventSource.onerror = (err) => {
      console.error("SSE connection error, browser will auto-reconnect.", err);
    };

    // ⚡ Fallback polling (every 10s) so if Hostinger proxy buffers or drops SSE, orders still sync automatically
    const pollInterval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchOrders();
        fetchParchis();
      }
    }, 10000);

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        fetchOrders();
        fetchParchis();
      }
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearTimeout(ordersTimeout);
      clearTimeout(parchisTimeout);
      clearTimeout(khataTimeout);
      clearInterval(pollInterval);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
      eventSource.close();
    };
  }, [shopData._id]);

  // --- LOCAL-FIRST INDEXEDDB HYDRATION & FIFO BACKGROUND SYNC ---
  useEffect(() => {
    const sid = shopData?._id ? String(shopData._id) : '';
    if (!sid) return;
    let cancelled = false;

    const hydrateFromLocalDb = async () => {
      if (!isPosDbSupported()) return;
      const [localInv, localBills, outbox, meta] = await Promise.all([
        getLocalInventory(sid),
        getLocalBills(sid),
        getOutboxSummary(sid),
        getSyncMeta(sid),
      ]);
      if (cancelled) return;

      if (localInv.length > 0) {
        setShopData(prev => {
          if (Array.isArray(prev?.inventory) && prev.inventory.length > 0) return prev;
          setIsInventoryLoading(false);
          return { ...prev, inventory: localInv };
        });
      }

      if (localBills.length > 0) {
        setOrders(prev => {
          const existingKeys = new Set(prev.map(o => String(o?.clientBillId || o?._id || '')));
          const extras = localBills.filter(lb => !existingKeys.has(String(lb?.clientBillId || lb?._id || '')));
          return extras.length > 0 ? [...extras, ...prev] : prev;
        });
      }

      setPosSyncState(prev => ({
        ...prev,
        pendingCount: outbox.pendingCount,
        failedCount: outbox.failedCount,
        lastSyncAt: meta?.lastSyncAt || prev.lastSyncAt,
      }));

      if (meta) {
        setPosMetaState(prev => ({
          todayRegister: meta.todayRegister !== undefined ? meta.todayRegister : prev.todayRegister,
          todayKhataCollections: meta.todayKhataCollections || prev.todayKhataCollections,
          posStaff: meta.shopMeta?.posStaff || prev.posStaff,
          ownerPinSet: meta.shopMeta?.ownerPinSet !== undefined ? Boolean(meta.shopMeta.ownerPinSet) : prev.ownerPinSet,
          ownerPosPinHash: meta.shopMeta?.ownerPosPinHash !== undefined ? meta.shopMeta.ownerPosPinHash : prev.ownerPosPinHash,
          posInvoiceConfig: meta.shopMeta?.posInvoiceConfig || prev.posInvoiceConfig,
          suppliers: Array.isArray(meta.suppliers) ? meta.suppliers : prev.suppliers,
        }));
      }
    };

    hydrateFromLocalDb();
    syncShopPosBootstrap(shopData);

    const unsubscribeSync = onPosSyncEvent((detail) => {
      if (detail?.shopId && String(detail.shopId) !== sid) return;
      if (detail?.authExpired) {
        toast('Session expired. Log in again to sync offline bills.', 'error');
      }
      if (detail?.itemSynced && detail?.type === 'CREATE_POS_BILL' && detail?.order) {
        setOrders(prev => {
          let replaced = false;
          const next = prev.map(o => {
            if ((detail.clientBillId && o?.clientBillId === detail.clientBillId) || String(o?._id) === String(detail.order._id)) {
              replaced = true;
              return { ...detail.order, clientBillId: detail.clientBillId };
            }
            return o;
          });
          return replaced ? next : [detail.order, ...next];
        });
        if (Array.isArray(detail.inventoryUpdates) && detail.inventoryUpdates.length > 0) {
          const patchMap = new Map(detail.inventoryUpdates.map(u => [String(u.productId), u]));
          setShopData(prev => {
            const nextInv = (prev?.inventory || []).map(item => {
              const pid = String(item?.product?._id || item?.product || '');
              const upd = patchMap.get(pid);
              return upd ? { ...item, stockCount: upd.stockCount, inStock: upd.inStock } : item;
            });
            cacheSlimInventory(prev?._id, nextInv);
            return { ...prev, inventory: nextInv };
          });
        }
        fetchKhataSummary();
        setKhataRefreshSignal(s => s + 1);
      } else if (detail?.itemSynced && detail?.type === 'KHATA_RECORD_PAYMENT') {
        fetchKhataSummary();
        fetchOrders();
        setKhataRefreshSignal(s => s + 1);
      } else if (detail?.itemSynced && detail?.type === 'POS_BILL_RETURN' && detail?.order) {
        setOrders(prev => prev.map(o =>
          (String(o?._id) === String(detail.order._id) || (detail.order.clientBillId && o?.clientBillId === detail.order.clientBillId))
            ? detail.order
            : o
        ));
        if (Array.isArray(detail.inventoryUpdates) && detail.inventoryUpdates.length > 0) {
          const patchMap = new Map(detail.inventoryUpdates.map(u => [String(u.productId), u]));
          setShopData(prev => {
            const nextInv = (prev?.inventory || []).map(item => {
              const pid = String(item?.product?._id || item?.product || '');
              const upd = patchMap.get(pid);
              return upd ? { ...item, stockCount: upd.stockCount, inStock: upd.inStock } : item;
            });
            cacheSlimInventory(prev?._id, nextInv);
            return { ...prev, inventory: nextInv };
          });
        }
        fetchKhataSummary();
        setKhataRefreshSignal(s => s + 1);
      } else if (detail?.itemSynced && detail?.type === 'LEARN_POS_ITEM' && detail?.item) {
        const it = detail.item;
        setShopData(prev => {
          const inv = prev?.inventory || [];
          const filtered = inv.filter(x => {
            const pid = String(x?.product?._id || x?.product || '');
            return pid !== String(it.productId) && (!detail.tempProductId || pid !== String(detail.tempProductId));
          });
          const nextInv = [{
            product: {
              _id: it.productId,
              name: it.name,
              brand: it.brand || '',
              category: it.category || '',
              qnty: it.qnty || '1 unit',
              mrp: it.mrp,
              emoji: it.emoji || '🛒',
              image: it.image || '',
              barcode: it.barcode,
              isLocalBarcodeItem: Boolean(it.isLocalBarcodeItem),
            },
            sellingPrice: it.sellingPrice,
            purchasePrice: Number(it.purchasePrice) || 0,
            stockCount: it.stockCount,
            inStock: it.inStock !== false,
            isLocalBarcodeItem: Boolean(it.isLocalBarcodeItem),
          }, ...filtered];
          cacheSlimInventory(prev?._id, nextInv);
          return { ...prev, inventory: nextInv };
        });
      } else if (detail?.itemSynced && detail?.type === 'CASH_REGISTER_ACTION') {
        setPosMetaState(prev => ({
          ...prev,
          ...(detail.todayRegister ? { todayRegister: detail.todayRegister } : {}),
          ...(detail.todayKhataCollections ? { todayKhataCollections: detail.todayKhataCollections } : {}),
        }));
      } else if (detail?.itemSynced && detail?.type === 'PURCHASE_STOCK_IN') {
        if (Array.isArray(detail.inventoryUpdates) && detail.inventoryUpdates.length > 0) {
          const patchMap = new Map(detail.inventoryUpdates.map(u => [String(u.productId), u]));
          setShopData(prev => {
            const nextInv = (prev?.inventory || []).map(item => {
              const pid = String(item?.product?._id || item?.product || '');
              const upd = patchMap.get(pid);
              return upd
                ? {
                  ...item,
                  stockCount: upd.stockCount,
                  inStock: upd.inStock,
                  ...(upd.purchasePrice > 0 ? { purchasePrice: upd.purchasePrice } : {}),
                  ...(upd.sellingPrice > 0 ? { sellingPrice: upd.sellingPrice } : {}),
                  ...(upd.expiryDate ? { expiryDate: upd.expiryDate } : {}),
                }
                : item;
            });
            cacheSlimInventory(prev?._id, nextInv);
            return { ...prev, inventory: nextInv };
          });
        }
        if (detail.supplier) {
          setPosMetaState(prev => ({
            ...prev,
            suppliers: (prev.suppliers || []).map(s => String(s._id) === String(detail.supplier._id) ? detail.supplier : s),
          }));
        }
      }

      if (detail?.bootstrapped) {
        setPosMetaState(prev => ({
          todayRegister: detail.todayRegister !== undefined ? detail.todayRegister : prev.todayRegister,
          todayKhataCollections: detail.todayKhataCollections || prev.todayKhataCollections,
          posStaff: detail.shopMeta?.posStaff || prev.posStaff,
          ownerPinSet: detail.shopMeta?.ownerPinSet !== undefined ? Boolean(detail.shopMeta.ownerPinSet) : prev.ownerPinSet,
          ownerPosPinHash: detail.shopMeta?.ownerPosPinHash !== undefined ? detail.shopMeta.ownerPosPinHash : prev.ownerPosPinHash,
          posInvoiceConfig: detail.shopMeta?.posInvoiceConfig || prev.posInvoiceConfig,
          suppliers: Array.isArray(detail.suppliers) ? detail.suppliers : prev.suppliers,
        }));
      }

      setPosSyncState(prev => ({
        ...prev,
        syncing: detail?.syncing !== undefined ? Boolean(detail.syncing) : prev.syncing,
        pendingCount: detail?.pendingCount !== undefined ? Number(detail.pendingCount) : prev.pendingCount,
        failedCount: detail?.failedCount !== undefined ? Number(detail.failedCount) : prev.failedCount,
        lastSyncAt: detail?.lastSyncAt || prev.lastSyncAt,
      }));
    });

    const onOnline = () => {
      setPosSyncState(prev => ({ ...prev, online: true }));
      syncShopPosBootstrap(shopData);
    };
    const onOffline = () => {
      setPosSyncState(prev => ({ ...prev, online: false, syncing: false }));
    };
    const onSwUpdate = (e) => {
      setPosSyncState(prev => ({ ...prev, swUpdateReg: e?.detail?.registration || null }));
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('ZEEPZY_SW_UPDATE_READY', onSwUpdate);

    const retryTimer = setInterval(async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const summary = await getOutboxSummary(sid);
      if (summary.pendingCount > 0) {
        flushPosOutbox(shopData);
      }
    }, 20000);

    return () => {
      cancelled = true;
      unsubscribeSync();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('ZEEPZY_SW_UPDATE_READY', onSwUpdate);
      clearInterval(retryTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopData?._id]);

  // Warn before closing browser tab if offline bills are still waiting to sync
  useEffect(() => {
    const unsynced = posSyncState.pendingCount + posSyncState.failedCount;
    if (unsynced <= 0) return;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [posSyncState.pendingCount, posSyncState.failedCount]);

  // Shop-scoped fetch — was pulling every order on the platform every 10s and
  // filtering client-side, which leaked other shops' orders and got slower as
  // the platform grew. New endpoint enforces ownership server-side.
  // ⚡ LAZY LOAD: Only fetch master catalog & full inventory when user opens Inventory, POS, Parchis or Combos tabs
  useEffect(() => {
    if (activeTab === "inventory" || activeTab === "pos" || activeTab === "parchis" || activeTab === "combos") {
      if (masterCatalog.length === 0) fetchMasterCatalog();
      if (!shopData.inventory || shopData.inventory.length === 0) refreshShopData();
    }
  }, [activeTab]);

  // Ensure activeTab leaves combos if Admin disables Combos for this shop
  useEffect(() => {
    if (activeTab === "combos" && shopData?.canUseCombos === false) {
      setActiveTab("orders");
    }
  }, [activeTab, shopData?.canUseCombos]);

  // --- LOGIC ---
  // ⚡ FIX #4 — mergeSlimShop: the server now returns a slim shop doc (no
  // populated inventory) for toggle/profile-patch so the response is instant.
  // We merge only the non-inventory fields so the existing populated inventory
  // stays in memory and the UI doesn't flicker.
  const mergeSlimShop = (slim) => {
    if (!slim) return;
    setShopData(prev => ({
      ...prev,
      ...slim,
      // Always keep existing inventory (populated) and sessionToken in memory
      inventory: prev?.inventory ?? slim.inventory ?? [],
      sessionToken: slim.sessionToken || prev?.sessionToken || shopData?.sessionToken,
    }));
  };

  const toggleShopStatus = async () => {
    const newStatus = !shopData.isOpen;
    // ⚡ Optimistic UI: flip instantly, server confirms
    setShopData(prev => ({ ...prev, isOpen: newStatus }));
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}`, {
        method: "PATCH",
        body: JSON.stringify({ isOpen: newStatus })
      });
      if (res.ok) {
        const updated = await res.json();
        mergeSlimShop(updated);
      } else {
        if (res.status === 401) {
          toast("Session expired. Please log in again.", 'error');
          onExit?.();
          return;
        }
        // Revert on failure
        setShopData(prev => ({ ...prev, isOpen: !newStatus }));
        toast("Could not toggle store status.", 'error');
      }
    } catch (err) {
      setShopData(prev => ({ ...prev, isOpen: !newStatus }));
      console.log(err);
    }
  };

  // 🚀 THIS IS THE FIX: IT WILL INSTANTLY UPDATE THE SCREEN OR SCREAM THE ERROR AT YOU
  // Auth: every order mutation now carries the shop's bearer token. Cancel
  // intent is routed to the dedicated /shop-cancel endpoint so coin refunds
  // always fire — never via PATCH.
  const updateOrderStatus = async (orderId, newStatus, extraBody = {}) => {
    const authHeader = shopData.sessionToken ? { "Authorization": `Bearer ${shopData.sessionToken}` } : {};
    const isCancel = /cancel|reject/i.test(newStatus);

    try {
      // 1. Instantly change UI so it feels lightning fast
      setOrders(prev => prev.map(o => o._id === orderId ? { ...o, status: newStatus } : o));

      // 2. Tell the server
      const url = isCancel ? `${BASE_URL}/orders/${orderId}/shop-cancel` : `${BASE_URL}/orders/${orderId}`;
      const method = isCancel ? "POST" : "PATCH";
      const body = isCancel
        ? JSON.stringify({ reason: 'Cancelled by shop' })
        : JSON.stringify({ status: newStatus, ...(extraBody || {}) });

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json", ...authHeader },
        body,
      });

      // 3. Catch server errors
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        toast(errorData.error || "Server rejected the update", 'error');
        fetchOrders(); // Reload actual database state
      }
    } catch (err) {
      console.log(err);
      toast("Network error. Cannot reach server.", 'error');
    }
  };

  // Shop confirms a UPI payment landed in their UPI app. Flips the order's
  // paymentStatus from 'PendingVerification' to 'Paid' server-side and fires
  // a "payment confirmed" push to the customer. Only valid for UPI orders.
  const markOrderPaid = async (orderId) => {
    try {
      setOrders(prev => prev.map(o => o._id === orderId ? { ...o, paymentStatus: 'Paid' } : o));
      const res = await shopFetch(shopData, `/orders/${orderId}/mark-paid`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        toast(errorData.error || 'Could not mark as paid', 'error');
        fetchOrders();
      } else {
        toast('Payment confirmed ✅');
      }
    } catch (err) {
      console.log(err);
      toast('Network error. Cannot reach server.', 'error');
      fetchOrders();
    }
  };

  const handleInventoryUpdate = async (productId, sellingPrice, inStock = true, isFeatured = undefined, featuredRank = undefined, productDoc = null, stockCount = undefined, purchasePrice = undefined, expiryDate = undefined, minStockLevel = undefined, gstRate = undefined, hsnCode = undefined) => {
    const isStockMode = shopData?.inventoryMode === 'stock_count';
    const hasStockVal = stockCount !== undefined && stockCount !== null && stockCount !== '' && Number.isFinite(Number(stockCount));
    const parsedStock = hasStockVal ? Math.max(0, Math.round(Number(stockCount) * 1000) / 1000) : undefined;
    const hasCostVal = purchasePrice !== undefined && purchasePrice !== null && purchasePrice !== '' && Number.isFinite(Number(purchasePrice));
    const parsedCost = hasCostVal ? Math.max(0, Math.round(Number(purchasePrice) * 100) / 100) : undefined;
    const hasExpiryVal = expiryDate !== undefined;
    const parsedExpiry = hasExpiryVal ? (expiryDate || null) : undefined;
    const hasMinStockVal = minStockLevel !== undefined && minStockLevel !== null && minStockLevel !== '';
    const parsedMinStock = hasMinStockVal ? Math.max(0, Math.round(Number(minStockLevel) || 0)) : undefined;
    const hasGstVal = gstRate !== undefined;
    const parsedGstRate = hasGstVal ? ((gstRate === null || gstRate === '') ? null : Number(gstRate)) : undefined;
    const hasHsnVal = hsnCode !== undefined;
    const parsedHsnCode = hasHsnVal ? String(hsnCode || '').trim().toUpperCase().slice(0, 12) : undefined;
    const effectiveInStock = (isStockMode && hasStockVal) ? (parsedStock > 0 ? Boolean(inStock) : false) : Boolean(inStock);

    // ⚡ OPTIMISTIC UI: Update existing item OR insert newly added item instantly in memory!
    setShopData(prev => {
      const inv = prev?.inventory || [];
      let found = false;
      const updatedInv = inv.map(item => {
        const id = item?.product?._id || item?.product;
        if (String(id) === String(productId)) {
          found = true;
          return {
            ...item,
            sellingPrice: Number(sellingPrice),
            inStock: effectiveInStock,
            ...(hasStockVal ? { stockCount: parsedStock } : {}),
            ...(hasCostVal ? { purchasePrice: parsedCost } : {}),
            ...(hasExpiryVal ? { expiryDate: parsedExpiry } : {}),
            ...(hasMinStockVal ? { minStockLevel: parsedMinStock } : {}),
            ...(hasGstVal ? { gstRate: parsedGstRate } : {}),
            ...(hasHsnVal ? { hsnCode: parsedHsnCode } : {}),
            ...(isFeatured !== undefined ? { isFeatured: Boolean(isFeatured) } : {}),
            ...(featuredRank !== undefined ? { featuredRank: Number(featuredRank) } : {}),
          };
        }
        return item;
      });
      if (!found) {
        const resolvedProduct = productDoc || masterCatalog.find(m => String(m?._id) === String(productId));
        if (resolvedProduct && resolvedProduct._id) {
          updatedInv.unshift({
            product: resolvedProduct,
            sellingPrice: Number(sellingPrice),
            purchasePrice: hasCostVal ? parsedCost : 0,
            stockCount: hasStockVal ? parsedStock : 0,
            minStockLevel: hasMinStockVal ? parsedMinStock : 5,
            expiryDate: hasExpiryVal ? parsedExpiry : null,
            gstRate: hasGstVal ? parsedGstRate : null,
            hsnCode: hasHsnVal ? parsedHsnCode : '',
            inStock: effectiveInStock,
            isFeatured: Boolean(isFeatured),
            featuredRank: featuredRank !== undefined ? Number(featuredRank) : 999,
          });
        }
      }
      cacheSlimInventory(shopData._id, updatedInv);
      return { ...prev, inventory: updatedInv };
    });

    try {
      const payload = { productId, sellingPrice: Number(sellingPrice), inStock: effectiveInStock };
      if (hasStockVal) payload.stockCount = parsedStock;
      if (hasCostVal) payload.purchasePrice = parsedCost;
      if (hasExpiryVal) payload.expiryDate = parsedExpiry;
      if (hasMinStockVal) payload.minStockLevel = parsedMinStock;
      if (hasGstVal) payload.gstRate = parsedGstRate;
      if (hasHsnVal) payload.hsnCode = parsedHsnCode;
      if (isFeatured !== undefined) payload.isFeatured = isFeatured;
      if (featuredRank !== undefined) payload.featuredRank = Number(featuredRank);

      const res = await shopFetch(shopData, `/shops/${shopData._id}/inventory`, {
        method: "POST",
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const updated = await res.json().catch(() => ({}));
        if (Array.isArray(updated.inventory)) {
          setShopData(prev => ({ ...prev, inventory: updated.inventory }));
          cacheSlimInventory(shopData._id, updated.inventory);
        }
        toast("Store updated!");
      } else {
        if (res.status === 401) {
          toast("Session expired. Please log in again.", 'error');
          onExit?.();
          return;
        }
        const errorData = await res.json().catch(() => ({}));
        toast(errorData.error || "Failed to update", 'error');
        refreshShopData(); // revert optimistic update
      }
    } catch (err) {
      console.log(err);
      refreshShopData();
    }
  };

  const handleGlobalMrpUpdate = async (productId, newMrp) => {
    const mrpVal = Number(newMrp);
    if (!Number.isFinite(mrpVal) || mrpVal <= 0) {
      toast("Please enter a valid MRP (greater than 0)", "error");
      return false;
    }
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/products/${productId}/mrp`, {
        method: "PATCH",
        body: JSON.stringify({ mrp: mrpVal })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || "Failed to update MRP", "error");
        return false;
      }
      const savedMrp = Number(data?.product?.mrp ?? mrpVal);
      setShopData(prev => {
        const nextInv = (prev?.inventory || []).map(item => {
          const id = item?.product?._id || item?.product;
          if (String(id) === String(productId) && item.product && typeof item.product === 'object') {
            return { ...item, product: { ...item.product, mrp: savedMrp } };
          }
          return item;
        });
        cacheSlimInventory(shopData._id, nextInv);
        return { ...prev, inventory: nextInv };
      });
      setMasterCatalog(prev => prev.map(m => String(m?._id) === String(productId) ? { ...m, mrp: savedMrp } : m));
      toast(`Updated global MRP to ₹${savedMrp}!`);
      return true;
    } catch (err) {
      console.log(err);
      toast("Network error while updating MRP", "error");
      return false;
    }
  };

  const handleInventoryRemove = async (productId) => {
    // ⚡ OPTIMISTIC UI: Instantly remove from screen
    setShopData(prev => {
      const nextInv = (prev?.inventory || []).filter(item => String(item?.product?._id || item?.product) !== String(productId));
      cacheSlimInventory(shopData._id, nextInv);
      return { ...prev, inventory: nextInv };
    });

    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/inventory/${productId}`, {
        method: "DELETE"
      });
      if (res.ok) {
        const updated = await res.json().catch(() => ({}));
        if (Array.isArray(updated.inventory)) {
          setShopData(prev => ({ ...prev, inventory: updated.inventory }));
          cacheSlimInventory(shopData._id, updated.inventory);
        }
        toast("Item removed from store!");
      } else {
        if (res.status === 401) {
          toast("Session expired. Please log in again.", 'error');
          onExit?.();
          return;
        }
        const errorData = await res.json().catch(() => ({}));
        toast(errorData.error || "Failed to remove item", 'error');
        refreshShopData();
      }
    } catch (err) {
      console.log(err);
      refreshShopData();
    }
  };

  const handleAddToBill = (item) => {
    setParchiBill(prev => {
      const exists = prev.find(i => i._id === item.product._id);
      if (exists) return prev.map(i => i._id === item.product._id ? { ...i, qty: i.qty + 1 } : i);
      // Carry productId so the order schema can link the row to a real master
      // product downstream (receipts, timelines, "Buy It Again" widgets).
      return [...prev, { ...item.product, productId: item.product._id, price: item.sellingPrice || item.product.mrp, qty: 1 }];
    });
  };

  // Send the parchi bill to the customer. Posts to /parchis/:id/send-bill so
  // the customer gets a quote with a UPI-or-Pay-on-pickup choice — does NOT
  // create an order directly. The order is only created once the customer
  // accepts the bill on their side.
  const handleSendBill = async (overridePhone = '') => {
    if (!shopData.upiId || !shopData.upiId.includes('@')) {
      toast("Add your UPI ID in shop profile first so customers can pay you.", 'error');
      return false;
    }
    if (!selectedParchi?._id || parchiBill.length === 0) return false;

    // Synchronously open target tab during click gesture so popup blockers don't block WhatsApp redirect
    let waWindow = null;
    try {
      waWindow = window.open('about:blank', '_blank');
    } catch { }

    try {
      const res = await shopFetch(shopData, `/parchis/${selectedParchi._id}/send-bill`, {
        method: "POST",
        body: JSON.stringify({
          items: parchiBill.map(i => ({ productId: i.productId || i._id, qty: i.qty })),
        }),
      });

      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        const fallbackTotal = parchiBill.reduce((s, i) => s + (Number(i.price || 0) * Number(i.qty || 1)), 0);
        const savedParchi = data?.parchi || {
          ...selectedParchi,
          bill: {
            items: parchiBill,
            totalAmount: fallbackTotal,
            shopUpiId: shopData.upiId,
            shopName: shopData.name,
          },
        };
        const targetPhone = String(
          overridePhone || data?.customerPhone || selectedParchi?.customerPhone || ''
        ).trim();
        const waMessage = buildParchiBillWhatsApp(savedParchi, shopData);
        openWhatsAppChat(targetPhone, waMessage, waWindow);

        setParchiRequests(prev => prev.filter(p => p._id !== selectedParchi._id));
        setSelectedParchi(null);
        setParchiBill([]);
        toast(
          targetPhone
            ? `Bill sent to ${selectedParchi.customerName || 'customer'} & opening WhatsApp!`
            : `Bill sent! Opening WhatsApp — select customer to send.`
        );
        return true;
      } else {
        if (waWindow && !waWindow.closed) {
          try { waWindow.close(); } catch { }
        }
        const err = await res.json().catch(() => ({}));
        toast(err.error || "Failed to send the bill. Please try again.", 'error');
        return false;
      }
    } catch (err) {
      if (waWindow && !waWindow.closed) {
        try { waWindow.close(); } catch { }
      }
      console.log(err);
      toast("Something went wrong sending the bill.", 'error');
      return false;
    }
  };

  return (
    <div style={{ backgroundColor: '#f8fafc', minHeight: '100vh', paddingBottom: '70px', fontFamily: 'sans-serif' }}>

      {/* TOP HEADER WITH SHOP AVATAR + NOTIFICATION BELL */}
      <div style={{ backgroundColor: '#0f172a', color: 'white', padding: '15px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'sticky', top: 0, zIndex: 100, boxShadow: '0 2px 10px rgba(0,0,0,0.1)' }}>
        <button
          onClick={() => setPhotoModalOpen(true)}
          aria-label="Change shop photo"
          style={{
            display: 'flex', alignItems: 'center', gap: '12px',
            background: 'transparent', border: 'none', padding: 0,
            cursor: 'pointer', color: 'inherit', textAlign: 'left',
            minWidth: 0,
          }}
        >
          <span style={{
            position: 'relative',
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: '44px', height: '44px', borderRadius: '50%',
            background: shopData.shopImage ? 'transparent' : 'linear-gradient(135deg, #16a34a 0%, #15803d 100%)',
            overflow: 'hidden',
            boxShadow: '0 2px 8px rgba(22,163,74,0.35)',
            border: '2px solid rgba(16,185,129,0.5)',
            flexShrink: 0,
          }}>
            {shopData.shopImage ? (
              <img
                src={cdnImage(shopData.shopImage, 160)}
                alt={shopData.name}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            ) : (
              <span style={{ fontSize: '1.05rem', fontWeight: 900, color: '#fff' }}>
                {(shopData.name || '?').trim().charAt(0).toUpperCase()}
              </span>
            )}
            <span style={{
              position: 'absolute', bottom: '-2px', right: '-2px',
              background: '#10b981', borderRadius: '50%', padding: '3px',
              border: '2px solid #0f172a',
              display: 'inline-flex',
            }}>
              <svg width="9" height="9" viewBox="0 0 24 24" fill="#fff" aria-hidden="true">
                <path d="M12 4v16M4 12h16" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
              </svg>
            </span>
          </span>
          <span style={{ minWidth: 0 }}>
            <span style={{ display: 'block', margin: 0, fontSize: '1.05rem', color: '#10b981', fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '180px' }}>
              {shopData.name}
            </span>
            <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Partner Dashboard</span>
          </span>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {/* 🔄 LIVE OFFLINE/SYNC STATUS PILL */}
          {(() => {
            const hasFailed = posSyncState.failedCount > 0;
            const hasPending = posSyncState.pendingCount > 0;
            const isOnline = posSyncState.online;
            let bg = 'rgba(16, 185, 129, 0.16)';
            let fg = '#6ee7b7';
            let border = '1px solid rgba(52, 211, 153, 0.45)';
            let label = '🟢 Synced';
            if (posSyncState.syncing) {
              bg = 'rgba(245, 158, 11, 0.2)';
              fg = '#fde68a';
              border = '1px solid rgba(251, 191, 36, 0.5)';
              label = `🟡 Syncing${hasPending ? ` (${posSyncState.pendingCount})` : '…'}`;
            } else if (hasFailed) {
              bg = 'rgba(239, 68, 68, 0.24)';
              fg = '#fecaca';
              border = '1px solid rgba(248, 113, 113, 0.6)';
              label = `⚠️ ${posSyncState.failedCount} Sync Error`;
            } else if (!isOnline) {
              bg = 'rgba(239, 68, 68, 0.22)';
              fg = '#fca5a5';
              border = '1px solid rgba(248, 113, 113, 0.5)';
              label = hasPending ? `🔴 Offline • ${posSyncState.pendingCount} Saved` : '🔴 Offline Mode';
            } else if (hasPending) {
              bg = 'rgba(245, 158, 11, 0.2)';
              fg = '#fde68a';
              border = '1px solid rgba(251, 191, 36, 0.5)';
              label = `🟡 ${posSyncState.pendingCount} Pending Sync`;
            }
            return (
              <button
                type="button"
                onClick={() => handleManualPosSync({ retryFailed: true })}
                title={posSyncState.lastSyncAt ? `Last synced: ${new Date(posSyncState.lastSyncAt).toLocaleTimeString()} — Click to sync now` : 'Click to sync POS cache'}
                style={{
                  padding: '5px 10px',
                  borderRadius: '999px',
                  background: bg,
                  color: fg,
                  border,
                  fontSize: '0.73rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {label}
              </button>
            );
          })()}

          {posSyncState.swUpdateReg && (
            <button
              type="button"
              onClick={() => {
                try {
                  posSyncState.swUpdateReg.waiting?.postMessage({ type: 'SKIP_WAITING' });
                } catch { }
                window.location.reload();
              }}
              style={{
                padding: '5px 10px',
                borderRadius: '999px',
                background: '#0284c7',
                color: '#fff',
                border: 'none',
                fontSize: '0.72rem',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              🔄 Update Ready
            </button>
          )}

          <NotificationBell ownerType="shop" owner={shopData} />

          <button onClick={() => setProfileModalOpen(true)} title="Shop profile / UPI" style={{ background: 'rgba(255,255,255,0.1)', color: 'white', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: '1.05rem', cursor: 'pointer' }}>
            ⚙️
          </button>

          {shopData.deliveryEnabledByAdmin && (
            <button
              onClick={async () => {
                const nextDelivery = !shopData.deliveryActive;
                setShopData(prev => ({ ...prev, deliveryActive: nextDelivery }));
                try {
                  const res = await shopFetch(shopData, `/shops/${shopData._id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ deliveryActive: nextDelivery }),
                  });
                  if (res.ok) {
                    const updated = await res.json();
                    mergeSlimShop(updated);
                    toast(nextDelivery ? '🛵 Delivery Active for Customers!' : '⏸️ Delivery Paused for Customers', 'info');
                  }
                } catch {
                  setShopData(prev => ({ ...prev, deliveryActive: !nextDelivery }));
                }
              }}
              title="Toggle Delivery Active/Paused"
              style={{
                padding: '6px 12px',
                borderRadius: '20px',
                fontWeight: 'bold',
                border: 'none',
                cursor: 'pointer',
                backgroundColor: shopData.deliveryActive ? '#dcfce7' : '#fee2e2',
                color: shopData.deliveryActive ? '#15803d' : '#b91c1c',
                fontSize: '0.78rem',
              }}
            >
              {shopData.deliveryActive ? '🛵 DELIV: ON' : '🛵 DELIV: OFF'}
            </button>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
            <button onClick={toggleShopStatus} style={{ padding: '6px 12px', borderRadius: '20px', fontWeight: 'bold', border: 'none', cursor: 'pointer', backgroundColor: shopData.isOpen ? '#d1fae5' : '#fee2e2', color: shopData.isOpen ? '#059669' : '#b91c1c' }} >
              {shopData.isOpen ? '🟢 OPEN' : '🔴 CLOSED'}
            </button>
            {!shopData.isOpen && (
              <label style={{ fontSize: '0.65rem', color: '#94a3b8', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={shopData.acceptsPreOrders !== false}
                  onChange={async (e) => {
                    const accepts = e.target.checked;
                    // ⚡ Optimistic UI
                    setShopData(prev => ({ ...prev, acceptsPreOrders: accepts }));
                    const res = await shopFetch(shopData, `/shops/${shopData._id}`, {
                      method: "PATCH",
                      body: JSON.stringify({ acceptsPreOrders: accepts })
                    });
                    if (res.ok) {
                      const updated = await res.json();
                      mergeSlimShop(updated); // ⚡ FIX #4 — merge slim, keep inventory
                    }
                  }}
                  style={{ accentColor: '#10b981', cursor: 'pointer' }}
                />
                Accept Pre-Orders
              </label>
            )}
          </div>
          <button onClick={handleSafeExit} style={{ background: '#ef4444', color: 'white', border: 'none', padding: '6px 12px', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}>
            Logout
          </button>
        </div>
      </div>

      {/* 🗂️ TAB NAVIGATION */}
      <div style={{ display: 'flex', backgroundColor: '#1e293b', padding: '10px 15px', gap: '10px', overflowX: 'auto', whiteSpace: 'nowrap', borderBottom: '1px solid #334155' }}>
        <button onClick={() => setActiveTab("orders")} style={tabStyle(activeTab === "orders")}>📦 Live Orders ({orders.filter(o => o?.orderSource !== 'POS').length})</button>
        <button onClick={() => setActiveTab("delivery_team")} style={{ ...tabStyle(activeTab === "delivery_team"), backgroundColor: activeTab === "delivery_team" ? '#0284c7' : '#0c4a6e', color: '#fff', border: '1px solid #38bdf8' }}>🛵 Delivery Team {shopData.canUseDeliveryStaff ? '🟢' : '🔒'}</button>
        <button onClick={() => setActiveTab("pos")} style={{ ...tabStyle(activeTab === "pos"), backgroundColor: activeTab === "pos" ? '#059669' : '#064e3b', color: '#fff', border: '1px solid #34d399' }}>⚡ Counter POS {shopData.canUseCounterPos ? '🟢' : '🔒'}</button>
        <button
          onClick={() => setActiveTab("khata")}
          style={{
            ...tabStyle(activeTab === "khata"),
            backgroundColor: activeTab === "khata" ? '#d97706' : '#451a03',
            color: '#fff',
            border: '1px solid #f59e0b',
          }}
        >
          📒 Khata Book
          {(khataSummary?.pendingVerificationCount || 0) > 0 ? (
            <span style={badgeStyle}>{khataSummary.pendingVerificationCount}</span>
          ) : (khataSummary?.totalReceivable || 0) > 0 ? (
            <span style={{ backgroundColor: 'rgba(251,191,36,0.22)', color: '#fde68a', padding: '2px 7px', borderRadius: '10px', fontSize: '0.7rem', fontWeight: 900 }}>
              ₹{Math.round(khataSummary.totalReceivable)}
            </span>
          ) : null}
        </button>
        <button onClick={() => setActiveTab("parchis")} style={tabStyle(activeTab === "parchis")}>🧾 Parchis {parchiRequests.length > 0 && <span style={badgeStyle}>{parchiRequests.length}</span>}</button>
        <button onClick={() => setActiveTab("inventory")} style={tabStyle(activeTab === "inventory")}>📊 Manage Inventory</button>
        <button onClick={() => setActiveTab("purchases")} style={{ ...tabStyle(activeTab === "purchases"), backgroundColor: activeTab === "purchases" ? '#0d9488' : '#134e4a', color: '#fff', border: '1px solid #2dd4bf' }}>🚚 Purchase &amp; Suppliers</button>
        <button onClick={() => setActiveTab("reports")} style={{ ...tabStyle(activeTab === "reports"), backgroundColor: activeTab === "reports" ? '#4f46e5' : '#312e81', color: '#fff', border: '1px solid #818cf8' }}>📈 Reports &amp; GST</button>
        {shopData?.canUseCombos !== false && (
          <button onClick={() => setActiveTab("combos")} style={{ ...tabStyle(activeTab === "combos"), backgroundColor: activeTab === "combos" ? '#d97706' : '#78350f', color: '#fff', border: '1px solid #f59e0b' }}>🎁 Combos Offers ✨</button>
        )}
        <button onClick={() => setActiveTab("requests")} style={tabStyle(activeTab === "requests")}>🛎️ Product Requests</button>
        <button onClick={() => setActiveTab("reviews")} style={tabStyle(activeTab === "reviews")}>⭐ Reviews</button>
        <button onClick={() => setActiveTab("complaints")} style={tabStyle(activeTab === "complaints")}>📣 Complaints</button>
      </div>

      <ShopLocationBanner shopData={shopData} onShopUpdated={updateShopDataSafe} />

      {pendingOnlineOrdersCount > 0 && activeTab !== "orders" && (
        <div style={{
          position: 'sticky',
          top: 74,
          zIndex: 90,
          margin: '10px 15px 0',
          background: 'linear-gradient(90deg, #ef4444, #dc2626)',
          color: '#fff',
          padding: '10px 16px',
          borderRadius: '12px',
          boxShadow: '0 8px 24px rgba(239, 68, 68, 0.35)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          flexWrap: 'wrap',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontSize: '1.25rem' }}>🚨</span>
            <div>
              <div style={{ fontWeight: 900, fontSize: '0.92rem' }}>
                {pendingOnlineOrdersCount} New Online Order{pendingOnlineOrdersCount > 1 ? 's' : ''} Waiting!
              </div>
              <div style={{ fontSize: '0.74rem', opacity: 0.92 }}>
                Tap View Orders to Accept or Cancel
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {orderAlarm.needsUnlock && !orderAlarm.muted && (
              <button
                type="button"
                onClick={orderAlarm.unlock}
                style={{ background: '#fff', color: '#dc2626', border: 'none', padding: '7px 11px', borderRadius: '8px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}
              >
                🔔 Enable Sound
              </button>
            )}
            <button
              type="button"
              onClick={() => orderAlarm.setMuted(!orderAlarm.muted)}
              style={{ background: 'rgba(255,255,255,0.2)', color: '#fff', border: '1px solid rgba(255,255,255,0.4)', padding: '7px 11px', borderRadius: '8px', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer' }}
            >
              {orderAlarm.muted ? '🔈 Unmute' : '🔇 Mute'}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("orders")}
              style={{ background: '#0f172a', color: '#fff', border: 'none', padding: '7px 13px', borderRadius: '8px', fontWeight: 900, fontSize: '0.8rem', cursor: 'pointer' }}
            >
              📦 View Orders ›
            </button>
          </div>
        </div>
      )}

      <div style={{ padding: (activeTab === "pos" || activeTab === "purchases" || activeTab === "reports") ? '14px 16px' : '15px', maxWidth: (activeTab === "pos" || activeTab === "purchases" || activeTab === "reports") ? '100%' : (activeTab === "khata" || activeTab === "delivery_team") ? '1140px' : '800px', margin: '0 auto', boxSizing: 'border-box', width: '100%' }}>
        {activeTab === "delivery_team" && (
          <DeliveryTeamTab
            shopData={shopData}
            orders={orders}
            refreshOrders={fetchOrders}
          />
        )}
        {activeTab === "pos" && (
          <CounterPosTab
            shopData={shopData}
            masterCatalog={masterCatalog}
            orders={orders}
            khataSummary={khataSummary}
            posSyncState={posSyncState}
            onManualSync={handleManualPosSync}
            posMetaState={posMetaState}
            onUpdatePosMetaState={(patch) => setPosMetaState(prev => ({ ...prev, ...patch }))}
            onOpenKhataBook={(phone = '') => {
              setKhataFocusPhone(phone || '');
              setActiveTab("khata");
            }}
            onKhataChanged={() => {
              fetchKhataSummary();
              fetchOrders();
              setKhataRefreshSignal(s => s + 1);
            }}
            onBillCreated={(updatedShop, createdOrder, inventoryUpdates) => {
              if (updatedShop) {
                updateShopDataSafe(updatedShop);
              } else if (Array.isArray(inventoryUpdates) && inventoryUpdates.length > 0) {
                const patchMap = new Map(inventoryUpdates.map(u => [String(u.productId), u]));
                setShopData(prev => {
                  const nextInv = (prev?.inventory || []).map(item => {
                    const pid = String(item?.product?._id || item?.product || '');
                    const upd = patchMap.get(pid);
                    if (!upd) return item;
                    return { ...item, stockCount: upd.stockCount, inStock: upd.inStock };
                  });
                  cacheSlimInventory(prev?._id, nextInv);
                  return {
                    ...prev,
                    totalOrdersFulfilled: (Number(prev?.totalOrdersFulfilled) || 0) + 1,
                    inventory: nextInv,
                  };
                });
              }
              if (createdOrder) setOrders(prev => [createdOrder, ...prev]);
            }}
            onBillReturned={(returnedOrder, inventoryUpdates) => {
              if (returnedOrder) {
                setOrders(prev => prev.map(o =>
                  (String(o?._id) === String(returnedOrder._id) || (returnedOrder.clientBillId && o?.clientBillId === returnedOrder.clientBillId))
                    ? returnedOrder
                    : o
                ));
              }
              if (Array.isArray(inventoryUpdates) && inventoryUpdates.length > 0) {
                const patchMap = new Map(inventoryUpdates.map(u => [String(u.productId), u]));
                setShopData(prev => {
                  const nextInv = (prev?.inventory || []).map(item => {
                    const pid = String(item?.product?._id || item?.product || '');
                    const upd = patchMap.get(pid);
                    return upd ? { ...item, stockCount: upd.stockCount, inStock: upd.inStock } : item;
                  });
                  cacheSlimInventory(prev?._id, nextInv);
                  return { ...prev, inventory: nextInv };
                });
              }
              fetchKhataSummary();
              setKhataRefreshSignal(s => s + 1);
            }}
            onItemLearned={(learnedItem) => {
              if (!learnedItem?.productId) return;
              setShopData(prev => {
                const inv = prev?.inventory || [];
                const pid = String(learnedItem.productId);
                const exists = inv.some(x => String(x?.product?._id || x?.product || '') === pid);
                const newEntry = {
                  product: {
                    _id: pid,
                    name: learnedItem.name,
                    brand: learnedItem.brand || '',
                    category: learnedItem.category || '',
                    qnty: learnedItem.qnty || '1 unit',
                    mrp: learnedItem.mrp,
                    emoji: learnedItem.emoji || '🛒',
                    image: learnedItem.image || '',
                    barcode: learnedItem.barcode,
                    isLocalBarcodeItem: Boolean(learnedItem.isLocalBarcodeItem),
                  },
                  sellingPrice: learnedItem.sellingPrice,
                  purchasePrice: Number(learnedItem.purchasePrice) || 0,
                  stockCount: learnedItem.stockCount,
                  inStock: learnedItem.inStock !== false,
                  isLocalBarcodeItem: Boolean(learnedItem.isLocalBarcodeItem),
                };
                const nextInv = exists
                  ? inv.map(x => String(x?.product?._id || x?.product || '') === pid ? newEntry : x)
                  : [newEntry, ...inv];
                cacheSlimInventory(prev?._id, nextInv);
                return { ...prev, inventory: nextInv };
              });
            }}
          />
        )}
        {activeTab === "khata" && (
          <KhataTab
            shopData={shopData}
            orders={orders}
            focusPhone={khataFocusPhone}
            onClearFocusPhone={() => setKhataFocusPhone('')}
            onKhataSummaryChange={setKhataSummary}
            onQuickPosBill={() => setActiveTab("pos")}
            refreshSignal={khataRefreshSignal}
          />
        )}
        {activeTab === "orders" && <OrdersTab orders={orders} updateOrderStatus={updateOrderStatus} markOrderPaid={markOrderPaid} shopData={shopData} refreshOrders={fetchOrders} alarmState={orderAlarm} />}
        {activeTab === "parchis" && <ParchiTab parchiRequests={parchiRequests} selectedParchi={selectedParchi} setSelectedParchi={setSelectedParchi} parchiBill={parchiBill} setParchiBill={setParchiBill} handleAddToBill={handleAddToBill} handleSendBill={handleSendBill} shopData={shopData} isInventoryLoading={isInventoryLoading} />}
        {activeTab === "inventory" && (
          <InventoryTab
            shopData={shopData}
            masterCatalog={masterCatalog}
            masterCatalogTotal={masterCatalogTotal}
            isCatalogLoading={isCatalogLoading}
            catalogError={catalogError}
            isInventoryLoading={isInventoryLoading}
            handleInventoryUpdate={handleInventoryUpdate}
            handleInventoryRemove={handleInventoryRemove}
            handleGlobalMrpUpdate={handleGlobalMrpUpdate}
            onInventoryRefresh={refreshShopData}
            onShopUpdated={updateShopDataSafe}
            fetchMasterCatalog={fetchMasterCatalog}
          />
        )}
        {activeTab === "purchases" && (
          <PurchaseStockTab
            shopData={shopData}
            masterCatalog={masterCatalog}
            posSyncState={posSyncState}
            initialSuppliers={posMetaState.suppliers || []}
            onSuppliersUpdated={(nextSups) => setPosMetaState(prev => ({ ...prev, suppliers: nextSups }))}
            onInventoryUpdatedFromPurchase={(inventoryUpdates = [], purchasedLines = []) => {
              if (!Array.isArray(inventoryUpdates) || inventoryUpdates.length === 0) return;
              const patchMap = new Map(inventoryUpdates.map(u => [String(u.productId), u]));
              setShopData(prev => {
                const inv = prev?.inventory || [];
                const seen = new Set();
                const updatedInv = inv.map(item => {
                  const pid = String(item?.product?._id || item?.product || '');
                  seen.add(pid);
                  const upd = patchMap.get(pid);
                  return upd
                    ? {
                      ...item,
                      stockCount: upd.stockCount,
                      inStock: upd.inStock,
                      ...(upd.purchasePrice > 0 ? { purchasePrice: upd.purchasePrice } : {}),
                      ...(upd.sellingPrice > 0 ? { sellingPrice: upd.sellingPrice } : {}),
                      ...(upd.expiryDate ? { expiryDate: upd.expiryDate } : {}),
                    }
                    : item;
                });
                for (const upd of inventoryUpdates) {
                  const pid = String(upd.productId || '');
                  if (!pid || seen.has(pid)) continue;
                  const mp = masterCatalog.find(m => String(m?._id) === pid);
                  const line = purchasedLines.find(l => String(l.productId) === pid);
                  updatedInv.unshift({
                    product: mp || {
                      _id: pid,
                      name: line?.name || 'Item',
                      brand: line?.brand || '',
                      qnty: line?.qnty || '1 unit',
                      barcode: line?.barcode || '',
                      mrp: line?.mrp || upd.sellingPrice || 0,
                      emoji: '🛒',
                      image: '',
                      isLocalBarcodeItem: Boolean(upd.isLocalBarcodeItem || line?.isLocalBarcodeItem),
                    },
                    sellingPrice: upd.sellingPrice || line?.sellingPrice || 0,
                    purchasePrice: upd.purchasePrice || line?.purchasePrice || 0,
                    stockCount: upd.stockCount || 0,
                    minStockLevel: 5,
                    expiryDate: upd.expiryDate || null,
                    inStock: true,
                    isLocalBarcodeItem: Boolean(upd.isLocalBarcodeItem || line?.isLocalBarcodeItem),
                  });
                }
                cacheSlimInventory(prev?._id, updatedInv);
                return { ...prev, inventory: updatedInv };
              });
            }}
          />
        )}
        {activeTab === "reports" && (
          <ReportsTab
            shopData={shopData}
            posMetaState={posMetaState}
            onOpenShopProfile={() => setProfileModalOpen(true)}
          />
        )}
        {activeTab === "requests" && <RequestsTab shopData={shopData} />}
        {activeTab === "combos" && shopData?.canUseCombos !== false && <CombosTab shopData={shopData} masterCatalog={masterCatalog} onComboRefresh={refreshShopData} />}
        {activeTab === "reviews" && <ShopReviews shopId={shopData._id} shopRating={shopData.rating} totalReviews={shopData.totalReviews} />}
        {activeTab === "complaints" && <ComplaintsTab shop={shopData} />}
      </div>

      <ShopPhotoModal
        open={photoModalOpen}
        onClose={() => setPhotoModalOpen(false)}
        shop={shopData}
        onShopUpdated={updateShopDataSafe}
      />

      <ShopProfileModal
        open={profileModalOpen}
        shop={shopData}
        onClose={() => setProfileModalOpen(false)}
        onShopUpdated={updateShopDataSafe}
      />
    </div>
  );
}

const tabStyle = (isActive) => ({ backgroundColor: isActive ? 'rgba(255,255,255,0.1)' : 'transparent', color: isActive ? '#38bdf8' : '#cbd5e1', border: 'none', padding: '8px 15px', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', transition: '0.2s', display: 'flex', alignItems: 'center', gap: '8px' });
const badgeStyle = { backgroundColor: '#ef4444', color: 'white', padding: '2px 6px', borderRadius: '10px', fontSize: '0.7rem', fontWeight: 'bold' };
