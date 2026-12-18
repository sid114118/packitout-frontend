import React, { useState, useRef, useEffect } from 'react';
import { useToast, useConfirm } from './ui/DialogProvider.jsx';
import ParchiReviewModal from './ParchiReviewModal.jsx';
import { BASE_URL } from './utils/api.js';
import { cdnImage } from './utils/cloudinaryUrl.js';
import { useBaskets } from './utils/useBaskets.js';

// ⚡ Instant Client-Side Image Compressor (max 1200px, 85% JPEG quality)
const compressImage = (file) => {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target.result;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;
        const MAX_SIZE = 1200;

        if (width > height) {
          if (width > MAX_SIZE) {
            height *= MAX_SIZE / width;
            width = MAX_SIZE;
          }
        } else {
          if (height > MAX_SIZE) {
            width *= MAX_SIZE / height;
            height = MAX_SIZE;
          }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob((blob) => {
          const compressedFile = new File([blob], file.name || 'parchi.jpg', {
            type: 'image/jpeg',
            lastModified: Date.now()
          });
          resolve(compressedFile);
        }, 'image/jpeg', 0.85);
      };
    };
  });
};

export default function UploadParchi({ onAddToCart, shopItems = [] }) {
  const toast = useToast();
  const askConfirm = useConfirm();
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractedItems, setExtractedItems] = useState(null);
  const [lastFile, setLastFile] = useState(null);
  const [parchiImageUrl, setParchiImageUrl] = useState(null);
  const [sendingToShop, setSendingToShop] = useState(false);
  const [serverDailyLimit, setServerDailyLimit] = useState(false);

  // 🛵 Delivery State & Auto-Slider
  const [deliveryInfo, setDeliveryInfo] = useState(() => {
    try {
      const u = JSON.parse(localStorage.getItem("packitout_user") || "{}");
      if (u.primaryShop && typeof u.primaryShop === 'object') {
        if (u.primaryShop.deliveryEnabledByAdmin && u.primaryShop.deliveryActive) {
          return { active: true, mins: u.primaryShop.deliveryEstimatedMins || 30, fee: u.primaryShop.deliveryFee || 0, minOrder: u.primaryShop.deliveryMinOrder || 0 };
        }
      }
      const activeRaw = localStorage.getItem('packitout_active_shop');
      if (activeRaw) {
        const parsed = JSON.parse(activeRaw);
        if (parsed.deliveryEnabledByAdmin && parsed.deliveryActive) {
          return { active: true, mins: parsed.deliveryEstimatedMins || 30, fee: parsed.deliveryFee || 0, minOrder: parsed.deliveryMinOrder || 0 };
        }
      }
    } catch {}
    return null;
  });

  const { baskets } = useBaskets();
  const populatedBasketsCount = Array.isArray(baskets)
    ? baskets.filter(b => Array.isArray(b.items) && b.items.length > 0).length
    : 0;
  const totalSlides = deliveryInfo?.active ? 3 : 2;

  const [activeSlide, setActiveSlide] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const touchStartX = useRef(null);

  const handleTouchStart = (e) => {
    if (e.touches && e.touches[0]) {
      touchStartX.current = e.touches[0].clientX;
    }
  };

  const handleTouchEnd = (e) => {
    if (touchStartX.current === null || !e.changedTouches || !e.changedTouches[0]) return;
    const diff = touchStartX.current - e.changedTouches[0].clientX;
    if (Math.abs(diff) > 40) {
      if (diff > 0) {
        setActiveSlide(prev => (prev + 1) % totalSlides);
      } else {
        setActiveSlide(prev => (prev - 1 + totalSlides) % totalSlides);
      }
    }
    touchStartX.current = null;
  };

  const fileInputRef = useRef(null);

  // Lazy-load shop items for the drawer if not provided directly via props
  const [catalogItems, setCatalogItems] = useState(shopItems || []);
  useEffect(() => {
    if (shopItems && shopItems.length > 0) {
      setCatalogItems(shopItems);
    } else {
      const savedUser = JSON.parse(localStorage.getItem("packitout_user") || "{}");
      const shopId = savedUser.primaryShop?._id || savedUser.primaryShop || "";
      if (shopId) {
        fetch(`${BASE_URL}/shops/${shopId}/menu/lean`)
          .then(res => res.json())
          .then(data => {
            if (data?.inventory) {
              const active = data.inventory
                .filter(i => i.product && i.inStock !== false)
                .map(i => ({
                  ...i.product,
                  sellingPrice: i.sellingPrice || i.product.mrp || 0
                }));
              setCatalogItems(active);
            }
          })
          .catch(() => {});
      }
    }
  }, [shopItems]);

  useEffect(() => {
    const shopId = (catalogItems[0]?.shopId) || (() => {
      try {
        const u = JSON.parse(localStorage.getItem("packitout_user") || "{}");
        return u.primaryShop?._id || u.primaryShop || localStorage.getItem("packitout_guest_shop_id");
      } catch { return null; }
    })();
    if (!shopId) return;

    fetch(`${BASE_URL}/shops/${shopId}/checkout-info`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data && data.deliveryEnabledByAdmin && data.deliveryActive) {
          setDeliveryInfo({
            active: true,
            mins: data.deliveryEstimatedMins || 30,
            fee: data.deliveryFee || 0,
            minOrder: data.deliveryMinOrder || 0
          });
        } else {
          setDeliveryInfo(null);
        }
      })
      .catch(() => {});
  }, [catalogItems]);

  // 🔄 Auto Slider: Smoothly cycles through Parchi, Baskets, and Delivery (when active)
  useEffect(() => {
    if (activeSlide >= totalSlides) setActiveSlide(0);
  }, [activeSlide, totalSlides]);

  useEffect(() => {
    if (isHovered || totalSlides <= 1) return;
    const timer = setInterval(() => {
      setActiveSlide(prev => (prev + 1) % totalSlides);
    }, 5000);
    return () => clearInterval(timer);
  }, [totalSlides, isHovered]);

  const getTodayScanCount = () => {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const savedUser = JSON.parse(localStorage.getItem("packitout_user") || "{}");
      const userId = savedUser._id || 'guest';
      const key = `packitout_parchi_daily_${userId}_${today}`;
      return parseInt(localStorage.getItem(key) || '0', 10);
    } catch { return 0; }
  };

  const markDailyScan = () => {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const savedUser = JSON.parse(localStorage.getItem("packitout_user") || "{}");
      const userId = savedUser._id || 'guest';
      const key = `packitout_parchi_daily_${userId}_${today}`;
      const count = parseInt(localStorage.getItem(key) || '0', 10) + 1;
      localStorage.setItem(key, String(count));
      return count;
    } catch { return 1; }
  };

  const getAuthHeader = () => {
    const saved = JSON.parse(localStorage.getItem("packitout_user") || "{}");
    return saved.sessionToken ? { Authorization: `Bearer ${saved.sessionToken}` } : {};
  };

  const sendRawToShop = async (file) => {
    if (!file) {
      toast("Please pick the photo again.", 'warn');
      return false;
    }
    setSendingToShop(true);
    try {
      const formData = new FormData();
      formData.append("parchiImage", file);
      const savedUser = JSON.parse(localStorage.getItem("packitout_user") || "{}");
      const shopId = savedUser.primaryShop?._id || savedUser.primaryShop || "";
      if (!shopId) { toast("Pick a shop first.", 'warn'); setSendingToShop(false); return false; }
      formData.append("shopId", shopId);

      const res = await fetch(`${BASE_URL}/upload-parchi`, {
        method: "POST",
        headers: getAuthHeader(),
        body: formData,
      });
      const data = await res.json();
      setSendingToShop(false);
      if (res.ok && data.success) {
        toast("Parchi sent to the shop! They will prepare your bill 🏪", "success");
        return true;
      }
      throw new Error(data.error || "Upload failed");
    } catch (err) {
      setSendingToShop(false);
      console.error(err);
      toast(err.message || "Couldn't reach the shop. Try again.", 'error');
      return false;
    }
  };

  const handleUploadClick = () => {
    if (!onAddToCart) {
      toast("Open the app from a shop to use Upload Parchi.", 'info');
      return;
    }
    fileInputRef.current.click();
  };

  const handleFileChange = async (e) => {
    const originalFile = e.target.files[0];
    if (!originalFile) return;

    // 💡 DAILY 3-SCAN LIMIT: If user uploaded 3 or more times today, prompt send-to-shopkeeper
    const currentDailyScans = getTodayScanCount();
    if (currentDailyScans >= 3) {
      const chooseShopkeeper = await askConfirm({
        title: "Send photo directly to shopkeeper? 🏪",
        message: "You have already scanned 3 Parchis today!\n\nWould you like to send this photo directly to the shopkeeper so they can pack your items and prepare your bill manually, or proceed with AI scan?",
        confirmText: "Send to Shopkeeper 🏪",
        cancelText: "Scan with AI ✨",
        danger: false,
      });

      if (chooseShopkeeper) {
        let compressed = await compressImage(originalFile);
        await sendRawToShop(compressed);
        e.target.value = null;
        return;
      }
    }

    setIsExtracting(true);

    let compressedFile;
    try {
      compressedFile = await compressImage(originalFile);
      setLastFile(compressedFile);

      // Create local object URL for instant preview in the review modal
      const previewUrl = URL.createObjectURL(compressedFile);
      setParchiImageUrl(previewUrl);

      const formData = new FormData();
      formData.append("parchiImage", compressedFile);

      const savedUser = JSON.parse(localStorage.getItem("packitout_user") || "{}");
      const shopId = savedUser.primaryShop?._id || savedUser.primaryShop || "";
      formData.append("shopId", shopId);

      const res = await fetch(`${BASE_URL}/extract-parchi`, {
        method: "POST",
        headers: getAuthHeader(),
        body: formData,
      });

      const data = await res.json();

      if (res.ok && data.success) {
        setIsExtracting(false);
        markDailyScan();
        if (data.dailyLimitReached) setServerDailyLimit(true);

        if (Array.isArray(data.items) && data.items.length > 0) {
          setExtractedItems(data.items);
        } else {
          await offerSendToShopFallback(compressedFile, "We couldn't read any items from that photo.");
        }
      } else {
        throw new Error(data.error || "Extraction failed");
      }
    } catch (err) {
      console.error(err);
      setIsExtracting(false);
      await offerSendToShopFallback(compressedFile, err.message || "AI couldn't read the parchi.");
    }

    e.target.value = null;
  };

  const offerSendToShopFallback = async (file, reason) => {
    const ok = await askConfirm({
      title: "Send the photo to the shopkeeper?",
      message: `${reason}\n\nWe can send the original photo to the shop instead — they'll read it and build your bill manually.`,
      confirmText: "Send to shop",
      cancelText: "No, cancel",
      danger: false,
    });
    if (!ok) return;
    await sendRawToShop(file);
  };

  const handleSendToShopFromModal = async () => {
    const ok = await askConfirm({
      title: "Send photo to shopkeeper?",
      message: "The shop will read your handwritten list and prepare a bill manually. You won't add items here.",
      confirmText: "Send to shop",
      cancelText: "Stay here",
      danger: false,
    });
    if (!ok) return;
    const sent = await sendRawToShop(lastFile);
    if (sent) {
      setExtractedItems(null);
      setLastFile(null);
      setParchiImageUrl(null);
    }
  };

  const handleConfirmAdd = (chosen) => {
    if (!onAddToCart) return;
    let totalItemsAdded = 0;
    chosen.forEach(({ product, qty, isCustomNote, noteText }) => {
      if (product) {
        for (let i = 0; i < qty; i++) onAddToCart(product);
        totalItemsAdded += qty;
      } else if (isCustomNote && noteText) {
        // Add special custom request item for shopkeeper
        onAddToCart({
          _id: `custom_parchi_note_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
          name: `📝 Special Note: ${noteText}`,
          sellingPrice: 0,
          mrp: 0,
          emoji: '📝',
          isCustomNote: true,
          noteText,
        });
        totalItemsAdded += 1;
      }
    });
    setExtractedItems(null);
    setParchiImageUrl(null);
    toast(`Added ${totalItemsAdded} item${totalItemsAdded === 1 ? '' : 's'} to cart! 🛒`, 'success');
  };

  return (
    <>
      <style>{`
        @keyframes pkio_parchi_spin { 100% { transform: rotate(360deg); } }
        .pkio-parchi-spinner { width: 44px; height: 44px; border-radius: 50%; border: 4px solid #e2e8f0; border-top-color: #16a34a; animation: pkio_parchi_spin 0.9s linear infinite; }
      `}</style>

      <input
        type="file"
        accept="image/*"
        ref={fileInputRef}
        onChange={handleFileChange}
        style={{ display: 'none' }}
      />

      {/* 🎠 HERO CAROUSEL: Smooth Horizontal Sliding Track (No abrupt changes) */}
      <div
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        style={{
          position: 'relative',
          borderRadius: '20px',
          overflow: 'hidden',
          marginBottom: '10px',
          boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)'
        }}
      >
        <div
          style={{
            display: 'flex',
            width: `${totalSlides * 100}%`,
            transform: `translateX(-${(activeSlide * 100) / totalSlides}%)`,
            transition: 'transform 0.65s cubic-bezier(0.25, 1, 0.5, 1)'
          }}
        >
          {/* SLIDE 1: PARCHI UPLOAD */}
          <div
            style={{
              width: `${100 / totalSlides}%`,
              flexShrink: 0,
              boxSizing: 'border-box',
              position: 'relative',
              overflow: 'hidden',
              background: 'linear-gradient(135deg, #ff6b6b 0%, #ff4757 100%)',
              padding: '18px 16px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              color: 'white',
              minHeight: '165px'
            }}
          >
            <div style={{ flex: 1, maxWidth: '60%', paddingRight: '8px', textAlign: 'left', zIndex: 2, position: 'relative' }}>
              <span style={{ fontSize: '0.66rem', fontWeight: '900', letterSpacing: '0.5px', textTransform: 'uppercase', backgroundColor: '#ffffff', color: '#ff4757', padding: '3px 9px', borderRadius: '999px', display: 'inline-flex', alignItems: 'center', gap: '4px', marginBottom: '8px', boxShadow: '0 2px 6px rgba(0,0,0,0.1)' }}>
                ⚡ SMART SCAN
              </span>
              <h3 style={{ margin: '0 0 5px 0', fontSize: '1.14rem', fontWeight: '900', letterSpacing: '-0.3px', lineHeight: '1.22' }}>
                Have a handwritten list? Upload
              </h3>
              <p style={{ margin: '0 0 13px 0', fontSize: '0.8rem', opacity: '0.95', lineHeight: '1.35' }}>
                Add items to your cart instantly.
              </p>
              <button
                type="button"
                onClick={handleUploadClick}
                style={{
                  backgroundColor: '#ffffff',
                  color: '#ff4757',
                  border: 'none',
                  borderRadius: '10px',
                  padding: '9px 16px',
                  fontWeight: '900',
                  fontSize: '0.88rem',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '7px',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.15)'
                }}
              >
                <svg viewBox="0 0 24 24" width="17" height="17" stroke="currentColor" strokeWidth="2.4" fill="none" aria-hidden="true">
                  <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
                  <circle cx="12" cy="13" r="4"></circle>
                </svg>
                <span>Upload Now</span>
              </button>
            </div>
            <img
              src={cdnImage('https://res.cloudinary.com/dj48tkcsw/image/upload/v1797588907/packitout/categories/Prachi.png', 480)}
              alt="Scan handwritten grocery list"
              loading="eager"
              decoding="async"
              onError={(e) => { e.currentTarget.style.display = 'none'; }}
              style={{
                position: 'absolute',
                right: '-4px',
                bottom: '-2px',
                width: 'clamp(145px, 42%, 220px)',
                height: 'auto',
                maxHeight: '156px',
                objectFit: 'contain',
                objectPosition: 'right bottom',
                pointerEvents: 'none',
                filter: 'drop-shadow(0 8px 16px rgba(0, 0, 0, 0.22))',
                zIndex: 1
              }}
            />
          </div>

          {/* SLIDE 2: SAVED BASKETS (3D Studio Artwork) */}
          <div
            style={{
              width: `${100 / totalSlides}%`,
              flexShrink: 0,
              boxSizing: 'border-box',
              position: 'relative',
              overflow: 'hidden',
              background: 'linear-gradient(135deg, #1e1b4b 0%, #1e3a8a 48%, #2563eb 100%)',
              padding: '18px 16px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              color: 'white',
              minHeight: '165px'
            }}
          >
            <img
              src={cdnImage('https://res.cloudinary.com/dj48tkcsw/image/upload/v1797594944/packitout/categories/baskets_banner.jpg', 640)}
              alt="Saved Grocery Baskets"
              loading="eager"
              decoding="async"
              style={{
                position: 'absolute',
                right: 0,
                top: 0,
                bottom: 0,
                width: '58%',
                height: '100%',
                objectFit: 'cover',
                objectPosition: 'center right',
                opacity: 0.95,
                pointerEvents: 'none'
              }}
            />
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background: 'linear-gradient(to right, #1e1b4b 0%, rgba(30, 27, 75, 0.94) 46%, rgba(30, 58, 138, 0.35) 72%, transparent 100%)',
                pointerEvents: 'none'
              }}
            />
            <div style={{ flex: 1, maxWidth: '64%', paddingRight: '8px', textAlign: 'left', zIndex: 2, position: 'relative' }}>
              <span style={{ fontSize: '0.66rem', fontWeight: '900', letterSpacing: '0.5px', textTransform: 'uppercase', backgroundColor: '#ffffff', color: '#1e3a8a', padding: '3px 9px', borderRadius: '999px', display: 'inline-flex', alignItems: 'center', gap: '4px', marginBottom: '8px', boxShadow: '0 2px 6px rgba(0,0,0,0.15)' }}>
                🛒 SAVED BASKETS
              </span>
              <h3 style={{ margin: '0 0 5px 0', fontSize: '1.14rem', fontWeight: '900', letterSpacing: '-0.3px', lineHeight: '1.22', textShadow: '0 2px 4px rgba(0,0,0,0.25)' }}>
                Save Monthly Lists, Reorder Fast
              </h3>
              <p style={{ margin: '0 0 13px 0', fontSize: '0.8rem', opacity: '0.95', lineHeight: '1.35', textShadow: '0 1px 3px rgba(0,0,0,0.35)' }}>
                {populatedBasketsCount > 0
                  ? `You have ${populatedBasketsCount} saved basket${populatedBasketsCount > 1 ? 's' : ''} — reorder in 1 tap.`
                  : '1-tap cart fill, refill reminders & WhatsApp family sharing.'}
              </p>
              <button
                type="button"
                onClick={() => { window.location.hash = '#baskets'; }}
                style={{
                  backgroundColor: '#ffffff',
                  color: '#1e3a8a',
                  border: 'none',
                  borderRadius: '10px',
                  padding: '9px 16px',
                  fontWeight: '900',
                  fontSize: '0.88rem',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.2)'
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5.5 8h13l-1 12.2a1.5 1.5 0 0 1-1.5 1.3H8a1.5 1.5 0 0 1-1.5-1.3L5.5 8z" />
                  <path d="M8.5 8V6a3.5 3.5 0 0 1 7 0v2" />
                </svg>
                <span>Open My Baskets</span>
              </button>
            </div>
          </div>

          {/* SLIDE 3: HYPERLOCAL HOME DELIVERY (AI-Generated 3D Artwork) */}
          {deliveryInfo?.active && (
            <div
              style={{
                width: `${100 / totalSlides}%`,
                flexShrink: 0,
                boxSizing: 'border-box',
                position: 'relative',
                overflow: 'hidden',
                background: 'linear-gradient(135deg, #064e3b 0%, #065f46 40%, #047857 100%)',
                padding: '20px 18px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                color: 'white',
                minHeight: '160px'
              }}
            >
              {/* AI-Generated Background Image on Right Half */}
              <img
                src="/delivery_banner.jpg"
                alt="Fast Grocery Delivery"
                style={{
                  position: 'absolute',
                  right: 0,
                  top: 0,
                  bottom: 0,
                  width: '56%',
                  height: '100%',
                  objectFit: 'cover',
                  objectPosition: 'center right',
                  opacity: 0.92,
                  pointerEvents: 'none'
                }}
              />
              {/* Gradient Mask for clear readable text */}
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  background: 'linear-gradient(to right, #064e3b 0%, #064e3be6 48%, rgba(6,78,59,0.4) 75%, transparent 100%)',
                  pointerEvents: 'none'
                }}
              />

              <div style={{ flex: 1, paddingRight: '12px', textAlign: 'left', zIndex: 2, position: 'relative', maxWidth: '65%' }}>
                <span style={{ fontSize: '0.66rem', fontWeight: '900', letterSpacing: '0.6px', textTransform: 'uppercase', background: 'rgba(255,255,255,0.22)', padding: '3px 8px', borderRadius: '6px', display: 'inline-block', marginBottom: '8px' }}>
                  🛵 LOCAL HOME DELIVERY
                </span>
                <h3 style={{ margin: '0 0 6px 0', fontSize: '1.2rem', fontWeight: '900', letterSpacing: '-0.3px', textShadow: '0 2px 4px rgba(0,0,0,0.3)' }}>
                  Delivery in ~{deliveryInfo.mins || 30} mins!
                </h3>
                <p style={{ margin: '0 0 14px 0', fontSize: '0.78rem', opacity: '0.95', lineHeight: '1.35', textShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>
                  Safe 4-Digit Handover OTP • GPS accurate gate delivery • From your local store.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    window.scrollBy({ top: 380, behavior: 'smooth' });
                  }}
                  style={{
                    backgroundColor: '#ffffff',
                    color: '#065f46',
                    border: 'none',
                    borderRadius: '10px',
                    padding: '10px 18px',
                    fontWeight: '900',
                    fontSize: '0.9rem',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    cursor: 'pointer',
                    boxShadow: '0 4px 12px rgba(0,0,0,0.2)'
                  }}
                >
                  <span>Order for Delivery 🛵</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 🔘 SLIDER DOT INDICATORS */}
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '6px', marginBottom: '18px' }}>
        {[
          { label: 'Parchi slide', color: '#ff4757' },
          { label: 'Baskets slide', color: '#2563eb' },
          ...(deliveryInfo?.active ? [{ label: 'Delivery slide', color: '#10b981' }] : [])
        ].map((dot, idx) => (
          <button
            key={dot.label}
            type="button"
            onClick={() => setActiveSlide(idx)}
            aria-label={dot.label}
            style={{
              width: activeSlide === idx ? '22px' : '7px',
              height: '7px',
              borderRadius: '999px',
              backgroundColor: activeSlide === idx ? dot.color : '#cbd5e1',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
              transition: 'all 0.25s ease'
            }}
          />
        ))}
      </div>

      {isExtracting && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15,23,42,0.55)', backdropFilter: 'blur(4px)', zIndex: 2147483646, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
          <div style={{ backgroundColor: 'white', padding: '30px 28px', borderRadius: '20px', textAlign: 'center', width: '85%', maxWidth: '320px', boxShadow: '0 20px 40px rgba(0,0,0,0.25)' }}>
            <div className="pkio-parchi-spinner" style={{ margin: '0 auto 18px auto' }} />
            <h3 style={{ margin: 0, color: '#0f172a', fontSize: '1.1rem' }}>Reading your parchi…</h3>
            <p style={{ color: '#64748b', fontSize: '0.88rem', marginTop: '8px', lineHeight: 1.5 }}>
              AI is transcribing items & finding matching products in this shop.
            </p>
          </div>
        </div>
      )}

      <ParchiReviewModal
        isOpen={extractedItems !== null}
        items={extractedItems || []}
        onClose={() => { setExtractedItems(null); setParchiImageUrl(null); }}
        onConfirm={handleConfirmAdd}
        onSendToShop={handleSendToShopFromModal}
        sendingToShop={sendingToShop}
        parchiImageUrl={parchiImageUrl}
        shopItems={catalogItems}
        dailyLimitReached={serverDailyLimit || getTodayScanCount() >= 3}
      />
    </>
  );
}
