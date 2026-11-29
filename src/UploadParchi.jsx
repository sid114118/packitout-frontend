import React, { useState, useRef, useEffect } from 'react';
import { useToast, useConfirm } from './ui/DialogProvider.jsx';
import ParchiReviewModal from './ParchiReviewModal.jsx';
import { BASE_URL } from './utils/api.js';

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

  const [activeSlide, setActiveSlide] = useState(0);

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

  // 🔄 Auto Slider: Switches between Parchi & Delivery every 4.5s when delivery is on
  useEffect(() => {
    if (!deliveryInfo?.active) {
      setActiveSlide(0);
      return;
    }
    const timer = setInterval(() => {
      setActiveSlide(prev => (prev === 0 ? 1 : 0));
    }, 4500);
    return () => clearInterval(timer);
  }, [deliveryInfo?.active]);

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

      {/* 🎠 HERO CAROUSEL: Auto-slides between Parchi and Fast Delivery when delivery is active */}
      <div style={{ position: 'relative', marginBottom: deliveryInfo?.active ? '8px' : '25px' }}>
        {activeSlide === 0 || !deliveryInfo?.active ? (
          /* SLIDE 1: PARCHI UPLOAD */
          <div style={{
            background: 'linear-gradient(135deg, #ff6b6b, #ff4757)',
            borderRadius: '18px',
            padding: '18px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            boxShadow: '0 6px 18px rgba(255, 71, 87, 0.28)',
            color: 'white',
            transition: 'all 0.3s ease-in-out'
          }}>
            <div style={{ flex: 1, paddingRight: '10px', textAlign: 'left' }}>
              <span style={{ fontSize: '0.66rem', fontWeight: '900', letterSpacing: '0.6px', textTransform: 'uppercase', background: 'rgba(255,255,255,0.22)', padding: '2px 8px', borderRadius: '6px', display: 'inline-block', marginBottom: '6px' }}>
                ⚡ AI SMART SCAN
              </span>
              <h3 style={{ margin: '0 0 6px 0', fontSize: '1.15rem', fontWeight: '800' }}>Have a list? Upload Parchi</h3>
              <p style={{ margin: '0 0 14px 0', fontSize: '0.8rem', opacity: '0.95', lineHeight: '1.4' }}>
                Snap your handwritten list — AI reads it with smart alternatives & 1-tap cart add.
              </p>
              <button onClick={handleUploadClick} style={{ backgroundColor: '#ffffff', color: '#ff4757', border: 'none', borderRadius: '10px', padding: '10px 16px', fontWeight: '900', fontSize: '0.9rem', display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', boxShadow: '0 2px 8px rgba(0,0,0,0.12)' }}>
                <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" strokeWidth="2.5" fill="none">
                  <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
                  <circle cx="12" cy="13" r="4"></circle>
                </svg>
                Upload Now
              </button>
            </div>
            <div style={{ fontSize: '3.8rem', lineHeight: '1', transform: 'rotate(8deg)', filter: 'drop-shadow(0 4px 10px rgba(0,0,0,0.15))' }}>🧾</div>
          </div>
        ) : (
          /* SLIDE 2: HYPERLOCAL HOME DELIVERY */
          <div style={{
            background: 'linear-gradient(135deg, #059669 0%, #10b981 60%, #047857 100%)',
            borderRadius: '18px',
            padding: '18px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            boxShadow: '0 6px 18px rgba(16, 185, 129, 0.28)',
            color: 'white',
            transition: 'all 0.3s ease-in-out'
          }}>
            <div style={{ flex: 1, paddingRight: '10px', textAlign: 'left' }}>
              <span style={{ fontSize: '0.66rem', fontWeight: '900', letterSpacing: '0.6px', textTransform: 'uppercase', background: 'rgba(255,255,255,0.25)', padding: '2px 8px', borderRadius: '6px', display: 'inline-block', marginBottom: '6px' }}>
                🛵 LOCAL HOME DELIVERY
              </span>
              <h3 style={{ margin: '0 0 6px 0', fontSize: '1.18rem', fontWeight: '900', letterSpacing: '-0.3px' }}>
                Delivery in ~{deliveryInfo.mins || 30} mins!
              </h3>
              <p style={{ margin: '0 0 14px 0', fontSize: '0.8rem', opacity: '0.95', lineHeight: '1.4' }}>
                Safe 4-Digit Handover OTP • GPS accurate directions • Straight from your local shop.
              </p>
              <button
                onClick={() => {
                  window.scrollBy({ top: 380, behavior: 'smooth' });
                }}
                style={{ backgroundColor: '#ffffff', color: '#059669', border: 'none', borderRadius: '10px', padding: '10px 16px', fontWeight: '900', fontSize: '0.9rem', display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', boxShadow: '0 2px 8px rgba(0,0,0,0.12)' }}
              >
                <span>Order for Delivery 🛵</span>
              </button>
            </div>
            <div style={{ fontSize: '3.8rem', lineHeight: '1', transform: 'rotate(-4deg)', filter: 'drop-shadow(0 4px 10px rgba(0,0,0,0.15))' }}>🛵</div>
          </div>
        )}
      </div>

      {/* 🔘 SLIDER DOT INDICATORS (Visible when delivery is active) */}
      {deliveryInfo?.active && (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '6px', marginBottom: '22px' }}>
          <button
            type="button"
            onClick={() => setActiveSlide(0)}
            aria-label="Parchi slide"
            style={{
              width: activeSlide === 0 ? '22px' : '7px',
              height: '7px',
              borderRadius: '999px',
              backgroundColor: activeSlide === 0 ? '#ff4757' : '#cbd5e1',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
              transition: 'all 0.25s ease'
            }}
          />
          <button
            type="button"
            onClick={() => setActiveSlide(1)}
            aria-label="Delivery slide"
            style={{
              width: activeSlide === 1 ? '22px' : '7px',
              height: '7px',
              borderRadius: '999px',
              backgroundColor: activeSlide === 1 ? '#10b981' : '#cbd5e1',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
              transition: 'all 0.25s ease'
            }}
          />
        </div>
      )}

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
