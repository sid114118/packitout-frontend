import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { useToast, useConfirm } from './ui/DialogProvider.jsx';
import { useBaskets } from './utils/useBaskets.js';
import { userFetch, clearAdminToken, exchangeIdTokenForSession } from './utils/api.js';
import { initAnalytics } from './utils/analyticsEngine.js';
import { auth } from './utils/firebase.js';
import { getRedirectResult } from 'firebase/auth';

// Eagerly imported: rendered on the customer's first paint.
import Header from './Header.jsx';
import ProductFeed from './ProductFeed.jsx';
import BottomNav from './BottomNav.jsx';
import InstallAppBanner from './InstallAppBanner.jsx';

// Lazy: only fetched when the user navigates into them. Keeps the customer's
// initial bundle from carrying admin/shop/account/cart/nearby code.
const AdminDashboard = lazy(() => import('./AdminDashboard.jsx'));
const AdminLogin = lazy(() => import('./AdminLogin.jsx'));
const ShopDashboard = lazy(() => import('./ShopDashboard.jsx'));
const ShopLogin = lazy(() => import('./ShopLogin.jsx'));
const RiderDashboard = lazy(() => import('./RiderDashboard.jsx'));
const RiderLogin = lazy(() => import('./RiderLogin.jsx'));
const UserDashboard = lazy(() => import('./UserDashboard.jsx'));
const OrdersPage = lazy(() => import('./OrdersPage.jsx'));
const UserAuth = lazy(() => import('./UserAuth.jsx'));
const Cart = lazy(() => import('./Cart.jsx'));
const OrderSuccess = lazy(() => import('./OrderSuccess.jsx'));
const Nearby = lazy(() => import('./Nearby.jsx'));
const ShopDetail = lazy(() => import('./ShopDetail.jsx'));
const ManageBaskets = lazy(() => import('./ManageBaskets.jsx'));
const SharedBasketView = lazy(() => import('./SharedBasketView.jsx'));
const PosBillView = lazy(() => import('./PosBillView.jsx'));
const AboutPage = lazy(() => import('./AboutPage.jsx'));
import BasketDrawer from './components/BasketDrawer.jsx';
import ShopWelcomeModal from './components/ui/ShopWelcomeModal.jsx';
import { triggerShopWelcome } from './utils/shopWelcome.js';

const BASE_URL = (import.meta.env.VITE_API_BASE || "https://darkslategrey-snail-415133.hostingersite.com");

// Module-level so repeated calls (login/logout) don't kick off duplicate fetches.
// Bundling init() into the promise guarantees that anyone awaiting
// loadOneSignal() — login, logout, prompt — sees an initialized SDK. Without
// this, a user logging in before the deferred init fires would call
// OneSignal.login(id) on an un-initialized SDK and the External ID would never
// register, so backend pushes had no one to deliver to.
// OneSignal app ID is public (it ships in the browser SDK init), but it
// belongs in env so a non-prod build never points at the production app.
// allowLocalhostAsSecureOrigin must stay OFF in production — leaving it on
// silently disables OneSignal's strict-origin checks. Default to the
// production app ID so existing deploys keep working if the env var hasn't
// been set yet.
const ONESIGNAL_APP_ID = (import.meta.env.VITE_ONESIGNAL_APP_ID || "1da2e78d-0874-4965-a895-42c9237ee92b");

// Fallback dummy to prevent UI freezes or spam when OneSignal origin does not match
const dummyOneSignal = {
  login: async () => {},
  logout: async () => {},
  Slidedown: { promptPush: async () => {} },
  User: { addTag: async () => {}, removeTag: async () => {} }
};

let onesignalPromise;
const loadOneSignal = () => {
  if (!onesignalPromise) {
    onesignalPromise = import('react-onesignal')
      .then(async (m) => {
        try {
          const OneSignal = m.default;
          await OneSignal.init({
            appId: ONESIGNAL_APP_ID,
            allowLocalhostAsSecureOrigin: import.meta.env.DEV,
          });
          return OneSignal;
        } catch (initErr) {
          console.warn("OneSignal disabled on this origin:", initErr?.message || initErr);
          return dummyOneSignal;
        }
      })
      .catch((err) => {
        console.warn("OneSignal failed to load:", err?.message || err);
        return dummyOneSignal;
      });
  }
  return onesignalPromise;
};

const RouteFallback = () => (
  <div style={{ minHeight: '60vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '14px', color: '#64748b', fontSize: '0.9rem', fontWeight: 600 }}>
    <div className="pio-spinner" aria-hidden="true" />
    <span>Loading…</span>
  </div>
);

class CrashCatcher extends React.Component {
  constructor(props) { super(props); this.state = { err: null, info: null }; }
  componentDidCatch(error, info) { this.setState({ err: error.toString(), info: info.componentStack }); }
  render() {
    if (this.state.err) {
      return (
        <div style={{ padding: '40px 20px', minHeight: '100vh', background: '#f4f6f8', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ width: '100%', maxWidth: '420px', background: '#fff', borderRadius: '20px', padding: '28px 22px', boxShadow: '0 10px 25px rgba(15,23,42,0.08)', textAlign: 'center' }}>
            <div style={{ width: '64px', height: '64px', margin: '0 auto 18px', borderRadius: '50%', background: '#fee2e2', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
            </div>
            <h2 style={{ margin: '0 0 8px', fontSize: '1.2rem', fontWeight: 800, color: '#0f172a' }}>Something went wrong</h2>
            <p style={{ margin: '0 0 20px', fontSize: '0.9rem', color: '#64748b', lineHeight: 1.5 }}>
              We hit an unexpected error. You can try again — your info is safe.
            </p>
            <details style={{ textAlign: 'left', marginBottom: '20px', fontSize: '0.75rem', color: '#94a3b8' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Show details</summary>
              <pre style={{ marginTop: '8px', padding: '10px', background: '#f8fafc', borderRadius: '8px', overflowX: 'auto', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{this.state.err}</pre>
            </details>
            <button
              onClick={() => window.location.reload()}
              className="pio-press"
              style={{ width: '100%', padding: '14px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: '12px', fontWeight: 800, fontSize: '1rem', cursor: 'pointer', boxShadow: '0 8px 22px rgba(22, 163, 74, 0.28)' }}
            >
              Reload app
            </button>
            <button
              onClick={() => { localStorage.removeItem("packitout_cart"); window.location.reload(); }}
              className="pio-press"
              style={{ marginTop: '10px', width: '100%', padding: '14px', background: '#fff', color: '#0f172a', border: '1px solid #e2e8f0', borderRadius: '12px', fontWeight: 700, fontSize: '0.95rem', cursor: 'pointer' }}
            >
              Clear cart and reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const toast = useToast();
  const confirm = useConfirm();
  const isShopApp = import.meta.env.VITE_APP_MODE === "shop";
  const [currentView, setCurrentView] = useState(isShopApp ? "shop" : "customer");
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState(false);
  const [isShopAuthenticated, setIsShopAuthenticated] = useState(() => {
    try {
      const saved = localStorage.getItem("packitout_shop");
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });
  const [riderSession, setRiderSession] = useState(() => {
    try {
      const saved = localStorage.getItem("packitout_rider");
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });
  const [viewingShop, setViewingShop] = useState(null);
  const [selectedCategory, setSelectedCategory] = useState(null); 
  
  // 🏷️ NEW: Brand State
  const [selectedBrand, setSelectedBrand] = useState(null); 

  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [autoStartVoiceSearch, setAutoStartVoiceSearch] = useState(false);
  const [isHeaderVisible, setIsHeaderVisible] = useState(true);
  // ref instead of state so the scroll listener doesn't re-bind every event
  // (which used to remove + add the listener tens of times per second).
  const lastScrollYRef = useRef(0);
  
  const [loggedInUser, setLoggedInUser] = useState(() => {
    try {
      const saved = localStorage.getItem("packitout_user");
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });

  const loggedInUserRef = useRef(loggedInUser);
  loggedInUserRef.current = loggedInUser;
  const qrSwitchInFlightRef = useRef(false);

  const [guestShopRevision, setGuestShopRevision] = useState(0);

  useEffect(() => {
    const handleShopChanged = () => {
      setGuestShopRevision(r => r + 1);
    };
    window.addEventListener('PACKITOUT_SHOP_CHANGED', handleShopChanged);
    return () => window.removeEventListener('PACKITOUT_SHOP_CHANGED', handleShopChanged);
  }, []);

  const effectiveFeedUser = React.useMemo(() => {
    if (loggedInUser) return loggedInUser;
    try {
      const guestShopId = localStorage.getItem("packitout_guest_shop_id");
      const guestPincode = localStorage.getItem("packitout_guest_pincode");
      if (guestShopId) {
        return { primaryShop: guestShopId, pincode: guestPincode, isGuest: true };
      }
    } catch (e) {}
    return null;
  }, [loggedInUser, guestShopRevision]);

  const { baskets } = useBaskets();

  // 🔔 BASKET REMINDER CHECK
  useEffect(() => {
    const notified = JSON.parse(sessionStorage.getItem('packitout_notified_baskets') || '[]');
    let newlyNotified = [...notified];

    baskets.forEach(basket => {
      if (basket.reminderDays > 0 && basket.lastOrderedAt) {
        const daysSinceOrder = (Date.now() - basket.lastOrderedAt) / (1000 * 60 * 60 * 24);
        if (daysSinceOrder >= basket.reminderDays && !notified.includes(basket.id)) {
          toast(`Reminder: Time to reorder your "${basket.name}" basket! 🛒`, "info", 5000);
          newlyNotified.push(basket.id);
        }
      }
    });

    if (newlyNotified.length > notified.length) {
      sessionStorage.setItem('packitout_notified_baskets', JSON.stringify(newlyNotified));
    }
  }, [baskets]);

  // Cart is namespaced per-user as `packitout_cart_<userId>`. The legacy
  // `packitout_cart` key was global — logging out of account A and into
  // account B on the same device leaked A's cart to B (and silently let B
  // check out with A's items). On first read for a user we migrate the
  // legacy key to the new namespace if it exists.
  const loadCartFor = (uid) => {
    if (!uid) return [];
    try {
      const key = `packitout_cart_${uid}`;
      let raw = localStorage.getItem(key);
      if (raw == null) {
        // One-shot migration from the old global key.
        const legacy = localStorage.getItem("packitout_cart");
        if (legacy) {
          try {
            const parsedLegacy = JSON.parse(legacy);
            if (Array.isArray(parsedLegacy)) {
              try { localStorage.setItem(key, legacy); } catch (e) {}
              raw = legacy;
            }
          } catch { /* ignore */ }
          localStorage.removeItem("packitout_cart");
        }
      }
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(i => i !== null) : [];
    } catch { return []; }
  };

  const [cart, setCart] = useState(() => loadCartFor(loggedInUser?._id));
  const cartRef = useRef(cart);
  cartRef.current = cart;

  // OneSignal SDK is ~200KB and was blocking first paint. Defer it to idle so
  // the feed renders first; the push permission prompt then slides in.
  // Init lives inside loadOneSignal() now — here we just trigger it and then
  // surface the prompt.
  useEffect(() => {
    const runOneSignal = async () => {
      try {
        const OneSignal = await loadOneSignal();
        OneSignal.Slidedown.promptPush();
      } catch (error) {
        console.error("OneSignal Initialization Error:", error);
      }
    };

    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(runOneSignal, { timeout: 4000 });
      return () => window.cancelIdleCallback?.(id);
    }
    const id = setTimeout(runOneSignal, 2500);
    return () => clearTimeout(id);
  }, []);

  // Bind the External ID to OneSignal whenever a logged-in user is present,
  // including the page-reload case where loggedInUser is rehydrated from
  // localStorage but no fresh login flow runs. Without this effect, returning
  // customers stayed in "Never Subscribed" state — OneSignal had no External
  // ID to target so backend pushes silently dropped.
  useEffect(() => {
    const userId = loggedInUser?._id;
    if (!userId) {
      loadOneSignal()
        .then(OneSignal => isShopAuthenticated?._id ? OneSignal.login(isShopAuthenticated._id.toString()) : OneSignal.logout())
        .catch(err => console.log("OneSignal Logout Error", err));
      return;
    }
    loadOneSignal()
      .then(OneSignal => OneSignal.login(((currentView === "shop" && isShopAuthenticated?._id) ? isShopAuthenticated._id : userId).toString()))
      .catch(err => console.log("OneSignal Login Error", err));
  }, [loggedInUser?._id, isShopAuthenticated?._id, currentView]);

  useEffect(() => {
    if (!isShopAuthenticated) return;
    try {
      const { inventory, ...slimShop } = isShopAuthenticated;
      localStorage.setItem("packitout_shop", JSON.stringify(slimShop));
    } catch (e) {}
  }, [isShopAuthenticated]);

  // Persist the cart against the current user's namespaced key. We skip
  // persistence when no one is logged in — there's nothing to claim a guest
  // cart back to on the next visit and it would just leak to whoever logs in.
  useEffect(() => {
    const uid = loggedInUser?._id;
    if (!uid) return;
    try {
      try { localStorage.setItem(`packitout_cart_${uid}`, JSON.stringify(cart)); } catch (e) {}
    } catch (e) {
      console.error("Cart Save Error", e);
    }
  }, [cart, loggedInUser?._id]);

  // Swap to the new user's cart on login transition. The first render already
  // loaded the correct cart via the useState initialiser; this effect handles
  // the case where the user logs in/out without a page reload.
  const previousUserIdRef = useRef(loggedInUser?._id || null);
  useEffect(() => {
    const nextId = loggedInUser?._id || null;
    initAnalytics(loggedInUser);

    if (nextId === previousUserIdRef.current) return;
    
    // If they were a guest and had items in their cart, KEEP those items when they log in!
    // Otherwise, load their saved cart from storage.
    if (previousUserIdRef.current === null && cart.length > 0) {
       // We keep the current in-memory cart! The other useEffect will save it to their new ID shortly.
    } else {
       setCart(loadCartFor(nextId));
    }
    
    previousUserIdRef.current = nextId;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loggedInUser?._id]);

  useEffect(() => {
    const handleScroll = () => {
      const currentScrollY = window.scrollY;
      const last = lastScrollYRef.current;
      if (currentScrollY > last && currentScrollY > 60) setIsHeaderVisible(false);
      else if (currentScrollY < last) setIsHeaderVisible(true);
      lastScrollYRef.current = currentScrollY;
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    const checkUrl = () => {
      const hash = window.location.hash;
      
      // 🌟 MAGIC QR CODE ROUTE! 🌟
      // Example: https://zeepzy.in/#/s/12345abcd?pin=110001
      if (hash.startsWith("#/s/")) {
        const [pathPart, queryPart] = hash.replace("#/s/", "").split("?");
        const shopId = (pathPart || "").trim();

        if (shopId) {
          const activeUser = loggedInUserRef.current;
          const prevUserShop = activeUser?.primaryShop;
          const prevShopId = (typeof prevUserShop === 'object' ? prevUserShop?._id : prevUserShop)
            || localStorage.getItem("packitout_guest_shop_id")
            || "";
          const isDifferentShop = Boolean(prevShopId && String(prevShopId) !== String(shopId));

          const params = queryPart ? new URLSearchParams(queryPart) : null;
          const pin = params?.get("pin") || "";

          if (isDifferentShop) {
            try { localStorage.removeItem("packitout_guest_shop_name"); } catch {}
            if (!pin) {
              try { localStorage.removeItem("packitout_guest_pincode"); } catch {}
            }
          }

          localStorage.setItem("packitout_guest_shop_id", shopId);
          if (pin) localStorage.setItem("packitout_guest_pincode", pin);

          setSelectedCategory(null);
          setSelectedBrand(null);
          setIsSearchOpen(false);
          setViewingShop(null);

          window.history.replaceState(null, "", window.location.pathname + "#");
          setCurrentView(isShopApp ? "shop" : "customer");

          if (activeUser) {
            qrSwitchInFlightRef.current = true;
            handleSetPrimaryShopRef.current(shopId, { fromQr: true, pinOverride: pin })
              .finally(() => { qrSwitchInFlightRef.current = false; });
          } else {
            setGuestShopRevision(r => r + 1);
            window.dispatchEvent(new CustomEvent('PACKITOUT_SHOP_CHANGED', {
              detail: { shopId, pincode: pin || localStorage.getItem("packitout_guest_pincode") || "" }
            }));
          }

          const currentCart = (cartRef.current || []).filter(Boolean);
          const cartShopId = currentCart.length > 0 ? currentCart[0].shopId : null;
          if (cartShopId && String(cartShopId) !== String(shopId)) {
            confirm({
              title: "Items from another shop in cart",
              message: "Your cart currently has items from another store. Clear your cart to shop here, or keep your old cart?",
              confirmText: "Clear Cart",
              cancelText: "Keep Old Cart",
              danger: true,
            }).then((shouldClear) => {
              if (shouldClear) {
                setCart([]);
                toast("Cart cleared for the new shop", "info");
              }
            });
          }
          return;
        }
      }

      if (hash === "#admin") setCurrentView("admin");
      else if (hash === "#shop") setCurrentView("shop");
      else if (hash === "#rider") setCurrentView("rider");
      else if (hash === "#account") setCurrentView("account");
      else if (hash === "#orders") setCurrentView("orders");
      else if (hash === "#cart") setCurrentView("cart");
      else if (hash === "#success") setCurrentView("success");
      else if (hash === "#nearby") setCurrentView("nearby");
      else if (hash === "#baskets") setCurrentView("baskets");
      else if (hash === "#about") setCurrentView("about");
      else if (hash.startsWith("#/bill/")) {
        const [billPart, queryPart] = hash.replace("#/bill/", "").split("?");
        if (queryPart) {
          const params = new URLSearchParams(queryPart);
          const sid = params.get("s");
          const pin = params.get("pin");
          if (sid) localStorage.setItem("packitout_guest_shop_id", sid);
          if (pin) localStorage.setItem("packitout_guest_pincode", pin);
          setGuestShopRevision(r => r + 1);
        }
        if (billPart) setCurrentView(`bill:${billPart}`);
      }
      else if (hash.startsWith("#/shared-basket/")) {
        const id = hash.split("/")[2];
        setCurrentView(`shared-basket:${id}`);
      }
      else if (hash === "#/verify-done" || hash === "#verify-done") setCurrentView("verify-done");
      else {
        setCurrentView(isShopApp ? "shop" : "customer");
        setSelectedCategory(null);
        setSelectedBrand(null); // 🛡️ Clears brand view on navigation change
        setIsSearchOpen(false);
      }
      setViewingShop(null);
      window.scrollTo(0, 0);
    };
    checkUrl();
    window.addEventListener("hashchange", checkUrl);
    return () => window.removeEventListener("hashchange", checkUrl);
  }, []);

  // 🛡️ GLOBAL REDIRECT HANDLER for Google Auth on Mobile
  useEffect(() => {
    const handleRedirect = async () => {
      try {
        const result = await getRedirectResult(auth);
        if (result && result.user) {
          toast("⏳ Finishing login...", 'info');
          const idToken = await result.user.getIdToken();
          const data = await exchangeIdTokenForSession(idToken);
          handleUserLogin(data);
          toast("✅ Welcome!", 'success');
        }
      } catch (err) {
        toast("❌ Google Login Failed.", 'error');
        console.error(err);
      }
    };
    handleRedirect();
  }, []);

  const handleAddToCart = async (product) => {
    if (!product || !product._id) return;

    const guestShopId = localStorage.getItem("packitout_guest_shop_id");
    const userShop = loggedInUser?.primaryShop;
    const userShopId = typeof userShop === 'object' ? userShop?._id : userShop;
    const currentShopId = viewingShop?._id || userShopId || guestShopId;

    // Cross-shop check: if cart is not empty and belongs to a different shop, prompt to clear
    if (cart.length > 0) {
      const cartShopId = cart[0].shopId;
      if (cartShopId && currentShopId && String(cartShopId) !== String(currentShopId)) {
        const ok = await confirm({
          title: "Different Shop",
          message: "Your cart contains items from another shop. Do you want to clear your cart and add this item?",
          confirmText: "Clear Cart",
          cancelText: "Cancel"
        });
        if (!ok) return;
        
        // If they confirmed, clear the cart and proceed to add the new item.
        const lightProduct = {
          _id: product._id,
          name: product.name,
          brand: product.brand,
          image: product.image,
          emoji: product.emoji,
          qnty: product.qnty,
          mrp: Number(product.mrp || 0),
          sellingPrice: Number(product.sellingPrice || product.mrp || 0),
          shopId: currentShopId,
          ...(product.isCombo ? {
            isCombo: true,
            comboId: product.comboId || String(product._id).replace(/^combo_/, ''),
            comboItems: product.comboItems || [],
            savings: Number(product.savings || 0)
          } : {})
        };
        setCart([{ ...lightProduct, qty: 1 }]);
        return;
      }
    }

    const lightProduct = {
      _id: product._id,
      name: product.name,
      brand: product.brand,
      image: product.image,
      emoji: product.emoji,
      qnty: product.qnty,
      mrp: Number(product.mrp || 0),
      sellingPrice: Number(product.sellingPrice || product.mrp || 0),
      shopId: currentShopId,
      ...(product.isCombo ? {
        isCombo: true,
        comboId: product.comboId || String(product._id).replace(/^combo_/, ''),
        comboItems: product.comboItems || [],
        savings: Number(product.savings || 0)
      } : {})
    };

    setCart((prevCart) => {
      const cleanCart = prevCart.filter(item => item !== null);
      const existingItem = cleanCart.find(item => item._id === lightProduct._id);
      
      if (existingItem) {
        return cleanCart.map(item =>
          item._id === lightProduct._id
            ? { ...item, qty: (Number(item.qty) || 0) + 1 }
            : item
        );
      }
      return [...cleanCart, { ...lightProduct, qty: 1 }];
    });
  };

  const handleRemoveFromCart = (product) => {
    if (!product || !product._id) return;
    setCart((prevCart) => {
      const cleanCart = prevCart.filter(item => item !== null);
      const existingItem = cleanCart.find(item => item._id === product._id);
      if (!existingItem) return cleanCart;
      if (existingItem.qty > 1) {
        return cleanCart.map(item => item._id === product._id ? { ...item, qty: item.qty - 1 } : item);
      }
      return cleanCart.filter(item => item._id !== product._id);
    });
  };

  const handleUserLogin = (userData) => {
    try { localStorage.setItem("packitout_user", JSON.stringify(userData)); } catch (e) { console.warn("Storage blocked"); }
    setLoggedInUser(userData);
    // OneSignal.login is driven by the loggedInUser._id effect above so fresh
    // logins, page reloads, and returning customers all bind identically.
    window.location.hash = "";
  };

  const handleUserUpdate = (updatedUser, { clearCart = false } = {}) => {
    if (!updatedUser) return;
    let preservedToken = updatedUser.sessionToken || loggedInUserRef.current?.sessionToken;
    if (!preservedToken) {
      try {
        const raw = localStorage.getItem("packitout_user");
        preservedToken = raw ? JSON.parse(raw)?.sessionToken : undefined;
      } catch {}
    }
    const next = preservedToken ? { ...updatedUser, sessionToken: preservedToken } : updatedUser;
    try { localStorage.setItem("packitout_user", JSON.stringify(next)); } catch (e) {}
    setLoggedInUser(next);
    if (clearCart) {
      setCart([]);
      // Shop changed → category/brand filters from the previous shop's catalog
      // no longer make sense. Drop them so the user lands on the new shop's home.
      setSelectedCategory(null);
      setSelectedBrand(null);
    }
  };

  // Rehydrate the logged-in user from the server on mount, on tab focus, and
  // when the user opens the account page. Without this, server-side changes
  // like admin coin updates never reach the cached localStorage copy and the
  // UI shows a stale balance until the next login.
  useEffect(() => {
    const userId = loggedInUser?._id;
    if (!userId) return;

    let cancelled = false;
    const refresh = async () => {
      if (qrSwitchInFlightRef.current) return;
      try {
        const res = await userFetch(loggedInUser, `/users/${userId}?t=${Date.now()}`);
        if (!res.ok) return;
        const fresh = await res.json();
        if (cancelled || qrSwitchInFlightRef.current || !fresh || !fresh._id) return;
        // Server response omits sessionToken — preserve the in-memory one.
        const next = { ...fresh, sessionToken: loggedInUser.sessionToken };
        try { localStorage.setItem("packitout_user", JSON.stringify(next)); } catch (e) {}
        setLoggedInUser(next);
      } catch { /* offline / transient — keep cached copy */ }
    };

    let refreshTimeout;
    const debouncedRefresh = () => {
      clearTimeout(refreshTimeout);
      refreshTimeout = setTimeout(refresh, 500);
    };

    refresh();

    const onFocus = () => debouncedRefresh();
    const onVisibility = () => { if (document.visibilityState === 'visible') debouncedRefresh(); };
    // Refresh on every route change — covers cases like returning from #cart to
    // home where the user's primaryShop.isOpen / coins balance might be stale.
    const onHashChange = () => debouncedRefresh();

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('hashchange', onHashChange);
    return () => {
      cancelled = true;
      clearTimeout(refreshTimeout);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [loggedInUser?._id]);

  const handleUserLogout = () => {
    const previousUserId = loggedInUser?._id;
    localStorage.removeItem("packitout_user");
    // Wipe admin + shop session blobs too — same device shouldn't carry over
    // privileged credentials from a previous user. The admin token was the
    // worst offender: it survived user logout and any later visit to /#admin
    // would silently inherit the previous admin session.
    clearAdminToken();
    // Drop the previous user's cart from localStorage so the next user who
    // logs in on this device starts empty. (The in-memory `setCart([])`
    // below covers the current React tree; this covers the next page load.)
    if (previousUserId) {
      try { localStorage.removeItem(`packitout_cart_${previousUserId}`); } catch {}
    }
    try { localStorage.removeItem("packitout_cart"); } catch {} // legacy key
    setIsAdminAuthenticated(false);
    setIsShopAuthenticated(null);
    try { localStorage.removeItem("packitout_shop"); } catch (e) {}
    setLoggedInUser(null);
    setCart([]);
    // OneSignal.logout is driven by the loggedInUser._id effect above.
    window.location.hash = "";
  };

  // Shop login/logout — mirror the customer flow. Without these, the backend's
  // sendPushNotification(shopId, …) for new-order alerts, urgent escalations,
  // admin pings, and cancellations all silently fail to reach the shop's
  // device because OneSignal has no external_user_id bound to the shopId.
  const handleShopLogin = (shopData) => {
    setIsShopAuthenticated(shopData);
    if (shopData?._id) {
      loadOneSignal()
        .then(OneSignal => OneSignal.login(shopData._id.toString()))
        .catch(err => console.log("OneSignal Shop Login Error", err));
    }
  };

  const handleShopLogout = () => {
    setIsShopAuthenticated(null);
    try { localStorage.removeItem("packitout_shop"); } catch (e) {}
    // Drop any admin token still in localStorage so a logged-out shopkeeper
    // can't pivot into the admin panel from the same device.
    clearAdminToken();
    setIsAdminAuthenticated(false);
    loadOneSignal()
      .then(OneSignal => OneSignal.logout())
      .catch(err => console.log("OneSignal Shop Logout Error", err));
    setCurrentView("shop");
    window.location.hash = "#shop";
  };

  const handleRiderLogin = (sessionData) => {
    setRiderSession(sessionData);
    if (sessionData?.rider?._id) {
      loadOneSignal()
        .then(OneSignal => OneSignal.login(sessionData.rider._id.toString()))
        .catch(err => console.log("OneSignal Rider Login Error", err));
    }
  };

  const handleRiderLogout = () => {
    setRiderSession(null);
    try { localStorage.removeItem("packitout_rider"); } catch {}
    loadOneSignal()
      .then(OneSignal => OneSignal.logout())
      .catch(err => console.log("OneSignal Rider Logout Error", err));
    setCurrentView("rider");
    window.location.hash = "#rider";
  };

  const handleSetPrimaryShop = async (shopId, { fromQr = false, pinOverride = "" } = {}) => {
    const shopName = viewingShop?.name || "";
    const rawPin = pinOverride || viewingShop?.pincode || "";
    const shopPin = /^\d{6}$/.test(String(rawPin).trim()) ? String(rawPin).trim() : "";
    const shopOpen = viewingShop?.isOpen;

    if (!loggedInUser) {
      localStorage.setItem("packitout_guest_shop_id", shopId);
      if (shopName) {
        localStorage.setItem("packitout_guest_shop_name", shopName);
      }
      if (shopPin) {
        localStorage.setItem("packitout_guest_pincode", shopPin);
      }
      setGuestShopRevision(r => r + 1);
      window.dispatchEvent(new CustomEvent('PACKITOUT_SHOP_CHANGED', { detail: { shopId, pincode: shopPin, shopName } }));
      triggerShopWelcome({ name: shopName || "Your Store", pincode: shopPin, isOpen: shopOpen, shopImage: viewingShop?.shopImage });
      setViewingShop(null);
      if (!fromQr) window.location.hash = "";
      return;
    }

    try {
      const payload = shopPin
        ? { primaryShop: shopId, pincode: shopPin }
        : { primaryShop: shopId };
      const response = await userFetch(loggedInUser, `/users/${loggedInUser._id}`, {
        method: "PATCH",
        body: JSON.stringify(payload)
      });
      if (response.ok) {
        const updatedUser = await response.json();
        // server response strips sessionToken — preserve in-memory.
        const next = { ...updatedUser, sessionToken: loggedInUser.sessionToken };
        setLoggedInUser(next);
        try { localStorage.setItem("packitout_user", JSON.stringify(next)); } catch (e) {}
        triggerShopWelcome({
          name: shopName || next.primaryShop?.name || "Your Store",
          pincode: shopPin || next.pincode,
          isOpen: shopOpen ?? next.primaryShop?.isOpen,
          shopImage: viewingShop?.shopImage || next.primaryShop?.shopImage
        });
        toast("Primary shop updated");
        setViewingShop(null);
        if (!fromQr) window.location.hash = "";
      } else {
        toast("Failed to update shop.", 'error');
      }
    } catch (err) { toast("Failed to update shop.", 'error'); }
  };

  const handleSetPrimaryShopRef = useRef(handleSetPrimaryShop);
  handleSetPrimaryShopRef.current = handleSetPrimaryShop;

  const renderContent = () => {
    if (currentView === "admin") {
      if (!isAdminAuthenticated) return <AdminLogin onLogin={() => setIsAdminAuthenticated(true)} />;
      return <AdminDashboard onExit={() => { setIsAdminAuthenticated(false); window.location.hash = ""; }} />;
    }
    if (currentView === "shop") {
      if (!isShopAuthenticated) return <ShopLogin onLogin={handleShopLogin} />;
      return <ShopDashboard user={isShopAuthenticated} onExit={handleShopLogout} />;
    }
    if (currentView === "rider") {
      if (!riderSession) return <RiderLogin onLogin={handleRiderLogin} />;
      return <RiderDashboard session={riderSession} onLogout={handleRiderLogout} />;
    }
    if (currentView === "account") {
      if (!loggedInUser) return <UserAuth onLoginSuccess={handleUserLogin} />;
      return <UserDashboard user={loggedInUser} onExit={() => window.location.hash = ""} onLogout={handleUserLogout} onUserUpdate={handleUserUpdate} />;
    }
    if (currentView === "orders") {
      if (!loggedInUser) return <UserAuth onLoginSuccess={handleUserLogin} />;
      return <OrdersPage user={loggedInUser} onExit={() => window.location.hash = ""} onAddToCart={handleAddToCart} cart={cart} setCart={setCart} />;
    }
    if (currentView === "success") return <OrderSuccess />;
    if (currentView.startsWith("bill:")) {
      const billOrderId = currentView.split(":")[1];
      return (
        <PosBillView
          orderId={billOrderId}
          onSetCartAndGo={(reorderItems, shopId, pin) => {
            if (shopId) localStorage.setItem("packitout_guest_shop_id", shopId);
            if (pin) localStorage.setItem("packitout_guest_pincode", pin);
            setGuestShopRevision(r => r + 1);
            setCart(reorderItems);
            window.location.hash = "#cart";
          }}
          onGoToShopStore={(shopId, pin) => {
            if (shopId) localStorage.setItem("packitout_guest_shop_id", shopId);
            if (pin) localStorage.setItem("packitout_guest_pincode", pin);
            setGuestShopRevision(r => r + 1);
            if (loggedInUser && shopId) {
              handleSetPrimaryShop(shopId, { pinOverride: pin });
            } else {
              window.location.hash = "";
            }
          }}
        />
      );
    }
    if (currentView.startsWith("shared-basket:")) {
      const basketId = currentView.split(":")[1];
      return (
        <>
          {isHeaderVisible && <Header user={loggedInUser} onUserUpdate={handleUserUpdate} />}
          <div style={{ paddingTop: '80px', paddingBottom: '90px', minHeight: '100vh', backgroundColor: '#f8fafc' }}>
            <SharedBasketView basketId={basketId} />
          </div>
        </>
      );
    }

    if (currentView === "verify-done") {
      return (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh', backgroundColor: '#f4f7f6', fontFamily: 'sans-serif', padding: '20px' }}>
          <div style={{ backgroundColor: '#fff', padding: '40px 30px', borderRadius: '20px', maxWidth: '340px', width: '100%', textAlign: 'center', boxShadow: '0 10px 25px rgba(0,0,0,0.08)' }}>
            <div style={{ fontSize: '3rem', marginBottom: '12px' }}>✅</div>
            <h2 style={{ margin: '0 0 8px', color: '#16a34a' }}>Email Verified</h2>
            <p style={{ margin: '0 0 20px', color: '#7f8fa6', fontSize: '0.9rem' }}>You can now log in to your account.</p>
            <button onClick={() => { window.location.hash = "#account"; }} style={{ padding: '13px 26px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 700, cursor: 'pointer' }}>Log In</button>
          </div>
        </div>
      );
    }
    if (currentView === "cart") {
      return (
        <CrashCatcher>
          <Cart cart={cart} setCart={setCart} user={loggedInUser} onUserUpdate={handleUserUpdate} onBack={() => window.location.hash = ""} onCheckoutSuccess={() => { setCart([]); window.location.hash = "#success"; }} />
        </CrashCatcher>
      );
    }
    if (currentView === "baskets") {
      return (
        <CrashCatcher>
          <ManageBaskets onBack={() => window.history.back()} onAddToCart={handleAddToCart} cart={cart} setCart={setCart} />
        </CrashCatcher>
      );
    }
    if (currentView === "nearby") {
      if (viewingShop) return <ShopDetail shop={viewingShop} onBack={() => setViewingShop(null)} onSetPrimary={handleSetPrimaryShop} />;
      return (
        <div style={{ paddingBottom: '80px' }}>
          <Header user={loggedInUser} onUserUpdate={handleUserUpdate} />
          <Nearby user={loggedInUser} onSelectShop={(shop) => setViewingShop(shop)} />
        </div>
      );
    }
    if (currentView === "about") {
      return (
        <CrashCatcher>
          <AboutPage onBack={() => {
            if (window.history.length > 1) {
              window.history.back();
            } else {
              window.location.hash = "";
            }
          }} />
        </CrashCatcher>
      );
    }

    const cartTotalItems = cart.reduce((sum, item) => {
      if (!item) return sum;
      return sum + (Number(item.qty) || 0);
    }, 0);
    
    const cartTotalPrice = cart.reduce((sum, item) => {
      if (!item) return sum;
      const price = Number(item.sellingPrice || item.mrp || 0);
      const qty = Number(item.qty || 0);
      return sum + (price * qty);
    }, 0);

    return (
      <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', backgroundColor: '#f3f4f6', paddingBottom: cart.length > 0 ? 'calc(150px + env(safe-area-inset-bottom, 0px))' : 'calc(76px + env(safe-area-inset-bottom, 0px))' }}>
        <div style={{
          position: 'sticky',
          top: isHeaderVisible ? '0px' : '-60px',
          zIndex: 1001,
          transition: 'top 0.3s ease-in-out',
          background: 'linear-gradient(180deg, #15803d 0%, #16a34a 100%)',
          boxShadow: '0 4px 14px rgba(21, 128, 61, 0.16)'
        }}>
          <Header user={loggedInUser} onUserUpdate={handleUserUpdate} embedded />
          <div style={{ padding: '6px 15px 14px' }}>
            <div
              onClick={() => { setAutoStartVoiceSearch(false); setIsSearchOpen(true); }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { setAutoStartVoiceSearch(false); setIsSearchOpen(true); } }}
              className="pio-press"
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#ffffff', borderRadius: '14px', padding: '6px 6px 6px 14px', boxShadow: '0 4px 12px rgba(0, 0, 0, 0.08)', cursor: 'pointer' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1, overflow: 'hidden' }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
                  <circle cx="11" cy="11" r="7" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <span style={{ color: '#64748b', fontSize: '0.92rem', fontWeight: 500, whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>Search for atta, milk, soap…</span>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setAutoStartVoiceSearch(true);
                  setIsSearchOpen(true);
                }}
                className="pio-press"
                aria-label="Voice search"
                title="Search by voice"
                style={{
                  background: 'linear-gradient(135deg, #16a34a 0%, #15803d 100%)',
                  border: 'none',
                  borderRadius: '10px',
                  padding: '8px 13px',
                  color: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  cursor: 'pointer',
                  fontSize: '0.82rem',
                  fontWeight: 800,
                  flexShrink: 0,
                  boxShadow: '0 2px 6px rgba(22, 163, 74, 0.25)'
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <line x1="12" x2="12" y1="19" y2="22" />
                </svg>
                <span>Bolie</span>
              </button>
            </div>
          </div>
        </div>

        <style>{`
          @keyframes pio-subtle-glow {
            0% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.4); transform: scale(1); }
            50% { box-shadow: 0 0 0 8px rgba(239, 68, 68, 0); transform: scale(1.03); }
            100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0); transform: scale(1); }
          }
          .pio-product-add-btn {
            animation: pio-subtle-glow 2s ease-in-out 3;
            animation-delay: 1s;
          }
        `}</style>

        <main style={{ flex: 1, padding: '0' }}>
          <CrashCatcher>
            <ProductFeed
              user={effectiveFeedUser}
              onUserUpdate={handleUserUpdate}
              cart={cart}
              onAddToCart={handleAddToCart}
              onRemoveFromCart={handleRemoveFromCart}
              onViewCart={() => window.location.hash = "#cart"}
              selectedCategory={selectedCategory} 
              onClearCategory={() => setSelectedCategory(null)} 
              onCategorySelect={setSelectedCategory}
              // 🏷️ PASS BRAND STATE DOWN
              selectedBrand={selectedBrand}
              onBrandSelect={setSelectedBrand}
              onClearBrand={() => setSelectedBrand(null)}
              isSearchOpen={isSearchOpen} 
              autoStartVoiceSearch={autoStartVoiceSearch}
              onOpenSearch={() => { setAutoStartVoiceSearch(false); setIsSearchOpen(true); }} 
              onCloseSearch={() => { setAutoStartVoiceSearch(false); setIsSearchOpen(false); }}
            />
          </CrashCatcher>
        </main>
        
        {cart.length > 0 && (
          <div
            onClick={() => window.location.hash = "#cart"}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter') window.location.hash = "#cart"; }}
            className="pio-press"
            style={{
              position: 'fixed',
              bottom: 'calc(76px + env(safe-area-inset-bottom, 0px))',
              left: '12px',
              right: '12px',
              maxWidth: '600px',
              margin: '0 auto',
              zIndex: 1000,
              background: 'linear-gradient(135deg, #16a34a 0%, #15803d 100%)',
              color: '#fff',
              padding: '12px 16px',
              borderRadius: '14px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              boxShadow: '0 12px 28px rgba(22, 163, 74, 0.38)',
              cursor: 'pointer'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: 'rgba(255,255,255,0.18)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5.5 8h13l-1 12.2a1.5 1.5 0 0 1-1.5 1.3H8a1.5 1.5 0 0 1-1.5-1.3L5.5 8z" />
                  <path d="M8.5 8V6a3.5 3.5 0 0 1 7 0v2" />
                </svg>
              </div>
              <div>
                <div style={{ fontWeight: 600, fontSize: '0.72rem', opacity: 0.92 }}>{cartTotalItems} item{cartTotalItems !== 1 ? 's' : ''}</div>
                <div style={{ fontWeight: 800, fontSize: '1.08rem', letterSpacing: '-0.2px' }}>₹{cartTotalPrice.toFixed(2)}</div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 800, fontSize: '0.95rem' }}>
              <span>View Cart</span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </div>
          </div>
        )}
      </div>
    );
  };

  const showBottomNav = ["customer", "Customer", "nearby", "account", "orders", "cart", "success"].includes(currentView);

  // Total item count for the Cart tab badge — sum of qty across all cart items.
  const navCartCount = cart.reduce((sum, item) => {
    if (!item) return sum;
    return sum + (Number(item.qty) || 0);
  }, 0);

  // Only show the install banner on customer-facing flows, and only when the
  // cart sticky bar isn't already occupying the same slot above the BottomNav.
  // (Banner stays mounted across renders so its dismissed-state isn't lost.)
  const showInstallBanner = showBottomNav && navCartCount === 0;

  return (
    <CrashCatcher>
      <Suspense fallback={<RouteFallback />}>
        {renderContent()}
      </Suspense>
      {showBottomNav && <BottomNav currentView={currentView} cartCount={navCartCount} />}
      <InstallAppBanner show={showInstallBanner} />
      <BasketDrawer />
      <ShopWelcomeModal />
    </CrashCatcher>
  );
               }
      
