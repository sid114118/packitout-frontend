import React, { useEffect, useMemo, useState } from 'react';
import { useBaskets } from './utils/useBaskets.js';
import { useToast, useConfirm } from './ui/DialogProvider.jsx';
import NotificationBell from './NotificationBell';
import ReceiptModal from './components/UserDashboard/ReceiptModal';
import MyKhataModal from './components/UserDashboard/MyKhataModal.jsx';
import OrderReviewModal from './components/UserDashboard/OrderReviewModal';
import OrderChatDrawer from './components/Chat/OrderChatDrawer.jsx';
import ChatIcon from './ui/ChatIcon.jsx';
import { openWhatsAppChat } from './utils/whatsappShare.js';
import { cdnImage } from './utils/cloudinaryUrl.js';
import StorefrontIcon from './ui/StorefrontIcon.jsx';
import { userFetch, BASE_URL } from './utils/api.js';

const stageOf = (status) => {
  const s = (status || "").toLowerCase();
  if (s.includes("cancel")) return "cancelled";
  if (s.includes("out for delivery") || s.includes("out_for_delivery")) return "out_for_delivery";
  if (s.includes("deliver") || s.includes("✅") || s.includes("🎉") || s.includes("done")) return "delivered";
  if (s.includes("ready")) return "ready";
  if (s.includes("pack")) return "packing";
  return "pending";
};

const isLive = (o) => {
  const st = stageOf(o?.status);
  return st !== "delivered" && st !== "cancelled";
};

const itemToCartProduct = (item) => ({
  _id: item.productId?._id || item.productId || item._id,
  name: item.name || item.product?.name || "Item",
  brand: item.brand || item.product?.brand || "",
  image: item.image || item.product?.image || "",
  emoji: item.emoji || item.product?.emoji || "🛒",
  qnty: item.qnty || item.product?.qnty || "1 unit",
  mrp: Number(item.mrp || item.price || item.product?.mrp || 0),
  sellingPrice: Number(item.sellingPrice || item.price || item.product?.sellingPrice || item.product?.mrp || 0),
});

const fmtINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'live', label: 'Live' },
  { key: 'delivered', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
];

export default function OrdersPage({ user, onExit, onAddToCart, cart, setCart }) {
  const triggerToast = useToast();
  const askConfirm = useConfirm();

  const cacheKey = `packitout_orders_cache_v1_${user._id}`;
  const [initialCacheLoaded] = useState(() => {
    try {
      return localStorage.getItem(cacheKey) !== null;
    } catch { return false; }
  });

  const [orders, setOrders] = useState(() => {
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter(o => o && typeof o === 'object');
        }
      }
    } catch { }
    return [];
  });
  const [loading, setLoading] = useState(!initialCacheLoaded);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [orderToReview, setOrderToReview] = useState(null);
  const [isReviewModalOpen, setIsReviewModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('all');
  const [searchQ, setSearchQ] = useState('');
  const { baskets, saveBaskets } = useBaskets();
  const [checkoutBasketId, setCheckoutBasketId] = useState(null);
  const [chatOrder, setChatOrder] = useState(null);
  const [khataInfo, setKhataInfo] = useState(null);
  const [showMyKhata, setShowMyKhata] = useState(false);

  const fetchUserKhata = async () => {
    if (!user?._id) return;
    try {
      const res = await userFetch(user, `/users/${user._id}/khata`);
      if (!res.ok) return;
      const data = await res.json();
      setKhataInfo(data);
    } catch { }
  };

  const handleShareBasket = async (basket) => {
    try {
      const userRaw = localStorage.getItem('packitout_user');
      const u = userRaw ? JSON.parse(userRaw) : null;
      if (!u || !u.sessionToken) return triggerToast("Please log in to share baskets.", "error");
      const token = u.sessionToken;

      triggerToast("Preparing share link...");
      const res = await fetch(`${BASE_URL}/shared-baskets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ name: basket.name, emoji: basket.emoji, items: basket.items })
      });
      if (!res.ok) throw new Error();
      const data = await res.json();

      const shareUrl = `${window.location.origin}/#/shared-basket/${data.id}`;
      const shareData = {
        title: `Zeepzy Basket: ${basket.name}`,
        text: `Check out my ${basket.name} basket on Zeepzy!`,
        url: shareUrl
      };

      if (navigator.share) {
        await navigator.share(shareData);
      } else {
        openWhatsAppChat('', `${shareData.text} ${shareData.url}`);
      }
    } catch (err) {
      triggerToast("Failed to share basket.", "error");
    }
  };

  const processCheckout = (basket, replaceCart) => {
    setCart(prev => {
      let newCart = replaceCart ? [] : [...prev];
      basket.items.forEach(item => {
        const qtyToAdd = item.qty || 1;
        const existing = newCart.find(i => i._id === item._id);
        if (existing) {
          existing.qty = (Number(existing.qty) || 0) + qtyToAdd;
        } else {
          newCart.push({
            _id: item._id,
            name: item.name,
            brand: item.brand,
            image: item.image,
            emoji: item.emoji,
            qnty: item.qnty,
            mrp: Number(item.mrp || 0),
            sellingPrice: Number(item.sellingPrice || item.mrp || 0),
            shopId: item.shopId || (newCart.length > 0 ? newCart[0].shopId : null),
            qty: qtyToAdd
          });
        }
      });
      return newCart;
    });

    const newBaskets = baskets.map(b => b.id === basket.id ? { ...b, lastOrderedAt: Date.now() } : b);
    saveBaskets(newBaskets);

    triggerToast(`Added ${basket.items.length} items to cart!`, "success");
    setCheckoutBasketId(null);
    window.location.hash = "#cart";
  };

  const handleOpenBasket = (basketId) => {
    localStorage.setItem('packitout_focus_basket', basketId);
    window.location.hash = "#baskets";
  };

  const handleCheckoutBasket = (basket) => {
    if (basket.items.length === 0) return;
    if (cart && cart.length > 0) {
      setCheckoutBasketId(basket.id);
    } else {
      processCheckout(basket, false);
    }
  };

  const checkoutBasketObj = checkoutBasketId ? baskets.find(b => b.id === checkoutBasketId) : null;

  const fetchOrders = () => {
    // Only show the skeleton on first-ever load. Returning visits paint
    // instantly from cache and refresh silently in the background.
    if (!initialCacheLoaded) setLoading(true);
    userFetch(user, `/orders/user/${user._id}`)
      .then(res => res.ok ? res.json().then(d => ({ ok: true, data: d })) : { ok: false, data: null })
      .then(({ ok, data }) => {
        if (!ok) {
          // Network/server error — keep the cached orders visible instead of
          // overwriting them with an empty array (used to wipe the cache).
          setLoading(false);
          return;
        }
        const myOrders = (Array.isArray(data) ? data : [])
          .filter(o => o && typeof o === 'object')
          .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        setOrders(myOrders);
        setLoading(false);
        try { localStorage.setItem(cacheKey, JSON.stringify(myOrders)); } catch { }
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => {
    fetchOrders();
    fetchUserKhata();

    // Connect to SSE for real-time updates when the shop accepts/packs orders
    if (!user || !user.sessionToken) return;
    const sseUrl = `${BASE_URL.replace(/\/api$/, '')}/user-events/${user._id}?token=${user.sessionToken}`;
    const eventSource = new EventSource(sseUrl);

    let sseTimeout;
    let khataSseTimeout;
    eventSource.addEventListener('refresh_orders', () => {
      clearTimeout(sseTimeout);
      sseTimeout = setTimeout(() => {
        fetchOrders();
      }, 500);
    });
    eventSource.addEventListener('order_chat_update', () => {
      clearTimeout(sseTimeout);
      sseTimeout = setTimeout(() => {
        fetchOrders();
      }, 400);
    });
    eventSource.addEventListener('refresh_khata', () => {
      clearTimeout(khataSseTimeout);
      khataSseTimeout = setTimeout(() => {
        fetchUserKhata();
        fetchOrders();
      }, 400);
    });

    // ⚡ Backup polling safety net (every 12s) in case Hostinger proxy drops or buffers SSE
    const pollInterval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchOrders();
      }
    }, 12000);

    const onVisible = () => {
      if (document.visibilityState === 'visible') fetchOrders();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearTimeout(sseTimeout);
      clearTimeout(khataSseTimeout);
      clearInterval(pollInterval);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
      eventSource.close();
    };
  }, [user._id, user.sessionToken]);

  const initiateCancel = async (orderId) => {
    const ok = await askConfirm({
      title: 'Cancel order?',
      message: 'Are you sure? This action cannot be undone.',
      confirmText: 'Cancel order',
      cancelText: 'Keep order',
      danger: true,
    });
    if (!ok) return;

    // ⚡ Optimistic UI update: instantly show Cancelled on screen & in local cache (0ms perceived latency!)
    const prevOrders = [...orders];
    const cancelledStatus = 'Cancelled ❌ (by customer)';
    const optimisticallyUpdated = orders.map(o => o._id === orderId ? { ...o, status: cancelledStatus } : o);
    setOrders(optimisticallyUpdated);
    try { localStorage.setItem(cacheKey, JSON.stringify(optimisticallyUpdated)); } catch { }

    // Cancel now routes through /user-cancel so coins are refunded (and any
    // UPI receipt is flagged for the shop to action manually). Requires the
    // session token issued at login — pre-token sessions need to log out and
    // back in.
    try {
      const res = await userFetch(user, `/orders/${orderId}/user-cancel`, {
        method: "POST",
        body: JSON.stringify({})
      });
      if (res.ok) {
        triggerToast("Order cancelled. Refund is being processed.");
        fetchOrders();
      } else {
        // Rollback on rejection
        setOrders(prevOrders);
        try { localStorage.setItem(cacheKey, JSON.stringify(prevOrders)); } catch { }
        const err = await res.json().catch(() => ({}));
        if (res.status === 401) {
          triggerToast("Session expired — please log out and log back in.", "error");
        } else {
          triggerToast(err.error || "Could not cancel.", "error");
        }
      }
    } catch (err) {
      setOrders(prevOrders);
      try { localStorage.setItem(cacheKey, JSON.stringify(prevOrders)); } catch { }
      triggerToast("Network error. Try again.", "error");
    }
  };

  const handleCustomerArrived = async (orderId) => {
    const order = orders.find(o => o._id === orderId);
    const shopName = order?.shopId?.name || "the shop";
    const shortId = (orderId || '').slice(-5).toUpperCase();

    const ok = await askConfirm({
      title: "I'm at the shop counter 📍",
      message: `Are you at ${shopName}? We will ring the counter bell and alert the shopkeeper to keep your order ready for pickup!`,
      confirmText: "Yes, I'm here! 🔔",
      cancelText: "Not yet",
    });
    if (!ok) return;

    try {
      const res = await userFetch(user, `/orders/${orderId}/customer-arrived`, {
        method: "POST",
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        const arrivedAt = data.customerArrivedAt || new Date().toISOString();
        setOrders(prev => prev.map(o => o._id === orderId ? { ...o, customerArrivedAt: arrivedAt } : o));
        if (selectedOrder && selectedOrder._id === orderId) {
          setSelectedOrder(prev => ({ ...prev, customerArrivedAt: arrivedAt }));
        }
        triggerToast(`🔔 Shopkeeper alerted! Show Token #${shortId} at the counter.`, "success");
        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          try { navigator.vibrate([120, 60, 180]); } catch (e) { }
        }
      } else {
        const err = await res.json().catch(() => ({}));
        triggerToast(err.error || "Could not notify shopkeeper.", "error");
      }
    } catch (err) {
      triggerToast("Network error. Try again.", "error");
    }
  };

  const [isRespondingKhata, setIsRespondingKhata] = useState(null);

  const handleRespondKhata = async (orderId, action) => {
    setIsRespondingKhata(orderId);
    try {
      const res = await userFetch(user, `/orders/${orderId}/khata-respond`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (action === "accept") {
          triggerToast("Khata payment approved! Added to your Store Khata 📒", "success");
          if (typeof navigator !== 'undefined' && navigator.vibrate) {
            try { navigator.vibrate([100, 50, 100]); } catch (e) { }
          }
          setOrders(prev => prev.map(o => o._id === orderId ? {
            ...o,
            paymentMethod: 'KHATA',
            paymentStatus: 'Unpaid',
            khataAmount: Number(o.totalAmount || 0),
            khataRequest: { ...(o.khataRequest || {}), status: 'accepted' }
          } : o));
          if (selectedOrder && selectedOrder._id === orderId) {
            setSelectedOrder(prev => ({
              ...prev,
              paymentMethod: 'KHATA',
              paymentStatus: 'Unpaid',
              khataAmount: Number(prev.totalAmount || 0),
              khataRequest: { ...(prev.khataRequest || {}), status: 'accepted' }
            }));
          }
          if (fetchUserKhata) fetchUserKhata();
        } else {
          triggerToast("Khata request declined. You can pay via Cash/UPI at counter.", "info");
          setOrders(prev => prev.map(o => o._id === orderId ? {
            ...o,
            khataRequest: { ...(o.khataRequest || {}), status: 'declined' }
          } : o));
          if (selectedOrder && selectedOrder._id === orderId) {
            setSelectedOrder(prev => ({
              ...prev,
              khataRequest: { ...(prev.khataRequest || {}), status: 'declined' }
            }));
          }
        }
      } else {
        triggerToast(data.error || "Failed to respond to Khata request.", "error");
      }
    } catch (err) {
      triggerToast("Network error. Try again.", "error");
    } finally {
      setIsRespondingKhata(null);
    }
  };

  const handleReorderItem = (item) => {
    if (!onAddToCart) return;
    const product = itemToCartProduct(item);
    if (!product._id) {
      triggerToast("Couldn't add this item — try again.", "error");
      return;
    }
    onAddToCart(product);
    triggerToast(`${product.name} added to cart 🛒`);
  };

  // ── DERIVED ──────────────────────────────────────────────
  const counts = useMemo(() => {
    const live = orders.filter(isLive).length;
    const delivered = orders.filter(o => stageOf(o?.status) === 'delivered').length;
    const cancelled = orders.filter(o => stageOf(o?.status) === 'cancelled').length;
    return { all: orders.length, live, delivered, cancelled };
  }, [orders]);

  const stats = useMemo(() => {
    const totalSpent = orders
      .filter(o => stageOf(o?.status) !== 'cancelled')
      .reduce((sum, o) => sum + Number(o?.totalAmount || 0), 0);

    const shopFreq = new Map();
    orders.forEach(o => {
      const name = o?.shopId?.name;
      if (!name) return;
      shopFreq.set(name, (shopFreq.get(name) || 0) + 1);
    });
    let favShop = '—';
    let favCount = 0;
    shopFreq.forEach((c, name) => { if (c > favCount) { favCount = c; favShop = name; } });

    return { totalSpent, favShop, total: orders.length };
  }, [orders]);

  const frequentItems = useMemo(() => {
    const map = new Map();
    orders.forEach(o => {
      if (stageOf(o?.status) === 'cancelled') return;
      (o?.items || []).forEach(item => {
        if (!item) return;
        const id = item.productId?._id || item.productId || item._id;
        if (!id) return;
        const key = String(id);
        const prev = map.get(key);
        if (prev) {
          prev.count += Number(item.qty || 1);
        } else {
          map.set(key, { item, count: Number(item.qty || 1) });
        }
      });
    });
    return Array.from(map.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }, [orders]);

  const filtered = useMemo(() => {
    let list = orders;
    if (activeTab === 'live') list = list.filter(isLive);
    else if (activeTab === 'delivered') list = list.filter(o => stageOf(o?.status) === 'delivered');
    else if (activeTab === 'cancelled') list = list.filter(o => stageOf(o?.status) === 'cancelled');

    const q = searchQ.trim().toLowerCase();
    if (!q) return list;
    return list.filter(o => {
      const shopMatch = (o?.shopId?.name || '').toLowerCase().includes(q);
      const itemMatch = (o?.items || []).some(it => (it?.name || '').toLowerCase().includes(q));
      const idMatch = (o?._id || '').toLowerCase().includes(q);
      return shopMatch || itemMatch || idMatch;
    });
  }, [orders, activeTab, searchQ]);

  const liveFiltered = useMemo(() => filtered.filter(isLive), [filtered]);
  const pastFiltered = useMemo(() => filtered.filter(o => !isLive(o)), [filtered]);

  // ── RENDER ───────────────────────────────────────────────
  return (
    <div style={{ backgroundColor: '#f8fafc', minHeight: '100vh', paddingBottom: '90px', fontFamily: 'system-ui, -apple-system, sans-serif' }}>

      {checkoutBasketId && checkoutBasketObj && (
        <>
          <div onClick={() => setCheckoutBasketId(null)} style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(15,23,42,0.6)', zIndex: 99999, backdropFilter: 'blur(4px)' }} />
          <div style={{ position: 'fixed', bottom: 0, left: 0, right: 0, backgroundColor: '#fff', borderTopLeftRadius: '24px', borderTopRightRadius: '24px', padding: '24px', zIndex: 100000, animation: 'slideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1)' }}>
            <h3 style={{ margin: '0 0 12px', fontSize: '1.25rem', fontWeight: 900, color: '#0f172a' }}>You have items in your cart</h3>
            <p style={{ margin: '0 0 24px', fontSize: '0.9rem', color: '#64748b', lineHeight: 1.5 }}>Would you like to replace your current cart with this basket, or extend your current cart?</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <button onClick={() => processCheckout(checkoutBasketObj, true)} style={{ width: '100%', padding: '16px', backgroundColor: '#ef4444', color: '#fff', border: 'none', borderRadius: '16px', fontSize: '1rem', fontWeight: 800, cursor: 'pointer' }}>
                Replace Cart ({checkoutBasketObj.items.length} items)
              </button>
              <button onClick={() => processCheckout(checkoutBasketObj, false)} style={{ width: '100%', padding: '16px', backgroundColor: '#16a34a', color: '#fff', border: 'none', borderRadius: '16px', fontSize: '1rem', fontWeight: 800, cursor: 'pointer' }}>
                Add to Current Cart
              </button>
              <button onClick={() => setCheckoutBasketId(null)} style={{ width: '100%', padding: '16px', backgroundColor: '#f1f5f9', color: '#475569', border: 'none', borderRadius: '16px', fontSize: '1rem', fontWeight: 800, cursor: 'pointer' }}>
                Cancel
              </button>
            </div>
          </div>
        </>
      )}

      <style>{`
        @keyframes opShimmer { 0% { background-position: -200px 0; } 100% { background-position: 200px 0; } }
        .op-skel { background: linear-gradient(90deg, #f1f5f9 0px, #e2e8f0 40px, #f1f5f9 80px); background-size: 400px 100%; animation: opShimmer 1.2s linear infinite; border-radius: 10px; }
        .op-press:active { transform: scale(0.97); }
        .op-press { transition: transform 0.12s ease; }
        .op-hide-scroll::-webkit-scrollbar { display: none; }
        .op-hide-scroll { scrollbar-width: none; }
        @keyframes opFade { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
        .op-fade { animation: opFade 0.25s ease-out; }
      `}</style>

      {/* ── CORAL HEADER (matches Upload Parchi) ───────── */}
      <div style={{
        background: 'linear-gradient(135deg, #ff6b6b 0%, #ff4757 100%)',
        padding: '14px 18px 56px',
        color: '#fff',
        borderBottomLeftRadius: '28px',
        borderBottomRightRadius: '28px',
        boxShadow: '0 14px 32px rgba(255, 71, 87, 0.32)',
        position: 'relative',
        overflow: 'hidden',
      }}>
        <div aria-hidden="true" style={{ position: 'absolute', top: '-80px', right: '-60px', width: '220px', height: '220px', borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,255,255,0.30), rgba(255,255,255,0) 70%)', pointerEvents: 'none' }} />
        <div aria-hidden="true" style={{ position: 'absolute', bottom: '20px', left: '-50px', width: '180px', height: '180px', borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,255,255,0.18), rgba(255,255,255,0) 70%)', pointerEvents: 'none' }} />

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'relative', zIndex: 1 }}>
          <button
            onClick={onExit}
            aria-label="Back to shop"
            className="op-press"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: '6px',
              background: 'rgba(255,255,255,0.08)', color: '#fff',
              border: '1px solid rgba(255,255,255,0.12)',
              padding: '8px 14px 8px 10px', borderRadius: '999px',
              fontSize: '0.85rem', fontWeight: 700, cursor: 'pointer',
              backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)',
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="15 18 9 12 15 6" />
            </svg>
            Shop
          </button>
          <NotificationBell ownerType="user" owner={user} />
        </div>

        <div style={{ marginTop: '20px', position: 'relative', zIndex: 1 }}>
          <div style={{ fontSize: '0.72rem', color: 'rgba(255,255,255,0.78)', fontWeight: 800, letterSpacing: '1px', textTransform: 'uppercase' }}>
            Your Orders
          </div>
          <h2 style={{ margin: '4px 0 0', fontSize: '1.6rem', fontWeight: 900, letterSpacing: '-0.4px' }}>
            {orders.length > 0 ? `${orders.length} order${orders.length === 1 ? '' : 's'}` : 'No orders yet'}
          </h2>
          {orders.length > 0 && (
            <div style={{ marginTop: '4px', fontSize: '0.85rem', color: 'rgba(255,255,255,0.88)', fontWeight: 600 }}>
              You've spent <span style={{ color: '#fff', fontWeight: 800 }}>{fmtINR(stats.totalSpent)}</span> with Zeepzy
            </div>
          )}
        </div>
      </div>

      {/* ── CONTENT PULLED UP ───────────────────────────── */}
      <div style={{ padding: '0 14px', maxWidth: '600px', margin: '0 auto', marginTop: '-36px', position: 'relative', zIndex: 2 }}>

        {/* CONDITIONAL KHATA DUE BANNER (ONLY IF USER ACTUALLY USES KHATA & HAS DUES OR PENDING VERIFY) */}
        {khataInfo?.hasAnyKhata === true && (khataInfo.totalPendingAcrossShops > 0 || khataInfo.pendingVerificationCount > 0) && (
          <div style={{
            background: 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)',
            border: '2px solid #f59e0b',
            borderRadius: '18px',
            padding: '12px 15px',
            marginBottom: '12px',
            boxShadow: '0 10px 24px rgba(245, 158, 11, 0.18)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
          }}>
            <div>
              <div style={{ fontWeight: 900, color: '#92400e', fontSize: '0.94rem' }}>
                📒 Store Khata Due: ₹{Math.round(khataInfo.totalPendingAcrossShops || 0)}
              </div>
              <div style={{ fontSize: '0.74rem', color: '#b45309', fontWeight: 700, marginTop: '2px' }}>
                Across {khataInfo.activeShopsCount || 1} store{(khataInfo.activeShopsCount || 1) === 1 ? '' : 's'}
                {khataInfo.pendingVerificationCount > 0 ? ` • ⏳ ${khataInfo.pendingVerificationCount} UPI claim(s) verifying` : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowMyKhata(true)}
              style={{
                padding: '8px 13px',
                borderRadius: '11px',
                border: 'none',
                background: '#d97706',
                color: '#fff',
                fontWeight: 900,
                fontSize: '0.78rem',
                cursor: 'pointer',
              }}
            >
              Open Passbook &amp; Pay ›
            </button>
          </div>
        )}

        {/* STATS STRIP */}
        {orders.length > 0 && (
          <div style={{
            background: '#fff', border: '1px solid #e2e8f0', borderRadius: '20px',
            boxShadow: '0 12px 28px rgba(15,23,42,0.10)',
            padding: '14px', display: 'grid',
            gridTemplateColumns: '1fr 1px 1fr 1px 1fr',
            gap: '8px', alignItems: 'center', marginBottom: '14px',
          }}>
            <Stat label="Orders" value={stats.total} icon="📦" />
            <div style={{ width: '1px', height: '38px', background: '#e2e8f0' }} />
            <Stat label="Total spent" value={fmtINR(stats.totalSpent)} icon="💰" small />
            <div style={{ width: '1px', height: '38px', background: '#e2e8f0' }} />
            <Stat label="Favourite shop" value={stats.favShop} icon={<StorefrontIcon size={14} color="#16a34a" />} small ellipsis />
          </div>
        )}

        {/* SEARCH */}
        {orders.length > 0 && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: '10px',
            background: '#fff', borderRadius: '14px', padding: '11px 14px',
            border: '1px solid #e2e8f0', boxShadow: '0 1px 2px rgba(15,23,42,0.04)',
            marginBottom: '12px',
          }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              type="text"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="Search by shop or item…"
              style={{
                flex: 1, border: 'none', outline: 'none', background: 'transparent',
                fontSize: '0.92rem', fontWeight: 500, color: '#0f172a',
              }}
            />
            {searchQ && (
              <button
                onClick={() => setSearchQ('')}
                aria-label="Clear search"
                style={{ background: '#f1f5f9', border: 'none', borderRadius: '999px', padding: '4px 8px', fontSize: '0.75rem', fontWeight: 700, color: '#64748b', cursor: 'pointer' }}
              >
                ✕
              </button>
            )}
          </div>
        )}

        {/* TABS */}
        {orders.length > 0 && (
          <div className="op-hide-scroll" style={{
            display: 'flex', gap: '8px', overflowX: 'auto',
            marginBottom: '14px', paddingBottom: '2px',
          }}>
            {TABS.map(t => {
              const active = activeTab === t.key;
              const n = counts[t.key] ?? 0;
              return (
                <button
                  key={t.key}
                  onClick={() => setActiveTab(t.key)}
                  className="op-press"
                  style={{
                    flexShrink: 0,
                    padding: '8px 14px',
                    borderRadius: '999px',
                    border: active ? '1px solid #0f172a' : '1px solid #e2e8f0',
                    background: active ? '#0f172a' : '#fff',
                    color: active ? '#fff' : '#0f172a',
                    fontWeight: 800, fontSize: '0.82rem',
                    cursor: 'pointer',
                    display: 'inline-flex', alignItems: 'center', gap: '6px',
                    boxShadow: active ? '0 4px 12px rgba(15,23,42,0.18)' : 'none',
                  }}
                >
                  {t.label}
                  <span style={{
                    background: active ? 'rgba(255,255,255,0.18)' : '#f1f5f9',
                    color: active ? '#fff' : '#475569',
                    padding: '1px 8px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 800,
                  }}>{n}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* BUY AGAIN SHELF */}
        {frequentItems.length > 0 && (
          <div style={{ marginBottom: '20px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
              <h3 style={{ margin: 0, color: '#0f172a', fontSize: '1.05rem', fontWeight: 900, letterSpacing: '-0.2px' }}>
                Buy again ↻
              </h3>
              <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 700 }}>Tap + to add</span>
            </div>
            <div className="op-hide-scroll" style={{ display: 'flex', gap: '10px', overflowX: 'auto', paddingBottom: '4px' }}>
              {frequentItems.map(({ item, count }, i) => {
                const product = itemToCartProduct(item);
                return (
                  <div key={i} style={{
                    flexShrink: 0, width: '128px',
                    background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px',
                    padding: '10px', position: 'relative',
                    boxShadow: '0 2px 8px rgba(15,23,42,0.04)',
                  }}>
                    <div style={{
                      height: '70px', borderRadius: '10px',
                      background: product.image ? '#f8fafc' : 'linear-gradient(135deg, #f0fdf4, #dcfce7)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: '1.6rem', marginBottom: '8px', overflow: 'hidden',
                    }}>
                      {product.image
                        ? <img src={cdnImage(product.image, 200)} alt={product.name} loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        : <span>{product.emoji || '🛒'}</span>}
                    </div>
                    <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#0f172a', lineHeight: 1.25, height: '34px', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                      {product.name}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px' }}>
                      <span style={{ fontSize: '0.82rem', fontWeight: 900, color: '#0f172a' }}>{fmtINR(product.sellingPrice)}</span>
                      <button
                        onClick={() => handleReorderItem(item)}
                        aria-label={`Add ${product.name}`}
                        className="op-press"
                        style={{
                          background: '#16a34a', color: '#fff', border: 'none',
                          width: '26px', height: '26px', borderRadius: '8px',
                          fontWeight: 900, fontSize: '1rem', cursor: 'pointer',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          boxShadow: '0 4px 10px rgba(22,163,74,0.32)',
                        }}
                      >+</button>
                    </div>
                    {count > 1 && (
                      <div style={{
                        position: 'absolute', top: '6px', right: '6px',
                        background: 'rgba(15,23,42,0.85)', color: '#fff',
                        fontSize: '0.62rem', fontWeight: 800,
                        padding: '2px 6px', borderRadius: '999px',
                      }}>×{count}</div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* LIST HEADER */}
        {orders.length > 0 && (
          <h3 style={{ margin: '0 4px 12px', color: '#0f172a', fontSize: '1.05rem', fontWeight: 900, letterSpacing: '-0.2px' }}>
            {activeTab === 'all' ? 'All orders' : TABS.find(t => t.key === activeTab)?.label + ' orders'}
            <span style={{ marginLeft: '8px', color: '#94a3b8', fontWeight: 700, fontSize: '0.85rem' }}>({filtered.length})</span>
          </h3>
        )}

        {/* LOADING / EMPTY / LIST */}
        {loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {[1, 2, 3].map(i => (
              <div key={i} className="op-skel" style={{ height: '120px', borderRadius: '18px' }} />
            ))}
          </div>
        ) : orders.length === 0 ? (
          <EmptyState onExit={onExit} />
        ) : filtered.length === 0 ? (
          <div style={{ background: '#fff', borderRadius: '16px', padding: '32px 20px', textAlign: 'center', border: '1px dashed #cbd5e1' }}>
            <div style={{ fontSize: '2rem', marginBottom: '8px' }}>🔍</div>
            <div style={{ fontWeight: 800, color: '#0f172a', marginBottom: '4px' }}>No matching orders</div>
            <div style={{ fontSize: '0.85rem', color: '#64748b', fontWeight: 500 }}>
              Try a different search or switch tabs.
            </div>
          </div>
        ) : (
          <div className="op-fade" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {liveFiltered.map((order) => (
              <OrderCard
                key={order._id}
                order={order}
                onOpen={() => setSelectedOrder(order)}
                onCancel={() => initiateCancel(order._id)}
                onReview={() => { setOrderToReview(order); setIsReviewModalOpen(true); }}
                onReorderItem={handleReorderItem}
                onCustomerArrived={handleCustomerArrived}
                onOpenChat={setChatOrder}
                onRespondKhata={handleRespondKhata}
                isRespondingKhata={isRespondingKhata}
              />
            ))}

            {/* SAVED BASKETS INJECTED HERE (Option 1) */}
            {activeTab === 'all' && !searchQ && (
              <div style={{ marginTop: liveFiltered.length > 0 ? '12px' : '0', marginBottom: '12px', animation: 'opFade 0.4s ease-out' }}>
                <h3 style={{ fontSize: '1.3rem', fontWeight: 800, color: '#0f172a', marginBottom: '12px', paddingLeft: '4px', display: 'flex', alignItems: 'center', gap: '8px', letterSpacing: '-0.3px' }}>
                  Your Saved Baskets
                </h3>
                <div className="op-hide-scroll" style={{ display: 'flex', gap: '12px', overflowX: 'auto', padding: '4px 4px 12px 4px', margin: '0 -4px' }}>

                  {baskets.map((basket, i) => {
                    const price = basket.items.reduce((sum, item) => sum + (Number(item.sellingPrice || item.mrp) * (item.qty || 1)), 0);
                    const colors = i % 2 === 0 ? { bg: 'linear-gradient(135deg, #dcfce7 0%, #bbf7d0 100%)', border: 'rgba(34, 197, 94, 0.15)', text: '#14532d', subtext: '#166534', btn: '#16a34a', shadow: 'rgba(22, 163, 74, 0.3)' } : { bg: 'linear-gradient(135deg, #fef2f2 0%, #fee2e2 100%)', border: 'rgba(239, 68, 68, 0.15)', text: '#7f1d1d', subtext: '#991b1b', btn: '#ef4444', shadow: 'rgba(239, 68, 68, 0.3)' };
                    return (
                      <div
                        key={basket.id}
                        className="op-press"
                        onClick={() => handleOpenBasket(basket.id)}
                        style={{ cursor: 'pointer', flexShrink: 0, width: '220px', background: colors.bg, borderRadius: '20px', padding: '16px', border: '1px solid rgba(255,255,255,0.4)', boxShadow: `0 8px 20px ${colors.border}`, display: 'flex', flexDirection: 'column', gap: '14px', position: 'relative', overflow: 'hidden' }}
                      >
                        <div aria-hidden="true" style={{ position: 'absolute', top: '-10px', right: '-10px', fontSize: '4rem', opacity: 0.1, transform: 'rotate(15deg)' }}>{basket.emoji || '🛒'}</div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', position: 'relative', zIndex: 1 }}>
                          <div style={{ fontSize: '1.8rem' }}>{basket.emoji || '🛒'}</div>
                          <button
                            onClick={(e) => { e.stopPropagation(); handleShareBasket(basket); }}
                            style={{ background: 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)', border: 'none', borderRadius: '12px', padding: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', boxShadow: '0 4px 12px rgba(37, 99, 235, 0.3)' }}
                          >
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 17 20 12 15 7"></polyline><path d="M4 18v-2a4 4 0 0 1 4-4h12"></path></svg>
                          </button>
                        </div>
                        <div style={{ position: 'relative', zIndex: 1 }}>
                          <div style={{ fontSize: '1.05rem', fontWeight: 800, color: colors.text, marginBottom: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{basket.name}</div>
                          <div style={{ fontSize: '0.85rem', color: colors.subtext, fontWeight: 600 }}>{basket.items.length} Items • ₹{price.toLocaleString()}</div>
                        </div>
                        <button
                          onClick={(e) => { e.stopPropagation(); handleCheckoutBasket(basket); }}
                          style={{ width: '100%', padding: '12px', background: colors.btn, color: '#fff', borderRadius: '14px', border: 'none', fontWeight: 800, fontSize: '0.9rem', cursor: 'pointer', boxShadow: `0 4px 12px ${colors.shadow}`, position: 'relative', zIndex: 1, textShadow: '0 1px 2px rgba(0,0,0,0.1)' }}
                        >
                          Add to Cart
                        </button>
                      </div>
                    );
                  })}

                  <div onClick={() => window.location.hash = "#baskets"} className="op-press" style={{ flexShrink: 0, width: '140px', background: '#fff', borderRadius: '20px', padding: '16px', border: '2px dashed #cbd5e1', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '10px', cursor: 'pointer' }}>
                    <div style={{ width: '44px', height: '44px', borderRadius: '50%', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#475569' }}>
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                    </div>
                    <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#475569', textAlign: 'center', lineHeight: 1.2 }}>View &<br />Manage</div>
                  </div>

                </div>
              </div>
            )}

            {pastFiltered.map((order) => (
              <OrderCard
                key={order._id}
                order={order}
                onOpen={() => setSelectedOrder(order)}
                onCancel={() => initiateCancel(order._id)}
                onReview={() => { setOrderToReview(order); setIsReviewModalOpen(true); }}
                onReorderItem={handleReorderItem}
                onCustomerArrived={handleCustomerArrived}
                onOpenChat={setChatOrder}
                onRespondKhata={handleRespondKhata}
                isRespondingKhata={isRespondingKhata}
              />
            ))}
          </div>
        )}
      </div>

      {/* MODALS */}
      <ReceiptModal
        selectedOrder={selectedOrder}
        setSelectedOrder={setSelectedOrder}
        onReorderItem={handleReorderItem}
        user={user}
        onCustomerArrived={handleCustomerArrived}
        onOpenChat={setChatOrder}
        onRespondKhata={handleRespondKhata}
        isRespondingKhata={isRespondingKhata}
        onReviewsDeleted={(orderId) => {
          setOrders(prev => prev.map(o => o._id === orderId ? { ...o, isReviewed: false } : o));
          // Close the receipt modal too — the order just became review-able again,
          // user can tap Rate from the order card if they want.
          setSelectedOrder(null);
        }}
      />
      <MyKhataModal
        open={showMyKhata}
        onClose={() => setShowMyKhata(false)}
        user={user}
        onKhataUpdated={() => {
          fetchUserKhata();
          fetchOrders();
        }}
      />
      <OrderReviewModal
        isOpen={isReviewModalOpen}
        onClose={() => setIsReviewModalOpen(false)}
        order={orderToReview}
        onSubmitReviews={async (payload) => {
          // Hit /reviews/order-review with the bearer token. Previously the
          // OrdersPage swallowed the payload and showed a "Feedback received!"
          // toast — no review ever reached the server.
          try {
            const res = await userFetch(user, `/reviews/order-review`, {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            if (res.ok) {
              triggerToast("Thanks for the review!");
              setIsReviewModalOpen(false);
              // Optimistically flip isReviewed locally so the "Rate" CTA hides.
              if (orderToReview?._id) {
                setOrders(prev => prev.map(o => o._id === orderToReview._id ? { ...o, isReviewed: true } : o));
              }
              fetchOrders();
            } else {
              const err = await res.json().catch(() => ({}));
              triggerToast(err.error || "Could not submit review.", 'error');
            }
          } catch (e) {
            triggerToast("Network error — try again.", 'error');
          }
        }}
      />

      {/* 💬 IN-APP WHATSAPP-STYLE CHAT & QUICK REPLACEMENT DRAWER */}
      {chatOrder && (
        <OrderChatDrawer
          orderId={chatOrder._id}
          role="user"
          sessionUser={user}
          orderData={chatOrder}
          onClose={() => setChatOrder(null)}
          onOrderUpdated={(updated) => {
            if (!updated?._id) return;
            setOrders(prev => prev.map(o => o._id === updated._id ? { ...o, ...updated } : o));
            setChatOrder(prev => (prev && prev._id === updated._id ? { ...prev, ...updated } : null));
          }}
        />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
function Stat({ label, value, icon, small, ellipsis }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, padding: '0 2px' }}>
      <div style={{ fontSize: '0.62rem', color: '#64748b', fontWeight: 800, letterSpacing: '0.5px', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '4px' }}>
        <span style={{ fontSize: '0.9rem' }}>{icon}</span>
        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
      </div>
      <div
        title={ellipsis ? value : undefined}
        style={{
          fontSize: small ? '0.92rem' : '1.15rem',
          fontWeight: 900, color: '#0f172a',
          marginTop: '3px', letterSpacing: '-0.3px',
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        }}>
        {value}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────
function OrderCard({ order, onOpen, onCancel, onReview, onReorderItem, onCustomerArrived, onOpenChat, onRespondKhata, isRespondingKhata }) {
  const stage = stageOf(order.status);
  const live = stage !== 'delivered' && stage !== 'cancelled';
  const isPending = stage === 'pending';
  const isDelivered = stage === 'delivered';
  const isCancelled = stage === 'cancelled';
  const isReady = stage === 'ready';
  const isArrived = Boolean(order.customerArrivedAt);
  const shortId = (order._id || '').slice(-5).toUpperCase();

  const accentColor = isCancelled ? '#94a3b8' : isDelivered ? '#16a34a' : isReady ? '#10b981' : '#ef4444';
  const badgeBg = isCancelled ? '#f1f5f9' : isDelivered ? '#ecfdf5' : isReady ? '#ecfdf5' : '#fef2f2';
  const badgeFg = isCancelled ? '#64748b' : isDelivered ? '#15803d' : isReady ? '#10b981' : '#ef4444';
  const badgeBorder = isCancelled ? '#e2e8f0' : isDelivered ? '#d1fae5' : isReady ? '#d1fae5' : '#fee2e2';

  const items = Array.isArray(order?.items) ? order.items.filter(Boolean) : [];
  const previewItems = items.slice(0, 3);
  const extraCount = items.length - previewItems.length;
  const createdAt = order?.createdAt ? new Date(order.createdAt) : null;

  // 🕒 Pickup time chosen at checkout — only relevant while order is live.
  const isUrgent = Boolean(order.isUrgent);
  const pickupAt = order.pickupTime ? new Date(order.pickupTime) : null;
  const pickupClock = (pickupAt && !Number.isNaN(pickupAt.getTime()))
    ? pickupAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : null;
  const showPickupBadge = live && (isUrgent || pickupClock);

  return (
    <div
      onClick={onOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}
      className="op-press"
      style={{
        background: '#fff', padding: '14px', borderRadius: '18px',
        boxShadow: '0 4px 14px rgba(15,23,42,0.05)',
        border: '1px solid #f1f5f9',
        position: 'relative', cursor: 'pointer', overflow: 'hidden',
      }}
    >
      {/* Accent strip */}
      <div style={{ position: 'absolute', top: 0, left: '20px', width: '40px', height: '3px', background: accentColor, borderBottomLeftRadius: '4px', borderBottomRightRadius: '4px' }} />

      {/* Header row */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginTop: '4px' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: '0.66rem', color: '#94a3b8', fontWeight: 800, letterSpacing: '0.6px' }}>
            ORDER #{(order._id || '').slice(-5).toUpperCase()}
          </div>
          <h4 style={{ margin: '2px 0 0', color: '#0f172a', fontSize: '1.05rem', fontWeight: 900, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', letterSpacing: '-0.2px' }}>
            {order.shopId?.name || "Local shop"}
          </h4>
          {createdAt && (
            <div style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600, marginTop: '2px' }}>
              {createdAt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · {createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
          <div style={{
            background: badgeBg, color: badgeFg,
            padding: '5px 11px', borderRadius: '999px',
            fontWeight: 800, fontSize: '0.74rem', whiteSpace: 'nowrap',
            border: `1px solid ${badgeBorder}`,
            display: 'inline-flex', alignItems: 'center', gap: '5px',
            flexShrink: 0,
          }}>
            {live && <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: accentColor, boxShadow: `0 0 0 3px ${accentColor}22` }} />}
            {order.status || 'Pending'}
          </div>
          {order.fulfillmentType === 'DELIVERY' && (
            <span style={{ fontSize: '0.66rem', fontWeight: 800, color: '#166534', background: '#dcfce7', padding: '2px 8px', borderRadius: '6px' }}>
              🛵 Home Delivery
            </span>
          )}
        </div>
      </div>

      {/* 🔐 DELIVERY HANDOVER OTP (Shown while order is live) */}
      {order.fulfillmentType === 'DELIVERY' && order.deliveryOtp && !isDelivered && !isCancelled && (
        <div style={{
          marginTop: '10px',
          padding: '10px 14px',
          background: 'linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%)',
          borderRadius: '12px',
          border: '1.5px solid #86efac',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}>
          <div>
            <div style={{ fontSize: '0.68rem', color: '#166534', fontWeight: 900, letterSpacing: '0.5px' }}>
              🔐 DELIVERY HANDOVER OTP
            </div>
            <div style={{ fontSize: '0.68rem', color: '#4b5563', marginTop: '2px', fontWeight: 500 }}>
              Share with delivery boy upon receiving items
            </div>
          </div>
          <div style={{
            background: '#16a34a',
            color: '#fff',
            padding: '6px 14px',
            borderRadius: '8px',
            fontWeight: 900,
            fontSize: '1.25rem',
            letterSpacing: '3px',
            fontFamily: 'monospace',
            boxShadow: '0 2px 8px rgba(22, 163, 74, 0.25)'
          }}>
            {order.deliveryOtp}
          </div>
        </div>
      )}

      {/* Delivery destination address */}
      {order.fulfillmentType === 'DELIVERY' && order.deliveryAddress && (
        <div style={{ marginTop: '8px', fontSize: '0.74rem', color: '#64748b', display: 'flex', alignItems: 'center', gap: '4px' }}>
          <span>🛵 Delivering to:</span>
          <span style={{ fontWeight: 700, color: '#334155' }}>
            {order.deliveryAddress.label || 'Home'} ({[order.deliveryAddress.line1, order.deliveryAddress.landmark].filter(Boolean).join(', ')})
          </span>
        </div>
      )}

      {/* Pickup-time chip (live orders only, when not delivery) */}
      {showPickupBadge && order.fulfillmentType !== 'DELIVERY' && (
        <div style={{
          marginTop: '10px',
          display: 'inline-flex', alignItems: 'center', gap: '6px',
          padding: '5px 10px',
          borderRadius: '999px',
          background: isUrgent ? '#fef2f2' : '#f0fdf4',
          border: `1px solid ${isUrgent ? '#fecaca' : '#bbf7d0'}`,
          color: isUrgent ? '#b91c1c' : '#166534',
          fontSize: '0.72rem', fontWeight: 800, letterSpacing: '0.3px',
        }}>
          {isUrgent ? <>⚡ Urgent · ASAP</> : <>🕒 Pickup at {pickupClock}</>}
        </div>
      )}

      {/* Items preview with per-item reorder */}
      {previewItems.length > 0 && (
        <div style={{ marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {previewItems.map((it, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{
                width: '34px', height: '34px', borderRadius: '10px',
                background: it.image ? '#f8fafc' : 'linear-gradient(135deg, #f0fdf4, #dcfce7)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: '1.1rem', overflow: 'hidden', flexShrink: 0,
              }}>
                {it.image
                  ? <img src={cdnImage(it.image, 120)} alt="" loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  : <span>{it.emoji || '🛒'}</span>}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {it.name || 'Item'}
                </div>
                <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 600 }}>
                  ×{it.qty || 1} · {fmtINR(it.price || it.sellingPrice || 0)}
                </div>
              </div>
              {!isCancelled && (
                <button
                  onClick={(e) => { e.stopPropagation(); onReorderItem(it); }}
                  aria-label={`Reorder ${it.name}`}
                  className="op-press"
                  style={{
                    background: '#fff', color: '#16a34a',
                    border: '1px solid #bbf7d0',
                    padding: '5px 12px', borderRadius: '10px',
                    fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer',
                    display: 'inline-flex', alignItems: 'center', gap: '4px',
                    flexShrink: 0,
                  }}
                >
                  ↻ Buy
                </button>
              )}
            </div>
          ))}
          {extraCount > 0 && (
            <div style={{ fontSize: '0.78rem', color: '#64748b', fontWeight: 700, paddingLeft: '44px' }}>
              + {extraCount} more item{extraCount === 1 ? '' : 's'}
            </div>
          )}
        </div>
      )}

      {/* 📍 "I'M AT THE SHOP" / COUNTER ARRIVAL BANNER - Pickup orders only */}
      {live && !isCancelled && !isDelivered && order.fulfillmentType !== 'DELIVERY' && (isReady || isArrived) && (
        <div style={{ marginTop: '12px' }}>
          {isArrived ? (
            <div style={{
              background: 'linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)',
              border: '1.5px solid #f59e0b',
              borderRadius: '12px',
              padding: '9px 12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                <span style={{ fontSize: '1.2rem' }}>🔔</span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#92400e' }}>
                    Shopkeeper Alerted! Stand at counter
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#b45309', fontWeight: 600, marginTop: '1px' }}>
                    Pickup Token: <strong style={{ color: '#78350f', fontSize: '0.85rem' }}>#{shortId}</strong>
                  </div>
                </div>
              </div>
              <span style={{ background: '#f59e0b', color: '#fff', fontSize: '0.68rem', fontWeight: 900, padding: '3px 7px', borderRadius: '6px', flexShrink: 0 }}>
                AT SHOP 📍
              </span>
            </div>
          ) : (
            <button
              onClick={(e) => { e.stopPropagation(); onCustomerArrived && onCustomerArrived(order._id); }}
              className="op-press"
              style={{
                width: '100%',
                padding: '9px 12px',
                background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                color: '#fff',
                border: 'none',
                borderRadius: '11px',
                fontSize: '0.82rem',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                boxShadow: '0 4px 12px rgba(245, 158, 11, 0.28)',
                letterSpacing: '0.2px'
              }}
            >
              <span>📍</span> I'm at the Shop (दुकान पर पहुँच गए)
            </button>
          )}
        </div>
      )}

      {/* 📒 LIVE KHATA BILLING REQUEST BANNER (Shopkeeper -> Customer) */}
      {live && !isCancelled && order.khataRequest?.status === 'pending' && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            marginTop: '12px',
            background: 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)',
            border: '2px solid #f59e0b',
            borderRadius: '14px',
            padding: '12px 14px',
            boxShadow: '0 6px 18px rgba(245, 158, 11, 0.22)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
            <span style={{ fontSize: '1.4rem', lineHeight: 1 }}>📒</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: '0.88rem', fontWeight: 900, color: '#92400e', display: 'flex', alignItems: 'center', gap: '6px' }}>
                Khata Billing Request
                <span style={{ background: '#f59e0b', color: '#fff', fontSize: '0.65rem', padding: '1px 6px', borderRadius: '4px', fontWeight: 800 }}>ACTION NEEDED</span>
              </div>
              <div style={{ fontSize: '0.78rem', color: '#b45309', fontWeight: 600, marginTop: '2px' }}>
                {order.shopId?.name || "The shop"} requested to add <strong>₹{order.khataRequest?.amount || order.totalAmount}</strong> for this order to your Store Khata.
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
            <button
              onClick={() => onRespondKhata && onRespondKhata(order._id, 'accept')}
              disabled={isRespondingKhata === order._id}
              className="op-press"
              style={{
                flex: '1 1 auto',
                padding: '9px 12px',
                background: '#16a34a',
                color: '#fff',
                border: 'none',
                borderRadius: '10px',
                fontSize: '0.82rem',
                fontWeight: 800,
                cursor: 'pointer',
                boxShadow: '0 3px 10px rgba(22, 163, 74, 0.3)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
              }}
            >
              <span>✅</span> Accept & Add to Khata
            </button>
            <button
              onClick={() => onRespondKhata && onRespondKhata(order._id, 'decline')}
              disabled={isRespondingKhata === order._id}
              className="op-press"
              style={{
                flex: '0 0 auto',
                padding: '9px 12px',
                background: '#fff',
                color: '#dc2626',
                border: '1px solid #fca5a5',
                borderRadius: '10px',
                fontSize: '0.82rem',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Pay Cash / UPI
            </button>
          </div>
        </div>
      )}

      {/* Footer row */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '12px', marginTop: '12px', borderTop: '1px dashed #f1f5f9' }}>
        <div>
          <div style={{ fontSize: '0.88rem', color: '#475569', fontWeight: 700 }}>
            <span style={{ color: '#0f172a', fontWeight: 900 }}>{items.length}</span> item{items.length === 1 ? '' : 's'} · <span style={{ color: '#0f172a', fontWeight: 900 }}>{fmtINR(order.totalAmount)}</span>
          </div>
          {order.adjustedDelta ? (
            <div style={{ fontSize: '0.72rem', fontWeight: 800, color: order.adjustedDelta > 0 ? '#ea580c' : '#16a34a', marginTop: '1px' }}>
              {order.adjustedDelta > 0 ? `(+₹${order.adjustedDelta} adjusted in chat)` : `(-₹${Math.abs(order.adjustedDelta)} adjusted in chat)`}
            </div>
          ) : null}
          {order.paymentMethod === 'UPI' && order.upiTransactionId && (
            <div style={{ marginTop: '4px' }}>
              <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 900, background: order.paymentStatus === 'Paid' ? '#dcfce7' : '#fef9c3', color: order.paymentStatus === 'Paid' ? '#15803d' : '#854d0e', border: `1px solid ${order.paymentStatus === 'Paid' ? '#86efac' : '#fde68a'}` }}>
                {order.paymentStatus === 'Paid' ? '✅' : '⏳'} UPI Ref: {order.upiTransactionId}
              </span>
            </div>
          )}
          {order.paymentMethod === 'KHATA' && (
            <div style={{ marginTop: '4px' }}>
              {order.paymentStatus === 'Paid' ? (
                <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 900, background: '#dcfce7', color: '#15803d', border: '1px solid #86efac' }}>
                  ✅ Khata Settled
                </span>
              ) : (Number(order.paidAmount) || 0) > 0 ? (
                <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 900, background: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d' }}>
                  ⚖️ ₹{order.paidAmount} Paid · ₹{order.khataAmount ?? Math.max(0, (Number(order.totalAmount) || 0) - Number(order.paidAmount))} Khata
                </span>
              ) : (
                <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 900, background: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d' }}>
                  📒 Billed to Store Khata: ₹{order.khataAmount || order.totalAmount} Due{(order.khataSnapshot?.isFirstKhata || order.khataSnapshot?.isFirstTimeKhata) ? ' · 1st Entry' : ''}
                </span>
              )}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {live && (
            <button
              onClick={(e) => { e.stopPropagation(); onOpenChat && onOpenChat(order); }}
              aria-label="Chat with shopkeeper"
              className="op-press"
              style={{
                background: '#25d366',
                color: '#fff',
                border: 'none',
                padding: '6px 12px',
                borderRadius: '10px',
                fontSize: '0.78rem',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                boxShadow: '0 2px 6px rgba(37, 211, 102, 0.3)'
              }}
            >
              <ChatIcon size={14} color="#ffffff" />
              <span>Chat</span>
              {Number(order.unreadCountUser) > 0 && (
                <span style={{
                  background: '#ef4444',
                  color: '#fff',
                  borderRadius: '999px',
                  padding: '1px 5px',
                  fontSize: '0.66rem',
                  fontWeight: 900
                }}>
                  {order.unreadCountUser}
                </span>
              )}
            </button>
          )}
          {isPending && (
            <button
              onClick={(e) => { e.stopPropagation(); onCancel(); }}
              className="op-press"
              style={{ background: '#fff', color: '#64748b', border: '1px solid #e2e8f0', padding: '6px 11px', borderRadius: '10px', fontSize: '0.78rem', fontWeight: 800, cursor: 'pointer' }}
            >
              Cancel
            </button>
          )}
          {order.shopId?.phone && (
            <a
              href={`tel:${order.shopId.phone}`}
              onClick={(e) => e.stopPropagation()}
              aria-label="Call shop"
              className="op-press"
              style={{ background: '#f8fafc', color: '#0f172a', padding: '6px 10px', borderRadius: '10px', textDecoration: 'none', fontSize: '0.78rem', fontWeight: 800, border: '1px solid #e2e8f0', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
            >
              📞
            </a>
          )}
          {isDelivered && !order.isReviewed && (
            <button
              onClick={(e) => { e.stopPropagation(); onReview(); }}
              className="op-press"
              style={{ background: '#fef2f2', color: '#ef4444', border: '1px solid #fecaca', padding: '6px 11px', borderRadius: '10px', fontSize: '0.78rem', fontWeight: 800, cursor: 'pointer' }}
            >
              ⭐ Rate
            </button>
          )}
          <button
            onClick={(e) => { e.stopPropagation(); onOpen(); }}
            aria-label="Open bill"
            className="op-press"
            style={{ background: '#0f172a', color: '#fff', border: 'none', padding: '6px 12px', borderRadius: '10px', fontSize: '0.78rem', fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
          >
            Bill ›
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────
function EmptyState({ onExit }) {
  return (
    <div style={{
      background: '#fff', borderRadius: '20px', padding: '36px 24px',
      textAlign: 'center', border: '1px solid #e2e8f0',
      boxShadow: '0 4px 14px rgba(15,23,42,0.04)',
    }}>
      <div style={{
        width: '74px', height: '74px', margin: '0 auto 14px',
        borderRadius: '50%',
        background: 'linear-gradient(135deg, #f0fdf4, #dcfce7)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: '2.2rem',
      }}>🛍️</div>
      <h3 style={{ margin: '0 0 6px', fontSize: '1.15rem', fontWeight: 900, color: '#0f172a' }}>No orders yet</h3>
      <p style={{ margin: '0 0 18px', fontSize: '0.88rem', color: '#64748b', fontWeight: 500, lineHeight: 1.5 }}>
        Your orders, receipts and quick re-orders will appear here once you place your first one.
      </p>
      <button
        onClick={onExit}
        className="op-press"
        style={{
          padding: '12px 22px',
          background: 'linear-gradient(135deg, #16a34a, #15803d)',
          color: '#fff', border: 'none', borderRadius: '12px',
          fontWeight: 800, fontSize: '0.92rem', cursor: 'pointer',
          boxShadow: '0 8px 22px rgba(22, 163, 74, 0.28)',
        }}
      >
        Start shopping →
      </button>
    </div>
  );
}
