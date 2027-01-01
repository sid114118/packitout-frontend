import React, { useState, useEffect, useRef, useMemo } from 'react';
import { shopFetch } from '../../utils/api.js';
import { cdnImage, handleImageError } from '../../utils/cloudinaryUrl.js';
import CameraBarcodeModal from './CameraBarcodeModal.jsx';
import { useToast } from '../../ui/DialogProvider.jsx';
import { useCoinConfig, calcCoinRedemption, calcPosEarnPreview } from '../../ui/CoinConfigProvider.jsx';
import {
  buildPosCounterBillWhatsApp,
  openWhatsAppChat,
  getPublicBillUrl,
  getShopStorefrontUrl,
} from '../../utils/whatsappShare.js';
import {
  sendBillToCustomerWhatsApp,
  downloadReceiptPdf,
  createReceiptPdfFile,
  downloadFileBlob,
  extractKhataMeta,
} from '../../utils/billReceiptGenerator.js';
import { buildUpiDeepLink } from '../../utils/upi.js';
import {
  isPosDbSupported,
  generateClientId,
  getLocalInventory,
  findLocalByBarcode,
  getLocalCustomerLookup,
  getLocalBills,
  saveOfflineBillLocal,
  queueKhataPaymentLocal,
  getHeldBills,
  saveHeldBill,
  deleteHeldBill,
  upsertLearnedItemLocal,
  applyPosReturnLocal,
  saveLocalRegisterState,
  queueCashRegisterActionLocal,
} from '../../utils/posDb.js';
import { flushPosOutbox, onPosSyncEvent } from '../../utils/posSync.js';
import { hashPosPinLocal, getIstDateKeyClient } from '../../utils/posPin.js';
import { resolveItemGstMeta, computeInclusiveGstSummary } from '../../utils/gstCalculator.js';

const LOOSE_PRESETS = [
  { label: '🍬 Sugar (Chini)', name: 'Loose Sugar (Chini)', qnty: '1 kg', emoji: '🍬', defaultPrice: 44 },
  { label: '🌾 Chakki Atta', name: 'Loose Chakki Atta', qnty: '1 kg', emoji: '🌾', defaultPrice: 38 },
  { label: '🍚 Loose Rice', name: 'Loose Basmati Rice', qnty: '1 kg', emoji: '🍚', defaultPrice: 65 },
  { label: '🫘 Toor / Moong Dal', name: 'Loose Toor / Moong Dal', qnty: '1 kg', emoji: '🫘', defaultPrice: 140 },
  { label: '🥔 Aloo & Pyaz', name: 'Potatoes & Onions', qnty: '1 kg', emoji: '🥔', defaultPrice: 30 },
  { label: '🥦 Fresh Veggies', name: 'Fresh Vegetables', qnty: '1 lot', emoji: '🥦', defaultPrice: 50 },
  { label: '🥛 Loose Milk/Curd', name: 'Dairy / Milk Pouch', qnty: '1 pkt', emoji: '🥛', defaultPrice: 33 },
  { label: '🧈 Oil / Ghee', name: 'Loose Oil / Ghee', qnty: '1 L', emoji: '🧈', defaultPrice: 135 },
  { label: '🍞 Bakery / Bread', name: 'Fresh Bread / Pav', qnty: '1 pkt', emoji: '🍞', defaultPrice: 25 },
  { label: '🛍️ General Kirana', name: 'General Kirana Item', qnty: '1 unit', emoji: '🛍️', defaultPrice: '' },
];

const QUICK_WEIGHTS = [
  { label: '100g', factor: 0.1, tag: '100 gm' },
  { label: '250g', factor: 0.25, tag: '250 gm' },
  { label: '500g', factor: 0.5, tag: '500 gm' },
  { label: '1 kg', factor: 1, tag: '1 kg' },
  { label: '2 kg', factor: 2, tag: '2 kg' },
  { label: '5 kg', factor: 5, tag: '5 kg' },
];

export default function CounterPosTab({
  shopData,
  masterCatalog = [],
  orders = [],
  onBillCreated,
  khataSummary = null,
  onOpenKhataBook = null,
  onKhataChanged = null,
  posSyncState = null,
  onManualSync = null,
  onBillReturned = null,
  onItemLearned = null,
  posMetaState = null,
  onUpdatePosMetaState = null,
}) {
  const toast = useToast();
  const { config: coinConfig } = useCoinConfig();
  const posEnabled = Boolean(shopData?.canUseCounterPos);

  // --- LIVE BILL STATE ---
  const [billItems, setBillItems] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [discountAmount, setDiscountAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('CASH'); // CASH | UPI | KHATA
  const [cashTendered, setCashTendered] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerLookup, setCustomerLookup] = useState(null);
  const [isLookingUpCustomer, setIsLookingUpCustomer] = useState(false);
  const [redeemCoins, setRedeemCoins] = useState(false);

  // --- SPLIT KHATA & QUICK SETTLE STATE ---
  const [khataSplitEnabled, setKhataSplitEnabled] = useState(false);
  const [khataPaidNow, setKhataPaidNow] = useState('');
  const [khataPaidVia, setKhataPaidVia] = useState('CASH'); // CASH | UPI
  const [quickSettleTarget, setQuickSettleTarget] = useState(null);
  const [quickSettleAmt, setQuickSettleAmt] = useState('');
  const [quickSettleMode, setQuickSettleMode] = useState('CASH');
  const [isSettlingKhata, setIsSettlingKhata] = useState(false);

  // --- QUICK CUSTOM / LOOSE ITEM STATE ---
  const [customName, setCustomName] = useState('');
  const [customQnty, setCustomQnty] = useState('1 kg');
  const [customPrice, setCustomPrice] = useState('');
  const [customQty, setCustomQty] = useState(1);
  const [customRatePerKg, setCustomRatePerKg] = useState('');

  // --- HARDWARE & MODAL CONTROLS ---
  const [scannerListening, setScannerListening] = useState(true);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isProductSectionMinimized, setIsProductSectionMinimized] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [lastScannedCode, setLastScannedCode] = useState('');
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [showFullscreenUpi, setShowFullscreenUpi] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [lastCompletedBill, setLastCompletedBill] = useState(null);
  const [printingOrder, setPrintingOrder] = useState(null);

  // --- RECENT BILLS SEARCH & FILTER ---
  const [recentBillsSearch, setRecentBillsSearch] = useState('');
  const [recentBillsFilter, setRecentBillsFilter] = useState('ALL'); // ALL | CASH | UPI | KHATA | CONVERTED
  const [recentBillsLimit, setRecentBillsLimit] = useState(15);

  // --- LOCAL-FIRST INDEXEDDB FALLBACKS & BATCH 3A STATES ---
  const [localInventoryFallback, setLocalInventoryFallback] = useState([]);
  const [localBillsCache, setLocalBillsCache] = useState([]);
  const [heldBills, setHeldBills] = useState([]);
  const [learnModal, setLearnModal] = useState(null); // { barcode, name, qnty, sellingPrice, mrp, stockCount, brand, category, submitToAdmin }
  const [isSavingLearnedItem, setIsSavingLearnedItem] = useState(false);
  const [returnTargetOrder, setReturnTargetOrder] = useState(null);
  const [returnType, setReturnType] = useState('partial'); // 'partial' | 'void'
  const [returnQtyMap, setReturnQtyMap] = useState({});
  const [returnRefundMode, setReturnRefundMode] = useState('CASH'); // 'CASH' | 'UPI' | 'KHATA_ADJUST'
  const [returnReason, setReturnReason] = useState('');
  const [isProcessingReturn, setIsProcessingReturn] = useState(false);

  // --- BATCH 3B: CASH REGISTER (Z-REPORT) & PETTY EXPENSES ---
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [registerModalTab, setRegisterModalTab] = useState('today'); // 'today' | 'history'
  const [registerHistory, setRegisterHistory] = useState([]);
  const [openingCashInput, setOpeningCashInput] = useState('');
  const [expenseForm, setExpenseForm] = useState({ title: '', category: 'Tea / Snacks', amount: '', paymentMode: 'CASH' });
  const [closingCashInput, setClosingCashInput] = useState('');
  const [closingNotes, setClosingNotes] = useState('');
  const [isSavingRegister, setIsSavingRegister] = useState(false);

  // --- BATCH 3B: CASHIER / STAFF PINs & OWNER CONTROLS ---
  const [activeCashier, setActiveCashier] = useState(() => {
    try {
      const saved = sessionStorage.getItem(`pos_active_cashier_${shopData?._id}`);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [showStaffModal, setShowStaffModal] = useState(false);
  const [staffModalTab, setStaffModalTab] = useState('switch'); // 'switch' | 'manage'
  const [switchTarget, setSwitchTarget] = useState(null); // null or { _id, name, role, pinHash } or 'OWNER'
  const [switchPinInput, setSwitchPinInput] = useState('');
  const [ownerPinForm, setOwnerPinForm] = useState({ currentPin: '', newPin: '' });
  const [newStaffForm, setNewStaffForm] = useState({
    name: '',
    role: 'CASHIER',
    pin: '',
    ownerPin: '',
    maxDiscountAmount: '100',
    canEditPrice: false,
    canVoidOrReturn: false,
    canViewProfit: false,
    canCloseRegister: false,
  });
  const [isSavingStaff, setIsSavingStaff] = useState(false);
  const [ownerOverridePrompt, setOwnerOverridePrompt] = useState(null); // { title, pin, onSuccess }
  const [sessionOverrideUntilBill, setSessionOverrideUntilBill] = useState(false);

  const posStaffList = Array.isArray(posMetaState?.posStaff) ? posMetaState.posStaff : [];
  const ownerPinSet = Boolean(posMetaState?.ownerPinSet && posMetaState?.ownerPosPinHash);
  const ownerPosPinHash = posMetaState?.ownerPosPinHash || '';
  const todayRegister = posMetaState?.todayRegister || null;
  const todayKhataCollections = posMetaState?.todayKhataCollections || { cash: 0, upi: 0 };

  // Keep activeCashier synced with server permissions if modified by Owner
  const resolvedActiveStaff = useMemo(() => {
    if (!activeCashier?._id) return null;
    const match = posStaffList.find(s => String(s._id) === String(activeCashier._id));
    return match && match.isActive !== false ? match : activeCashier;
  }, [activeCashier, posStaffList]);

  const isOwnerMode = !resolvedActiveStaff;
  const effectivePerms = useMemo(() => {
    if (!resolvedActiveStaff || sessionOverrideUntilBill) {
      return {
        cashierName: resolvedActiveStaff ? resolvedActiveStaff.name : 'Owner',
        cashierId: resolvedActiveStaff ? String(resolvedActiveStaff._id) : 'owner',
        role: resolvedActiveStaff ? resolvedActiveStaff.role : 'OWNER',
        maxDiscountAmount: Infinity,
        canEditPrice: true,
        canVoidOrReturn: true,
        canViewProfit: isOwnerMode || Boolean(resolvedActiveStaff?.canViewProfit),
        canCloseRegister: isOwnerMode || Boolean(resolvedActiveStaff?.canCloseRegister),
      };
    }
    return {
      cashierName: resolvedActiveStaff.name || 'Cashier',
      cashierId: String(resolvedActiveStaff._id),
      role: resolvedActiveStaff.role || 'CASHIER',
      maxDiscountAmount: Number(resolvedActiveStaff.maxDiscountAmount ?? 100),
      canEditPrice: Boolean(resolvedActiveStaff.canEditPrice),
      canVoidOrReturn: Boolean(resolvedActiveStaff.canVoidOrReturn),
      canViewProfit: Boolean(resolvedActiveStaff.canViewProfit),
      canCloseRegister: Boolean(resolvedActiveStaff.canCloseRegister),
    };
  }, [resolvedActiveStaff, sessionOverrideUntilBill, isOwnerMode]);

  useEffect(() => {
    try {
      if (!shopData?._id) return;
      if (resolvedActiveStaff) {
        sessionStorage.setItem(`pos_active_cashier_${shopData._id}`, JSON.stringify(resolvedActiveStaff));
      } else {
        sessionStorage.removeItem(`pos_active_cashier_${shopData._id}`);
      }
    } catch { }
  }, [resolvedActiveStaff, shopData?._id]);

  const requestOwnerOverride = (title, onSuccess) => {
    if (!ownerPinSet) {
      // If Owner has not set a Master PIN yet, warn and run directly
      onSuccess?.();
      return;
    }
    setOwnerOverridePrompt({ title, pin: '', onSuccess });
  };
  const isOnline = posSyncState ? posSyncState.online : (typeof navigator !== 'undefined' ? navigator.onLine !== false : true);

  const searchInputRef = useRef(null);
  const customPriceInputRef = useRef(null);
  const scanBufferRef = useRef({ chars: '', lastTime: 0 });

  // Crisp Web Audio POS Beep
  const playPosBeep = (success = true) => {
    if (!soundEnabled) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = success ? 'sine' : 'sawtooth';
      osc.frequency.setValueAtTime(success ? 1200 : 340, ctx.currentTime);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + (success ? 0.09 : 0.2));
    } catch {
      /* ignore audio errors */
    }
  };

  // --- INDEXED SHOP INVENTORY (merges live shopData + IndexedDB fallback for 0ms offline boot) ---
  const validInventory = useMemo(() => {
    const live = (shopData?.inventory || []).filter(item => item && item.product);
    return live.length > 0 ? live : localInventoryFallback;
  }, [shopData?.inventory, localInventoryFallback]);

  // Hydrate local IndexedDB inventory & bills + react to background sync completions
  useEffect(() => {
    const sid = shopData?._id ? String(shopData._id) : '';
    if (!sid || !isPosDbSupported()) return;
    let cancelled = false;

    const refreshLocal = async () => {
      const [inv, bills, held] = await Promise.all([
        getLocalInventory(sid),
        getLocalBills(sid),
        getHeldBills(sid),
      ]);
      if (cancelled) return;
      if (inv.length > 0) setLocalInventoryFallback(inv);
      setLocalBillsCache(bills);
      setHeldBills(held);
    };
    refreshLocal();

    const unsub = onPosSyncEvent((detail) => {
      if (detail?.shopId && String(detail.shopId) !== sid) return;
      if (detail?.itemSynced || detail?.bootstrapped) {
        refreshLocal();
      }
      if (detail?.itemSynced && detail?.type === 'CREATE_POS_BILL' && detail?.order) {
        setLastCompletedBill(prev => {
          if (!prev?.order) return prev;
          const prevCid = prev.order.clientBillId || prev.order._id;
          if (detail.clientBillId && prevCid === detail.clientBillId) {
            return {
              ...prev,
              order: { ...detail.order, clientBillId: detail.clientBillId },
              khataAccount: detail.khataAccount || prev.khataAccount,
            };
          }
          return prev;
        });
      }
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [shopData?._id]);

  // Extract unique categories for quick-filter tabs
  const availableCategories = useMemo(() => {
    const set = new Set();
    for (const inv of validInventory) {
      if (inv.product?.category) set.add(inv.product.category.trim());
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [validInventory]);

  // --- SEARCH & CATEGORY FILTERED RESULTS ---
  const searchResults = useMemo(() => {
    let pool = validInventory;
    if (selectedCategory !== 'ALL') {
      pool = pool.filter(i => (i.product?.category || '').trim() === selectedCategory);
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return pool.slice(0, 16);
    const tokens = q.split(/\s+/).filter(Boolean);
    const matches = [];
    for (const inv of pool) {
      const p = inv.product;
      const tagsStr = Array.isArray(p.searchTags) ? p.searchTags.join(' ') : (p.searchTags || '');
      const hay = `${p.name || ''} ${p.brand || ''} ${p.category || ''} ${p.barcode || ''} ${tagsStr}`.toLowerCase();
      if (tokens.every(t => hay.includes(t))) {
        matches.push(inv);
        if (matches.length >= 28) break;
      }
    }
    return matches;
  }, [validInventory, selectedCategory, searchQuery]);

  // --- TOTALS & LOYALTY CALCULATION (must precede hooks/effects referencing totals) ---
  const totals = useMemo(() => {
    let mrpTotal = 0;
    let subtotal = 0;
    let totalUnits = 0;

    for (const item of billItems) {
      const qty = Math.max(0.001, Number(item.qty) || 1);
      const price = Math.max(0, Number(item.price) || 0);
      const mrp = Math.max(price, Number(item.mrp) || price);
      mrpTotal += Math.round(mrp * qty * 100) / 100;
      subtotal += Math.round(price * qty * 100) / 100;
      totalUnits += qty;
    }

    const manualDisc = Math.max(0, Math.min(subtotal, Number(discountAmount) || 0));
    const afterManual = Math.max(0, subtotal - manualDisc);

    let coinDiscount = 0;
    let coinsToUse = 0;
    const availableCoins = Number(customerLookup?.user?.coins || 0);
    if (redeemCoins && availableCoins > 0) {
      const redeemed = calcCoinRedemption(afterManual, availableCoins, coinConfig, shopData);
      coinsToUse = redeemed.coinsToUse;
      coinDiscount = redeemed.discount;
    }

    const finalTotal = Math.max(0, Math.round((afterManual - coinDiscount) * 100) / 100);
    const gstCalc = computeInclusiveGstSummary(
      billItems,
      finalTotal,
      shopData?.gstBillingMode || 'NONE',
      shopData?.gst || ''
    );
    const totalSavings = Math.max(0, Math.round((mrpTotal - finalTotal) * 100) / 100);
    const isNewWalkin = customerPhone.replace(/\D/g, '').length === 10 && customerLookup && !customerLookup.found;
    const estimatedCoinsEarned = customerPhone.replace(/\D/g, '').length === 10
      ? calcPosEarnPreview(finalTotal, isNewWalkin, coinConfig, shopData)
      : 0;

    return {
      mrpTotal: Math.round(mrpTotal * 100) / 100,
      subtotal: Math.round(subtotal * 100) / 100,
      manualDisc: Math.round(manualDisc * 100) / 100,
      coinDiscount: Math.round(coinDiscount * 100) / 100,
      coinsToUse,
      finalTotal,
      gstSummary: gstCalc.gstSummary,
      totalSavings,
      totalUnits: Math.round(totalUnits * 1000) / 1000,
      estimatedCoinsEarned,
      isNewWalkin,
    };
  }, [billItems, discountAmount, redeemCoins, customerLookup, customerPhone, coinConfig, shopData]);

  // Cash change due calculation
  const cashCalculation = useMemo(() => {
    const given = Number(cashTendered) || 0;
    const changeDue = Math.max(0, Math.round((given - totals.finalTotal) * 100) / 100);
    const balanceRemaining = Math.max(0, Math.round((totals.finalTotal - given) * 100) / 100);
    return {
      given,
      changeDue,
      balanceRemaining,
      isExactOrMore: given >= totals.finalTotal,
    };
  }, [cashTendered, totals.finalTotal]);

  // Live Khata ledger impact & split payment preview
  const khataPreview = useMemo(() => {
    const billTotal = totals.finalTotal;
    const rawPaid = khataSplitEnabled ? Math.max(0, Number(khataPaidNow) || 0) : 0;
    const paidNowNum = Math.min(billTotal, Math.round(rawPaid * 100) / 100);
    const addedToKhata = Math.max(0, Math.round((billTotal - paidNowNum) * 100) / 100);
    const prevBalance = Number(customerLookup?.khata?.currentBalance || 0);
    const newTotalKhataPayable = Math.round((prevBalance + addedToKhata) * 100) / 100;
    const hasAccount = Boolean(customerLookup?.khata?.hasAccount);
    const isFirstTimeKhata = !hasAccount;
    const creditLimit = Number(customerLookup?.khata?.creditLimit || 0);
    const willExceedLimit = creditLimit > 0 && newTotalKhataPayable > creditLimit;
    const isOverLimitNow = creditLimit > 0 && prevBalance >= creditLimit;
    return {
      paidNowNum,
      addedToKhata,
      prevBalance,
      newTotalKhataPayable,
      hasAccount,
      isFirstTimeKhata,
      creditLimit,
      willExceedLimit,
      isOverLimitNow,
    };
  }, [totals.finalTotal, khataSplitEnabled, khataPaidNow, customerLookup]);

  // --- ADD ITEM TO BILL ---
  const addInventoryItemToBill = (invItem, stepQty = 1) => {
    if (!invItem?.product) return;
    const p = invItem.product;
    const pid = String(p._id);
    const unitPrice = Number(invItem.sellingPrice || p.mrp || 0);
    const unitMrp = Math.max(unitPrice, Number(p.mrp || unitPrice));

    setBillItems(prev => {
      const exists = prev.find(i => i.productId === pid && !i.isCustomItem);
      if (exists) {
        return prev.map(i =>
          i.productId === pid && !i.isCustomItem
            ? { ...i, qty: Math.round((Number(i.qty || 1) + stepQty) * 1000) / 1000 }
            : i
        );
      }
      return [
        ...prev,
        {
          rowId: `${pid}_${Date.now()}`,
          productId: pid,
          isCustomItem: false,
          isLocalBarcodeItem: Boolean(invItem.isLocalBarcodeItem || p.isLocalBarcodeItem),
          barcode: p.barcode || '',
          name: p.name,
          brand: p.brand || '',
          qnty: p.qnty || '',
          image: p.image || '',
          emoji: p.emoji || '🛒',
          mrp: unitMrp,
          price: unitPrice,
          costPrice: Number(invItem.purchasePrice ?? p.purchasePrice ?? 0),
          ...resolveItemGstMeta({
            itemGstRate: invItem.gstRate,
            itemHsnCode: invItem.hsnCode,
            masterGstRate: p.gstRate,
            masterHsnCode: p.hsnCode,
            category: p.category || '',
            subCategory: p.subCategory || '',
            name: p.name || '',
          }),
          qty: stepQty,
        },
      ];
    });
  };

  const addCustomItemToBill = (e) => {
    if (e) e.preventDefault();
    const priceNum = Number(customPrice);
    if (!customName.trim()) {
      toast('Enter an item name or pick a preset', 'error');
      return;
    }
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      toast('Enter a valid price (₹)', 'error');
      return;
    }
    const rawQty = Number(customQty);
    const qtyNum = Number.isFinite(rawQty) && rawQty > 0 ? Math.round(rawQty * 1000) / 1000 : 1;
    const rowId = `pos_custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    setBillItems(prev => [
      ...prev,
      {
        rowId,
        productId: rowId,
        isCustomItem: true,
        name: customName.trim(),
        brand: 'Counter Kirana',
        qnty: customQnty.trim() || '1 unit',
        image: '',
        emoji: '🛍️',
        mrp: priceNum,
        price: priceNum,
        qty: qtyNum,
      },
    ]);

    setCustomName('');
    setCustomPrice('');
    setCustomQty(1);
    setCustomQnty('1 kg');
    setCustomRatePerKg('');
    playPosBeep(true);
  };

  // --- BARCODE SCANNER LOGIC ---
  const handleBarcodeLookup = async (rawCode) => {
    const clean = String(rawCode || '').trim();
    if (!clean) return;
    setLastScannedCode(clean);

    // 1. Search Shop Inventory
    const inShop = validInventory.find(
      inv => String(inv.product?.barcode || '').trim().toLowerCase() === clean.toLowerCase()
    );
    if (inShop) {
      playPosBeep(true);
      addInventoryItemToBill(inShop);
      toast(`⚡ Added: ${inShop.product.name} (₹${inShop.sellingPrice || inShop.product.mrp})`);
      return;
    }

    // 2. Search Master Catalog
    const inMaster = (masterCatalog || []).find(
      p => String(p?.barcode || '').trim().toLowerCase() === clean.toLowerCase()
    );
    if (inMaster) {
      playPosBeep(true);
      const pid = String(inMaster._id);
      const unitMrp = Number(inMaster.mrp || 0);
      setBillItems(prev => {
        const exists = prev.find(i => i.productId === pid);
        if (exists) {
          return prev.map(i => (i.productId === pid ? { ...i, qty: i.qty + 1 } : i));
        }
        return [
          ...prev,
          {
            rowId: `${pid}_${Date.now()}`,
            productId: pid,
            isCustomItem: false,
            name: inMaster.name,
            brand: inMaster.brand || '',
            qnty: inMaster.qnty || '',
            image: inMaster.image || '',
            emoji: inMaster.emoji || '🛒',
            mrp: unitMrp,
            price: unitMrp,
            qty: 1,
          },
        ];
      });
      toast(`📦 Catalog Item Added: ${inMaster.name} (MRP ₹${unitMrp})`);
      return;
    }

    // 3. Local IndexedDB Barcode Index Lookup (<2ms offline/online)
    if (shopData?._id && isPosDbSupported()) {
      const inLocalDb = await findLocalByBarcode(shopData._id, clean);
      if (inLocalDb?.product) {
        playPosBeep(true);
        addInventoryItemToBill(inLocalDb);
        toast(`⚡ Added: ${inLocalDb.product.name} (₹${inLocalDb.sellingPrice || inLocalDb.product.mrp})`);
        return;
      }
    }

    // 4. Full-DB Barcode Lookup Fallback (only when online; catches items beyond initial 150 master catalog slice)
    if (isOnline && shopData?.canUseBarcodeScanner && shopData?._id) {
      try {
        const res = await shopFetch(
          shopData,
          `/shops/${shopData._id}/barcode-lookup?code=${encodeURIComponent(clean)}`
        );
        if (res.ok) {
          const data = await res.json().catch(() => null);
          if (data?.status === 'in_shop' && data.invItem?.product) {
            playPosBeep(true);
            addInventoryItemToBill(data.invItem);
            toast(`⚡ Added: ${data.invItem.product.name} (₹${data.invItem.sellingPrice || data.invItem.product.mrp})`);
            return;
          }
          if (data?.status === 'in_catalog' && data.masterItem?._id) {
            const m = data.masterItem;
            const pid = String(m._id);
            const unitMrp = Number(m.mrp || 0);
            playPosBeep(true);
            setBillItems(prev => {
              const exists = prev.find(i => i.productId === pid);
              if (exists) {
                return prev.map(i => (i.productId === pid ? { ...i, qty: i.qty + 1 } : i));
              }
              return [
                ...prev,
                {
                  rowId: `${pid}_${Date.now()}`,
                  productId: pid,
                  isCustomItem: false,
                  name: m.name,
                  brand: m.brand || '',
                  qnty: m.qnty || '',
                  image: m.image || '',
                  emoji: m.emoji || '🛒',
                  mrp: unitMrp,
                  price: unitMrp,
                  qty: 1,
                },
              ];
            });
            toast(`📦 Catalog Item Added: ${m.name} (MRP ₹${unitMrp})`);
            return;
          }
        }
      } catch {
        /* ignore network errors and fall back to custom item */
      }
    }

    // 5. Unrecognized Barcode -> open 1-Step Learn-As-You-Bill modal (saves permanently for future scans!)
    playPosBeep(false);
    setLearnModal({
      barcode: clean,
      name: '',
      qnty: '1 unit',
      sellingPrice: '',
      purchasePrice: '',
      mrp: '',
      stockCount: shopData?.inventoryMode === 'stock_count' ? '10' : '0',
      brand: '',
      category: 'Grocery',
      submitToAdmin: shopData?.canRequestCatalogItems !== false,
    });
    toast(`🆕 New Barcode ${clean} — save once to remember forever!`, 'info');
  };

  // --- HOLD / PARK BILLS (F6) ---
  const handleHoldCurrentBill = async () => {
    if (billItems.length === 0) {
      toast('Add at least 1 item to hold a bill!', 'error');
      playPosBeep(false);
      return;
    }
    const labelBase = customerName.trim() || customerPhone.trim() || `${billItems.length} item${billItems.length > 1 ? 's' : ''}`;
    const heldRecord = {
      id: generateClientId('hold'),
      label: labelBase,
      billItems,
      discountAmount,
      paymentMethod,
      customerPhone,
      customerName,
      redeemCoins,
      khataSplitEnabled,
      khataPaidNow,
      khataPaidVia,
      totalAmount: totals.finalTotal,
    };

    if (isPosDbSupported() && shopData?._id) {
      const saved = await saveHeldBill(shopData._id, heldRecord);
      if (saved) {
        setHeldBills(prev => [saved, ...prev].slice(0, 10));
      }
    } else {
      setHeldBills(prev => [{ ...heldRecord, updatedAtMs: Date.now() }, ...prev].slice(0, 10));
    }

    setBillItems([]);
    setDiscountAmount('');
    setCashTendered('');
    setCustomerPhone('');
    setCustomerName('');
    setCustomerLookup(null);
    setRedeemCoins(false);
    setKhataSplitEnabled(false);
    setKhataPaidNow('');
    setKhataPaidVia('CASH');
    playPosBeep(true);
    toast(`⏸️ Bill Parked (${labelBase} • ₹${heldRecord.totalAmount})`);
  };

  const handleResumeHeldBill = async (held) => {
    if (!held) return;
    // Auto-park current active cart first so nothing is lost
    if (billItems.length > 0) {
      await handleHoldCurrentBill();
    }
    setBillItems(Array.isArray(held.billItems) ? held.billItems : []);
    setDiscountAmount(held.discountAmount || '');
    setPaymentMethod(held.paymentMethod || 'CASH');
    setCustomerPhone(held.customerPhone || '');
    setCustomerName(held.customerName || '');
    setRedeemCoins(Boolean(held.redeemCoins));
    setKhataSplitEnabled(Boolean(held.khataSplitEnabled));
    setKhataPaidNow(held.khataPaidNow || '');
    setKhataPaidVia(held.khataPaidVia || 'CASH');
    setCashTendered('');

    if (isPosDbSupported()) {
      await deleteHeldBill(held.id);
    }
    setHeldBills(prev => prev.filter(h => h.id !== held.id));
    playPosBeep(true);
    toast(`▶️ Resumed Parked Bill (${held.label})`);
  };

  const handleDeleteHeldBill = async (heldId) => {
    if (isPosDbSupported()) {
      await deleteHeldBill(heldId);
    }
    setHeldBills(prev => prev.filter(h => h.id !== heldId));
  };

  // --- LEARN-AS-YOU-BILL SUBMIT ---
  const handleSaveLearnedItem = async (e) => {
    e.preventDefault();
    if (!learnModal) return;
    const cleanName = String(learnModal.name || '').trim();
    const sellPrice = Number(learnModal.sellingPrice);
    if (!cleanName) {
      toast('Enter product name', 'error');
      return;
    }
    if (!Number.isFinite(sellPrice) || sellPrice <= 0) {
      toast('Enter valid selling price (₹)', 'error');
      return;
    }

    const mrpVal = Number(learnModal.mrp) > 0 ? Math.max(sellPrice, Number(learnModal.mrp)) : sellPrice;
    const costVal = Math.max(0, Math.round((Number(learnModal.purchasePrice) || 0) * 100) / 100);
    const stockVal = Math.max(0, Number(learnModal.stockCount) || 0);
    const learnPayload = {
      barcode: learnModal.barcode,
      name: cleanName,
      qnty: String(learnModal.qnty || '1 unit').trim() || '1 unit',
      brand: String(learnModal.brand || '').trim(),
      category: String(learnModal.category || 'Grocery').trim() || 'Grocery',
      sellingPrice: sellPrice,
      purchasePrice: costVal,
      mrp: mrpVal,
      stockCount: stockVal,
      submitToAdmin: Boolean(learnModal.submitToAdmin),
    };

    setIsSavingLearnedItem(true);
    try {
      let savedItem = null;
      if (isOnline && shopData?._id) {
        const res = await shopFetch(shopData, `/shops/${shopData._id}/pos-learn-item`, {
          method: 'POST',
          body: JSON.stringify(learnPayload),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.item) {
          savedItem = data.item;
          if (isPosDbSupported()) {
            await upsertLearnedItemLocal(shopData._id, savedItem, { queueSync: false });
          }
        } else if (!res.ok && res.status >= 400 && res.status < 500) {
          toast(data.error || 'Could not save barcode item', 'error');
          setIsSavingLearnedItem(false);
          return;
        }
      }

      if (!savedItem) {
        // Offline or network timeout -> save locally + queue LEARN_POS_ITEM
        const tempId = `local_bc_${learnModal.barcode}_${Date.now()}`;
        savedItem = {
          productId: tempId,
          name: learnPayload.name,
          brand: learnPayload.brand,
          category: learnPayload.category,
          qnty: learnPayload.qnty,
          mrp: mrpVal,
          emoji: '🛒',
          image: '',
          barcode: learnPayload.barcode,
          sellingPrice: sellPrice,
          purchasePrice: costVal,
          stockCount: stockVal,
          inStock: shopData?.inventoryMode === 'stock_count' ? stockVal > 0 : true,
          isLocalBarcodeItem: true,
        };
        if (isPosDbSupported() && shopData?._id) {
          await upsertLearnedItemLocal(shopData._id, savedItem, {
            queueSync: true,
            learnPayload,
          });
        }
      }

      const invEntry = {
        product: {
          _id: savedItem.productId,
          name: savedItem.name,
          brand: savedItem.brand || '',
          category: savedItem.category || '',
          qnty: savedItem.qnty || '1 unit',
          mrp: savedItem.mrp,
          emoji: savedItem.emoji || '🛒',
          image: savedItem.image || '',
          barcode: savedItem.barcode,
          isLocalBarcodeItem: Boolean(savedItem.isLocalBarcodeItem),
        },
        sellingPrice: savedItem.sellingPrice,
        purchasePrice: Number(savedItem.purchasePrice ?? costVal) || 0,
        stockCount: savedItem.stockCount,
        inStock: savedItem.inStock !== false,
        isLocalBarcodeItem: Boolean(savedItem.isLocalBarcodeItem),
      };

      setLocalInventoryFallback(prev => [
        invEntry,
        ...prev.filter(x => String(x?.product?.barcode || '') !== String(savedItem.barcode)),
      ]);
      if (onItemLearned) onItemLearned(savedItem);

      addInventoryItemToBill(invEntry);
      playPosBeep(true);
      toast(`✅ Saved "${savedItem.name}" to Store & Added to Bill!`);
      setLearnModal(null);
      if (isOnline) flushPosOutbox(shopData);
    } catch {
      toast('Failed to save item', 'error');
    }
    setIsSavingLearnedItem(false);
  };

  // --- SALES RETURN / VOID / EXCHANGE ---
  const openReturnModal = (po, bypassPinCheck = false) => {
    if (!po) return;
    if (!bypassPinCheck && !effectivePerms.canVoidOrReturn) {
      requestOwnerOverride(`Authorize Return / Void for Bill #${po.invoiceNumber || String(po._id || '').slice(-5).toUpperCase()}`, () => {
        openReturnModal(po, true);
      });
      return;
    }
    const prevQtyMap = new Map();
    for (const ri of (po.posReturn?.returnedItems || [])) {
      const k = `${ri.productId || ''}::${ri.name || ''}`;
      prevQtyMap.set(k, (prevQtyMap.get(k) || 0) + (Number(ri.qty) || 0));
    }
    const initMap = {};
    (po.items || []).forEach((it, idx) => {
      const k = `${it.productId || ''}::${it.name || ''}`;
      const already = prevQtyMap.get(k) || 0;
      const rem = Math.max(0, Math.round(((Number(it.qty) || 1) - already) * 1000) / 1000);
      initMap[idx] = { maxQty: rem, returnQty: 0 };
    });
    setReturnTargetOrder(po);
    setReturnQtyMap(initMap);
    setReturnType('partial');
    setReturnRefundMode(po.paymentMethod === 'KHATA' ? 'KHATA_ADJUST' : (po.paymentMethod === 'UPI' ? 'UPI' : 'CASH'));
    setReturnReason('');
  };

  const handleConfirmReturn = async ({ startExchange = false } = {}) => {
    if (!returnTargetOrder || isProcessingReturn) return;
    const po = returnTargetOrder;
    const prevRet = Number(po.posReturn?.returnedAmount || 0);
    const maxRemaining = Math.max(0, Math.round(((Number(po.totalAmount) || 0) - prevRet) * 100) / 100);
    const orderItems = Array.isArray(po.items) ? po.items : [];

    let selectedLines = [];
    let estRefund = 0;

    if (returnType === 'void') {
      estRefund = maxRemaining;
      orderItems.forEach((it, idx) => {
        const rem = returnQtyMap[idx]?.maxQty || 0;
        if (rem > 0) {
          selectedLines.push({
            rowIndex: idx,
            productId: it.productId,
            name: it.name,
            qty: rem,
            returnQty: rem,
            unitPrice: Number(it.price ?? it.sellingPrice ?? 0),
          });
        }
      });
    } else {
      orderItems.forEach((it, idx) => {
        const rQty = Math.min(returnQtyMap[idx]?.maxQty || 0, Math.max(0, Number(returnQtyMap[idx]?.returnQty) || 0));
        if (rQty > 0) {
          const uPrice = Number(it.price ?? it.sellingPrice ?? 0);
          estRefund += Math.round(uPrice * rQty * 100) / 100;
          selectedLines.push({
            rowIndex: idx,
            productId: it.productId,
            name: it.name,
            qty: rQty,
            returnQty: rQty,
            unitPrice: uPrice,
          });
        }
      });
      if (selectedLines.length === 0) {
        toast('Select at least 1 item quantity to return (or choose Full Void)', 'error');
        return;
      }
      const grossSub = orderItems.reduce(
        (s, it) => s + (Number(it.price ?? it.sellingPrice ?? 0) * (Number(it.qty) || 1)),
        0
      );
      if (grossSub > 0 && Number(po.totalAmount || 0) < grossSub) {
        estRefund = Math.round(estRefund * (Number(po.totalAmount || 0) / grossSub) * 100) / 100;
      }
      estRefund = Math.min(maxRemaining, Math.round(estRefund * 100) / 100);
    }

    const clientMutationId = generateClientId('ret');
    const returnPayload = {
      clientMutationId,
      returnType,
      refundMode: returnRefundMode,
      reason: returnReason.trim(),
      items: selectedLines.map(l => ({
        rowIndex: l.rowIndex,
        productId: l.productId,
        returnQty: l.returnQty,
      })),
    };

    setIsProcessingReturn(true);
    try {
      let updatedOrder = null;
      let invUpdates = [];
      let returnedNow = estRefund;
      const orderIdToCall = String(po._id || po.clientBillId || '');
      const isStillLocalOnly = String(orderIdToCall).startsWith('pos_');

      if (isOnline && !isStillLocalOnly) {
        const res = await shopFetch(shopData, `/shops/${shopData._id}/pos-bills/${encodeURIComponent(orderIdToCall)}/return`, {
          method: 'POST',
          body: JSON.stringify(returnPayload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast(data.error || 'Could not process return', 'error');
          setIsProcessingReturn(false);
          return;
        }
        updatedOrder = data.order;
        invUpdates = data.inventoryUpdates || [];
        returnedNow = Number(data.returnedNow ?? estRefund);
      } else if (isPosDbSupported() && shopData?._id) {
        const localRes = await applyPosReturnLocal(shopData._id, {
          clientMutationId,
          order: po,
          returnPayload,
          returnedNow: estRefund,
          returnedItems: selectedLines.map(l => ({
            productId: l.productId,
            name: l.name,
            qty: l.returnQty,
            unitPrice: l.unitPrice,
            refundAmount: Math.round(l.unitPrice * l.returnQty * 100) / 100,
          })),
          inventoryMode: shopData.inventoryMode || 'manual',
        });
        updatedOrder = localRes?.order;
        invUpdates = localRes?.inventoryUpdates || [];
        if (isOnline) flushPosOutbox(shopData);
      }

      if (updatedOrder) {
        setLocalBillsCache(prev => prev.map(b =>
          (String(b?._id) === String(po._id) || (po.clientBillId && b?.clientBillId === po.clientBillId))
            ? updatedOrder
            : b
        ));
        if (onBillReturned) onBillReturned(updatedOrder, invUpdates);
      }

      playPosBeep(true);
      if (startExchange && returnedNow > 0) {
        if (billItems.length > 0) await handleHoldCurrentBill();
        setDiscountAmount(String(returnedNow));
        const cPhone = String(po.customerPhone || po.userId?.phone || '').replace(/\D/g, '').slice(-10);
        const cName = po.customerName || po.userId?.name || '';
        if (cPhone) setCustomerPhone(cPhone);
        if (cName && cName !== 'Walk-in Customer') setCustomerName(cName);
        toast(`🔁 ₹${returnedNow} Return Credit applied to Live Bill — scan replacement items!`);
      } else {
        toast(`↩️ ${returnType === 'void' ? 'Bill Voided' : 'Return Processed'} (₹${returnedNow} ${returnRefundMode}) & Stock Restored!`);
      }

      setReturnTargetOrder(null);
    } catch {
      toast('Error while processing return', 'error');
    }
    setIsProcessingReturn(false);
  };

  // --- KEYBOARD SHORTCUTS & HARDWARE BARCODE GUN LISTENER ---
  useEffect(() => {
    if (!posEnabled) return;

    const onKeyDown = (e) => {
      // F2: Focus Search / Barcode input
      if (e.key === 'F2') {
        e.preventDefault();
        setIsProductSectionMinimized(false);
        setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 20);
        return;
      }

      // F4: Cycle Payment Method
      if (e.key === 'F4') {
        e.preventDefault();
        setPaymentMethod(prev => {
          if (prev === 'CASH') return 'UPI';
          if (prev === 'UPI') return 'KHATA';
          return 'CASH';
        });
        playPosBeep(true);
        return;
      }

      // F6: Hold / Park Current Bill
      if (e.key === 'F6') {
        e.preventDefault();
        handleHoldCurrentBill();
        return;
      }

      // Ctrl + Enter or F8: Complete Bill
      if ((e.ctrlKey && e.key === 'Enter') || e.key === 'F8') {
        e.preventDefault();
        if (e.shiftKey) {
          handleCompleteBill({ sendWhatsApp: true });
        } else {
          handleCompleteBill({ sendWhatsApp: false });
        }
        return;
      }

      // Escape: Close modals or clear search
      if (e.key === 'Escape') {
        if (returnTargetOrder) {
          setReturnTargetOrder(null);
          return;
        }
        if (learnModal) {
          setLearnModal(null);
          return;
        }
        if (isCameraOpen) {
          setIsCameraOpen(false);
          return;
        }
        if (quickSettleTarget) {
          setQuickSettleTarget(null);
          return;
        }
        if (printingOrder) {
          setPrintingOrder(null);
          return;
        }
        if (showFullscreenUpi) {
          setShowFullscreenUpi(false);
          return;
        }
        if (showShortcutsModal) {
          setShowShortcutsModal(false);
          return;
        }
        if (searchQuery) {
          setSearchQuery('');
          return;
        }
      }

      // Hardware Barcode Gun stream buffer
      if (!scannerListening) return;
      const tag = (e.target?.tagName || '').toUpperCase();
      const isTypingInInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (isTypingInInput) return;

      const now = Date.now();
      const gap = now - scanBufferRef.current.lastTime;

      if (e.key === 'Enter') {
        if (scanBufferRef.current.chars.length >= 4 && gap < 160) {
          e.preventDefault();
          const code = scanBufferRef.current.chars;
          scanBufferRef.current.chars = '';
          handleBarcodeLookup(code);
        } else {
          scanBufferRef.current.chars = '';
        }
        return;
      }

      if (e.key && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (gap > 130) {
          scanBufferRef.current.chars = e.key;
        } else {
          scanBufferRef.current.chars += e.key;
        }
        scanBufferRef.current.lastTime = now;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posEnabled, scannerListening, validInventory, masterCatalog, isCameraOpen, learnModal, returnTargetOrder, quickSettleTarget, printingOrder, showFullscreenUpi, showShortcutsModal, searchQuery, billItems, discountAmount, paymentMethod, customerPhone, customerName, redeemCoins, khataSplitEnabled, khataPaidNow, khataPaidVia, totals.finalTotal]);

  const refreshCustomerLookup = async (cleanPhone) => {
    if (!/^[6-9]\d{9}$/.test(cleanPhone) || !posEnabled || !shopData?._id) return;
    setIsLookingUpCustomer(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/pos-customer/${cleanPhone}`);
      if (res.ok) {
        const data = await res.json();
        setCustomerLookup(data);
        const autoName = data.user?.name || data.khata?.customerName || '';
        if (autoName && !customerName.trim()) {
          setCustomerName(autoName);
        }
      }
    } catch {
      /* ignore */
    }
    setIsLookingUpCustomer(false);
  };

  // --- AUTOMATIC CRM LOOKUP ON 10-DIGIT PHONE (0ms IndexedDB first, live refresh when online) ---
  useEffect(() => {
    const clean = customerPhone.replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(clean) || !posEnabled) {
      setCustomerLookup(null);
      setRedeemCoins(false);
      return;
    }

    let cancelled = false;
    // Instant local IndexedDB lookup (works 100% offline in <2ms)
    if (shopData?._id && isPosDbSupported()) {
      getLocalCustomerLookup(shopData._id, clean).then((localData) => {
        if (!cancelled && localData) {
          setCustomerLookup(localData);
          const autoName = localData.user?.name || localData.khata?.customerName || '';
          if (autoName && !customerName.trim()) {
            setCustomerName(autoName);
          }
        }
      }).catch(() => { });
    }

    if (!isOnline) {
      setRedeemCoins(false);
      setIsLookingUpCustomer(false);
      return () => { cancelled = true; };
    }

    const timer = setTimeout(async () => {
      setIsLookingUpCustomer(true);
      const controller = new AbortController();
      const abortTimer = setTimeout(() => controller.abort(), 4500);
      try {
        const res = await shopFetch(shopData, `/shops/${shopData._id}/pos-customer/${clean}`, {
          signal: controller.signal,
        });
        if (res.ok && !cancelled) {
          const data = await res.json();
          setCustomerLookup(data);
          const autoName = data.user?.name || data.khata?.customerName || '';
          if (autoName && !customerName.trim()) {
            setCustomerName(autoName);
          }
        }
      } catch {
        /* offline or slow — local cache already displayed */
      } finally {
        clearTimeout(abortTimer);
      }
      if (!cancelled) setIsLookingUpCustomer(false);
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerPhone, posEnabled, shopData?._id, isOnline]);

  // --- TODAY'S STATS (merges server orders + local pending/cached IndexedDB bills) ---
  const posOrders = useMemo(() => {
    const byKey = new Map();
    for (const lb of localBillsCache) {
      if (!lb) continue;
      const k = String(lb.clientBillId || lb._id || '');
      if (k) byKey.set(k, lb);
    }
    for (const o of orders || []) {
      if (!o || o.orderSource !== 'POS') continue;
      const k = String(o.clientBillId || o._id || '');
      if (!k) continue;
      const existing = byKey.get(k);
      // Prefer synced server doc when available, keep pending local doc if server doesn't have it yet
      if (!existing || existing._offlineSyncStatus !== 'pending' || !String(o._id).startsWith('pos_')) {
        byKey.set(k, o);
      }
    }
    return Array.from(byKey.values());
  }, [orders, localBillsCache]);

  const todayStats = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    let collectedTotal = 0;
    let totalBilledToday = 0;
    let count = 0;
    let cashTotal = 0;
    let upiTotal = 0;
    let cashSalesGross = 0;
    let cashRefundsToday = 0;
    let khataGivenToday = 0;
    let khataBillsCount = 0;
    let convertedCount = 0;
    let totalProfitToday = 0;
    let costedSalesToday = 0;
    let costedBillsCount = 0;

    for (const o of posOrders) {
      const dt = new Date(o.createdAt);
      const isVoided = /cancel|reject|void/i.test(o.status || '') || o.posReturn?.status === 'void';
      if (dt >= startOfToday && !isVoided) {
        const amt = Number(o.totalAmount) || 0;
        const retAmt = Math.max(0, Number(o.posReturn?.returnedAmount || 0));
        const retMode = o.posReturn?.refundMode || 'CASH';
        const netBilled = Math.max(0, amt - retAmt);
        totalBilledToday += netBilled;
        count += 1;
        if (retMode === 'CASH' && retAmt > 0) cashRefundsToday += retAmt;

        if (o.paymentMethod === 'UPI') {
          const netUpi = retMode === 'UPI' ? Math.max(0, amt - retAmt) : amt;
          upiTotal += netUpi;
          collectedTotal += (retMode === 'CASH' ? Math.max(0, amt - retAmt) : netUpi);
          if (retMode === 'CASH' && retAmt > 0) cashTotal -= retAmt;
        } else if (o.paymentMethod === 'CASH') {
          cashSalesGross += amt;
          const netCash = retMode === 'CASH' ? Math.max(0, amt - retAmt) : amt;
          cashTotal += netCash;
          collectedTotal += (retMode === 'UPI' ? Math.max(0, amt - retAmt) : netCash);
          if (retMode === 'UPI' && retAmt > 0) upiTotal -= retAmt;
        } else if (o.paymentMethod === 'KHATA') {
          const splitPaid = Math.max(0, Number(o.paidAmount) || 0);
          const rawKhata = o.khataAmount != null
            ? Math.max(0, Number(o.khataAmount) || 0)
            : Math.max(0, amt - splitPaid);
          const netKhata = retMode === 'KHATA_ADJUST' ? Math.max(0, rawKhata - retAmt) : rawKhata;
          khataGivenToday += netKhata;
          khataBillsCount += 1;
          if (splitPaid > 0) {
            if (o.paidVia !== 'UPI') cashSalesGross += splitPaid;
            const cashRefundFromSplit = retMode === 'CASH' ? retAmt : 0;
            const upiRefundFromSplit = retMode === 'UPI' ? retAmt : 0;
            const netSplit = Math.max(0, splitPaid - cashRefundFromSplit - upiRefundFromSplit);
            collectedTotal += netSplit;
            if (o.paidVia === 'UPI') upiTotal += netSplit;
            else cashTotal += netSplit;
          }
        }
        if (o.convertedToOnlineUser) convertedCount += 1;

        // Net Profit on items with purchasePrice / costPrice tracked
        let orderCost = Number(o.totalCost || 0);
        let orderCostedRev = Number(o.costedRevenue || 0);
        if (orderCost <= 0 && Array.isArray(o.items)) {
          let sub = 0;
          let rawC = 0;
          let rawCR = 0;
          for (const it of o.items) {
            const q = Number(it?.qty) || 1;
            const pr = Number(it?.price ?? it?.sellingPrice ?? 0);
            const cp = Number(it?.costPrice || 0);
            sub += pr * q;
            if (cp > 0) {
              rawC += cp * q;
              rawCR += pr * q;
            }
          }
          if (rawC > 0) {
            const discR = sub > 0 ? Math.max(0, Math.min(1, amt / sub)) : 1;
            const retR = amt > 0 ? Math.max(0, 1 - (retAmt / amt)) : 0;
            orderCost = rawC * retR;
            orderCostedRev = rawCR * discR * retR;
          }
        }
        if (orderCost > 0) {
          totalProfitToday += (orderCostedRev - orderCost);
          costedSalesToday += orderCostedRev;
          costedBillsCount += 1;
        }
      } else if (dt >= startOfToday && isVoided) {
        // If billed & voided today with cash refund recorded, voided gross wasn't added above, net cash impact is 0
      }
    }

    return {
      collectedTotal: Math.round(collectedTotal),
      totalBilledToday: Math.round(totalBilledToday),
      count,
      cashTotal: Math.round(Math.max(0, cashTotal)),
      upiTotal: Math.round(Math.max(0, upiTotal)),
      cashSalesGross: Math.round(cashSalesGross * 100) / 100,
      cashRefundsToday: Math.round(cashRefundsToday * 100) / 100,
      khataGivenToday: Math.round(khataGivenToday),
      khataBillsCount,
      convertedCount,
      totalProfitToday: Math.round(totalProfitToday),
      costedSalesToday: Math.round(costedSalesToday),
      costedBillsCount,
    };
  }, [posOrders]);

  const drawerStats = useMemo(() => {
    const openingCash = Number(todayRegister?.openingCash || 0);
    const expenses = Array.isArray(todayRegister?.expenses) ? todayRegister.expenses : [];
    const cashExpenses = expenses
      .filter(e => e?.paymentMode !== 'UPI')
      .reduce((s, e) => s + (Number(e?.amount) || 0), 0);
    const upiExpenses = expenses
      .filter(e => e?.paymentMode === 'UPI')
      .reduce((s, e) => s + (Number(e?.amount) || 0), 0);
    const cashKhataCollected = Number(todayKhataCollections?.cash || 0);
    const upiKhataCollected = Number(todayKhataCollections?.upi || 0);
    const expectedCash = Math.round((openingCash + todayStats.cashSalesGross + cashKhataCollected - todayStats.cashRefundsToday - cashExpenses) * 100) / 100;
    return {
      openingCash: Math.round(openingCash * 100) / 100,
      cashSalesGross: todayStats.cashSalesGross,
      cashKhataCollected: Math.round(cashKhataCollected * 100) / 100,
      upiKhataCollected: Math.round(upiKhataCollected * 100) / 100,
      cashRefundsToday: todayStats.cashRefundsToday,
      cashExpenses: Math.round(cashExpenses * 100) / 100,
      upiExpenses: Math.round(upiExpenses * 100) / 100,
      expectedCash,
      expenses,
    };
  }, [todayRegister, todayKhataCollections, todayStats]);

  // --- CASH REGISTER & STAFF PIN HANDLERS ---
  const openRegisterModalAndRefresh = async () => {
    setShowRegisterModal(true);
    setOpeningCashInput(String(todayRegister?.openingCash ?? ''));
    setClosingCashInput(todayRegister?.actualClosingCash != null ? String(todayRegister.actualClosingCash) : '');
    setClosingNotes(todayRegister?.notes || '');
    if (!isOnline || !shopData?._id) return;
    try {
      const [todayRes, histRes] = await Promise.all([
        shopFetch(shopData, `/shops/${shopData._id}/cash-register/today`),
        shopFetch(shopData, `/shops/${shopData._id}/cash-register/history`),
      ]);
      if (todayRes.ok) {
        const d = await todayRes.json().catch(() => null);
        if (d) {
          onUpdatePosMetaState?.({ todayRegister: d.session || null, todayKhataCollections: d.todayKhataCollections || { cash: 0, upi: 0 } });
          if (d.session) {
            setOpeningCashInput(String(d.session.openingCash ?? ''));
            if (d.session.actualClosingCash != null) setClosingCashInput(String(d.session.actualClosingCash));
            setClosingNotes(d.session.notes || '');
          }
          if (isPosDbSupported()) saveLocalRegisterState(shopData._id, d.session || null, d.todayKhataCollections || null);
        }
      }
      if (histRes.ok) {
        const h = await histRes.json().catch(() => null);
        if (Array.isArray(h?.sessions)) setRegisterHistory(h.sessions);
      }
    } catch { /* offline fallback already shown */ }
  };

  const applyRegisterUpdate = async ({ endpointPath, method = 'POST', payload = {}, localRegisterBuilder }) => {
    if (!shopData?._id) return;
    setIsSavingRegister(true);
    try {
      if (isOnline) {
        const res = await shopFetch(shopData, `/shops/${shopData._id}${endpointPath}`, {
          method,
          body: method === 'DELETE' ? undefined : JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast(data.error || 'Could not update cash register', 'error');
          setIsSavingRegister(false);
          return false;
        }
        onUpdatePosMetaState?.({
          todayRegister: data.session || null,
          ...(data.todayKhataCollections ? { todayKhataCollections: data.todayKhataCollections } : {}),
        });
        if (isPosDbSupported()) {
          await saveLocalRegisterState(shopData._id, data.session || null, data.todayKhataCollections || null);
        }
        setIsSavingRegister(false);
        return true;
      }

      const nextReg = localRegisterBuilder(todayRegister);
      onUpdatePosMetaState?.({ todayRegister: nextReg });
      if (isPosDbSupported()) {
        await queueCashRegisterActionLocal(shopData._id, {
          endpointPath,
          method,
          payload,
          updatedRegister: nextReg,
        });
      }
      setIsSavingRegister(false);
      return true;
    } catch {
      toast('Error updating cash register', 'error');
      setIsSavingRegister(false);
      return false;
    }
  };

  const handleSaveOpeningCash = async (e) => {
    e?.preventDefault();
    const openingCash = Math.max(0, Math.round((Number(openingCashInput) || 0) * 100) / 100);
    const dateKey = getIstDateKeyClient();
    const ok = await applyRegisterUpdate({
      endpointPath: '/cash-register/open',
      payload: { dateKey, openingCash, cashierName: effectivePerms.cashierName },
      localRegisterBuilder: (prev) => ({
        ...(prev || { dateKey, expenses: [] }),
        dateKey,
        status: 'OPEN',
        openingCash,
        openedByCashier: effectivePerms.cashierName,
        openedAt: prev?.openedAt || new Date().toISOString(),
      }),
    });
    if (ok) toast(`✅ Opening Cash set to ₹${openingCash}`);
  };

  const handleAddPettyExpense = async (e) => {
    e.preventDefault();
    const title = String(expenseForm.title || '').trim();
    const amount = Math.round((Number(expenseForm.amount) || 0) * 100) / 100;
    if (!title) return toast('Enter expense item/reason', 'error');
    if (amount <= 0) return toast('Enter valid expense amount (> ₹0)', 'error');
    const dateKey = getIstDateKeyClient();
    const mutId = generateClientId('exp');
    const ok = await applyRegisterUpdate({
      endpointPath: '/cash-register/expense',
      payload: {
        dateKey,
        title,
        category: expenseForm.category || 'Misc',
        amount,
        paymentMode: expenseForm.paymentMode || 'CASH',
        cashierName: effectivePerms.cashierName,
        clientMutationId: mutId,
      },
      localRegisterBuilder: (prev) => {
        const base = prev || { dateKey, status: 'OPEN', openingCash: 0, expenses: [] };
        return {
          ...base,
          expenses: [
            {
              _id: mutId,
              title,
              category: expenseForm.category || 'Misc',
              amount,
              paymentMode: expenseForm.paymentMode || 'CASH',
              createdByCashier: effectivePerms.cashierName,
              createdAt: new Date().toISOString(),
            },
            ...(base.expenses || []),
          ],
        };
      },
    });
    if (ok) {
      setExpenseForm(prev => ({ ...prev, title: '', amount: '' }));
      toast(`💸 Expense recorded: ${title} (-₹${amount})`);
    }
  };

  const handleDeleteExpense = async (expenseId) => {
    if (!expenseId) return;
    const dateKey = getIstDateKeyClient();
    await applyRegisterUpdate({
      endpointPath: `/cash-register/expense/${encodeURIComponent(expenseId)}?dateKey=${dateKey}`,
      method: 'DELETE',
      localRegisterBuilder: (prev) => prev
        ? { ...prev, expenses: (prev.expenses || []).filter(ex => String(ex._id) !== String(expenseId)) }
        : prev,
    });
  };

  const handleCloseDayRegister = async () => {
    if (!effectivePerms.canCloseRegister) {
      requestOwnerOverride('Authorize Day-Close Cash Register', handleCloseDayRegister);
      return;
    }
    const actualClosingCash = Math.max(0, Math.round((Number(closingCashInput) || 0) * 100) / 100);
    const dateKey = getIstDateKeyClient();
    const summarySnap = {
      cashSales: todayStats.cashSalesGross,
      upiSales: todayStats.upiTotal,
      khataGiven: todayStats.khataGivenToday,
      khataCashCollected: drawerStats.cashKhataCollected,
      khataUpiCollected: drawerStats.upiKhataCollected,
      cashRefunds: drawerStats.cashRefundsToday,
      cashExpenses: drawerStats.cashExpenses,
      upiExpenses: drawerStats.upiExpenses,
      netProfit: todayStats.totalProfitToday,
      billCount: todayStats.count,
    };
    const ok = await applyRegisterUpdate({
      endpointPath: '/cash-register/close',
      payload: {
        dateKey,
        openingCash: drawerStats.openingCash,
        actualClosingCash,
        expectedCash: drawerStats.expectedCash,
        notes: closingNotes.trim(),
        cashierName: effectivePerms.cashierName,
        closingSummary: summarySnap,
      },
      localRegisterBuilder: (prev) => ({
        ...(prev || { dateKey, openingCash: drawerStats.openingCash, expenses: [] }),
        status: 'CLOSED',
        actualClosingCash,
        expectedCash: drawerStats.expectedCash,
        cashVariance: Math.round((actualClosingCash - drawerStats.expectedCash) * 100) / 100,
        notes: closingNotes.trim(),
        closedByCashier: effectivePerms.cashierName,
        closedAt: new Date().toISOString(),
        closingSummary: summarySnap,
      }),
    });
    if (ok) {
      playPosBeep(true);
      toast('🔒 Day Register Closed & Z-Report Saved!');
      openRegisterModalAndRefresh();
    }
  };

  const handleReopenRegister = async () => {
    const runReopen = async () => {
      const dateKey = getIstDateKeyClient();
      const ok = await applyRegisterUpdate({
        endpointPath: '/cash-register/reopen',
        payload: { dateKey },
        localRegisterBuilder: (prev) => (prev ? { ...prev, status: 'OPEN' } : prev),
      });
      if (ok) toast('🔓 Day Register Reopened');
    };
    if (!isOwnerMode) {
      requestOwnerOverride('Authorize Reopening Closed Register', runReopen);
    } else {
      await runReopen();
    }
  };

  const handlePrintZReport = () => {
    const w = window.open('', '_blank', 'width=440,height=720');
    if (!w) return toast('Allow popups to print Z-Report', 'error');
    const dateKey = todayRegister?.dateKey || getIstDateKeyClient();
    const counted = todayRegister?.actualClosingCash != null ? Number(todayRegister.actualClosingCash) : Number(closingCashInput || 0);
    const variance = Math.round((counted - drawerStats.expectedCash) * 100) / 100;
    const expRows = (drawerStats.expenses || []).map(e =>
      `<tr><td>${e.title} (${e.category} • ${e.paymentMode})</td><td style="text-align:right">₹${e.amount}</td></tr>`
    ).join('');
    w.document.write(`<!doctype html><html><head><title>Z-Report ${dateKey}</title><style>
      body{font-family:monospace;padding:18px;max-width:340px;margin:0 auto;color:#0f172a}
      h2,h3{text-align:center;margin:4px 0}
      hr{border:none;border-top:1px dashed #334155;margin:10px 0}
      table{width:100%;font-size:12px;border-collapse:collapse}
      td{padding:3px 0}
      .bold{font-weight:900}
      @media print{.noprint{display:none}}
    </style></head><body>
      <h3>${shopData?.name || 'STORE'}</h3>
      <div style="text-align:center;font-size:12px">DAY CLOSE Z-REPORT (${dateKey})</div>
      <div style="text-align:center;font-size:11px">Status: ${todayRegister?.status || 'OPEN'} • By: ${effectivePerms.cashierName}</div>
      <hr/>
      <table>
        <tr><td>Bills Generated</td><td style="text-align:right" class="bold">${todayStats.count}</td></tr>
        <tr><td>Total Billed Revenue</td><td style="text-align:right" class="bold">₹${todayStats.totalBilledToday}</td></tr>
        ${effectivePerms.canViewProfit ? `<tr><td>Est. Net Profit</td><td style="text-align:right" class="bold">₹${todayStats.totalProfitToday}</td></tr>` : ''}
        <tr><td>UPI Sales</td><td style="text-align:right">₹${todayStats.upiTotal}</td></tr>
        <tr><td>Khata Credit Given</td><td style="text-align:right">₹${todayStats.khataGivenToday}</td></tr>
      </table>
      <hr/>
      <div class="bold" style="font-size:12px;margin-bottom:4px">CASH DRAWER RECONCILIATION</div>
      <table>
        <tr><td>(+) Opening Cash</td><td style="text-align:right">₹${drawerStats.openingCash}</td></tr>
        <tr><td>(+) Cash Sales</td><td style="text-align:right">₹${drawerStats.cashSalesGross}</td></tr>
        <tr><td>(+) Cash Khata Collected</td><td style="text-align:right">₹${drawerStats.cashKhataCollected}</td></tr>
        <tr><td>(-) Cash Refunds</td><td style="text-align:right">-₹${drawerStats.cashRefundsToday}</td></tr>
        <tr><td>(-) Cash Expenses</td><td style="text-align:right">-₹${drawerStats.cashExpenses}</td></tr>
        <tr><td class="bold">Expected Drawer Cash</td><td style="text-align:right" class="bold">₹${drawerStats.expectedCash}</td></tr>
        <tr><td>Counted Closing Cash</td><td style="text-align:right">₹${counted}</td></tr>
        <tr><td class="bold">Cash Variance</td><td style="text-align:right" class="bold">${variance >= 0 ? '+' : ''}₹${variance}</td></tr>
      </table>
      ${expRows ? `<hr/><div class="bold" style="font-size:12px;margin-bottom:4px">PETTY EXPENSES</div><table>${expRows}</table>` : ''}
      <hr/>
      <div style="text-align:center;font-size:11px">Printed ${new Date().toLocaleString('en-IN')}</div>
      <div class="noprint" style="text-align:center;margin-top:14px"><button onclick="window.print()" style="padding:8px 16px;font-weight:bold;cursor:pointer">🖨️ Print Z-Report</button></div>
    </body></html>`);
    w.document.close();
  };

  const handleConfirmSwitchCashier = (e) => {
    e.preventDefault();
    if (!shopData?._id) return;
    if (switchTarget === 'OWNER') {
      if (!ownerPinSet || hashPosPinLocal(shopData._id, switchPinInput) === ownerPosPinHash) {
        setActiveCashier(null);
        setSessionOverrideUntilBill(false);
        setSwitchTarget(null);
        setSwitchPinInput('');
        setShowStaffModal(false);
        toast('👑 Switched to Owner Mode (Full Access)');
      } else {
        toast('Incorrect Owner PIN', 'error');
      }
      return;
    }
    if (switchTarget?._id) {
      if (!switchTarget.pinHash || hashPosPinLocal(shopData._id, switchPinInput) === switchTarget.pinHash) {
        setActiveCashier(switchTarget);
        setSessionOverrideUntilBill(false);
        setSwitchTarget(null);
        setSwitchPinInput('');
        setShowStaffModal(false);
        toast(`👤 Signed in as ${switchTarget.name} (${switchTarget.role})`);
      } else {
        toast(`Incorrect PIN for ${switchTarget.name}`, 'error');
      }
    }
  };

  const handleSaveOwnerPin = async (e) => {
    e.preventDefault();
    if (!isOnline) return toast('Internet required to update Owner PIN', 'error');
    if (ownerPinForm.newPin && !/^\d{4,6}$/.test(ownerPinForm.newPin.trim())) {
      return toast('Owner PIN must be 4 to 6 digits', 'error');
    }
    setIsSavingStaff(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/pos-staff/owner-pin`, {
        method: 'POST',
        body: JSON.stringify({ currentPin: ownerPinForm.currentPin.trim(), pin: ownerPinForm.newPin.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Could not update Owner PIN', 'error');
      } else {
        onUpdatePosMetaState?.({
          ownerPinSet: Boolean(data.ownerPinSet),
          ownerPosPinHash: data.ownerPosPinHash || '',
        });
        setOwnerPinForm({ currentPin: '', newPin: '' });
        toast(data.ownerPinSet ? '🔐 Owner Master PIN updated!' : '🔓 Owner PIN cleared');
      }
    } catch {
      toast('Network error updating Owner PIN', 'error');
    }
    setIsSavingStaff(false);
  };

  const handleCreatePosStaff = async (e) => {
    e.preventDefault();
    if (!isOnline) return toast('Internet required to add Cashier/Manager', 'error');
    setIsSavingStaff(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/pos-staff`, {
        method: 'POST',
        body: JSON.stringify({
          name: newStaffForm.name.trim(),
          role: newStaffForm.role,
          pin: newStaffForm.pin.trim(),
          ownerPin: newStaffForm.ownerPin.trim(),
          maxDiscountAmount: Number(newStaffForm.maxDiscountAmount) || 0,
          canEditPrice: Boolean(newStaffForm.canEditPrice),
          canVoidOrReturn: Boolean(newStaffForm.canVoidOrReturn),
          canViewProfit: Boolean(newStaffForm.canViewProfit),
          canCloseRegister: Boolean(newStaffForm.canCloseRegister),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Could not create staff', 'error');
      } else {
        onUpdatePosMetaState?.({ posStaff: data.posStaff || [] });
        setNewStaffForm({
          name: '',
          role: 'CASHIER',
          pin: '',
          ownerPin: '',
          maxDiscountAmount: '100',
          canEditPrice: false,
          canVoidOrReturn: false,
          canViewProfit: false,
          canCloseRegister: false,
        });
        toast('✅ Cashier / Staff PIN added!');
      }
    } catch {
      toast('Network error creating staff', 'error');
    }
    setIsSavingStaff(false);
  };

  const handleDeletePosStaff = async (staffId) => {
    if (!isOnline) return toast('Internet required to delete staff', 'error');
    const pinQ = ownerPinSet ? window.prompt('Enter Owner Master PIN to remove staff:') : '';
    if (ownerPinSet && !pinQ) return;
    setIsSavingStaff(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/pos-staff/${encodeURIComponent(staffId)}?ownerPin=${encodeURIComponent(pinQ || '')}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Could not delete staff', 'error');
      } else {
        onUpdatePosMetaState?.({ posStaff: data.posStaff || [] });
        toast('🗑️ Staff removed');
      }
    } catch {
      toast('Network error removing staff', 'error');
    }
    setIsSavingStaff(false);
  };

  // --- FILTERED RECENT BILLS ---
  const filteredRecentBills = useMemo(() => {
    let list = [...posOrders].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    if (recentBillsFilter !== 'ALL') {
      if (recentBillsFilter === 'CONVERTED') {
        list = list.filter(o => o.convertedToOnlineUser);
      } else {
        list = list.filter(o => o.paymentMethod === recentBillsFilter);
      }
    }

    const q = recentBillsSearch.trim().toLowerCase();
    if (q) {
      list = list.filter(o => {
        const sid = String(o._id || '').slice(-5).toLowerCase();
        const fullId = String(o._id || '').toLowerCase();
        const cname = String(o.customerName || o.userId?.name || '').toLowerCase();
        const cphone = String(o.customerPhone || o.userId?.phone || '').toLowerCase();
        const hasItem = Array.isArray(o.items) && o.items.some(it => String(it?.name || '').toLowerCase().includes(q));
        return sid.includes(q) || fullId.includes(q) || cname.includes(q) || cphone.includes(q) || hasItem;
      });
    }

    return list;
  }, [posOrders, recentBillsFilter, recentBillsSearch]);

  // --- SUBMIT COUNTER BILL ---
  const handleCompleteBill = async ({ sendWhatsApp = false } = {}) => {
    if (billItems.length === 0) {
      toast('Add at least 1 item to the counter bill first!', 'error');
      playPosBeep(false);
      return;
    }

    if (Number(discountAmount) > effectivePerms.maxDiscountAmount) {
      requestOwnerOverride(
        `Authorize ₹${discountAmount} Discount (Cashier Limit: ₹${effectivePerms.maxDiscountAmount})`,
        () => setSessionOverrideUntilBill(true)
      );
      playPosBeep(false);
      return;
    }

    const cleanPhone = customerPhone.replace(/\D/g, '').slice(-10);
    const isValidPhone = /^[6-9]\d{9}$/.test(cleanPhone);

    if (sendWhatsApp && !isValidPhone) {
      toast('Enter a valid 10-digit customer WhatsApp number to send the bill + store link!', 'error');
      playPosBeep(false);
      return;
    }

    if (paymentMethod === 'KHATA') {
      if (!isValidPhone) {
        toast('Enter customer 10-digit mobile number to record Khata Due!', 'error');
        playPosBeep(false);
        return;
      }
      const effectiveName = customerName.trim() || customerLookup?.user?.name || customerLookup?.khata?.customerName || '';
      if (!effectiveName) {
        toast('Enter customer Name to open/record Khata ledger!', 'error');
        playPosBeep(false);
        return;
      }
      if (khataSplitEnabled && khataPreview.paidNowNum >= totals.finalTotal && totals.finalTotal > 0) {
        toast('Paid Now equals full bill — choose Cash or UPI instead of Khata!', 'error');
        playPosBeep(false);
        return;
      }
    }

    // Defeat popup blockers: synchronously open target tab during user click when online
    let waWindow = null;
    if (sendWhatsApp && isValidPhone && isOnline) {
      try {
        waWindow = window.open('about:blank', '_blank');
      } catch { }
    }

    setIsSubmitting(true);
    const clientBillId = generateClientId('pos');
    const clientCreatedAt = new Date().toISOString();
    const canRedeemNow = Boolean(isOnline && redeemCoins && coinConfig.enabled && shopData?.coinsRedeemEnabled !== false);
    const payload = {
      clientBillId,
      clientCreatedAt,
      cashierName: effectivePerms.cashierName,
      cashierId: effectivePerms.cashierId,
      items: billItems,
      discountAmount: Number(discountAmount) || 0,
      paymentMethod,
      customerPhone: isValidPhone ? cleanPhone : '',
      customerName: customerName.trim(),
      redeemCoins: canRedeemNow,
      ...(paymentMethod === 'KHATA'
        ? {
          paidNowAmount: khataSplitEnabled ? khataPreview.paidNowNum : 0,
          paidNowVia: khataPaidVia,
        }
        : {}),
    };

    try {
      // LOCAL-FIRST PATH (IndexedDB + FIFO Background Sync Queue)
      if (isPosDbSupported() && shopData?._id) {
        const effectivePaidNow = paymentMethod === 'KHATA'
          ? (khataSplitEnabled ? khataPreview.paidNowNum : 0)
          : totals.finalTotal;
        const effectiveAddedKhata = paymentMethod === 'KHATA'
          ? Math.max(0, Math.round((totals.finalTotal - effectivePaidNow) * 100) / 100)
          : 0;
        const effectivePaidVia = paymentMethod === 'KHATA'
          ? (effectivePaidNow > 0 ? khataPaidVia : 'NONE')
          : (paymentMethod === 'UPI' ? 'UPI' : 'CASH');
        const effectiveName = customerName.trim() || customerLookup?.user?.name || customerLookup?.khata?.customerName || 'Walk-in Customer';
        const prevKhata = Number(customerLookup?.khata?.currentBalance || 0);
        const isFirstKhata = effectiveAddedKhata > 0 && !customerLookup?.khata?.hasAccount;

        const orderPreview = {
          _id: clientBillId,
          clientBillId,
          cashierName: effectivePerms.cashierName,
          cashierId: effectivePerms.cashierId,
          orderSource: 'POS',
          shopId: shopData,
          customerName: effectiveName,
          customerPhone: isValidPhone ? cleanPhone : '',
          items: billItems,
          mrpTotal: totals.mrpTotal,
          discountAmount: totals.manualDisc + (canRedeemNow ? totals.coinDiscount : 0),
          savingsAmount: totals.totalSavings,
          totalAmount: totals.finalTotal,
          gstSummary: totals.gstSummary,
          paymentMethod,
          paymentStatus: effectiveAddedKhata === 0 ? 'Paid' : (effectivePaidNow > 0 ? 'PartiallyPaid' : 'Unpaid'),
          paidAmount: effectivePaidNow,
          paidVia: effectivePaidVia,
          khataAmount: effectiveAddedKhata,
          khataSettledAmount: 0,
          khataSnapshot: {
            synced: true,
            isFirstKhata,
            previousDue: prevKhata,
            paidNow: effectivePaidNow,
            paidVia: effectivePaidVia,
            addedDue: effectiveAddedKhata,
            newTotalDue: Math.round((prevKhata + effectiveAddedKhata) * 100) / 100,
          },
          createdAt: clientCreatedAt,
        };

        const savedLocal = await saveOfflineBillLocal(shopData._id, {
          clientBillId,
          clientCreatedAt,
          billPayload: payload,
          orderPreview,
          inventoryMode: shopData.inventoryMode || 'manual',
          khataDelta: effectiveAddedKhata,
          customerName: effectiveName,
        });

        playPosBeep(true);
        setLocalBillsCache(prev => [savedLocal.order, ...prev]);

        // Reset live counter immediately (<30ms!)
        setBillItems([]);
        setDiscountAmount('');
        setCashTendered('');
        setCustomerPhone('');
        setCustomerName('');
        setCustomerLookup(null);
        setRedeemCoins(false);
        setKhataSplitEnabled(false);
        setKhataPaidNow('');
        setKhataPaidVia('CASH');
        setSessionOverrideUntilBill(false);

        setLastCompletedBill({
          order: savedLocal.order,
          convertedToOnlineUser: false,
          coinsEarned: 0,
          customer: null,
          khataAccount: savedLocal.khataAccount,
        });

        if (onBillCreated) {
          onBillCreated(null, savedLocal.order, savedLocal.inventoryUpdates);
        }

        // Flush in background (if Send WhatsApp was requested online, wait up to 3.5s for live URL)
        const flushPromise = flushPosOutbox(shopData);
        let syncedData = null;
        if (sendWhatsApp && isOnline) {
          try {
            const raceRes = await Promise.race([
              flushPromise,
              new Promise(resolve => setTimeout(() => resolve({ timedOut: true }), 3500)),
            ]);
            if (raceRes?.lastSyncedBill?.order) {
              syncedData = raceRes.lastSyncedBill;
            }
          } catch { /* background continues */ }
        }

        if (syncedData?.order) {
          const syncedOrder = { ...syncedData.order, clientBillId };
          setLastCompletedBill({
            order: syncedOrder,
            convertedToOnlineUser: syncedData.convertedToOnlineUser,
            coinsEarned: syncedData.coinsEarned,
            customer: syncedData.customer,
            khataAccount: syncedData.khataAccount,
          });
          if (onKhataChanged && (paymentMethod === 'KHATA' || syncedData.khataAccount)) {
            onKhataChanged(syncedData.khataAccount);
          }
          toast(`✅ Bill ${syncedOrder.invoiceNumber || `#${String(syncedOrder._id).slice(-5).toUpperCase()}`} Saved & Synced!`);
          if (sendWhatsApp && cleanPhone) {
            sendBillToCustomerWhatsApp(
              { ...syncedOrder, customerPhone: syncedOrder.customerPhone || cleanPhone },
              shopData,
              { toast, targetWindow: waWindow }
            );
          }
        } else {
          if (waWindow && !waWindow.closed) {
            try { waWindow.close(); } catch { }
          }
          if (!isOnline) {
            toast(`📴 Saved Offline (${savedLocal.order.offlineRef}) — will sync automatically! Print or Download PDF now.`, 'info');
          } else if (sendWhatsApp) {
            toast(`⏳ Saved Locally (${savedLocal.order.offlineRef}) — syncing in background! Use Print or Download PDF for now.`, 'info');
          } else {
            toast(`⚡ Bill Saved (${savedLocal.order.offlineRef}) — syncing in background!`);
          }
        }

        setIsSubmitting(false);
        return;
      }

      // FALLBACK DIRECT PATH (when IndexedDB is blocked e.g. strict Private/Incognito)
      const res = await shopFetch(shopData, `/shops/${shopData._id}/pos-bills`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (waWindow && !waWindow.closed) {
          try { waWindow.close(); } catch { }
        }
        toast(data.error || 'Failed to create counter bill', 'error');
        playPosBeep(false);
        setIsSubmitting(false);
        return;
      }

      playPosBeep(true);
      const createdOrder = data.order;
      setLastCompletedBill({
        order: createdOrder,
        convertedToOnlineUser: data.convertedToOnlineUser,
        coinsEarned: data.coinsEarned,
        customer: data.customer,
        khataAccount: data.khataAccount,
      });

      // Reset live counter
      setBillItems([]);
      setDiscountAmount('');
      setCashTendered('');
      setCustomerPhone('');
      setCustomerName('');
      setCustomerLookup(null);
      setRedeemCoins(false);
      setKhataSplitEnabled(false);
      setKhataPaidNow('');
      setKhataPaidVia('CASH');
      setSessionOverrideUntilBill(false);

      if (onBillCreated) {
        onBillCreated(data.shop, createdOrder, data.inventoryUpdates);
      }
      if (onKhataChanged && (paymentMethod === 'KHATA' || data.khataAccount)) {
        onKhataChanged(data.khataAccount);
      }

      const meta = extractKhataMeta(createdOrder);
      if (meta.scenario === 'FIRST_KHATA') {
        toast(`🆕 First Khata Opened & ₹${meta.addedToKhata} Recorded!`);
      } else if (meta.scenario === 'REPEAT_KHATA' && meta.paidNow > 0) {
        toast(`⚖️ Split Bill Saved: ₹${meta.paidNow} Paid + ₹${meta.addedToKhata} Khata!`);
      } else if (meta.scenario === 'REPEAT_KHATA') {
        toast(`📒 +₹${meta.addedToKhata} Added to Khata (Total Due: ₹${meta.netKhataPayable})`);
      } else if (data.convertedToOnlineUser) {
        toast(`🎉 Walk-in Customer Converted to Online Store (+${data.coinsEarned} Coins)!`);
      } else {
        toast(`✅ Counter Bill ${createdOrder.invoiceNumber || `#${String(createdOrder._id).slice(-5).toUpperCase()}`} Completed!`);
      }

      if (sendWhatsApp && cleanPhone) {
        sendBillToCustomerWhatsApp(
          { ...createdOrder, customerPhone: createdOrder.customerPhone || cleanPhone },
          shopData,
          { toast, targetWindow: waWindow }
        );
      }
    } catch {
      if (waWindow && !waWindow.closed) {
        try { waWindow.close(); } catch { }
      }
      toast('Network error while saving counter bill', 'error');
      playPosBeep(false);
    }
    setIsSubmitting(false);
  };

  // --- INLINE QUICK SETTLE KHATA AT COUNTER (Supports Offline Queue) ---
  const handleQuickSettleSubmit = async (e) => {
    e.preventDefault();
    if (!quickSettleTarget) return;
    const amt = Math.round((Number(quickSettleAmt) || 0) * 100) / 100;
    if (amt <= 0) {
      toast('Enter valid collection amount (> ₹0)', 'error');
      playPosBeep(false);
      return;
    }
    if (amt > quickSettleTarget.currentBalance) {
      toast(`Amount cannot exceed pending Khata balance ₹${quickSettleTarget.currentBalance}`, 'error');
      playPosBeep(false);
      return;
    }
    setIsSettlingKhata(true);
    const clientMutationId = generateClientId('khata_pay');
    const paymentPayload = {
      clientMutationId,
      accountId: quickSettleTarget.accountId,
      phone: quickSettleTarget.customerPhone,
      amount: amt,
      mode: quickSettleMode,
      note: 'Quick settled at Counter POS',
    };

    try {
      if (isPosDbSupported() && shopData?._id) {
        const updatedLocalAcc = await queueKhataPaymentLocal(shopData._id, {
          clientMutationId,
          paymentPayload,
          phone: quickSettleTarget.customerPhone,
          customerName: quickSettleTarget.customerName,
          paidAmount: amt,
        });
        playPosBeep(true);
        const nextKhataCol = {
          cash: Math.round(((Number(todayKhataCollections?.cash) || 0) + (quickSettleMode === 'CASH' ? amt : 0)) * 100) / 100,
          upi: Math.round(((Number(todayKhataCollections?.upi) || 0) + (quickSettleMode === 'UPI' ? amt : 0)) * 100) / 100,
        };
        onUpdatePosMetaState?.({ todayKhataCollections: nextKhataCol });
        saveLocalRegisterState(shopData._id, undefined, nextKhataCol);
        const settledPhone = quickSettleTarget.customerPhone;
        setQuickSettleTarget(null);
        setQuickSettleAmt('');
        if (settledPhone && customerPhone.replace(/\D/g, '').slice(-10) === settledPhone) {
          const localRefresh = await getLocalCustomerLookup(shopData._id, settledPhone);
          if (localRefresh) setCustomerLookup(localRefresh);
        }
        if (isOnline) {
          const res = await flushPosOutbox(shopData);
          if (res?.syncedCount > 0) {
            toast(`✅ ₹${amt} Khata Jama Synced! Remaining Due: ₹${updatedLocalAcc?.currentBalance ?? 0}`);
            if (onKhataChanged) onKhataChanged(updatedLocalAcc);
          } else {
            toast(`⏳ ₹${amt} Khata Jama Saved Locally — syncing in background!`, 'info');
          }
        } else {
          toast(`📴 ₹${amt} Khata Jama Saved Offline! Remaining Due: ₹${updatedLocalAcc?.currentBalance ?? 0}`, 'info');
        }
        setIsSettlingKhata(false);
        return;
      }

      const res = await shopFetch(shopData, `/shops/${shopData._id}/khata/record-payment`, {
        method: 'POST',
        body: JSON.stringify(paymentPayload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Could not record Khata payment', 'error');
        playPosBeep(false);
        setIsSettlingKhata(false);
        return;
      }
      playPosBeep(true);
      const nextKhataCol = {
        cash: Math.round(((Number(todayKhataCollections?.cash) || 0) + (quickSettleMode === 'CASH' ? amt : 0)) * 100) / 100,
        upi: Math.round(((Number(todayKhataCollections?.upi) || 0) + (quickSettleMode === 'UPI' ? amt : 0)) * 100) / 100,
      };
      onUpdatePosMetaState?.({ todayKhataCollections: nextKhataCol });
      toast(`✅ ₹${amt} Khata Jama Recorded! Remaining Due: ₹${data.account?.currentBalance ?? 0}`);
      const settledPhone = quickSettleTarget.customerPhone;
      setQuickSettleTarget(null);
      setQuickSettleAmt('');
      if (onKhataChanged) onKhataChanged(data.account);
      if (settledPhone && customerPhone.replace(/\D/g, '').slice(-10) === settledPhone) {
        refreshCustomerLookup(settledPhone);
      }
    } catch {
      toast('Network error while recording Khata payment', 'error');
      playPosBeep(false);
    }
    setIsSettlingKhata(false);
  };

  // --- ADMIN GATE SCREEN IF NOT ENABLED ---
  if (!posEnabled) {
    return (
      <div style={{ background: '#ffffff', borderRadius: '20px', padding: '40px 24px', textAlign: 'center', boxShadow: '0 8px 30px rgba(15,23,42,0.06)', border: '2px dashed #cbd5e1', marginTop: '15px' }}>
        <div style={{ fontSize: '3.6rem', marginBottom: '14px' }}>⚡🧾</div>
        <h2 style={{ margin: '0 0 10px', color: '#0f172a', fontSize: '1.45rem', fontWeight: 900 }}>
          Supercharged Counter POS & Walk-in Billing
        </h2>
        <p style={{ color: '#475569', maxWidth: '540px', margin: '0 auto 20px', lineHeight: 1.6, fontSize: '0.94rem' }}>
          Bill walk-in customers in 5 seconds with a Barcode Scanner or quick loose item buttons, display dynamic scan-to-pay UPI QR codes, print crisp thermal receipts, and turn walk-in shoppers into repeat online buyers via WhatsApp!
        </p>
        <div style={{ display: 'inline-block', background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a', padding: '12px 20px', borderRadius: '12px', fontWeight: 800, fontSize: '0.88rem' }}>
          🔒 This feature is enabled by Zeepzy Admin. Contact support to activate Counter POS for your shop!
        </div>
      </div>
    );
  }

  // Dynamic UPI Intent URI and QR image (supports full UPI OR Split Khata upfront UPI)
  const hasShopUpi = Boolean(shopData?.upiId && String(shopData.upiId).includes('@'));
  const activeUpiAmount = paymentMethod === 'UPI'
    ? totals.finalTotal
    : (paymentMethod === 'KHATA' && khataSplitEnabled && khataPaidVia === 'UPI' ? khataPreview.paidNowNum : 0);
  const upiIntentUri = hasShopUpi && activeUpiAmount > 0
    ? buildUpiDeepLink({
      upiId: shopData.upiId,
      payeeName: shopData.name || 'Store',
      amount: activeUpiAmount,
      note: `Store Bill #${Date.now().toString().slice(-4)}`,
    })
    : '';
  const upiQrImageUrl = upiIntentUri
    ? `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=${encodeURIComponent(upiIntentUri)}`
    : '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', fontFamily: 'system-ui, -apple-system, sans-serif' }}>

      {/* 📊 1. TODAY'S REGISTER METRICS & HARDWARE CONTROLS */}
      <div style={{
        background: 'linear-gradient(135deg, #090d16 0%, #1e293b 100%)',
        color: '#fff',
        padding: '16px 20px',
        borderRadius: '18px',
        boxShadow: '0 10px 30px rgba(15, 23, 42, 0.22)',
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))',
        gap: '14px',
        alignItems: 'center',
      }}>
        <div>
          <div style={{ fontSize: '0.72rem', color: '#94a3b8', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.6px' }}>
            ⚡ Collected Today
          </div>
          <div style={{ fontSize: '1.6rem', fontWeight: 900, color: '#34d399', marginTop: '2px', letterSpacing: '-0.5px' }}>
            ₹{todayStats.collectedTotal}
          </div>
          <div style={{ fontSize: '0.72rem', color: '#cbd5e1' }}>
            {todayStats.count} Bill{todayStats.count !== 1 ? 's' : ''} • Billed ₹{todayStats.totalBilledToday}
          </div>
        </div>

        <div>
          <div style={{ fontSize: '0.72rem', color: '#94a3b8', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.6px' }}>
            💵 Cash vs 📱 UPI
          </div>
          <div style={{ fontSize: '0.94rem', fontWeight: 800, color: '#f8fafc', marginTop: '4px' }}>
            Cash: <strong style={{ color: '#86efac' }}>₹{todayStats.cashTotal}</strong>
          </div>
          <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#38bdf8' }}>
            UPI: <strong style={{ color: '#7dd3fc' }}>₹{todayStats.upiTotal}</strong>
          </div>
        </div>

        <div>
          <div style={{ fontSize: '0.72rem', color: '#94a3b8', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.6px' }}>
            📒 Khata & Udhaar
          </div>
          <div style={{ fontSize: '1rem', fontWeight: 900, color: '#fbbf24', marginTop: '3px' }}>
            Today: +₹{todayStats.khataGivenToday}
            <span style={{ fontSize: '0.72rem', color: '#cbd5e1', fontWeight: 700, marginLeft: '5px' }}>
              ({todayStats.khataBillsCount})
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.72rem', color: '#fde68a', fontWeight: 700 }}>
              Market Due: ₹{Math.round(Number(khataSummary?.totalReceivable || 0))}
            </span>
            {onOpenKhataBook && (
              <button
                type="button"
                onClick={() => onOpenKhataBook('')}
                style={{
                  padding: '2px 7px',
                  borderRadius: '6px',
                  border: '1px solid #f59e0b',
                  background: 'rgba(245, 158, 11, 0.2)',
                  color: '#fde68a',
                  fontSize: '0.68rem',
                  fontWeight: 900,
                  cursor: 'pointer',
                }}
              >
                Ledger ›
              </button>
            )}
          </div>
        </div>

        <div>
          <div style={{ fontSize: '0.72rem', color: '#94a3b8', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.6px' }}>
            🚀 Offline → Online
          </div>
          <div style={{ fontSize: '1.35rem', fontWeight: 900, color: '#fbbf24', marginTop: '2px' }}>
            {todayStats.convertedCount} <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#cbd5e1' }}>Converted</span>
          </div>
          <div style={{ fontSize: '0.72rem', color: '#cbd5e1' }}>
            Registered on Storefront
          </div>
        </div>

        {effectivePerms.canViewProfit && (
          <div>
            <div style={{ fontSize: '0.72rem', color: '#94a3b8', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.6px' }}>
              📈 Est. Profit Today
            </div>
            <div style={{ fontSize: '1.35rem', fontWeight: 900, color: todayStats.totalProfitToday >= 0 ? '#6ee7b7' : '#fca5a5', marginTop: '2px' }}>
              {todayStats.totalProfitToday < 0 ? '-' : ''}₹{Math.abs(todayStats.totalProfitToday)}
            </div>
            <div style={{ fontSize: '0.72rem', color: '#cbd5e1' }}>
              {todayStats.costedBillsCount > 0
                ? `${todayStats.costedBillsCount} bill${todayStats.costedBillsCount > 1 ? 's' : ''} w/ cost (on ₹${todayStats.costedSalesToday})`
                : 'Set item Cost in Inventory'}
            </div>
          </div>
        )}

        {/* Hardware Status & Batch 3B Owner/Drawer Controls */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px' }}>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={openRegisterModalAndRefresh}
              title="Open / Close Day Cash Register (Z-Report) & Petty Expenses"
              style={{
                padding: '6px 11px',
                borderRadius: '999px',
                border: todayRegister?.status === 'CLOSED' ? '1px solid #f87171' : '1px solid #fbbf24',
                background: todayRegister?.status === 'CLOSED' ? 'rgba(239, 68, 68, 0.22)' : 'rgba(245, 158, 11, 0.2)',
                color: todayRegister?.status === 'CLOSED' ? '#fecaca' : '#fde68a',
                fontWeight: 900,
                fontSize: '0.75rem',
                cursor: 'pointer',
              }}
            >
              🧮 Drawer: ₹{Math.round(drawerStats.expectedCash)} {todayRegister?.status === 'CLOSED' ? '🔒' : ''}
            </button>

            <button
              type="button"
              onClick={() => {
                setShowStaffModal(true);
                setStaffModalTab('switch');
                setSwitchTarget(null);
                setSwitchPinInput('');
              }}
              title="Switch Cashier or Configure Staff PINs & Permissions"
              style={{
                padding: '6px 11px',
                borderRadius: '999px',
                border: isOwnerMode ? '1px solid #a78bfa' : '1px solid #fb923c',
                background: isOwnerMode ? 'rgba(139, 92, 246, 0.22)' : 'rgba(251, 146, 60, 0.24)',
                color: isOwnerMode ? '#ddd6fe' : '#fed7aa',
                fontWeight: 900,
                fontSize: '0.75rem',
                cursor: 'pointer',
              }}
            >
              {isOwnerMode ? '👑 Owner' : `👤 ${effectivePerms.cashierName} 🔒`}
            </button>

            <button
              type="button"
              onClick={() => setScannerListening(v => !v)}
              title="Toggle USB / Bluetooth Barcode Gun Scanner"
              style={{
                padding: '6px 12px',
                borderRadius: '999px',
                border: scannerListening ? '1px solid #34d399' : '1px solid #64748b',
                background: scannerListening ? 'rgba(16, 185, 129, 0.2)' : 'rgba(255,255,255,0.08)',
                color: scannerListening ? '#6ee7b7' : '#94a3b8',
                fontWeight: 800,
                fontSize: '0.75rem',
                cursor: 'pointer',
              }}
            >
              {scannerListening ? '🔫 Gun: ACTIVE' : '🔫 Gun: PAUSED'}
            </button>

            <button
              type="button"
              onClick={() => setSoundEnabled(v => !v)}
              title="Toggle POS Beep Audio"
              style={{
                padding: '6px 10px',
                borderRadius: '999px',
                border: '1px solid rgba(255,255,255,0.2)',
                background: soundEnabled ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.05)',
                color: '#fff',
                fontSize: '0.75rem',
                cursor: 'pointer',
              }}
            >
              {soundEnabled ? '🔊 Sound' : '🔇 Mute'}
            </button>

            <button
              type="button"
              onClick={() => setShowShortcutsModal(true)}
              title="Keyboard Shortcuts Cheat Sheet"
              style={{
                padding: '6px 10px',
                borderRadius: '999px',
                border: '1px solid #38bdf8',
                background: 'rgba(56, 189, 248, 0.15)',
                color: '#7dd3fc',
                fontWeight: 800,
                fontSize: '0.75rem',
                cursor: 'pointer',
              }}
            >
              ⌨️ Shortcuts
            </button>
          </div>

          {lastScannedCode && (
            <div style={{ fontSize: '0.68rem', color: '#94a3b8', fontFamily: 'monospace' }}>
              Scanned: <strong>{lastScannedCode}</strong>
            </div>
          )}
        </div>
      </div>

      {/* 📴 OFFLINE / INCOGNITO / PENDING SYNC NOTICE */}
      {(!isOnline || (posSyncState?.pendingCount || 0) > 0 || (posSyncState?.failedCount || 0) > 0 || !isPosDbSupported()) && (
        <div style={{
          padding: '10px 14px',
          borderRadius: '12px',
          background: !isPosDbSupported() ? '#fef2f2' : (!isOnline ? '#fef2f2' : '#fffbeb'),
          border: `1.5px solid ${!isPosDbSupported() || !isOnline ? '#fca5a5' : '#fcd34d'}`,
          color: !isPosDbSupported() || !isOnline ? '#991b1b' : '#92400e',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '10px',
          flexWrap: 'wrap',
          fontSize: '0.8rem',
          fontWeight: 800,
        }}>
          <span>
            {!isPosDbSupported()
              ? '⚠️ Private/Incognito mode detected — offline storage is disabled in this window.'
              : !isOnline
                ? `🔴 Offline Mode Active — Keep billing! ${(posSyncState?.pendingCount || 0) > 0 ? `${posSyncState.pendingCount} bill(s) saved locally.` : 'Bills save to this device and sync automatically when internet returns.'} Do NOT clear Chrome site data.`
                : (posSyncState?.failedCount || 0) > 0
                  ? `⚠️ ${posSyncState.failedCount} offline item(s) failed to sync. Tap Retry Sync to re-upload.`
                  : `🟡 ${posSyncState?.pendingCount || 0} offline bill(s) syncing to cloud…`}
          </span>
          {isOnline && onManualSync && ((posSyncState?.pendingCount || 0) > 0 || (posSyncState?.failedCount || 0) > 0) && (
            <button
              type="button"
              onClick={() => onManualSync({ retryFailed: true })}
              style={{
                padding: '5px 11px',
                borderRadius: '8px',
                border: 'none',
                background: '#0f172a',
                color: '#fff',
                fontWeight: 900,
                fontSize: '0.74rem',
                cursor: 'pointer',
              }}
            >
              🔄 Sync Now
            </button>
          )}
        </div>
      )}

      {/* 🎉 POST-CHECKOUT SUCCESS NOTIFICATION BANNER */}
      {lastCompletedBill && (() => {
        const meta = extractKhataMeta(lastCompletedBill.order);
        const custPhone = lastCompletedBill.order.customerPhone || lastCompletedBill.order.userId?.phone || '';
        const isKhata = meta.scenario === 'FIRST_KHATA' || meta.scenario === 'REPEAT_KHATA';
        const isPendingLocal = lastCompletedBill.order._offlineSyncStatus === 'pending' || String(lastCompletedBill.order._id || '').startsWith('pos_');
        const billLabel = lastCompletedBill.order.invoiceNumber
          ? lastCompletedBill.order.invoiceNumber
          : (isPendingLocal
            ? (lastCompletedBill.order.offlineRef || 'OFFLINE')
            : `#${String(lastCompletedBill.order._id).slice(-5).toUpperCase()}`);
        return (
          <div style={{
            background: isKhata
              ? 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)'
              : 'linear-gradient(135deg, #ecfdf5 0%, #d1fae5 100%)',
            border: isKhata ? '2px solid #f59e0b' : '2px solid #10b981',
            borderRadius: '16px',
            padding: '14px 18px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px',
            boxShadow: isKhata ? '0 4px 16px rgba(245, 158, 11, 0.16)' : '0 4px 16px rgba(16, 185, 129, 0.15)',
          }}>
            <div>
              <div style={{ fontWeight: 900, color: isKhata ? '#92400e' : '#065f46', fontSize: '0.98rem', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span>✅ Bill {billLabel} Saved • ₹{lastCompletedBill.order.totalAmount} ({lastCompletedBill.order.paymentMethod})</span>
                {isPendingLocal && (
                  <span style={{ background: '#f59e0b', color: '#fff', padding: '2px 8px', borderRadius: '999px', fontSize: '0.7rem', fontWeight: 900 }}>
                    ⏳ Saved Locally (Syncing)
                  </span>
                )}
                {meta.scenario === 'FIRST_KHATA' && (
                  <span style={{ background: '#7c3aed', color: '#fff', padding: '2px 8px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 900 }}>
                    🆕 FIRST KHATA ACCOUNT OPENED
                  </span>
                )}
                {meta.scenario === 'REPEAT_KHATA' && (
                  <span style={{ background: '#d97706', color: '#fff', padding: '2px 8px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 900 }}>
                    📒 +₹{meta.addedToKhata} • Total Khata Due: ₹{meta.netKhataPayable}
                  </span>
                )}
                {meta.scenario === 'PAID_WITH_OLD_KHATA' && (
                  <span style={{ background: '#b45309', color: '#fff', padding: '2px 8px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 800 }}>
                    ℹ️ Paid Today • Prior Khata Due: ₹{meta.previousBalance}
                  </span>
                )}
                {lastCompletedBill.convertedToOnlineUser && (
                  <span style={{ background: '#059669', color: '#fff', padding: '2px 8px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 800 }}>
                    🚀 Online Customer Created!
                  </span>
                )}
              </div>
              {isKhata && meta.paidNow > 0 && (
                <div style={{ fontSize: '0.78rem', color: '#78350f', fontWeight: 800, marginTop: '3px' }}>
                  ⚖️ Split Settlement: ₹{meta.paidNow} Paid ({meta.paidVia}) • ₹{meta.addedToKhata} Added to Khata • Net Khata Payable: ₹{meta.netKhataPayable}
                </div>
              )}
              <div style={{ fontSize: '0.78rem', color: isKhata ? '#b45309' : '#047857', marginTop: '3px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                {isPendingLocal ? (
                  <span>Web bill link &amp; WhatsApp auto-link will appear once synced to server. Print or Download PDF now!</span>
                ) : (
                  <span>
                    Digital Web Bill:{' '}
                    <a
                      href={getPublicBillUrl(lastCompletedBill.order._id, shopData._id, shopData.pincode)}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: isKhata ? '#92400e' : '#047857', fontWeight: 800, textDecoration: 'underline' }}
                    >
                      {getPublicBillUrl(lastCompletedBill.order._id, shopData._id, shopData.pincode)}
                    </a>
                  </span>
                )}
                {(isKhata || meta.scenario === 'PAID_WITH_OLD_KHATA') && onOpenKhataBook && custPhone && (
                  <button
                    type="button"
                    onClick={() => onOpenKhataBook(custPhone)}
                    style={{ background: '#fff', border: '1px solid #d97706', color: '#92400e', padding: '2px 8px', borderRadius: '6px', fontSize: '0.72rem', fontWeight: 900, cursor: 'pointer' }}
                  >
                    📒 View Customer Khata ›
                  </button>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => {
                  sendBillToCustomerWhatsApp(
                    {
                      ...lastCompletedBill.order,
                      customerPhone:
                        lastCompletedBill.order.customerPhone ||
                        lastCompletedBill.order.userId?.phone ||
                        lastCompletedBill.customer?.phone ||
                        '',
                    },
                    shopData,
                    { toast }
                  );
                }}
                style={{
                  padding: '8px 14px',
                  background: '#16a34a',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '10px',
                  fontWeight: 800,
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                  boxShadow: '0 2px 8px rgba(22, 163, 74, 0.25)',
                }}
              >
                📲 Send PDF Bill on WhatsApp
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    toast('Generating PDF bill…', 'info');
                    await downloadReceiptPdf(lastCompletedBill.order, shopData);
                    toast('📄 PDF Bill Downloaded!', 'success');
                  } catch {
                    toast('Could not generate PDF bill', 'error');
                  }
                }}
                style={{
                  padding: '8px 12px',
                  background: '#eff6ff',
                  color: '#1d4ed8',
                  border: '1px solid #93c5fd',
                  borderRadius: '10px',
                  fontWeight: 800,
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                }}
              >
                📄 Download PDF
              </button>
              <button
                type="button"
                onClick={() => setPrintingOrder(lastCompletedBill.order)}
                style={{
                  padding: '8px 14px',
                  background: '#0f172a',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '10px',
                  fontWeight: 800,
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                }}
              >
                🖨️ Print Receipt
              </button>
              <button
                type="button"
                onClick={() => setLastCompletedBill(null)}
                style={{
                  padding: '8px 12px',
                  background: 'transparent',
                  color: isKhata ? '#92400e' : '#065f46',
                  border: `1px solid ${isKhata ? '#fcd34d' : '#6ee7b7'}`,
                  borderRadius: '10px',
                  fontWeight: 700,
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                }}
              >
                ✕ Dismiss
              </button>
            </div>
          </div>
        );
      })()}

      {/* ⚡ 2. MAIN POS WORKSPACE: 2-COLUMN SPLIT */}
      <div className={`pos-workspace-grid${isProductSectionMinimized ? ' pos-grid-minimized' : ''}`}>

        {/* ================= LEFT PANE: PRODUCT SEARCH & LOOSE KIRANA ================= */}
        <div style={{ background: '#ffffff', borderRadius: '18px', padding: '16px', border: '1px solid #e2e8f0', boxShadow: '0 4px 16px rgba(0,0,0,0.04)', minWidth: 0 }}>

          {/* Search Header, Minimize Toggle & F2 indicator */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: isProductSectionMinimized ? '10px' : '8px' }}>
            <h3 style={{ margin: 0, fontSize: '1rem', color: '#0f172a', fontWeight: 900, display: 'flex', alignItems: 'center', gap: '6px' }}>
              🔍 1. Scan Barcode or Search Item
            </h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 700 }}>
                Press <kbd style={{ background: '#f1f5f9', padding: '2px 6px', borderRadius: '4px', border: '1px solid #cbd5e1', fontWeight: 900 }}>F2</kbd>
              </span>
              <button
                type="button"
                onClick={() => setIsProductSectionMinimized(v => !v)}
                aria-expanded={!isProductSectionMinimized}
                style={{
                  padding: '4px 10px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  background: isProductSectionMinimized ? '#eff6ff' : '#f8fafc',
                  color: isProductSectionMinimized ? '#1d4ed8' : '#334155',
                  fontSize: '0.74rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                {isProductSectionMinimized ? '➕ Show Products' : '➖ Minimize'}
              </button>
            </div>
          </div>

          {!isProductSectionMinimized && (
            <>
              {/* Barcode / Search Box */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const q = searchQuery.trim();
                  if (!q) return;
                  if (/^\d{6,14}$/.test(q)) {
                    handleBarcodeLookup(q);
                    setSearchQuery('');
                    return;
                  }
                  if (searchResults.length > 0) {
                    addInventoryItemToBill(searchResults[0]);
                    playPosBeep(true);
                    toast(`⚡ Added: ${searchResults[0].product.name}`);
                    setSearchQuery('');
                  }
                }}
                style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}
              >
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder="Type name, brand, or scan barcode (Press Enter to add)…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    padding: '11px 14px',
                    borderRadius: '12px',
                    border: '2px solid #cbd5e1',
                    fontSize: '0.92rem',
                    fontWeight: 600,
                    outline: 'none',
                    boxShadow: 'inset 0 1px 3px rgba(0,0,0,0.03)',
                  }}
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    style={{ padding: '0 12px', borderRadius: '12px', border: '1px solid #cbd5e1', background: '#f8fafc', cursor: 'pointer', fontWeight: 800 }}
                  >
                    ✕
                  </button>
                )}
              </form>

              {/* Category Filter Pills */}
              {availableCategories.length > 2 && (
                <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '6px', marginBottom: '10px' }}>
                  {availableCategories.map(cat => {
                    const active = selectedCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setSelectedCategory(cat)}
                        style={{
                          padding: '4px 10px',
                          borderRadius: '999px',
                          border: active ? '1.5px solid #2563eb' : '1px solid #e2e8f0',
                          background: active ? '#eff6ff' : '#ffffff',
                          color: active ? '#1d4ed8' : '#475569',
                          fontSize: '0.72rem',
                          fontWeight: 800,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {cat === 'ALL' ? '📦 All Items' : cat}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Fast Tap Product Grid */}
              <div className="pos-product-grid" style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(145px, 1fr))',
                gap: '8px',
                maxHeight: '320px',
                overflowY: 'auto',
                paddingRight: '4px',
                marginBottom: '14px',
              }}>
                {searchResults.map((inv) => {
                  const p = inv.product;
                  const price = Number(inv.sellingPrice || p.mrp || 0);
                  const mrp = Number(p.mrp || price);
                  const inBill = billItems.find(b => b.productId === String(p._id) && !b.isCustomItem);
                  return (
                    <button
                      key={p._id}
                      type="button"
                      onClick={() => {
                        addInventoryItemToBill(inv);
                        playPosBeep(true);
                      }}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        textAlign: 'left',
                        padding: '9px',
                        borderRadius: '12px',
                        border: inBill ? '2px solid #16a34a' : '1px solid #e2e8f0',
                        background: inBill ? '#f0fdf4' : '#f8fafc',
                        cursor: 'pointer',
                        position: 'relative',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      {inBill && (
                        <span style={{
                          position: 'absolute',
                          top: '5px',
                          right: '5px',
                          background: '#16a34a',
                          color: '#fff',
                          fontSize: '0.68rem',
                          fontWeight: 900,
                          padding: '2px 6px',
                          borderRadius: '999px',
                          boxShadow: '0 2px 4px rgba(22, 163, 74, 0.3)',
                        }}>
                          ×{inBill.qty}
                        </span>
                      )}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                        {p.image ? (
                          <img src={cdnImage(p.image, 60)} onError={handleImageError} alt={p.name} style={{ width: '32px', height: '32px', borderRadius: '6px', objectFit: 'cover', flexShrink: 0 }} />
                        ) : (
                          <span style={{ fontSize: '1.25rem' }}>{p.emoji || '🛒'}</span>
                        )}
                        <div style={{ fontSize: '0.77rem', fontWeight: 800, color: '#0f172a', lineHeight: 1.2, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                          {p.name}
                        </div>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', fontSize: '0.74rem', gap: '4px' }}>
                        <span style={{ color: '#64748b', display: 'flex', alignItems: 'center', gap: '4px', minWidth: 0 }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.qnty || '1 unit'}</span>
                          {(shopData?.inventoryMode === 'stock_count' || Number(inv.stockCount) > 0) && (() => {
                            const sc = Number(inv.stockCount) || 0;
                            const isZero = sc <= 0;
                            const isLow = sc > 0 && sc <= 5;
                            return (
                              <span style={{
                                padding: '1px 5px',
                                borderRadius: '4px',
                                fontSize: '0.64rem',
                                fontWeight: 900,
                                background: isZero ? '#fee2e2' : isLow ? '#fef3c7' : '#e0f2fe',
                                color: isZero ? '#b91c1c' : isLow ? '#b45309' : '#0369a1',
                                flexShrink: 0,
                              }}>
                                {isZero ? 'Out' : `${sc}`}
                              </span>
                            );
                          })()}
                        </span>
                        <span style={{ fontWeight: 900, color: '#15803d', fontSize: '0.86rem', flexShrink: 0 }}>
                          ₹{price}
                          {mrp > price && (
                            <span style={{ color: '#94a3b8', textDecoration: 'line-through', fontSize: '0.66rem', marginLeft: '3px' }}>
                              ₹{mrp}
                            </span>
                          )}
                        </span>
                      </div>
                    </button>
                  );
                })}
                {searchResults.length === 0 && (
                  <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '20px', color: '#64748b', fontSize: '0.84rem' }}>
                    No items found. Use the Loose Item box below to add any unbarcoded item!
                  </div>
                )}
              </div>
            </>
          )}

          {/* 🌾 LOOSE / UNBARCODED KIRANA ITEM QUICK-ADD */}
          <div style={{ background: '#fffbeb', border: '1.5px solid #fde68a', borderRadius: '14px', padding: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <div style={{ fontSize: '0.82rem', fontWeight: 900, color: '#92400e' }}>
                ⚖️ 2. Loose / Unbarcoded Kirana (Sugar, Atta, Veggies, Dal)
              </div>
              <span style={{ fontSize: '0.7rem', color: '#b45309', fontWeight: 700 }}>
                Fractional / Decimals Supported
              </span>
            </div>

            {/* Presets 1-Tap Chips */}
            <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginBottom: '10px' }}>
              {LOOSE_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setCustomName(preset.name);
                    setCustomQnty(preset.qnty);
                    if (preset.defaultPrice) {
                      setCustomPrice(String(preset.defaultPrice));
                      setCustomRatePerKg(String(preset.defaultPrice));
                    }
                    setTimeout(() => customPriceInputRef.current?.focus(), 40);
                  }}
                  style={{
                    padding: '4px 8px',
                    borderRadius: '8px',
                    border: '1px solid #fcd34d',
                    background: customName === preset.name ? '#f59e0b' : '#ffffff',
                    color: customName === preset.name ? '#ffffff' : '#78350f',
                    fontSize: '0.72rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {/* Quick Weight Presets */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '10px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.72rem', color: '#78350f', fontWeight: 800 }}>Quick Weight:</span>
              {QUICK_WEIGHTS.map(w => (
                <button
                  key={w.label}
                  type="button"
                  onClick={() => {
                    setCustomQty(w.factor);
                    setCustomQnty('1 kg');
                    if (customRatePerKg) {
                      setCustomPrice(String(customRatePerKg));
                    }
                  }}
                  style={{
                    padding: '3px 8px',
                    borderRadius: '6px',
                    border: '1px solid #d97706',
                    background: Number(customQty) === w.factor ? '#d97706' : '#fff',
                    color: Number(customQty) === w.factor ? '#fff' : '#78350f',
                    fontSize: '0.7rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  {w.label}
                </button>
              ))}
            </div>

            {/* Custom Item Form */}
            <form onSubmit={addCustomItemToBill} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr auto', gap: '6px' }}>
              <input
                type="text"
                placeholder="Item name (e.g. Sugar)"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem', width: '100%', boxSizing: 'border-box' }}
              />
              <input
                type="text"
                placeholder="Unit/Tag (e.g. 1 kg)"
                value={customQnty}
                onChange={(e) => setCustomQnty(e.target.value)}
                style={{ padding: '8px 8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem', width: '100%', boxSizing: 'border-box' }}
              />
              <input
                type="number"
                step="any"
                min="0.01"
                placeholder="Qty/Kg"
                value={customQty}
                onChange={(e) => setCustomQty(e.target.value)}
                title="Quantity or Weight multiplier (e.g. 0.25 for 250g)"
                style={{ padding: '8px 6px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem', width: '100%', boxSizing: 'border-box', textAlign: 'center' }}
              />
              <input
                ref={customPriceInputRef}
                type="number"
                min="0"
                step="any"
                placeholder="₹ Rate/unit"
                value={customPrice}
                onChange={(e) => {
                  setCustomPrice(e.target.value);
                  setCustomRatePerKg(e.target.value);
                }}
                title="Price per 1 unit or 1 kg"
                style={{ padding: '8px 8px', borderRadius: '8px', border: '2px solid #f59e0b', fontSize: '0.85rem', fontWeight: 800, width: '100%', boxSizing: 'border-box', textAlign: 'right' }}
              />
              <button
                type="submit"
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px',
                  border: 'none',
                  background: '#d97706',
                  color: '#fff',
                  fontWeight: 900,
                  fontSize: '0.84rem',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {Number(customPrice) > 0 && Number(customQty) > 0
                  ? `+ Add ₹${Math.round(Number(customPrice) * Number(customQty) * 100) / 100}`
                  : '+ Add'}
              </button>
            </form>
          </div>
        </div>

        {/* ================= RIGHT PANE: LIVE BILL & CHECKOUT ================= */}
        <div style={{ background: '#ffffff', borderRadius: '18px', padding: '16px', border: '2px solid #0f172a', boxShadow: '0 8px 30px rgba(15,23,42,0.08)', minWidth: 0 }}>

          {/* Header */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', borderBottom: '1px solid #e2e8f0', paddingBottom: '10px', marginBottom: '10px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.05rem', color: '#0f172a', fontWeight: 900 }}>
                🧾 Live Counter Bill ({billItems.length} items • {totals.totalUnits} units)
              </h3>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setIsCameraOpen(true)}
                title="Scan barcode with Camera"
                style={{
                  background: '#eff6ff',
                  color: '#1d4ed8',
                  border: '1.5px solid #3b82f6',
                  padding: '6px 11px',
                  borderRadius: '8px',
                  fontSize: '0.76rem',
                  fontWeight: 900,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
              >
                📷 Camera Scan
              </button>
              {billItems.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={handleHoldCurrentBill}
                    title="Park this bill and serve next customer [F6]"
                    style={{
                      background: '#fef3c7',
                      color: '#92400e',
                      border: '1px solid #f59e0b',
                      padding: '6px 10px',
                      borderRadius: '8px',
                      fontSize: '0.74rem',
                      fontWeight: 900,
                      cursor: 'pointer',
                    }}
                  >
                    ⏸️ Hold [F6]
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillItems([])}
                    style={{ background: '#fee2e2', color: '#b91c1c', border: 'none', padding: '6px 10px', borderRadius: '8px', fontSize: '0.74rem', fontWeight: 800, cursor: 'pointer' }}
                  >
                    🗑️ Clear
                  </button>
                </>
              )}
            </div>
          </div>

          {/* ⏸️ PARKED / HELD BILLS BAR */}
          {heldBills.length > 0 && (
            <div style={{ marginBottom: '10px', padding: '8px 10px', borderRadius: '10px', background: '#fffbeb', border: '1px solid #fde68a' }}>
              <div style={{ fontSize: '0.7rem', fontWeight: 900, color: '#92400e', marginBottom: '5px', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                ⏸️ Parked Bills ({heldBills.length}) — Tap to Resume
              </div>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {heldBills.map((hb, idx) => (
                  <div
                    key={hb.id}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      borderRadius: '8px',
                      border: '1px solid #f59e0b',
                      background: '#ffffff',
                      overflow: 'hidden',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => handleResumeHeldBill(hb)}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        padding: '4px 8px',
                        fontSize: '0.74rem',
                        fontWeight: 800,
                        color: '#78350f',
                        cursor: 'pointer',
                      }}
                    >
                      #{idx + 1} {hb.label} • ₹{hb.totalAmount}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteHeldBill(hb.id)}
                      title="Delete parked bill"
                      style={{
                        border: 'none',
                        borderLeft: '1px solid #fde68a',
                        background: '#fef2f2',
                        color: '#b91c1c',
                        padding: '4px 6px',
                        fontSize: '0.7rem',
                        fontWeight: 900,
                        cursor: 'pointer',
                      }}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Line Items List */}
          {billItems.length === 0 ? (
            <div style={{ padding: '36px 16px', textAlign: 'center', background: '#f8fafc', borderRadius: '14px', border: '1.5px dashed #cbd5e1', color: '#64748b', marginBottom: '14px' }}>
              <div style={{ fontSize: '2.4rem', marginBottom: '6px' }}>🔫🛍️</div>
              <div style={{ fontWeight: 800, color: '#334155', fontSize: '0.94rem' }}>
                Scan a barcode or tap any product to begin billing!
              </div>
              <div style={{ fontSize: '0.76rem', marginTop: '4px' }}>
                Items will appear here instantly with live price calculations.
              </div>
            </div>
          ) : (
            <div style={{ maxHeight: '250px', overflowY: 'auto', marginBottom: '12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {billItems.map((item, idx) => {
                const qty = Number(item.qty) || 1;
                const price = Number(item.price) || 0;
                const lineTotal = Math.round(price * qty * 100) / 100;
                return (
                  <div
                    key={item.rowId || idx}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1.2fr auto auto auto',
                      gap: '8px',
                      alignItems: 'center',
                      padding: '8px 10px',
                      background: '#f8fafc',
                      borderRadius: '10px',
                      border: '1px solid #e2e8f0',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 800, fontSize: '0.84rem', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {item.name}
                      </div>
                      <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                        {item.qnty || '1 unit'} {item.mrp > item.price ? `• MRP ₹${item.mrp}` : ''}
                      </div>
                    </div>

                    {/* Quantity Stepper & Decimal Input */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '3px', background: '#fff', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '2px 4px' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setBillItems(prev =>
                            prev
                              .map((it, i) => (i === idx ? { ...it, qty: Math.max(0, Math.round((it.qty - (it.qty <= 1 && it.qty > 0.1 ? 0.25 : 1)) * 100) / 100) } : it))
                              .filter(it => it.qty > 0)
                          );
                        }}
                        style={{ border: 'none', background: 'transparent', fontWeight: 900, cursor: 'pointer', padding: '2px 4px', color: '#dc2626' }}
                      >
                        −
                      </button>
                      <input
                        type="number"
                        step="any"
                        min="0.01"
                        value={item.qty}
                        onChange={(e) => {
                          const val = Math.max(0.01, Number(e.target.value) || 0);
                          setBillItems(prev =>
                            prev.map((it, i) => (i === idx ? { ...it, qty: val } : it))
                          );
                        }}
                        title="Edit quantity"
                        style={{
                          width: '42px',
                          border: 'none',
                          fontWeight: 900,
                          fontSize: '0.82rem',
                          textAlign: 'center',
                          outline: 'none',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setBillItems(prev =>
                            prev.map((it, i) => (i === idx ? { ...it, qty: Math.round((it.qty + 1) * 100) / 100 } : it))
                          );
                        }}
                        style={{ border: 'none', background: 'transparent', fontWeight: 900, cursor: 'pointer', padding: '2px 4px', color: '#16a34a' }}
                      >
                        +
                      </button>
                    </div>

                    {/* Editable Unit Price (PIN-protected if Cashier lacks permission) */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
                      <span style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 700 }}>₹</span>
                      {effectivePerms.canEditPrice ? (
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={item.price}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setBillItems(prev =>
                              prev.map((it, i) => (i === idx ? { ...it, price: val } : it))
                            );
                          }}
                          title="Edit unit selling price"
                          style={{
                            width: '54px',
                            padding: '4px 6px',
                            borderRadius: '6px',
                            border: '1px solid #cbd5e1',
                            fontWeight: 800,
                            fontSize: '0.82rem',
                            textAlign: 'right',
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => requestOwnerOverride('Unlock Price Editing for this Bill', () => setSessionOverrideUntilBill(true))}
                          title="Price locked for Cashier — click to unlock with Owner PIN"
                          style={{
                            padding: '4px 7px',
                            borderRadius: '6px',
                            border: '1px solid #cbd5e1',
                            background: '#f1f5f9',
                            color: '#475569',
                            fontWeight: 800,
                            fontSize: '0.8rem',
                            cursor: 'pointer',
                          }}
                        >
                          {item.price} 🔒
                        </button>
                      )}
                    </div>

                    {/* Line Total & Remove */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: '60px', justifyContent: 'flex-end' }}>
                      <span style={{ fontWeight: 900, fontSize: '0.88rem', color: '#0f172a' }}>
                        ₹{lineTotal}
                      </span>
                      <button
                        type="button"
                        onClick={() => setBillItems(prev => prev.filter((_, i) => i !== idx))}
                        style={{ border: 'none', background: 'transparent', color: '#94a3b8', cursor: 'pointer', fontWeight: 800, fontSize: '0.8rem', padding: 0 }}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Discount & Round-Off Strip */}
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '10px', background: '#f8fafc', padding: '8px 10px', borderRadius: '10px', border: '1px solid #e2e8f0', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 800, color: '#475569' }}>🏷️ Extra Disc (₹):</span>
            <input
              type="number"
              min="0"
              step="any"
              placeholder="0"
              value={discountAmount}
              onChange={(e) => setDiscountAmount(e.target.value)}
              style={{ width: '70px', padding: '5px 8px', borderRadius: '6px', border: Number(discountAmount) > effectivePerms.maxDiscountAmount ? '2px solid #dc2626' : '1px solid #cbd5e1', fontWeight: 800, fontSize: '0.82rem' }}
            />
            {Number(discountAmount) > effectivePerms.maxDiscountAmount && (
              <button
                type="button"
                onClick={() => requestOwnerOverride(`Authorize ₹${discountAmount} Discount`, () => setSessionOverrideUntilBill(true))}
                style={{
                  padding: '4px 8px',
                  borderRadius: '6px',
                  border: '1px solid #dc2626',
                  background: '#fef2f2',
                  color: '#b91c1c',
                  fontSize: '0.7rem',
                  fontWeight: 900,
                  cursor: 'pointer',
                }}
              >
                🔒 Limit ₹{effectivePerms.maxDiscountAmount} (Unlock)
              </button>
            )}
            {totals.subtotal > 10 && totals.subtotal % 10 !== 0 && (
              <button
                type="button"
                onClick={() => {
                  const remainder = Math.round((totals.subtotal % 10) * 100) / 100;
                  setDiscountAmount(String(remainder));
                }}
                style={{
                  padding: '4px 8px',
                  borderRadius: '6px',
                  border: '1px solid #3b82f6',
                  background: '#eff6ff',
                  color: '#1d4ed8',
                  fontSize: '0.72rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                🎯 Round Off (-₹{Math.round((totals.subtotal % 10) * 100) / 100})
              </button>
            )}
            <div style={{ marginLeft: 'auto', textAlign: 'right' }}>
              <div style={{ fontSize: '0.72rem', color: '#16a34a', fontWeight: 800 }}>
                Total Saved: ₹{totals.totalSavings}
              </div>
              {totals.gstSummary?.enabled && totals.gstSummary.mode === 'REGULAR' && (
                <div style={{ fontSize: '0.68rem', color: '#475569', fontWeight: 700 }}>
                  Incl. GST ₹{totals.gstSummary.totalGstAmount} (CGST {totals.gstSummary.cgstAmount} + SGST {totals.gstSummary.sgstAmount})
                </div>
              )}
              <div style={{ fontSize: '1.25rem', fontWeight: 900, color: '#0f172a' }}>
                ₹{totals.finalTotal}
              </div>
            </div>
          </div>

          {/* 🌐 WALK-IN CUSTOMER & CRM PANEL */}
          <div style={{
            background: paymentMethod === 'KHATA'
              ? 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)'
              : 'linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%)',
            border: paymentMethod === 'KHATA' ? '1.5px solid #f59e0b' : '1.5px solid #60a5fa',
            borderRadius: '12px',
            padding: '10px 12px',
            marginBottom: '10px',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <span style={{ fontSize: '0.78rem', fontWeight: 900, color: paymentMethod === 'KHATA' ? '#92400e' : '#1e3a8a' }}>
                {paymentMethod === 'KHATA'
                  ? '📒 Customer Mobile & Name (Required for Khata)'
                  : '📲 Customer Phone (Offline → Online Converter)'}
              </span>
              {isLookingUpCustomer && (
                <span style={{ fontSize: '0.7rem', color: '#2563eb', fontWeight: 700 }}>Checking…</span>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '6px' }}>
              <input
                type="tel"
                maxLength={10}
                placeholder={paymentMethod === 'KHATA' ? '📞 10-Digit Phone *' : '📞 10-Digit WhatsApp No.'}
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                style={{
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border: paymentMethod === 'KHATA' ? '2px solid #d97706' : '2px solid #3b82f6',
                  fontWeight: 800,
                  fontSize: '0.86rem',
                  background: '#fff',
                }}
              />
              <input
                type="text"
                placeholder={paymentMethod === 'KHATA' ? '👤 Full Name *' : '👤 Name (Optional)'}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                style={{
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border: paymentMethod === 'KHATA' ? '1.5px solid #f59e0b' : '1px solid #93c5fd',
                  fontWeight: 700,
                  fontSize: '0.84rem',
                  background: '#fff',
                }}
              />
            </div>

            {/* Live Customer Status Badge + Khata Status Strip */}
            {customerLookup && (() => {
              const kh = customerLookup.khata;
              const clean = customerPhone.replace(/\D/g, '').slice(-10);
              return (
                <div style={{ marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ padding: '6px 10px', borderRadius: '8px', background: customerLookup.found ? '#ecfdf5' : '#fef3c7', border: `1px solid ${customerLookup.found ? '#34d399' : '#fcd34d'}`, fontSize: '0.74rem' }}>
                    {customerLookup.found ? (
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '4px' }}>
                        <span style={{ color: '#065f46', fontWeight: 800 }}>
                          ⭐ Returning Customer: <strong>{customerLookup.user?.name || customerLookup.khata?.customerName || 'Customer'}</strong> • {customerLookup.pastOrdersCount} visits • 🪙 {customerLookup.user?.coins || 0} Coins
                        </span>
                        {coinConfig.enabled && shopData?.coinsRedeemEnabled !== false && (customerLookup.user?.coins || 0) >= (coinConfig.coinsPerRupee || 10) && (
                          isOnline ? (
                            <label style={{ display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer', fontWeight: 900, color: '#047857', background: '#fff', padding: '2px 6px', borderRadius: '6px', border: '1px solid #10b981' }}>
                              <input
                                type="checkbox"
                                checked={redeemCoins}
                                onChange={(e) => setRedeemCoins(e.target.checked)}
                              />
                              Use Coins (-₹{totals.coinDiscount})
                            </label>
                          ) : (
                            <span style={{ fontSize: '0.68rem', color: '#92400e', fontWeight: 800 }}>
                              📴 Offline: Coin redeem paused
                            </span>
                          )
                        )}
                      </div>
                    ) : (
                      <div style={{ color: '#92400e', fontWeight: 800 }}>
                        🚀 <strong>First-Time Walk-in!</strong> Saving will auto-create their Online Account & set <strong>{shopData.name}</strong> as primary{totals.estimatedCoinsEarned > 0 ? <> & gift <strong>+{totals.estimatedCoinsEarned} Coins</strong></> : ''}!
                      </div>
                    )}
                  </div>

                  {/* LIVE KHATA ACCOUNT STRIP */}
                  {kh?.hasAccount && kh.currentBalance > 0 && (
                    <div style={{
                      padding: '7px 10px',
                      borderRadius: '8px',
                      background: kh.creditLimit > 0 && kh.currentBalance >= kh.creditLimit ? '#fef2f2' : '#fffbeb',
                      border: `1.5px solid ${kh.creditLimit > 0 && kh.currentBalance >= kh.creditLimit ? '#ef4444' : '#f59e0b'}`,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '6px',
                      fontSize: '0.74rem',
                    }}>
                      <div>
                        <span style={{ fontWeight: 900, color: kh.creditLimit > 0 && kh.currentBalance >= kh.creditLimit ? '#b91c1c' : '#92400e' }}>
                          📒 Pending Khata Due: ₹{kh.currentBalance}
                        </span>
                        {kh.creditLimit > 0 && kh.currentBalance >= kh.creditLimit && (
                          <span style={{ marginLeft: '6px', background: '#dc2626', color: '#fff', padding: '1px 6px', borderRadius: '4px', fontSize: '0.66rem', fontWeight: 900 }}>
                            ⚠️ OVER LIMIT (₹{kh.creditLimit})
                          </span>
                        )}
                        {kh.pendingVerificationCount > 0 && (
                          <span style={{ marginLeft: '6px', background: '#fef08a', color: '#854d0e', padding: '1px 6px', borderRadius: '4px', fontSize: '0.66rem', fontWeight: 900 }}>
                            ⏳ {kh.pendingVerificationCount} UPI Approval Pending
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: '5px' }}>
                        <button
                          type="button"
                          onClick={() => {
                            setQuickSettleTarget({
                              accountId: kh.accountId,
                              customerName: kh.customerName || customerName.trim() || customerLookup?.user?.name || 'Customer',
                              customerPhone: clean,
                              currentBalance: Number(kh.currentBalance || 0),
                            });
                            setQuickSettleAmt(String(kh.currentBalance || ''));
                            setQuickSettleMode('CASH');
                          }}
                          style={{ padding: '3px 8px', borderRadius: '6px', border: 'none', background: '#16a34a', color: '#fff', fontWeight: 900, fontSize: '0.7rem', cursor: 'pointer' }}
                        >
                          💰 Quick Settle
                        </button>
                        {onOpenKhataBook && (
                          <button
                            type="button"
                            onClick={() => onOpenKhataBook(clean)}
                            style={{ padding: '3px 8px', borderRadius: '6px', border: '1px solid #d97706', background: '#fff', color: '#92400e', fontWeight: 800, fontSize: '0.7rem', cursor: 'pointer' }}
                          >
                            📒 Ledger ›
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {kh?.hasAccount && kh.currentBalance === 0 && (
                    <div style={{ padding: '5px 10px', borderRadius: '8px', background: '#f0fdf4', border: '1px solid #86efac', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.72rem' }}>
                      <span style={{ color: '#166534', fontWeight: 800 }}>
                        📒 Past Khata Customer • ₹0 All Cleared ✅ (Settled: ₹{kh.totalSettled || 0})
                      </span>
                      {onOpenKhataBook && (
                        <button
                          type="button"
                          onClick={() => onOpenKhataBook(clean)}
                          style={{ padding: '2px 7px', borderRadius: '6px', border: '1px solid #16a34a', background: '#fff', color: '#166534', fontWeight: 800, fontSize: '0.68rem', cursor: 'pointer' }}
                        >
                          History ›
                        </button>
                      )}
                    </div>
                  )}

                  {!kh?.hasAccount && paymentMethod === 'KHATA' && (
                    <div style={{ padding: '6px 10px', borderRadius: '8px', background: '#f5f3ff', border: '1px solid #c4b5fd', color: '#5b21b6', fontWeight: 800, fontSize: '0.72rem' }}>
                      🆕 First-Time Khata Customer — Bill &amp; PDF will clearly stamp <strong>&quot;NEW KHATA ACCOUNT OPENED (FIRST ENTRY)&quot;</strong>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* 💳 PAYMENT METHOD & CASH TENDERED CALCULATOR */}
          <div style={{ marginBottom: '10px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' }}>
              {[
                { id: 'CASH', label: '💵 Cash', bg: '#ecfdf5', activeBg: '#16a34a', fg: '#065f46' },
                { id: 'UPI', label: '📱 UPI QR', bg: '#eff6ff', activeBg: '#2563eb', fg: '#1e40af' },
                { id: 'KHATA', label: '📒 Khata Due', bg: '#fef3c7', activeBg: '#d97706', fg: '#92400e' },
              ].map((m) => {
                const active = paymentMethod === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setPaymentMethod(m.id);
                      playPosBeep(true);
                    }}
                    style={{
                      padding: '8px 4px',
                      borderRadius: '8px',
                      border: active ? `2px solid ${m.activeBg}` : '1px solid #cbd5e1',
                      background: active ? m.activeBg : m.bg,
                      color: active ? '#ffffff' : m.fg,
                      fontWeight: 900,
                      fontSize: '0.82rem',
                      cursor: 'pointer',
                    }}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>

            {/* CASH TENDERED & CHANGE RETURN CALCULATOR */}
            {paymentMethod === 'CASH' && totals.finalTotal > 0 && (
              <div style={{ marginTop: '8px', padding: '10px', borderRadius: '10px', background: '#f0fdf4', border: '1.5px solid #86efac' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <span style={{ fontSize: '0.78rem', fontWeight: 900, color: '#166534' }}>
                    💵 Cash Tendered Calculator
                  </span>
                  {cashCalculation.given > 0 && (
                    <span style={{
                      fontWeight: 900,
                      fontSize: '0.85rem',
                      color: cashCalculation.isExactOrMore ? '#15803d' : '#b91c1c',
                      background: cashCalculation.isExactOrMore ? '#dcfce7' : '#fee2e2',
                      padding: '2px 8px',
                      borderRadius: '6px',
                    }}>
                      {cashCalculation.isExactOrMore
                        ? `Change Return: ₹${cashCalculation.changeDue}`
                        : `Due: ₹${cashCalculation.balanceRemaining}`}
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <input
                    type="number"
                    min="0"
                    placeholder={`Amount received (e.g. ₹${totals.finalTotal})`}
                    value={cashTendered}
                    onChange={(e) => setCashTendered(e.target.value)}
                    style={{
                      flex: 1,
                      padding: '8px 10px',
                      borderRadius: '8px',
                      border: '1.5px solid #16a34a',
                      fontWeight: 900,
                      fontSize: '0.9rem',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setCashTendered(String(totals.finalTotal))}
                    style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #86efac', background: '#fff', color: '#166534', fontWeight: 800, fontSize: '0.75rem', cursor: 'pointer' }}
                  >
                    Exact
                  </button>
                  {[50, 100, 200, 500].map(note => (
                    <button
                      key={note}
                      type="button"
                      onClick={() => setCashTendered(String(note))}
                      style={{ padding: '8px 8px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#0f172a', fontWeight: 800, fontSize: '0.74rem', cursor: 'pointer' }}
                    >
                      ₹{note}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* DYNAMIC UPI QR CODE */}
            {paymentMethod === 'UPI' && totals.finalTotal > 0 && (
              <div style={{ marginTop: '8px', padding: '10px', borderRadius: '12px', background: '#f8fafc', border: '1.5px dashed #3b82f6', display: 'flex', alignItems: 'center', gap: '12px' }}>
                {hasShopUpi ? (
                  <>
                    <img
                      src={upiQrImageUrl}
                      alt="UPI QR Code"
                      style={{ width: '96px', height: '96px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', flexShrink: 0 }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 900, color: '#1e3a8a', fontSize: '0.88rem' }}>
                        📱 Scan to Pay Exact ₹{totals.finalTotal}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: '#475569', marginTop: '2px', wordBreak: 'break-all' }}>
                        UPI: <strong>{shopData.upiId}</strong>
                      </div>
                      <div style={{ display: 'flex', gap: '6px', marginTop: '6px' }}>
                        <button
                          type="button"
                          onClick={() => setShowFullscreenUpi(true)}
                          style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #3b82f6', background: '#eff6ff', color: '#1d4ed8', fontWeight: 800, fontSize: '0.72rem', cursor: 'pointer' }}
                        >
                          🔍 Fullscreen QR
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (navigator.clipboard) {
                              navigator.clipboard.writeText(upiIntentUri);
                              toast('UPI Payment Link copied!');
                            }
                          }}
                          style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontWeight: 700, fontSize: '0.72rem', cursor: 'pointer' }}
                        >
                          📋 Copy Link
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: '0.78rem', color: '#b45309', fontWeight: 700 }}>
                    ⚠️ Configure your Shop UPI ID in Shop Profile to display a dynamic scan-to-pay QR code here!
                  </div>
                )}
              </div>
            )}

            {/* 📒 KHATA DUE & SPLIT SETTLEMENT PANEL */}
            {paymentMethod === 'KHATA' && (
              <div style={{ marginTop: '8px', padding: '10px 12px', borderRadius: '12px', background: '#fffbeb', border: '1.5px solid #f59e0b' }}>
                <div style={{ display: 'flex', gap: '6px', marginBottom: '8px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setKhataSplitEnabled(false);
                      setKhataPaidNow('');
                    }}
                    style={{
                      flex: 1,
                      padding: '6px 8px',
                      borderRadius: '8px',
                      border: !khataSplitEnabled ? '2px solid #d97706' : '1px solid #fcd34d',
                      background: !khataSplitEnabled ? '#d97706' : '#fff',
                      color: !khataSplitEnabled ? '#fff' : '#92400e',
                      fontWeight: 900,
                      fontSize: '0.74rem',
                      cursor: 'pointer',
                    }}
                  >
                    📒 Full Khata (₹{totals.finalTotal})
                  </button>
                  <button
                    type="button"
                    onClick={() => setKhataSplitEnabled(true)}
                    style={{
                      flex: 1,
                      padding: '6px 8px',
                      borderRadius: '8px',
                      border: khataSplitEnabled ? '2px solid #2563eb' : '1px solid #cbd5e1',
                      background: khataSplitEnabled ? '#2563eb' : '#fff',
                      color: khataSplitEnabled ? '#fff' : '#334155',
                      fontWeight: 900,
                      fontSize: '0.74rem',
                      cursor: 'pointer',
                    }}
                  >
                    ⚖️ Split: Pay Now + Rest Khata
                  </button>
                </div>

                {khataSplitEnabled && (
                  <div style={{ padding: '8px', background: '#fff', borderRadius: '8px', border: '1px solid #fde68a', marginBottom: '8px' }}>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '6px' }}>
                      <input
                        type="number"
                        min="0"
                        max={totals.finalTotal}
                        placeholder="Paid now (₹)"
                        value={khataPaidNow}
                        onChange={(e) => setKhataPaidNow(e.target.value)}
                        style={{ flex: 1, padding: '6px 8px', borderRadius: '6px', border: '1.5px solid #2563eb', fontWeight: 900, fontSize: '0.84rem' }}
                      />
                      <button
                        type="button"
                        onClick={() => setKhataPaidVia('CASH')}
                        style={{
                          padding: '6px 10px',
                          borderRadius: '6px',
                          border: khataPaidVia === 'CASH' ? '2px solid #16a34a' : '1px solid #cbd5e1',
                          background: khataPaidVia === 'CASH' ? '#dcfce7' : '#fff',
                          color: '#166534',
                          fontWeight: 800,
                          fontSize: '0.74rem',
                          cursor: 'pointer',
                        }}
                      >
                        💵 Cash
                      </button>
                      <button
                        type="button"
                        onClick={() => setKhataPaidVia('UPI')}
                        style={{
                          padding: '6px 10px',
                          borderRadius: '6px',
                          border: khataPaidVia === 'UPI' ? '2px solid #2563eb' : '1px solid #cbd5e1',
                          background: khataPaidVia === 'UPI' ? '#dbeafe' : '#fff',
                          color: '#1e40af',
                          fontWeight: 800,
                          fontSize: '0.74rem',
                          cursor: 'pointer',
                        }}
                      >
                        📱 UPI
                      </button>
                    </div>
                    {totals.finalTotal > 0 && (
                      <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                        {[
                          { label: '25%', val: Math.round(totals.finalTotal * 0.25) },
                          { label: '50%', val: Math.round(totals.finalTotal * 0.5) },
                          { label: '₹100', val: Math.min(totals.finalTotal, 100) },
                          { label: '₹500', val: Math.min(totals.finalTotal, 500) },
                        ].map((q) => (
                          <button
                            key={q.label}
                            type="button"
                            onClick={() => setKhataPaidNow(String(q.val))}
                            style={{ padding: '2px 8px', borderRadius: '5px', border: '1px solid #cbd5e1', background: '#f8fafc', fontSize: '0.7rem', fontWeight: 800, cursor: 'pointer' }}
                          >
                            {q.label} (₹{q.val})
                          </button>
                        ))}
                      </div>
                    )}

                    {khataPaidVia === 'UPI' && khataPreview.paidNowNum > 0 && hasShopUpi && (
                      <div style={{ marginTop: '8px', padding: '8px', borderRadius: '8px', background: '#eff6ff', border: '1px dashed #3b82f6', display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <img
                          src={upiQrImageUrl}
                          alt="Split UPI QR"
                          style={{ width: '68px', height: '68px', borderRadius: '6px', background: '#fff', border: '1px solid #bfdbfe' }}
                        />
                        <div style={{ flex: 1 }}>
                          <div style={{ fontWeight: 900, fontSize: '0.78rem', color: '#1e3a8a' }}>
                            Scan Split Pay: ₹{khataPreview.paidNowNum}
                          </div>
                          <button
                            type="button"
                            onClick={() => setShowFullscreenUpi(true)}
                            style={{ marginTop: '4px', padding: '3px 8px', borderRadius: '5px', border: '1px solid #3b82f6', background: '#fff', color: '#1d4ed8', fontWeight: 800, fontSize: '0.68rem', cursor: 'pointer' }}
                          >
                            🔍 Fullscreen QR
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* LIVE KHATA LEDGER IMPACT PREVIEW */}
                <div style={{ fontSize: '0.76rem', color: '#78350f', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Previous Pending Khata:</span>
                    <strong>₹{khataPreview.prevBalance}</strong>
                  </div>
                  {khataSplitEnabled && khataPreview.paidNowNum > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#15803d', fontWeight: 800 }}>
                      <span>Paid Now ({khataPaidVia}):</span>
                      <span>₹{khataPreview.paidNowNum} ✅</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800 }}>
                    <span>Added to Khata Today:</span>
                    <span style={{ color: '#b45309' }}>+₹{khataPreview.addedToKhata}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px dashed #d97706', paddingTop: '4px', marginTop: '2px', fontSize: '0.84rem', fontWeight: 900, color: '#92400e' }}>
                    <span>Net Total Khata Payable:</span>
                    <span>₹{khataPreview.newTotalKhataPayable}</span>
                  </div>
                  {khataPreview.willExceedLimit && (
                    <div style={{ marginTop: '4px', padding: '4px 8px', borderRadius: '6px', background: '#fee2e2', color: '#b91c1c', fontWeight: 900, fontSize: '0.72rem' }}>
                      ⚠️ Exceeds Credit Limit of ₹{khataPreview.creditLimit} (can still save if you approve)
                    </div>
                  )}
                  {(!/^[6-9]\d{9}$/.test(customerPhone.replace(/\D/g, '').slice(-10)) ||
                    (!customerName.trim() && !customerLookup?.user?.name && !customerLookup?.khata?.customerName)) && (
                      <div style={{ marginTop: '4px', padding: '4px 8px', borderRadius: '6px', background: '#fef2f2', color: '#b91c1c', fontWeight: 800, fontSize: '0.71rem' }}>
                        ⚠️ Enter 10-digit Mobile Number &amp; Customer Name above to record Khata.
                      </div>
                    )}
                </div>
              </div>
            )}
          </div>

          {/* 🚀 CHECKOUT ACTION BUTTONS */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <button
              type="button"
              disabled={isSubmitting || billItems.length === 0}
              onClick={() => handleCompleteBill({ sendWhatsApp: true })}
              style={{
                width: '100%',
                padding: '13px',
                borderRadius: '12px',
                border: 'none',
                background: billItems.length === 0
                  ? '#94a3b8'
                  : paymentMethod === 'KHATA'
                    ? 'linear-gradient(135deg, #d97706 0%, #b45309 100%)'
                    : 'linear-gradient(135deg, #16a34a 0%, #15803d 100%)',
                color: '#ffffff',
                fontWeight: 900,
                fontSize: '0.92rem',
                cursor: billItems.length === 0 ? 'not-allowed' : 'pointer',
                boxShadow: billItems.length === 0 ? 'none' : '0 6px 18px rgba(22, 163, 74, 0.3)',
              }}
            >
              {isSubmitting
                ? '⏳ Saving Counter Bill…'
                : paymentMethod === 'KHATA'
                  ? (khataSplitEnabled && khataPreview.paidNowNum > 0
                    ? `⚖️ Save Split Bill (₹${khataPreview.paidNowNum} + ₹${khataPreview.addedToKhata} Khata)`
                    : `📒 Save Khata Bill (+₹${totals.finalTotal}) & WhatsApp`)
                  : `📲 Complete & Send WhatsApp Bill (₹${totals.finalTotal})`}
            </button>

            <button
              type="button"
              disabled={isSubmitting || billItems.length === 0}
              onClick={() => handleCompleteBill({ sendWhatsApp: false })}
              style={{
                width: '100%',
                padding: '9px',
                borderRadius: '10px',
                border: '1px solid #cbd5e1',
                background: '#f1f5f9',
                color: '#0f172a',
                fontWeight: 800,
                fontSize: '0.82rem',
                cursor: billItems.length === 0 ? 'not-allowed' : 'pointer',
              }}
            >
              ⚡ Quick Save Bill (Without WhatsApp) [Ctrl+Enter]
            </button>
          </div>
        </div>
      </div>

      {/* ================= 📜 3. RECENT WALK-IN COUNTER BILLS & CRM ================= */}
      <div style={{ background: '#ffffff', borderRadius: '18px', padding: '16px', border: '1px solid #e2e8f0', boxShadow: '0 4px 16px rgba(0,0,0,0.03)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '1rem', color: '#0f172a', fontWeight: 900 }}>
              📜 Recent Walk-in Counter Bills ({posOrders.length})
            </h3>
            <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '2px' }}>
              Storefront Link:{' '}
              <strong style={{ color: '#0f172a', fontFamily: 'monospace' }}>
                {getShopStorefrontUrl(shopData._id, shopData.pincode)}
              </strong>
            </div>
          </div>

          {/* Filter Pills */}
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {[
              { id: 'ALL', label: 'All Bills' },
              { id: 'CASH', label: '💵 Cash' },
              { id: 'UPI', label: '📱 UPI' },
              { id: 'KHATA', label: '📒 Khata' },
              { id: 'CONVERTED', label: '🚀 Converted' },
            ].map(f => {
              const active = recentBillsFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setRecentBillsFilter(f.id)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '999px',
                    border: active ? '1.5px solid #0f172a' : '1px solid #cbd5e1',
                    background: active ? '#0f172a' : '#fff',
                    color: active ? '#fff' : '#475569',
                    fontSize: '0.72rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Search input for bills */}
        <div style={{ marginBottom: '12px' }}>
          <input
            type="text"
            placeholder="Search recent bills by bill #, customer name, phone, or item name…"
            value={recentBillsSearch}
            onChange={(e) => setRecentBillsSearch(e.target.value)}
            style={{
              width: '100%',
              padding: '8px 12px',
              borderRadius: '10px',
              border: '1px solid #cbd5e1',
              fontSize: '0.82rem',
              boxSizing: 'border-box',
            }}
          />
        </div>

        {filteredRecentBills.length === 0 ? (
          <div style={{ padding: '24px', textAlign: 'center', color: '#64748b', fontSize: '0.86rem' }}>
            {recentBillsSearch ? 'No matching bills found.' : 'No counter bills created yet.'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {filteredRecentBills.slice(0, recentBillsLimit).map((po) => {
              const isPendingSync = po._offlineSyncStatus === 'pending' || String(po._id || '').startsWith('pos_');
              const isFailedSync = po._offlineSyncStatus === 'failed';
              const shortId = po.invoiceNumber
                ? po.invoiceNumber
                : (isPendingSync
                  ? (po.offlineRef || 'LOCAL')
                  : String(po._id || '').slice(-5).toUpperCase());
              const custName = po.userId?.name || po.customerName || 'Walk-in Customer';
              const custPhone = po.userId?.phone || po.customerPhone || '';
              const itemCount = Array.isArray(po.items) ? po.items.reduce((s, i) => s + (Number(i?.qty) || 1), 0) : 0;
              const khataMeta = extractKhataMeta(po);
              const isKhataBill = po.paymentMethod === 'KHATA';
              const isKhataSettled = isKhataBill && po.paymentStatus === 'Paid';
              const isSplitKhata = isKhataBill && (Number(po.paidAmount) || 0) > 0 && khataMeta.addedToKhata > 0;
              let payBadgeText = po.paymentMethod || 'CASH';
              let payBadgeBg = po.paymentMethod === 'UPI' ? '#dbeafe' : '#dcfce7';
              let payBadgeFg = po.paymentMethod === 'UPI' ? '#1e40af' : '#15803d';
              if (isKhataSettled) {
                payBadgeText = '✅ KHATA SETTLED';
                payBadgeBg = '#dcfce7';
                payBadgeFg = '#15803d';
              } else if (isSplitKhata) {
                payBadgeText = `⚖️ SPLIT: ₹${po.paidAmount} Paid / ₹${khataMeta.addedToKhata} Khata`;
                payBadgeBg = '#fef3c7';
                payBadgeFg = '#92400e';
              } else if (isKhataBill) {
                payBadgeText = `📒 KHATA DUE (₹${khataMeta.addedToKhata || po.totalAmount})`;
                payBadgeBg = '#fef3c7';
                payBadgeFg = '#92400e';
              }
              return (
                <div
                  key={po._id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '10px',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 900, color: '#0f172a', fontSize: '0.88rem' }}>
                        {po.invoiceNumber ? shortId : `#${shortId}`} • ₹{po.totalAmount}
                      </span>
                      {po.cashierName && po.cashierName !== 'Owner' && (
                        <span style={{ padding: '2px 7px', borderRadius: '999px', fontSize: '0.66rem', fontWeight: 800, background: '#f1f5f9', color: '#334155' }}>
                          👤 {po.cashierName}
                        </span>
                      )}
                      <span style={{
                        padding: '2px 8px',
                        borderRadius: '999px',
                        fontSize: '0.68rem',
                        fontWeight: 800,
                        background: payBadgeBg,
                        color: payBadgeFg,
                      }}>
                        {payBadgeText}
                      </span>
                      {khataMeta.scenario === 'FIRST_KHATA' && (
                        <span style={{ padding: '2px 7px', borderRadius: '999px', fontSize: '0.66rem', fontWeight: 900, background: '#f5f3ff', color: '#6d28d9', border: '1px solid #ddd6fe' }}>
                          🆕 1st Khata
                        </span>
                      )}
                      {po.convertedToOnlineUser && (
                        <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 800, background: '#ecfdf5', color: '#047857', border: '1px solid #6ee7b7' }}>
                          🚀 Converted
                        </span>
                      )}
                      {isFailedSync ? (
                        <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 800, background: '#fee2e2', color: '#b91c1c', border: '1px solid #fca5a5' }} title={po._offlineSyncError || 'Sync failed'}>
                          ⚠️ Sync Failed
                        </span>
                      ) : isPendingSync ? (
                        <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 800, background: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d' }}>
                          ⏳ Pending Sync
                        </span>
                      ) : null}
                      {(po.posReturn?.status === 'void' || /void/i.test(po.status || '')) && (
                        <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 900, background: '#fee2e2', color: '#b91c1c', border: '1px solid #fca5a5' }}>
                          ❌ VOIDED
                        </span>
                      )}
                      {po.posReturn?.status === 'full' && (
                        <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 900, background: '#fee2e2', color: '#b91c1c', border: '1px solid #fca5a5' }}>
                          ↩️ FULL RETURN
                        </span>
                      )}
                      {po.posReturn?.status === 'partial' && (
                        <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 900, background: '#ffedd5', color: '#c2410c', border: '1px solid #fdba74' }}>
                          ↩️ RETURNED ₹{po.posReturn.returnedAmount}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '2px' }}>
                      👤 {custName} {custPhone ? `(${custPhone})` : ''} • {itemCount} units • {new Date(po.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ({new Date(po.createdAt).toLocaleDateString()})
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {(isKhataBill || khataMeta.scenario === 'PAID_WITH_OLD_KHATA') && onOpenKhataBook && custPhone && (
                      <button
                        type="button"
                        onClick={() => onOpenKhataBook(custPhone)}
                        style={{ padding: '6px 9px', borderRadius: '8px', border: '1px solid #f59e0b', background: '#fffbeb', color: '#92400e', fontWeight: 800, fontSize: '0.72rem', cursor: 'pointer' }}
                        title="Open Customer Khata Ledger"
                      >
                        📒 Khata
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        sendBillToCustomerWhatsApp(
                          { ...po, customerPhone: po.customerPhone || po.userId?.phone || '' },
                          shopData,
                          { toast }
                        );
                      }}
                      style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #86efac', background: '#f0fdf4', color: '#15803d', fontWeight: 800, fontSize: '0.74rem', cursor: 'pointer' }}
                      title="Send PDF Bill on WhatsApp"
                    >
                      📲 WhatsApp PDF
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          toast('Generating PDF bill…', 'info');
                          await downloadReceiptPdf(po, shopData);
                          toast('📄 PDF Bill Downloaded!', 'success');
                        } catch {
                          toast('Could not generate PDF bill', 'error');
                        }
                      }}
                      style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#1d4ed8', fontWeight: 800, fontSize: '0.74rem', cursor: 'pointer' }}
                      title="Download Official PDF Receipt"
                    >
                      📄 PDF Bill
                    </button>
                    {!isPendingSync && (
                      <a
                        href={getPublicBillUrl(po._id, shopData._id, shopData.pincode)}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#334155', fontWeight: 800, fontSize: '0.74rem', textDecoration: 'none' }}
                      >
                        🌐 Web Bill
                      </a>
                    )}
                    {po.posReturn?.status !== 'void' && po.posReturn?.status !== 'full' && !/cancel|reject|void/i.test(po.status || '') && (
                      <button
                        type="button"
                        onClick={() => openReturnModal(po)}
                        style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #fdba74', background: '#fff7ed', color: '#c2410c', fontWeight: 800, fontSize: '0.74rem', cursor: 'pointer' }}
                        title="Return, Exchange, or Void this Bill"
                      >
                        ↩️ Return
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPrintingOrder(po)}
                      style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#0f172a', fontWeight: 800, fontSize: '0.74rem', cursor: 'pointer' }}
                    >
                      🖨️ Print
                    </button>
                  </div>
                </div>
              );
            })}

            {filteredRecentBills.length > recentBillsLimit && (
              <button
                type="button"
                onClick={() => setRecentBillsLimit(v => v + 15)}
                style={{ marginTop: '8px', padding: '10px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#fff', color: '#0f172a', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' }}
              >
                Load More Bills ({filteredRecentBills.length - recentBillsLimit} remaining)
              </button>
            )}
          </div>
        )}
      </div>

      {/* ================= 🖨️ THERMAL ROLL PRINT MODAL (58mm / 80mm ESC/POS READY) ================= */}
      {printingOrder && (
        <div
          onClick={() => setPrintingOrder(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.7)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              width: '100%',
              maxWidth: '340px',
              borderRadius: '16px',
              padding: '18px',
              fontFamily: 'monospace',
              boxShadow: '0 25px 60px rgba(0,0,0,0.35)',
              maxHeight: '90vh',
              overflowY: 'auto',
            }}
          >
            {/* Print Container with printable ID */}
            <div id="pos-thermal-print-area">
              <div style={{ textAlign: 'center', borderBottom: '1px dashed #000', paddingBottom: '8px', marginBottom: '8px' }}>
                <div style={{ fontWeight: 900, fontSize: '1.1rem', textTransform: 'uppercase' }}>{shopData.name}</div>
                {shopData.fullAddress && <div style={{ fontSize: '0.74rem' }}>{shopData.fullAddress}</div>}
                <div style={{ fontSize: '0.74rem' }}>Ph: {shopData.phone}</div>
                {shopData.gst && <div style={{ fontSize: '0.72rem' }}>GSTIN: {shopData.gst}</div>}
                {(printingOrder.gstSummary?.mode === 'REGULAR' || (!printingOrder.gstSummary && shopData.gstBillingMode === 'REGULAR')) && (
                  <div style={{ fontSize: '0.72rem', fontWeight: 900, marginTop: '2px' }}>*** TAX INVOICE ***</div>
                )}
                {(printingOrder.gstSummary?.mode === 'COMPOSITION' || (!printingOrder.gstSummary && shopData.gstBillingMode === 'COMPOSITION')) && (
                  <div style={{ fontSize: '0.7rem', fontWeight: 900, marginTop: '2px' }}>BILL OF SUPPLY (COMPOSITION)</div>
                )}
              </div>

              <div style={{ fontSize: '0.74rem', borderBottom: '1px dashed #000', paddingBottom: '6px', marginBottom: '8px' }}>
                <div>
                  Bill {printingOrder.invoiceNumber
                    ? printingOrder.invoiceNumber
                    : `#${(printingOrder._offlineSyncStatus === 'pending' || String(printingOrder._id || '').startsWith('pos_'))
                      ? (printingOrder.offlineRef || 'OFFLINE')
                      : String(printingOrder._id || '').slice(-5).toUpperCase()}`} ({printingOrder.paymentMethod})
                </div>
                {printingOrder.cashierName && <div>Cashier: {printingOrder.cashierName}</div>}
                <div>Date: {new Date(printingOrder.createdAt).toLocaleString()}</div>
                <div>Customer: {printingOrder.customerName || 'Walk-in'} {printingOrder.customerPhone ? `(${printingOrder.customerPhone})` : ''}</div>
              </div>

              {/* Items Table */}
              <div style={{ fontSize: '0.76rem', borderBottom: '1px dashed #000', paddingBottom: '8px', marginBottom: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 900, borderBottom: '1px dotted #ccc', paddingBottom: '3px', marginBottom: '4px' }}>
                  <span>Item</span>
                  <span>Amount</span>
                </div>
                {(printingOrder.items || []).map((it, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
                    <span style={{ maxWidth: '70%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {it.qty}x {it.name}
                    </span>
                    <span>₹{Math.round((Number(it.price) || 0) * (Number(it.qty) || 1) * 100) / 100}</span>
                  </div>
                ))}
              </div>

              {/* Totals Summary */}
              <div style={{ fontSize: '0.82rem', fontWeight: 900, borderBottom: '1px dashed #000', paddingBottom: '8px', marginBottom: '8px' }}>
                {printingOrder.discountAmount > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                    <span>Discount:</span>
                    <span>-₹{printingOrder.discountAmount}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.05rem', marginTop: '4px' }}>
                  <span>GRAND TOTAL:</span>
                  <span>₹{printingOrder.totalAmount}</span>
                </div>
                {printingOrder.gstSummary?.enabled && printingOrder.gstSummary.mode === 'REGULAR' && (
                  <div style={{ fontSize: '0.7rem', fontWeight: 600, marginTop: '5px', borderTop: '1px dotted #94a3b8', paddingTop: '4px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Taxable: ₹{printingOrder.gstSummary.taxableAmount}</span>
                      <span>CGST: ₹{printingOrder.gstSummary.cgstAmount} + SGST: ₹{printingOrder.gstSummary.sgstAmount}</span>
                    </div>
                    {(printingOrder.gstSummary.slabs || []).map((sl, si) => (
                      <div key={si} style={{ fontSize: '0.66rem', color: '#334155' }}>
                        GST {sl.rate}%: Taxbl ₹{sl.taxableAmount} | CGST ₹{sl.cgstAmount} + SGST ₹{sl.sgstAmount}
                      </div>
                    ))}
                  </div>
                )}
                {printingOrder.savingsAmount > 0 && (
                  <div style={{ textAlign: 'center', fontSize: '0.72rem', marginTop: '4px', fontStyle: 'italic' }}>
                    *** You Saved ₹{printingOrder.savingsAmount} on MRP! ***
                  </div>
                )}
              </div>

              {/* KHATA LEDGER BLOCK ON THERMAL PRINT */}
              {(() => {
                const km = extractKhataMeta(printingOrder);
                if (km.scenario === 'NORMAL') return null;
                return (
                  <div style={{ fontSize: '0.74rem', borderBottom: '1px dashed #000', paddingBottom: '8px', marginBottom: '8px' }}>
                    {km.scenario === 'FIRST_KHATA' && (
                      <>
                        <div style={{ fontWeight: 900, textAlign: 'center', marginBottom: '4px' }}>
                          *** NEW KHATA ACCOUNT (FIRST ENTRY) ***
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>Previous Khata:</span>
                          <span>Rs.0</span>
                        </div>
                        {km.paidNow > 0 && (
                          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                            <span>Paid Now ({km.paidVia}):</span>
                            <span>Rs.{km.paidNow}</span>
                          </div>
                        )}
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>Added to Khata:</span>
                          <span>+Rs.{km.addedToKhata}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 900, marginTop: '3px', borderTop: '1px dotted #000', paddingTop: '3px' }}>
                          <span>NET KHATA DUE:</span>
                          <span>Rs.{km.netKhataPayable}</span>
                        </div>
                      </>
                    )}
                    {km.scenario === 'REPEAT_KHATA' && (
                      <>
                        <div style={{ fontWeight: 900, textAlign: 'center', marginBottom: '4px' }}>
                          *** KHATA ACCOUNT SUMMARY ***
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>Previous Pending:</span>
                          <span>Rs.{km.previousBalance}</span>
                        </div>
                        {km.paidNow > 0 && (
                          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                            <span>Paid Now ({km.paidVia}):</span>
                            <span>Rs.{km.paidNow}</span>
                          </div>
                        )}
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>Added This Bill:</span>
                          <span>+Rs.{km.addedToKhata}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 900, marginTop: '3px', borderTop: '1px dotted #000', paddingTop: '3px' }}>
                          <span>{km.isSettled ? 'KHATA SETTLED:' : 'TOTAL KHATA DUE:'}</span>
                          <span>Rs.{km.isSettled ? 0 : km.netKhataPayable}</span>
                        </div>
                      </>
                    )}
                    {km.scenario === 'PAID_WITH_OLD_KHATA' && (
                      <div style={{ textAlign: 'center', fontWeight: 900 }}>
                        NOTE: Prior Unpaid Khata Balance: Rs.{km.previousBalance}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* QR / Online Store Footer */}
              <div style={{ textAlign: 'center', fontSize: '0.72rem', marginBottom: '10px' }}>
                <div>Order Online from {shopData.name}:</div>
                <div style={{ wordBreak: 'break-all', fontWeight: 700, marginTop: '2px' }}>
                  {getShopStorefrontUrl(shopData._id, shopData.pincode)}
                </div>
                <div style={{ marginTop: '4px', fontSize: '0.68rem', color: '#555' }}>
                  Thank you for shopping local! 🙏
                </div>
              </div>
            </div>

            {/* Modal Buttons */}
            <div className="pos-no-print" style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
              <button
                type="button"
                onClick={() => window.print()}
                style={{ flex: 1, padding: '10px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: 900, cursor: 'pointer' }}
              >
                🖨️ Print Now
              </button>
              <button
                type="button"
                onClick={() => setPrintingOrder(null)}
                style={{ padding: '10px 14px', background: '#e2e8f0', color: '#0f172a', border: 'none', borderRadius: '10px', fontWeight: 800, cursor: 'pointer' }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= 📱 FULLSCREEN SCAN-TO-PAY UPI QR MODAL ================= */}
      {showFullscreenUpi && activeUpiAmount > 0 && hasShopUpi && (
        <div
          onClick={() => setShowFullscreenUpi(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.85)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              borderRadius: '24px',
              padding: '28px 24px',
              textAlign: 'center',
              maxWidth: '360px',
              width: '100%',
              boxShadow: '0 25px 60px rgba(0,0,0,0.4)',
            }}
          >
            <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#2563eb', textTransform: 'uppercase', letterSpacing: '0.8px' }}>
              ⚡ Instant UPI Counter Pay
            </div>
            <div style={{ fontSize: '2rem', fontWeight: 900, color: '#0f172a', margin: '4px 0 12px' }}>
              ₹{activeUpiAmount}
            </div>

            <div style={{ background: '#f8fafc', padding: '14px', borderRadius: '16px', border: '2px solid #e2e8f0', display: 'inline-block', marginBottom: '14px' }}>
              <img
                src={`https://api.qrserver.com/v1/create-qr-code/?size=260x260&margin=8&data=${encodeURIComponent(upiIntentUri)}`}
                alt="Dynamic UPI QR"
                style={{ width: '220px', height: '220px', display: 'block' }}
              />
            </div>

            <div style={{ fontSize: '0.82rem', color: '#475569', fontWeight: 700 }}>
              Scan with PhonePe, GPay, Paytm, or BHIM
            </div>
            <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '2px' }}>
              UPI ID: {shopData.upiId}
            </div>

            <button
              type="button"
              onClick={() => setShowFullscreenUpi(false)}
              style={{
                marginTop: '16px',
                width: '100%',
                padding: '12px',
                background: '#0f172a',
                color: '#fff',
                border: 'none',
                borderRadius: '12px',
                fontWeight: 900,
                fontSize: '0.88rem',
                cursor: 'pointer',
              }}
            >
              Done / Close
            </button>
          </div>
        </div>
      )}

      {/* ================= ⌨️ KEYBOARD SHORTCUTS CHEAT SHEET MODAL ================= */}
      {showShortcutsModal && (
        <div
          onClick={() => setShowShortcutsModal(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.7)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              borderRadius: '20px',
              padding: '24px',
              maxWidth: '420px',
              width: '100%',
              boxShadow: '0 25px 60px rgba(0,0,0,0.3)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ margin: 0, fontSize: '1.15rem', color: '#0f172a', fontWeight: 900 }}>
                ⌨️ Counter POS Shortcuts
              </h3>
              <button
                type="button"
                onClick={() => setShowShortcutsModal(false)}
                style={{ border: 'none', background: 'transparent', fontSize: '1.2rem', cursor: 'pointer', color: '#64748b' }}
              >
                ✕
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {[
                { key: 'F2', action: 'Focus Search & Barcode Input' },
                { key: 'F4', action: 'Cycle Payment Mode (Cash → UPI → Khata)' },
                { key: 'F6', action: 'Hold / Park Current Bill (Serve Next Customer)' },
                { key: 'Enter', action: 'Add First Search Result to Bill' },
                { key: 'Ctrl + Enter', action: 'Save Counter Bill (Fast Checkout)' },
                { key: 'Ctrl + Shift + Enter', action: 'Save & Send WhatsApp Bill' },
                { key: 'Escape', action: 'Clear Search or Close Modals' },
                { key: 'USB Gun', action: 'Scan any barcode anytime (Auto-detect)' },
              ].map(s => (
                <div key={s.key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', background: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                  <span style={{ fontSize: '0.84rem', color: '#334155', fontWeight: 600 }}>{s.action}</span>
                  <kbd style={{ background: '#0f172a', color: '#fff', padding: '3px 8px', borderRadius: '6px', fontSize: '0.76rem', fontWeight: 900 }}>{s.key}</kbd>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowShortcutsModal(false)}
              style={{
                marginTop: '16px',
                width: '100%',
                padding: '10px',
                background: '#f1f5f9',
                color: '#0f172a',
                border: '1px solid #cbd5e1',
                borderRadius: '10px',
                fontWeight: 800,
                fontSize: '0.85rem',
                cursor: 'pointer',
              }}
            >
              Got it
            </button>
          </div>
        </div>
      )}

      {/* ================= 💰 INLINE QUICK SETTLE KHATA MODAL ================= */}
      {quickSettleTarget && (
        <div
          onClick={() => setQuickSettleTarget(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.72)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <form
            onSubmit={handleQuickSettleSubmit}
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              borderRadius: '20px',
              padding: '22px',
              maxWidth: '380px',
              width: '100%',
              boxShadow: '0 25px 60px rgba(0,0,0,0.35)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <h3 style={{ margin: 0, fontSize: '1.08rem', color: '#0f172a', fontWeight: 900 }}>
                💰 Collect Old Khata Due
              </h3>
              <button
                type="button"
                onClick={() => setQuickSettleTarget(null)}
                style={{ border: 'none', background: 'transparent', fontSize: '1.15rem', cursor: 'pointer', color: '#64748b' }}
              >
                ✕
              </button>
            </div>
            <div style={{ padding: '10px 12px', borderRadius: '10px', background: '#fffbeb', border: '1px solid #fcd34d', marginBottom: '12px', fontSize: '0.82rem' }}>
              <div style={{ fontWeight: 900, color: '#92400e' }}>
                {quickSettleTarget.customerName} ({quickSettleTarget.customerPhone})
              </div>
              <div style={{ color: '#b45309', fontWeight: 800, marginTop: '2px' }}>
                Total Pending Khata Balance: <strong>₹{quickSettleTarget.currentBalance}</strong>
              </div>
            </div>

            <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: '#334155', marginBottom: '5px' }}>
              Amount Received Today (₹)
            </label>
            <div style={{ display: 'flex', gap: '6px', marginBottom: '10px' }}>
              <input
                type="number"
                min="1"
                step="0.01"
                max={quickSettleTarget.currentBalance}
                value={quickSettleAmt}
                onChange={(e) => setQuickSettleAmt(e.target.value)}
                required
                style={{ flex: 1, padding: '10px 12px', borderRadius: '10px', border: '2px solid #16a34a', fontWeight: 900, fontSize: '1rem' }}
              />
              <button
                type="button"
                onClick={() => setQuickSettleAmt(String(quickSettleTarget.currentBalance))}
                style={{ padding: '0 12px', borderRadius: '10px', border: '1px solid #86efac', background: '#f0fdf4', color: '#15803d', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}
              >
                Full ₹{quickSettleTarget.currentBalance}
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '14px' }}>
              {[
                { id: 'CASH', label: '💵 Cash Received' },
                { id: 'UPI', label: '📱 UPI Received' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setQuickSettleMode(m.id)}
                  style={{
                    padding: '9px',
                    borderRadius: '10px',
                    border: quickSettleMode === m.id ? '2px solid #16a34a' : '1px solid #cbd5e1',
                    background: quickSettleMode === m.id ? '#dcfce7' : '#fff',
                    color: quickSettleMode === m.id ? '#166534' : '#334155',
                    fontWeight: 900,
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={isSettlingKhata}
              style={{
                width: '100%',
                padding: '12px',
                borderRadius: '12px',
                border: 'none',
                background: 'linear-gradient(135deg, #16a34a 0%, #15803d 100%)',
                color: '#fff',
                fontWeight: 900,
                fontSize: '0.92rem',
                cursor: isSettlingKhata ? 'wait' : 'pointer',
              }}
            >
              {isSettlingKhata ? 'Saving Jama Entry…' : `✅ Record ₹${quickSettleAmt || 0} Payment`}
            </button>
          </form>
        </div>
      )}

      <CameraBarcodeModal
        open={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onDetected={(code) => handleBarcodeLookup(code)}
      />

      {/* ================= 🆕 LEARN-AS-YOU-BILL NEW BARCODE MODAL ================= */}
      {learnModal && (
        <div
          onClick={() => setLearnModal(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.72)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <form
            onSubmit={handleSaveLearnedItem}
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              borderRadius: '20px',
              padding: '22px',
              maxWidth: '430px',
              width: '100%',
              boxShadow: '0 25px 60px rgba(0,0,0,0.35)',
              maxHeight: '92vh',
              overflowY: 'auto',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.08rem', color: '#0f172a', fontWeight: 900 }}>
                  🆕 Save New Barcode Item
                </h3>
                <div style={{ fontSize: '0.74rem', color: '#64748b', fontFamily: 'monospace', marginTop: '2px' }}>
                  Barcode: <strong>{learnModal.barcode}</strong>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLearnModal(null)}
                style={{ border: 'none', background: 'transparent', fontSize: '1.15rem', cursor: 'pointer', color: '#64748b' }}
              >
                ✕
              </button>
            </div>

            <div style={{ padding: '8px 10px', borderRadius: '8px', background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e40af', fontSize: '0.74rem', fontWeight: 700, marginBottom: '12px' }}>
              Save once and every future scan adds this item in 1 beep!
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                  Product Name *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="e.g. Amul Taaza Milk / Balaji Wafers"
                  value={learnModal.name}
                  onChange={(e) => setLearnModal(prev => ({ ...prev, name: e.target.value }))}
                  style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontSize: '0.88rem', boxSizing: 'border-box' }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                    Selling Price (₹) *
                  </label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="any"
                    placeholder="e.g. 28"
                    value={learnModal.sellingPrice}
                    onChange={(e) => setLearnModal(prev => ({ ...prev, sellingPrice: e.target.value }))}
                    style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '2px solid #16a34a', fontSize: '0.92rem', fontWeight: 900, boxSizing: 'border-box' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 800, color: '#0f766e', marginBottom: '4px' }}>
                    Cost Price (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="Optional"
                    value={learnModal.purchasePrice || ''}
                    onChange={(e) => setLearnModal(prev => ({ ...prev, purchasePrice: e.target.value }))}
                    style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '1.5px solid #5eead4', fontSize: '0.88rem', fontWeight: 700, boxSizing: 'border-box' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                    MRP (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="Same as price"
                    value={learnModal.mrp}
                    onChange={(e) => setLearnModal(prev => ({ ...prev, mrp: e.target.value }))}
                    style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.88rem', boxSizing: 'border-box' }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                    Pack Size / Weight
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 100g, 500ml"
                    value={learnModal.qnty}
                    onChange={(e) => setLearnModal(prev => ({ ...prev, qnty: e.target.value }))}
                    style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.85rem', boxSizing: 'border-box' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                    Opening Stock Qty
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={learnModal.stockCount}
                    onChange={(e) => setLearnModal(prev => ({ ...prev, stockCount: e.target.value }))}
                    style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.85rem', boxSizing: 'border-box' }}
                  />
                </div>
              </div>

              {shopData?.canRequestCatalogItems !== false && !shopData?.canAddMasterProducts && (
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.76rem', color: '#475569', fontWeight: 700, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(learnModal.submitToAdmin)}
                    onChange={(e) => setLearnModal(prev => ({ ...prev, submitToAdmin: e.target.checked }))}
                  />
                  Also send to Admin for global Master Catalog
                </label>
              )}
            </div>

            <div style={{ display: 'flex', gap: '8px', marginTop: '14px' }}>
              <button
                type="submit"
                disabled={isSavingLearnedItem}
                style={{
                  flex: 1,
                  padding: '11px',
                  borderRadius: '10px',
                  border: 'none',
                  background: 'linear-gradient(135deg, #16a34a 0%, #15803d 100%)',
                  color: '#fff',
                  fontWeight: 900,
                  fontSize: '0.88rem',
                  cursor: isSavingLearnedItem ? 'wait' : 'pointer',
                }}
              >
                {isSavingLearnedItem ? 'Saving…' : '✅ Save & Add to Bill'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const code = learnModal.barcode;
                  setLearnModal(null);
                  setCustomName(`Scanned Item (${code})`);
                  setTimeout(() => customPriceInputRef.current?.focus(), 60);
                }}
                style={{
                  padding: '11px 12px',
                  borderRadius: '10px',
                  border: '1px solid #cbd5e1',
                  background: '#f8fafc',
                  color: '#334155',
                  fontWeight: 800,
                  fontSize: '0.78rem',
                  cursor: 'pointer',
                }}
              >
                Use Once
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= ↩️ SALES RETURN / VOID / EXCHANGE MODAL ================= */}
      {returnTargetOrder && (() => {
        const po = returnTargetOrder;
        const orderItems = Array.isArray(po.items) ? po.items : [];
        const prevRet = Number(po.posReturn?.returnedAmount || 0);
        const maxRemaining = Math.max(0, Math.round(((Number(po.totalAmount) || 0) - prevRet) * 100) / 100);
        const grossSub = orderItems.reduce(
          (s, it) => s + (Number(it.price ?? it.sellingPrice ?? 0) * (Number(it.qty) || 1)),
          0
        );
        let previewRefund = 0;
        if (returnType === 'void') {
          previewRefund = maxRemaining;
        } else {
          orderItems.forEach((it, idx) => {
            const rq = Number(returnQtyMap[idx]?.returnQty || 0);
            if (rq > 0) {
              previewRefund += Number(it.price ?? it.sellingPrice ?? 0) * rq;
            }
          });
          if (grossSub > 0 && Number(po.totalAmount || 0) < grossSub) {
            previewRefund = previewRefund * (Number(po.totalAmount || 0) / grossSub);
          }
          previewRefund = Math.min(maxRemaining, Math.round(previewRefund * 100) / 100);
        }

        return (
          <div
            onClick={() => setReturnTargetOrder(null)}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.72)',
              zIndex: 9999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                background: '#ffffff',
                borderRadius: '20px',
                padding: '22px',
                maxWidth: '470px',
                width: '100%',
                boxShadow: '0 25px 60px rgba(0,0,0,0.35)',
                maxHeight: '92vh',
                overflowY: 'auto',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1.08rem', color: '#0f172a', fontWeight: 900 }}>
                    ↩️ Return / Exchange / Void Bill
                  </h3>
                  <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '2px' }}>
                    Bill #{po.offlineRef || String(po._id || '').slice(-5).toUpperCase()} • Paid ₹{po.totalAmount} ({po.paymentMethod})
                    {prevRet > 0 ? ` • Already Returned: ₹${prevRet}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setReturnTargetOrder(null)}
                  style={{ border: 'none', background: 'transparent', fontSize: '1.15rem', cursor: 'pointer', color: '#64748b' }}
                >
                  ✕
                </button>
              </div>

              {/* Return Mode Toggle */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => setReturnType('partial')}
                  style={{
                    padding: '8px',
                    borderRadius: '10px',
                    border: returnType === 'partial' ? '2px solid #ea580c' : '1px solid #cbd5e1',
                    background: returnType === 'partial' ? '#fff7ed' : '#fff',
                    color: returnType === 'partial' ? '#c2410c' : '#334155',
                    fontWeight: 900,
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                  }}
                >
                  ↩️ Return Selected Items
                </button>
                <button
                  type="button"
                  onClick={() => setReturnType('void')}
                  style={{
                    padding: '8px',
                    borderRadius: '10px',
                    border: returnType === 'void' ? '2px solid #dc2626' : '1px solid #cbd5e1',
                    background: returnType === 'void' ? '#fef2f2' : '#fff',
                    color: returnType === 'void' ? '#b91c1c' : '#334155',
                    fontWeight: 900,
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                  }}
                >
                  ❌ Full Void / Cancel Bill
                </button>
              </div>

              {/* Items List for Partial Return */}
              {returnType === 'partial' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '210px', overflowY: 'auto', marginBottom: '12px' }}>
                  {orderItems.map((it, idx) => {
                    const maxQ = returnQtyMap[idx]?.maxQty || 0;
                    const curQ = returnQtyMap[idx]?.returnQty || 0;
                    const unitP = Number(it.price ?? it.sellingPrice ?? 0);
                    return (
                      <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', padding: '8px 10px', borderRadius: '10px', background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontWeight: 800, fontSize: '0.82rem', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {it.name}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                            ₹{unitP} × {it.qty} billed {maxQ < (Number(it.qty) || 1) ? `(Max return: ${maxQ})` : ''}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <button
                            type="button"
                            disabled={maxQ <= 0 || curQ <= 0}
                            onClick={() => setReturnQtyMap(prev => ({
                              ...prev,
                              [idx]: { ...prev[idx], returnQty: Math.max(0, Math.round((curQ - 1) * 1000) / 1000) },
                            }))}
                            style={{ width: '26px', height: '26px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', fontWeight: 900, cursor: 'pointer' }}
                          >
                            −
                          </button>
                          <input
                            type="number"
                            min="0"
                            max={maxQ}
                            step="any"
                            disabled={maxQ <= 0}
                            value={curQ}
                            onChange={(e) => {
                              const v = Math.min(maxQ, Math.max(0, Number(e.target.value) || 0));
                              setReturnQtyMap(prev => ({ ...prev, [idx]: { ...prev[idx], returnQty: v } }));
                            }}
                            style={{ width: '48px', textAlign: 'center', padding: '4px', borderRadius: '6px', border: '1px solid #cbd5e1', fontWeight: 900, fontSize: '0.82rem' }}
                          />
                          <button
                            type="button"
                            disabled={maxQ <= 0 || curQ >= maxQ}
                            onClick={() => setReturnQtyMap(prev => ({
                              ...prev,
                              [idx]: { ...prev[idx], returnQty: Math.min(maxQ, Math.round((curQ + 1) * 1000) / 1000) },
                            }))}
                            style={{ width: '26px', height: '26px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', fontWeight: 900, cursor: 'pointer' }}
                          >
                            +
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div style={{ padding: '10px 12px', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: '0.8rem', fontWeight: 700, marginBottom: '12px' }}>
                  Full Void marks this entire bill as <strong>Voided ❌</strong>, restores all remaining stock to inventory, and reverses ₹{maxRemaining} from today&apos;s register{po.paymentMethod === 'KHATA' ? ' & customer Khata' : ''}.
                </div>
              )}

              {/* Refund Mode */}
              <div style={{ marginBottom: '10px' }}>
                <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#334155', marginBottom: '5px' }}>
                  Refund / Adjustment Method
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' }}>
                  {[
                    { id: 'CASH', label: '💵 Cash' },
                    { id: 'UPI', label: '📱 UPI' },
                    { id: 'KHATA_ADJUST', label: '📒 Khata' },
                  ].map(rm => (
                    <button
                      key={rm.id}
                      type="button"
                      onClick={() => setReturnRefundMode(rm.id)}
                      style={{
                        padding: '8px 4px',
                        borderRadius: '8px',
                        border: returnRefundMode === rm.id ? '2px solid #0f172a' : '1px solid #cbd5e1',
                        background: returnRefundMode === rm.id ? '#0f172a' : '#fff',
                        color: returnRefundMode === rm.id ? '#fff' : '#334155',
                        fontWeight: 800,
                        fontSize: '0.76rem',
                        cursor: 'pointer',
                      }}
                    >
                      {rm.label}
                    </button>
                  ))}
                </div>
              </div>

              <input
                type="text"
                placeholder="Reason (optional, e.g. Damaged pack, Exchange)"
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem', marginBottom: '12px', boxSizing: 'border-box' }}
              />

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <button
                  type="button"
                  disabled={isProcessingReturn || previewRefund <= 0}
                  onClick={() => handleConfirmReturn({ startExchange: false })}
                  style={{
                    width: '100%',
                    padding: '11px',
                    borderRadius: '10px',
                    border: 'none',
                    background: previewRefund <= 0 ? '#94a3b8' : (returnType === 'void' ? '#dc2626' : '#ea580c'),
                    color: '#fff',
                    fontWeight: 900,
                    fontSize: '0.88rem',
                    cursor: previewRefund <= 0 ? 'not-allowed' : 'pointer',
                  }}
                >
                  {isProcessingReturn
                    ? 'Processing…'
                    : returnType === 'void'
                      ? `❌ Void Bill & Restore Stock (₹${previewRefund})`
                      : `↩️ Confirm Return & Restore Stock (₹${previewRefund})`}
                </button>

                <button
                  type="button"
                  disabled={isProcessingReturn || previewRefund <= 0}
                  onClick={() => handleConfirmReturn({ startExchange: true })}
                  style={{
                    width: '100%',
                    padding: '10px',
                    borderRadius: '10px',
                    border: '1.5px solid #2563eb',
                    background: '#eff6ff',
                    color: '#1d4ed8',
                    fontWeight: 900,
                    fontSize: '0.84rem',
                    cursor: previewRefund <= 0 ? 'not-allowed' : 'pointer',
                  }}
                >
                  🔁 Return &amp; Exchange Into New Bill (-₹{previewRefund} Credit)
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 🧮 DAY-CLOSE CASH REGISTER (Z-REPORT) & PETTY EXPENSES MODAL */}
      {showRegisterModal && (
        <div
          className="pos-no-print"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.72)',
            zIndex: 10050,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
          onClick={() => setShowRegisterModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#fff',
              width: '100%',
              maxWidth: '580px',
              borderRadius: '18px',
              padding: '20px',
              boxShadow: '0 25px 60px rgba(0,0,0,0.35)',
              maxHeight: '92vh',
              overflowY: 'auto',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.12rem', fontWeight: 900, color: '#0f172a' }}>
                  🧮 Day Cash Register &amp; Z-Report
                </h3>
                <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                  Date: <strong>{todayRegister?.dateKey || getIstDateKeyClient()}</strong> • Status:{' '}
                  <strong style={{ color: todayRegister?.status === 'CLOSED' ? '#dc2626' : '#16a34a' }}>
                    {todayRegister?.status === 'CLOSED' ? '🔒 CLOSED' : '🟢 OPEN'}
                  </strong>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  onClick={() => setRegisterModalTab('today')}
                  style={{ padding: '6px 10px', borderRadius: '8px', border: 'none', background: registerModalTab === 'today' ? '#0f172a' : '#f1f5f9', color: registerModalTab === 'today' ? '#fff' : '#334155', fontWeight: 800, fontSize: '0.76rem', cursor: 'pointer' }}
                >
                  Today's Drawer
                </button>
                <button
                  type="button"
                  onClick={() => setRegisterModalTab('history')}
                  style={{ padding: '6px 10px', borderRadius: '8px', border: 'none', background: registerModalTab === 'history' ? '#0f172a' : '#f1f5f9', color: registerModalTab === 'history' ? '#fff' : '#334155', fontWeight: 800, fontSize: '0.76rem', cursor: 'pointer' }}
                >
                  📜 Z-Reports ({registerHistory.length})
                </button>
                <button
                  type="button"
                  onClick={() => setShowRegisterModal(false)}
                  style={{ border: 'none', background: '#f1f5f9', borderRadius: '8px', padding: '6px 10px', cursor: 'pointer', fontWeight: 900 }}
                >
                  ✕
                </button>
              </div>
            </div>

            {registerModalTab === 'today' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {/* 1. Opening Cash Float */}
                <form onSubmit={handleSaveOpeningCash} style={{ display: 'flex', gap: '8px', alignItems: 'center', background: '#f8fafc', padding: '10px 12px', borderRadius: '12px', border: '1px solid #e2e8f0', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.8rem', fontWeight: 800, color: '#334155' }}>🏦 Opening Drawer Cash (₹):</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    disabled={todayRegister?.status === 'CLOSED'}
                    placeholder="e.g. 1000"
                    value={openingCashInput}
                    onChange={(e) => setOpeningCashInput(e.target.value)}
                    style={{ width: '110px', padding: '7px 9px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontWeight: 900, fontSize: '0.88rem' }}
                  />
                  {todayRegister?.status !== 'CLOSED' && (
                    <button
                      type="submit"
                      disabled={isSavingRegister}
                      style={{ padding: '7px 12px', borderRadius: '8px', border: 'none', background: '#0f172a', color: '#fff', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}
                    >
                      Save Float
                    </button>
                  )}
                </form>

                {/* 2. Expected Cash Formula Breakdown */}
                <div style={{ background: 'linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%)', border: '1.5px solid #86efac', borderRadius: '12px', padding: '12px 14px', fontSize: '0.82rem' }}>
                  <div style={{ fontWeight: 900, color: '#166534', marginBottom: '6px' }}>💵 Live Cash Drawer Calculation</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
                    <span>(+) Opening Drawer Cash</span>
                    <strong>₹{drawerStats.openingCash}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
                    <span>(+) Cash Sales Today ({todayStats.count} bills total)</span>
                    <strong>+₹{drawerStats.cashSalesGross}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
                    <span>(+) Cash Khata Collected Today</span>
                    <strong>+₹{drawerStats.cashKhataCollected}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px', color: '#b91c1c' }}>
                    <span>(−) Cash Refunds / Returns</span>
                    <strong>−₹{drawerStats.cashRefundsToday}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', color: '#b91c1c' }}>
                    <span>(−) Cash Petty Expenses</span>
                    <strong>−₹{drawerStats.cashExpenses}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1.5px dashed #16a34a', paddingTop: '6px', fontSize: '1rem', fontWeight: 900, color: '#064e3b' }}>
                    <span>= Expected Cash in Drawer</span>
                    <span>₹{drawerStats.expectedCash}</span>
                  </div>
                  <div style={{ marginTop: '6px', fontSize: '0.73rem', color: '#166534', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                    <span>📱 UPI Sales: ₹{todayStats.upiTotal}</span>
                    <span>📒 Khata Given: ₹{todayStats.khataGivenToday}</span>
                    <span>📱 UPI Khata Collected: ₹{drawerStats.upiKhataCollected}</span>
                    {effectivePerms.canViewProfit && <span>📈 Est. Profit: ₹{todayStats.totalProfitToday}</span>}
                  </div>
                </div>

                {/* 3. Petty Expenses Recorder */}
                <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', padding: '12px' }}>
                  <div style={{ fontWeight: 900, fontSize: '0.84rem', color: '#0f172a', marginBottom: '8px' }}>
                    💸 Petty Counter Expenses (Chai, Ice, Packaging, Porter)
                  </div>
                  {todayRegister?.status !== 'CLOSED' && (
                    <form onSubmit={handleAddPettyExpense} style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '10px' }}>
                      <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                        {['Tea / Snacks', 'Milk / Ice', 'Packaging', 'Porter / Auto', 'Misc'].map(cat => (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => setExpenseForm(prev => ({ ...prev, category: cat, title: prev.title || cat }))}
                            style={{
                              padding: '3px 8px',
                              borderRadius: '999px',
                              border: expenseForm.category === cat ? '1px solid #0f172a' : '1px solid #cbd5e1',
                              background: expenseForm.category === cat ? '#0f172a' : '#f8fafc',
                              color: expenseForm.category === cat ? '#fff' : '#475569',
                              fontSize: '0.7rem',
                              fontWeight: 800,
                              cursor: 'pointer',
                            }}
                          >
                            {cat}
                          </button>
                        ))}
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1.6fr 0.8fr 0.8fr auto', gap: '6px' }}>
                        <input
                          type="text"
                          placeholder="Expense description..."
                          value={expenseForm.title}
                          onChange={(e) => setExpenseForm(prev => ({ ...prev, title: e.target.value }))}
                          style={{ padding: '7px 9px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.8rem' }}
                        />
                        <input
                          type="number"
                          min="1"
                          step="any"
                          placeholder="₹ Amt"
                          value={expenseForm.amount}
                          onChange={(e) => setExpenseForm(prev => ({ ...prev, amount: e.target.value }))}
                          style={{ padding: '7px 9px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem', fontWeight: 800 }}
                        />
                        <select
                          value={expenseForm.paymentMode}
                          onChange={(e) => setExpenseForm(prev => ({ ...prev, paymentMode: e.target.value }))}
                          style={{ padding: '7px 6px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.78rem', fontWeight: 700 }}
                        >
                          <option value="CASH">💵 Cash</option>
                          <option value="UPI">📱 UPI</option>
                        </select>
                        <button
                          type="submit"
                          disabled={isSavingRegister}
                          style={{ padding: '7px 12px', borderRadius: '8px', border: 'none', background: '#dc2626', color: '#fff', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}
                        >
                          + Add
                        </button>
                      </div>
                    </form>
                  )}

                  {drawerStats.expenses.length === 0 ? (
                    <div style={{ fontSize: '0.75rem', color: '#64748b' }}>No petty expenses logged today.</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', maxHeight: '130px', overflowY: 'auto' }}>
                      {drawerStats.expenses.map((ex, i) => (
                        <div key={ex._id || i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.78rem', padding: '5px 8px', background: '#f8fafc', borderRadius: '8px' }}>
                          <span>
                            <strong>{ex.title}</strong> <span style={{ color: '#64748b' }}>({ex.category} • {ex.paymentMode})</span>
                          </span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <strong style={{ color: '#dc2626' }}>−₹{ex.amount}</strong>
                            {todayRegister?.status !== 'CLOSED' && ex._id && (
                              <button
                                type="button"
                                onClick={() => handleDeleteExpense(ex._id)}
                                style={{ border: 'none', background: 'transparent', color: '#94a3b8', cursor: 'pointer', fontWeight: 900 }}
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* 4. Close Day / Z-Report Action */}
                <div style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '12px', padding: '12px' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: '8px', marginBottom: '8px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 800, color: '#334155', marginBottom: '3px' }}>
                        Counted Cash in Drawer (₹)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        disabled={todayRegister?.status === 'CLOSED'}
                        placeholder={String(drawerStats.expectedCash)}
                        value={closingCashInput}
                        onChange={(e) => setClosingCashInput(e.target.value)}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '2px solid #0f172a', fontWeight: 900, fontSize: '0.92rem', boxSizing: 'border-box' }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 800, color: '#334155', marginBottom: '3px' }}>
                        Day Close Remarks
                      </label>
                      <input
                        type="text"
                        disabled={todayRegister?.status === 'CLOSED'}
                        placeholder="Optional handover note..."
                        value={closingNotes}
                        onChange={(e) => setClosingNotes(e.target.value)}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem', boxSizing: 'border-box' }}
                      />
                    </div>
                  </div>

                  {closingCashInput !== '' && (() => {
                    const variance = Math.round(((Number(closingCashInput) || 0) - drawerStats.expectedCash) * 100) / 100;
                    const matched = Math.abs(variance) < 0.01;
                    return (
                      <div style={{
                        padding: '6px 10px',
                        borderRadius: '8px',
                        marginBottom: '10px',
                        fontSize: '0.78rem',
                        fontWeight: 900,
                        background: matched ? '#dcfce7' : (variance < 0 ? '#fee2e2' : '#dbeafe'),
                        color: matched ? '#166534' : (variance < 0 ? '#b91c1c' : '#1e40af'),
                      }}>
                        {matched
                          ? '✅ Drawer Cash Matches Expected Total Exactly!'
                          : variance < 0
                            ? `⚠️ Cash Short by ₹${Math.abs(variance)}`
                            : `ℹ️ Excess Cash by +₹${variance}`}
                      </div>
                    );
                  })()}

                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    {todayRegister?.status === 'CLOSED' ? (
                      <button
                        type="button"
                        onClick={handleReopenRegister}
                        style={{ flex: 1, padding: '10px', borderRadius: '10px', border: '1px solid #f59e0b', background: '#fffbeb', color: '#92400e', fontWeight: 900, fontSize: '0.84rem', cursor: 'pointer' }}
                      >
                        🔓 Reopen Register
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isSavingRegister}
                        onClick={handleCloseDayRegister}
                        style={{ flex: 1, padding: '10px', borderRadius: '10px', border: 'none', background: '#0f172a', color: '#fff', fontWeight: 900, fontSize: '0.84rem', cursor: 'pointer' }}
                      >
                        🔒 Close Day &amp; Save Z-Report
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handlePrintZReport}
                      style={{ padding: '10px 14px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#fff', color: '#0f172a', fontWeight: 900, fontSize: '0.84rem', cursor: 'pointer' }}
                    >
                      🖨️ Print Z-Report
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '62vh', overflowY: 'auto' }}>
                {registerHistory.length === 0 ? (
                  <div style={{ padding: '24px', textAlign: 'center', color: '#64748b', fontSize: '0.84rem' }}>
                    No past register sessions saved yet.
                  </div>
                ) : registerHistory.map((sess) => (
                  <div key={sess._id || sess.dateKey} style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#f8fafc', fontSize: '0.8rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 900, color: '#0f172a' }}>
                      <span>📅 {sess.dateKey} ({sess.status})</span>
                      <span>Expected ₹{sess.expectedCash || 0} • Counted ₹{sess.actualClosingCash ?? '—'}</span>
                    </div>
                    <div style={{ fontSize: '0.73rem', color: '#475569', marginTop: '3px', display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                      <span>Variance: <strong style={{ color: (sess.cashVariance || 0) < 0 ? '#dc2626' : '#16a34a' }}>{(sess.cashVariance || 0) >= 0 ? '+' : ''}₹{sess.cashVariance || 0}</strong></span>
                      <span>Opening: ₹{sess.openingCash || 0}</span>
                      {sess.closingSummary?.cashSales != null && <span>Cash Sales: ₹{sess.closingSummary.cashSales}</span>}
                      {sess.closingSummary?.upiSales != null && <span>UPI: ₹{sess.closingSummary.upiSales}</span>}
                      {effectivePerms.canViewProfit && sess.closingSummary?.netProfit != null && <span>Profit: ₹{sess.closingSummary.netProfit}</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 👥 CASHIER / STAFF PIN SWITCHER & PERMISSIONS MODAL */}
      {showStaffModal && (
        <div
          className="pos-no-print"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.72)',
            zIndex: 10060,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
          onClick={() => setShowStaffModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#fff',
              width: '100%',
              maxWidth: '520px',
              borderRadius: '18px',
              padding: '20px',
              boxShadow: '0 25px 60px rgba(0,0,0,0.35)',
              maxHeight: '90vh',
              overflowY: 'auto',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 900, color: '#0f172a' }}>
                👥 Counter Operator &amp; Staff PINs
              </h3>
              <button
                type="button"
                onClick={() => setShowStaffModal(false)}
                style={{ border: 'none', background: '#f1f5f9', borderRadius: '8px', padding: '5px 10px', cursor: 'pointer', fontWeight: 900 }}
              >
                ✕
              </button>
            </div>

            <div style={{ display: 'flex', gap: '8px', marginBottom: '14px' }}>
              <button
                type="button"
                onClick={() => setStaffModalTab('switch')}
                style={{ flex: 1, padding: '8px', borderRadius: '9px', border: 'none', background: staffModalTab === 'switch' ? '#0f172a' : '#f1f5f9', color: staffModalTab === 'switch' ? '#fff' : '#334155', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' }}
              >
                🔄 Switch Operator
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!isOwnerMode) {
                    requestOwnerOverride('Enter Owner PIN to Manage Staff', () => setStaffModalTab('manage'));
                  } else {
                    setStaffModalTab('manage');
                  }
                }}
                style={{ flex: 1, padding: '8px', borderRadius: '9px', border: 'none', background: staffModalTab === 'manage' ? '#0f172a' : '#f1f5f9', color: staffModalTab === 'manage' ? '#fff' : '#334155', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' }}
              >
                ⚙️ Manage Staff &amp; Owner PIN
              </button>
            </div>

            {staffModalTab === 'switch' ? (
              <div>
                <div style={{ fontSize: '0.78rem', color: '#475569', marginBottom: '10px' }}>
                  Active Operator: <strong style={{ color: '#0f172a' }}>{isOwnerMode ? '👑 Owner (Full Control)' : `👤 ${effectivePerms.cashierName} (${effectivePerms.role})`}</strong>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(145px, 1fr))', gap: '8px', marginBottom: '12px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!ownerPinSet) {
                        setActiveCashier(null);
                        setShowStaffModal(false);
                        toast('👑 Switched to Owner Mode');
                      } else {
                        setSwitchTarget('OWNER');
                        setSwitchPinInput('');
                      }
                    }}
                    style={{
                      padding: '10px',
                      borderRadius: '10px',
                      border: isOwnerMode ? '2px solid #7c3aed' : '1px solid #cbd5e1',
                      background: isOwnerMode ? '#f5f3ff' : '#fff',
                      textAlign: 'left',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ fontWeight: 900, fontSize: '0.84rem', color: '#0f172a' }}>👑 Owner</div>
                    <div style={{ fontSize: '0.7rem', color: '#64748b' }}>{ownerPinSet ? '🔐 PIN Protected' : 'Full Access'}</div>
                  </button>

                  {posStaffList.filter(s => s.isActive !== false).map(s => (
                    <button
                      key={s._id}
                      type="button"
                      onClick={() => {
                        setSwitchTarget(s);
                        setSwitchPinInput('');
                      }}
                      style={{
                        padding: '10px',
                        borderRadius: '10px',
                        border: String(resolvedActiveStaff?._id) === String(s._id) ? '2px solid #ea580c' : '1px solid #cbd5e1',
                        background: String(resolvedActiveStaff?._id) === String(s._id) ? '#fff7ed' : '#fff',
                        textAlign: 'left',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ fontWeight: 900, fontSize: '0.84rem', color: '#0f172a' }}>👤 {s.name}</div>
                      <div style={{ fontSize: '0.7rem', color: '#64748b' }}>{s.role} • Max Disc ₹{s.maxDiscountAmount}</div>
                    </button>
                  ))}
                </div>

                {switchTarget && (
                  <form onSubmit={handleConfirmSwitchCashier} style={{ background: '#f8fafc', padding: '12px', borderRadius: '12px', border: '1.5px solid #0f172a', display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: '0.76rem', fontWeight: 800, marginBottom: '4px' }}>
                        Enter PIN for {switchTarget === 'OWNER' ? '👑 Owner' : `👤 ${switchTarget.name}`}:
                      </div>
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={6}
                        autoFocus
                        placeholder="4-6 digit PIN"
                        value={switchPinInput}
                        onChange={(e) => setSwitchPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontWeight: 900, fontSize: '1rem', letterSpacing: '4px', boxSizing: 'border-box' }}
                      />
                    </div>
                    <button
                      type="submit"
                      style={{ padding: '10px 14px', borderRadius: '8px', border: 'none', background: '#16a34a', color: '#fff', fontWeight: 900, cursor: 'pointer', marginTop: '18px' }}
                    >
                      Unlock
                    </button>
                  </form>
                )}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {/* Owner PIN Config */}
                <form onSubmit={handleSaveOwnerPin} style={{ background: '#f5f3ff', border: '1px solid #ddd6fe', borderRadius: '12px', padding: '12px' }}>
                  <div style={{ fontWeight: 900, fontSize: '0.82rem', color: '#5b21b6', marginBottom: '6px' }}>
                    🔐 Owner Master PIN {ownerPinSet ? '(Currently Active)' : '(Recommended when hiring Cashiers)'}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: ownerPinSet ? '1fr 1fr auto' : '1fr auto', gap: '6px' }}>
                    {ownerPinSet && (
                      <input
                        type="password"
                        inputMode="numeric"
                        placeholder="Current PIN"
                        value={ownerPinForm.currentPin}
                        onChange={(e) => setOwnerPinForm(prev => ({ ...prev, currentPin: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
                        style={{ padding: '7px 9px', borderRadius: '8px', border: '1px solid #c4b5fd', fontSize: '0.82rem' }}
                      />
                    )}
                    <input
                      type="password"
                      inputMode="numeric"
                      placeholder={ownerPinSet ? 'New 4-6 digit PIN (blank clears)' : 'Set 4-6 digit Owner PIN'}
                      value={ownerPinForm.newPin}
                      onChange={(e) => setOwnerPinForm(prev => ({ ...prev, newPin: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
                      style={{ padding: '7px 9px', borderRadius: '8px', border: '1px solid #c4b5fd', fontSize: '0.82rem' }}
                    />
                    <button
                      type="submit"
                      disabled={isSavingStaff}
                      style={{ padding: '7px 12px', borderRadius: '8px', border: 'none', background: '#6d28d9', color: '#fff', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}
                    >
                      Save PIN
                    </button>
                  </div>
                </form>

                {/* Add Staff Form */}
                <form onSubmit={handleCreatePosStaff} style={{ border: '1px solid #e2e8f0', borderRadius: '12px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ fontWeight: 900, fontSize: '0.82rem', color: '#0f172a' }}>➕ Add Cashier / Manager</div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr 0.8fr', gap: '6px' }}>
                    <input
                      type="text"
                      required
                      placeholder="Staff Name"
                      value={newStaffForm.name}
                      onChange={(e) => setNewStaffForm(prev => ({ ...prev, name: e.target.value }))}
                      style={{ padding: '7px 9px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem' }}
                    />
                    <select
                      value={newStaffForm.role}
                      onChange={(e) => setNewStaffForm(prev => ({ ...prev, role: e.target.value }))}
                      style={{ padding: '7px 6px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.8rem', fontWeight: 700 }}
                    >
                      <option value="CASHIER">Cashier</option>
                      <option value="MANAGER">Manager</option>
                    </select>
                    <input
                      type="password"
                      inputMode="numeric"
                      required
                      placeholder="4-6 digit PIN"
                      value={newStaffForm.pin}
                      onChange={(e) => setNewStaffForm(prev => ({ ...prev, pin: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
                      style={{ padding: '7px 9px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.82rem' }}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', fontSize: '0.74rem', alignItems: 'center' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 700 }}>
                      Max Disc ₹:
                      <input
                        type="number"
                        min="0"
                        value={newStaffForm.maxDiscountAmount}
                        onChange={(e) => setNewStaffForm(prev => ({ ...prev, maxDiscountAmount: e.target.value }))}
                        style={{ width: '60px', padding: '3px 6px', borderRadius: '6px', border: '1px solid #cbd5e1' }}
                      />
                    </label>
                    <label><input type="checkbox" checked={newStaffForm.canEditPrice} onChange={(e) => setNewStaffForm(prev => ({ ...prev, canEditPrice: e.target.checked }))} /> Edit Price</label>
                    <label><input type="checkbox" checked={newStaffForm.canVoidOrReturn} onChange={(e) => setNewStaffForm(prev => ({ ...prev, canVoidOrReturn: e.target.checked }))} /> Return/Void</label>
                    <label><input type="checkbox" checked={newStaffForm.canViewProfit} onChange={(e) => setNewStaffForm(prev => ({ ...prev, canViewProfit: e.target.checked }))} /> View Profit</label>
                    <label><input type="checkbox" checked={newStaffForm.canCloseRegister} onChange={(e) => setNewStaffForm(prev => ({ ...prev, canCloseRegister: e.target.checked }))} /> Close Drawer</label>
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {ownerPinSet && (
                      <input
                        type="password"
                        inputMode="numeric"
                        required
                        placeholder="Verify Owner PIN"
                        value={newStaffForm.ownerPin}
                        onChange={(e) => setNewStaffForm(prev => ({ ...prev, ownerPin: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
                        style={{ flex: 1, padding: '7px 9px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.8rem' }}
                      />
                    )}
                    <button
                      type="submit"
                      disabled={isSavingStaff}
                      style={{ flex: 1, padding: '8px', borderRadius: '8px', border: 'none', background: '#16a34a', color: '#fff', fontWeight: 900, fontSize: '0.8rem', cursor: 'pointer' }}
                    >
                      Save Staff Member
                    </button>
                  </div>
                </form>

                {/* Existing Staff List */}
                {posStaffList.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {posStaffList.map(s => (
                      <div key={s._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', borderRadius: '10px', background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: '0.78rem' }}>
                        <div>
                          <strong>{s.name}</strong> ({s.role}) • Max Disc ₹{s.maxDiscountAmount}
                          <div style={{ fontSize: '0.68rem', color: '#64748b' }}>
                            {[
                              s.canEditPrice ? 'Price Edit' : null,
                              s.canVoidOrReturn ? 'Return/Void' : null,
                              s.canViewProfit ? 'Profit' : null,
                              s.canCloseRegister ? 'Close Drawer' : null,
                            ].filter(Boolean).join(' • ') || 'Restricted Billing Only'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeletePosStaff(s._id)}
                          style={{ border: 'none', background: '#fee2e2', color: '#b91c1c', borderRadius: '6px', padding: '4px 8px', fontWeight: 800, fontSize: '0.72rem', cursor: 'pointer' }}
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 🔐 OWNER PIN OVERRIDE MODAL */}
      {ownerOverridePrompt && (
        <div
          className="pos-no-print"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.78)',
            zIndex: 10070,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
          onClick={() => setOwnerOverridePrompt(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (!shopData?._id) return;
              if (hashPosPinLocal(shopData._id, ownerOverridePrompt.pin) === ownerPosPinHash) {
                const cb = ownerOverridePrompt.onSuccess;
                setOwnerOverridePrompt(null);
                cb?.();
              } else {
                toast('Invalid Owner Master PIN', 'error');
              }
            }}
            style={{
              background: '#fff',
              width: '100%',
              maxWidth: '360px',
              borderRadius: '16px',
              padding: '20px',
              boxShadow: '0 25px 60px rgba(0,0,0,0.4)',
            }}
          >
            <h4 style={{ margin: '0 0 6px', fontSize: '1rem', fontWeight: 900, color: '#0f172a' }}>
              🔐 Owner PIN Required
            </h4>
            <div style={{ fontSize: '0.8rem', color: '#475569', marginBottom: '12px' }}>
              {ownerOverridePrompt.title}
            </div>
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              maxLength={6}
              placeholder="Enter Owner PIN"
              value={ownerOverridePrompt.pin}
              onChange={(e) => setOwnerOverridePrompt(prev => ({ ...prev, pin: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
              style={{ width: '100%', padding: '10px 12px', borderRadius: '10px', border: '2px solid #7c3aed', fontWeight: 900, fontSize: '1.1rem', letterSpacing: '5px', textAlign: 'center', boxSizing: 'border-box', marginBottom: '12px' }}
            />
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="submit"
                style={{ flex: 1, padding: '10px', borderRadius: '10px', border: 'none', background: '#6d28d9', color: '#fff', fontWeight: 900, cursor: 'pointer' }}
              >
                Authorize
              </button>
              <button
                type="button"
                onClick={() => setOwnerOverridePrompt(null)}
                style={{ padding: '10px 14px', borderRadius: '10px', border: 'none', background: '#f1f5f9', color: '#334155', fontWeight: 800, cursor: 'pointer' }}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* STRICT THERMAL ROLL PRINT STYLES & RESPONSIVE PC WORKSPACE */}
      <style>{`
        .pos-workspace-grid {
          display: grid;
          grid-template-columns: 1fr;
          gap: 16px;
          align-items: start;
        }
        @media (min-width: 900px) {
          .pos-workspace-grid {
            grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
          }
          .pos-workspace-grid.pos-grid-minimized {
            grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.35fr);
          }
        }
        @media (min-width: 1280px) {
          .pos-product-grid {
            max-height: 360px !important;
          }
        }
        @media print {
          body * {
            visibility: hidden !important;
          }
          #pos-thermal-print-area, #pos-thermal-print-area * {
            visibility: visible !important;
          }
          #pos-thermal-print-area {
            position: fixed !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            max-width: 300px !important;
            margin: 0 auto !important;
            padding: 8px !important;
            background: #ffffff !important;
            color: #000000 !important;
          }
          .pos-no-print {
            display: none !important;
          }
        }
      `}</style>
    </div>
  );
}
