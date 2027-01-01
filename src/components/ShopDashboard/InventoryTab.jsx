import React, { useState, useMemo, useEffect, useRef, useCallback, useDeferredValue } from 'react';
import Fuse from 'fuse.js';
import { useToast, useConfirm, usePrompt } from '../../ui/DialogProvider.jsx';
import { cdnImage } from '../../utils/cloudinaryUrl.js';
import { shopFetch } from '../../utils/api.js';
import { resolveItemGstMeta, GST_SLABS } from '../../utils/gstCalculator.js';
import {
  cleanAndStemQuery,
  expandQueryTokens,
  detectCategoryIntent,
  scoreProduct,
} from '../../utils/grocerySearchEngine.js';
import CameraBarcodeModal from './CameraBarcodeModal.jsx';
import SubCategorySelect from '../ui/SubCategorySelect.jsx';
import BrandSelect from '../ui/BrandSelect.jsx';
import { CANONICAL_CATEGORIES } from '../../utils/adminProductHelpers.js';

const BASE_URL = (import.meta.env.VITE_API_BASE || "https://darkslategrey-snail-415133.hostingersite.com");

const REQUEST_CATEGORIES = CANONICAL_CATEGORIES;

export default function InventoryTab({
  shopData,
  masterCatalog,
  isCatalogLoading = false,
  catalogError = null,
  isInventoryLoading = false,
  handleInventoryUpdate,
  handleInventoryRemove,
  handleGlobalMrpUpdate,
  onInventoryRefresh,
  onShopUpdated,
  fetchMasterCatalog,
  masterCatalogTotal = 0,
}) {
  const toast = useToast();
  const confirmDialog = useConfirm();
  const askForValue = usePrompt();
  // --- STATES FOR SEARCH & EDITING ---
  const [searchMaster, setSearchMaster] = useState("");
  const [searchInventoryInput, setSearchInventoryInput] = useState("");
  const deferredInventorySearch = useDeferredValue(searchInventoryInput);
  const inventorySearchInputRef = useRef(null);
  const [inventoryFilter, setInventoryFilter] = useState("all"); // 'all' | 'featured' | 'outOfStock'
  const [visibleCount, setVisibleCount] = useState(30);
  const [isUpdatingRank, setIsUpdatingRank] = useState(false);
  const [isAddProductsOpen, setIsAddProductsOpen] = useState(false);

  useEffect(() => {
    setVisibleCount(30);
  }, [inventoryFilter, deferredInventorySearch]);

  // States for Inline Price, Cost Price, Stock Count & MRP Editing
  const [editingId, setEditingId] = useState(null);
  const [tempPrice, setTempPrice] = useState("");
  const [editingCostId, setEditingCostId] = useState(null);
  const [tempPurchasePrice, setTempPurchasePrice] = useState("");
  const [editingStockId, setEditingStockId] = useState(null);
  const [tempStockCount, setTempStockCount] = useState("");
  const [editingExpiryId, setEditingExpiryId] = useState(null);
  const [tempExpiryDate, setTempExpiryDate] = useState("");
  const [editingGstId, setEditingGstId] = useState(null);
  const [tempGstRate, setTempGstRate] = useState("");
  const [tempHsnCode, setTempHsnCode] = useState("");
  const [isSavingInventoryMode, setIsSavingInventoryMode] = useState(false);
  const [editingMrpId, setEditingMrpId] = useState(null);
  const [tempMrp, setTempMrp] = useState("");
  const [isSavingMrp, setIsSavingMrp] = useState(false);
  const [addingId, setAddingId] = useState(null);

  const inventoryMode = shopData?.inventoryMode || 'manual';
  const isStockCountMode = inventoryMode === 'stock_count';

  const handleToggleInventoryMode = async (nextMode) => {
    if (!shopData?._id || isSavingInventoryMode || nextMode === inventoryMode) return;
    setIsSavingInventoryMode(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}`, {
        method: "PATCH",
        body: JSON.stringify({ inventoryMode: nextMode }),
      });
      const updated = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(updated.error || "Could not update inventory mode", "error");
        return;
      }
      if (onShopUpdated) onShopUpdated(updated);
      toast(
        nextMode === 'stock_count'
          ? "📊 Auto Stock Count Mode enabled! POS & Accepted online orders will deduct stock."
          : "🟢 Manual Stock Mode enabled (In Stock / Out of Stock toggle)."
      );
    } catch {
      toast("Network error updating inventory mode", "error");
    } finally {
      setIsSavingInventoryMode(false);
    }
  };

  const canEditMrp = shopData?.canEditMrp !== false;
  const canRequestCatalog = shopData?.canRequestCatalogItems !== false;
  const canReassignBarcode = shopData?.canReassignBarcode === true;

  // 🚀 STATE FOR BULK IMPORT
  const [isImporting, setIsImporting] = useState(false);

  // 📝 STATE FOR CUSTOM PRODUCT
  const CATEGORIES = CANONICAL_CATEGORIES;
  const initialProductForm = { name: "", brand: "", category: "", mrp: "", qnty: "", emoji: "", image: "", barcode: "" };
  const [newProductForm, setNewProductForm] = useState(initialProductForm);
  const [isCreatingProduct, setIsCreatingProduct] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);

  // ⚖️ STATE FOR PRODUCT VARIANT MODAL
  const [variantModalProduct, setVariantModalProduct] = useState(null);
  const [variantForm, setVariantForm] = useState({ qnty: "", mrp: "", sellingPrice: "", name: "", barcode: "" });
  const [isSubmittingVariant, setIsSubmittingVariant] = useState(false);

  const handleOpenVariantModal = (p, prefillBarcode = "") => {
    const autoBarcode = String(
      prefillBarcode || (scanResult?.status === 'unlinked' ? scanResult.barcode : "") || ""
    ).trim();
    setVariantModalProduct(p);
    setVariantForm({
      qnty: "",
      mrp: p.mrp ? String(p.mrp) : "",
      sellingPrice: p.mrp ? String(p.mrp) : "",
      name: p.name || "",
      barcode: autoBarcode
    });
  };

  const handleVariantQntyChange = (newQnty) => {
    setVariantForm(prev => {
      let updatedName = prev.name;
      if (variantModalProduct) {
        const base = variantModalProduct.name || "";
        const oldQ = variantModalProduct.qnty || "";
        if (oldQ && base.toLowerCase().includes(oldQ.toLowerCase())) {
          updatedName = base.replace(new RegExp(oldQ.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), newQnty);
        } else if (newQnty) {
          updatedName = `${base} ${newQnty}`.trim();
        }
      }
      return { ...prev, qnty: newQnty, name: updatedName };
    });
  };

  const handleSubmitVariant = async (e) => {
    e.preventDefault();
    if (!variantForm.qnty.trim()) {
      return toast("Please enter pack size or quantity (e.g. 35g, 500ml)", "error");
    }
    const sellPrice = Number(variantForm.sellingPrice);
    if (!Number.isFinite(sellPrice) || sellPrice <= 0) {
      return toast("Please enter a valid selling price", "error");
    }
    setIsSubmittingVariant(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/add-variant`, {
        method: "POST",
        body: JSON.stringify({
          baseProductId: variantModalProduct._id,
          qnty: variantForm.qnty.trim(),
          mrp: Number(variantForm.mrp) || sellPrice,
          sellingPrice: sellPrice,
          name: variantForm.name.trim() || variantModalProduct.name,
          barcode: variantForm.barcode.trim()
        })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to add variant");
      }
      toast(`Added ${variantForm.qnty} pack to your store!`);
      const savedBarcode = variantForm.barcode.trim();
      setVariantModalProduct(null);
      if (scanResult?.status === 'unlinked' && savedBarcode && savedBarcode === scanResult.barcode) {
        setScanResult(null);
        setBarcodeInput("");
        setSelectedLinkProduct(null);
        setLinkSearchQuery("");
      }
      if (onInventoryRefresh) await onInventoryRefresh();
      if (fetchMasterCatalog) await fetchMasterCatalog();
    } catch (err) {
      console.error(err);
      toast(err.message, "error");
    } finally {
      setIsSubmittingVariant(false);
    }
  };

  const uploadProductImageFile = async (file, onUrl, setUploadingFlag) => {
    if (!file) return;
    setUploadingFlag(true);
    const formData = new FormData();
    formData.append("image", file);
    try {
      const res = await shopFetch(shopData, "/master-products/upload-image", {
        method: "POST",
        body: formData
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Upload failed");
      }
      const data = await res.json();
      onUrl(data.url);
      toast("Image uploaded successfully!");
    } catch (err) {
      console.error(err);
      toast(err.message, "error");
    } finally {
      setUploadingFlag(false);
    }
  };

  const handleImageUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await uploadProductImageFile(
      file,
      (url) => setNewProductForm(prev => ({ ...prev, image: url })),
      setIsUploadingImage
    );
    e.target.value = null;
  };

  const handleCreateMasterProduct = async (e) => {
    e.preventDefault();
    try {
      const res = await shopFetch(shopData, `/master-products`, {
        method: "POST",
        body: JSON.stringify(newProductForm),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        return toast(errData.error || "Failed to create custom product", 'error');
      }

      const createdProduct = await res.json();
      toast("Custom product added to Master Catalog and your Store!");
      setNewProductForm(initialProductForm);
      setIsCreatingProduct(false);

      if (fetchMasterCatalog) await fetchMasterCatalog();

      // Auto-add to inventory
      if (createdProduct && createdProduct._id) {
        await handleInventoryUpdate(createdProduct._id, createdProduct.mrp, true, undefined, undefined, createdProduct);
      }
    } catch (err) {
      console.error(err);
      toast("Failed to save custom product.", 'error');
    }
  };

  // 🛡️ SAFETY NETS
  const rawInventory = shopData?.inventory || [];
  const safeInventory = useMemo(() => {
    return rawInventory.filter(i => i && i.product && typeof i.product === 'object' && i.product._id);
  }, [rawInventory]);
  const safeCatalog = masterCatalog || [];

  // --- DATA CALCULATIONS ---
  const shopProductIdSet = useMemo(() => {
    return new Set(safeInventory.map(i => String(i.product?._id || i.product || '')));
  }, [safeInventory]);

  // --- PAGINATED REMAINING CATALOG ITEMS (50 per page, infinite scroll) ---
  const [availableItems, setAvailableItems] = useState([]);
  const [loadedMasterQuery, setLoadedMasterQuery] = useState("");
  const [availablePage, setAvailablePage] = useState(1);
  const [availableHasMore, setAvailableHasMore] = useState(false);
  const [unfilteredMissingTotal, setUnfilteredMissingTotal] = useState(null);
  const [filteredMissingTotal, setFilteredMissingTotal] = useState(0);
  const [isLoadingAvailable, setIsLoadingAvailable] = useState(false);
  const [isLoadingMoreAvailable, setIsLoadingMoreAvailable] = useState(false);
  const [availableError, setAvailableError] = useState(null);
  const [locallyAddedIds, setLocallyAddedIds] = useState(() => new Set());
  const availableReqIdRef = useRef(0);
  const availableAbortRef = useRef(null);
  const initialUnfilteredRef = useRef(null);
  const knownCatalogMapRef = useRef(new Map());
  const loadingMoreRef = useRef(false);
  const availableScrollRef = useRef(null);

  // Keep an in-memory map of all seen MasterProducts for 0ms instant pre-filtering while typing
  useEffect(() => {
    for (const m of safeCatalog) {
      if (m && m._id) knownCatalogMapRef.current.set(String(m._id), m);
    }
    for (const m of availableItems) {
      if (m && m._id) knownCatalogMapRef.current.set(String(m._id), m);
    }
  }, [safeCatalog, availableItems]);

  const shopId = shopData?._id;
  const shopSessionToken = shopData?.sessionToken;

  const fetchAvailableProducts = useCallback(async ({ page = 1, q = "", append = false, background = false } = {}) => {
    if (!shopId) return;
    if (append && loadingMoreRef.current) return;

    const reqId = ++availableReqIdRef.current;
    if (!append && availableAbortRef.current) {
      availableAbortRef.current.abort();
    }
    const controller = !append ? new AbortController() : null;
    if (controller) availableAbortRef.current = controller;

    if (append) {
      loadingMoreRef.current = true;
      setIsLoadingMoreAvailable(true);
    } else {
      loadingMoreRef.current = false;
      if (!background) setIsLoadingAvailable(true);
      setAvailableError(null);
    }

    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: '50',
      });
      if (q) params.set('q', q);

      const res = await shopFetch(
        { sessionToken: shopSessionToken },
        `/shops/${shopId}/available-master-products?${params.toString()}`,
        controller ? { signal: controller.signal } : {}
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      if (reqId !== availableReqIdRef.current) return;

      const items = Array.isArray(data?.items) ? data.items : [];
      setAvailableItems(prev => {
        if (!append) return items;
        const seen = new Set(prev.map(p => String(p._id)));
        const next = [...prev];
        for (const item of items) {
          if (item?._id && !seen.has(String(item._id))) {
            seen.add(String(item._id));
            next.push(item);
          }
        }
        return next;
      });
      if (!append) setLoadedMasterQuery(q);
      setAvailablePage(data?.page || page);
      setAvailableHasMore(Boolean(data?.hasMore));
      const totalMissing = typeof data?.totalMissing === 'number' ? data.totalMissing : items.length;
      setFilteredMissingTotal(totalMissing);
      if (!q) {
        setUnfilteredMissingTotal(totalMissing);
        if (!append) {
          setLocallyAddedIds(new Set());
          initialUnfilteredRef.current = {
            items,
            hasMore: Boolean(data?.hasMore),
            totalMissing,
          };
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError') return;
      if (reqId !== availableReqIdRef.current) return;
      if (!append && !background) {
        setAvailableError(err.message || 'Failed to load remaining products');
      } else if (append) {
        toast(err.message || 'Failed to load more products', 'error');
      }
    } finally {
      if (append) loadingMoreRef.current = false;
      if (reqId === availableReqIdRef.current) {
        setIsLoadingAvailable(false);
        setIsLoadingMoreAvailable(false);
      }
    }
  }, [shopId, shopSessionToken, toast]);

  useEffect(() => {
    if (!isAddProductsOpen) return;
    const q = searchMaster.trim();

    // Restore cached page 1 instantly (0ms) when opening or clearing search, then refresh quietly
    if (!q && initialUnfilteredRef.current) {
      const cached = initialUnfilteredRef.current;
      setAvailableItems(cached.items);
      setAvailablePage(1);
      setAvailableHasMore(cached.hasMore);
      setFilteredMissingTotal(cached.totalMissing);
      setLoadedMasterQuery("");
      setIsLoadingAvailable(false);
      setAvailableError(null);
      if (availableScrollRef.current) {
        availableScrollRef.current.scrollTop = 0;
      }
      fetchAvailableProducts({ page: 1, q: "", append: false, background: true });
      return;
    }

    const delay = q ? 120 : 0;
    if (q) setIsLoadingAvailable(true);
    const timer = setTimeout(() => {
      if (availableScrollRef.current) {
        availableScrollRef.current.scrollTop = 0;
      }
      fetchAvailableProducts({ page: 1, q, append: false });
    }, delay);
    return () => clearTimeout(timer);
  }, [isAddProductsOpen, searchMaster, fetchAvailableProducts]);

  useEffect(() => {
    return () => {
      if (availableAbortRef.current) availableAbortRef.current.abort();
    };
  }, []);

  const availableToAdd = useMemo(() => {
    return safeCatalog.filter(m => m && !shopProductIdSet.has(String(m._id)));
  }, [safeCatalog, shopProductIdSet]);

  const instantLocalAvailableMatches = useMemo(() => {
    const q = searchMaster.trim();
    if (!q || loadedMasterQuery === q) return [];
    const { tokens } = cleanAndStemQuery(q);
    if (tokens.length === 0) return [];
    const expanded = expandQueryTokens(tokens);
    const intent = detectCategoryIntent(tokens);

    const scored = [];
    for (const m of knownCatalogMapRef.current.values()) {
      if (!m || !m._id) continue;
      const idStr = String(m._id);
      if (shopProductIdSet.has(idStr) || locallyAddedIds.has(idStr)) continue;
      const sc = scoreProduct(m, q, tokens, expanded, intent);
      if (sc > 0) scored.push({ item: m, score: sc });
    }
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.item.name || '').localeCompare(b.item.name || '');
    });
    return scored.slice(0, 50).map(s => s.item);
  }, [searchMaster, loadedMasterQuery, shopProductIdSet, locallyAddedIds]);

  const displayedAvailable = useMemo(() => {
    const q = searchMaster.trim();
    if (q && loadedMasterQuery !== q) {
      return instantLocalAvailableMatches;
    }
    return availableItems.filter(
      m => m && m._id && !shopProductIdSet.has(String(m._id)) && !locallyAddedIds.has(String(m._id))
    );
  }, [searchMaster, loadedMasterQuery, instantLocalAvailableMatches, availableItems, shopProductIdSet, locallyAddedIds]);

  const remainingCatalogCount = unfilteredMissingTotal !== null
    ? Math.max(0, unfilteredMissingTotal - locallyAddedIds.size)
    : (masterCatalogTotal > 0
      ? Math.max(0, masterCatalogTotal - shopProductIdSet.size)
      : availableToAdd.length);

  // Auto-load next page if adding items reduced visible cards below viewport fill
  useEffect(() => {
    if (
      isAddProductsOpen &&
      availableHasMore &&
      !isLoadingAvailable &&
      !isLoadingMoreAvailable &&
      loadedMasterQuery === searchMaster.trim() &&
      displayedAvailable.length > 0 &&
      displayedAvailable.length < 15
    ) {
      fetchAvailableProducts({
        page: availablePage + 1,
        q: searchMaster.trim(),
        append: true,
      });
    }
  }, [
    isAddProductsOpen,
    availableHasMore,
    isLoadingAvailable,
    isLoadingMoreAvailable,
    loadedMasterQuery,
    displayedAvailable.length,
    availablePage,
    searchMaster,
    fetchAvailableProducts,
  ]);

  const handleAvailableScroll = (e) => {
    if (!availableHasMore || isLoadingAvailable || isLoadingMoreAvailable) return;
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) {
      fetchAvailableProducts({
        page: availablePage + 1,
        q: searchMaster.trim(),
        append: true,
      });
    }
  };

  // ⚡ FUZZY + HINGLISH + RELEVANCE-RANKED INVENTORY SEARCH WITH FILTER TABS
  const inventoryFuse = useMemo(() => {
    const fusePool = safeInventory.length > 3500 ? safeInventory.slice(0, 3500) : safeInventory;
    return new Fuse(fusePool, {
      keys: [
        { name: 'product.name', weight: 0.45 },
        { name: 'product.brand', weight: 0.2 },
        { name: 'product.qnty', weight: 0.12 },
        { name: 'product.searchTags', weight: 0.13 },
        { name: 'product.category', weight: 0.05 },
        { name: 'product.subCategory', weight: 0.05 },
        { name: 'product.barcode', weight: 0.2 },
      ],
      threshold: 0.36,
      ignoreLocation: true,
    });
  }, [safeInventory]);

  const filteredInventory = useMemo(() => {
    let list = safeInventory;
    if (inventoryFilter === 'featured') {
      list = list.filter(i => i.isFeatured);
      // Sort featured items by featuredRank (lowest rank first, e.g. 1, 2, 3...)
      list = [...list].sort((a, b) => (Number(a.featuredRank ?? 999)) - (Number(b.featuredRank ?? 999)));
    } else if (inventoryFilter === 'outOfStock') {
      list = list.filter(i => !i.inStock);
    } else if (inventoryFilter === 'lowStock') {
      list = list.filter(i => Number(i.stockCount || 0) > 0 && Number(i.stockCount || 0) <= Number(i.minStockLevel ?? 5));
    } else if (inventoryFilter === 'expiringSoon') {
      const cutoff = Date.now() + 30 * 24 * 60 * 60 * 1000;
      list = list.filter(i => {
        if (!i.expiryDate) return false;
        const ms = new Date(i.expiryDate).getTime();
        return !Number.isNaN(ms) && ms <= cutoff;
      }).sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime());
    }

    const rawQ = deferredInventorySearch.trim();
    if (!rawQ) return list;

    const { cleanString, tokens } = cleanAndStemQuery(rawQ);
    const expandedTokens = expandQueryTokens(tokens);
    const categoryIntent = detectCategoryIntent(tokens);

    const scored = [];
    const seenIds = new Set();

    // 1. Exact, stemmed, pack-size, Hinglish synonym & category-intent scoring
    for (const item of list) {
      const p = item.product;
      const score = scoreProduct(
        { ...p, inStock: item.inStock, isFeatured: item.isFeatured },
        rawQ,
        tokens,
        expandedTokens,
        categoryIntent
      );
      if (score > 0) {
        seenIds.add(String(p._id));
        scored.push({ item, score });
      }
    }

    // 2. Fuzzy typo tolerance fallback via Fuse.js (e.g. "magi", "colgat", "buiscuit")
    if (scored.length < 15 && rawQ.length >= 2 && inventoryFuse) {
      const fuseResults = inventoryFuse.search(cleanString || rawQ);
      for (const r of fuseResults) {
        const invItem = r.item;
        const pid = invItem?.product?._id ? String(invItem.product._id) : '';
        if (!pid || seenIds.has(pid)) continue;
        if (inventoryFilter === 'featured' && !invItem.isFeatured) continue;
        if (inventoryFilter === 'outOfStock' && invItem.inStock) continue;
        seenIds.add(pid);
        const fuzzyScore = Math.max(1, Math.round((1 - (r.score || 0.4)) * 45) + (invItem.inStock ? 20 : 0));
        scored.push({ item: invItem, score: fuzzyScore });
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.item.product?.name || '').localeCompare(b.item.product?.name || '');
    });

    return scored.map(s => s.item);
  }, [safeInventory, inventoryFilter, deferredInventorySearch, inventoryFuse]);

  const featuredCount = useMemo(() => safeInventory.filter(i => i.isFeatured).length, [safeInventory]);
  const outOfStockCount = useMemo(() => safeInventory.filter(i => !i.inStock).length, [safeInventory]);
  const lowStockCount = useMemo(
    () => safeInventory.filter(i => Number(i.stockCount || 0) > 0 && Number(i.stockCount || 0) <= Number(i.minStockLevel ?? 5)).length,
    [safeInventory]
  );
  const expiringSoonCount = useMemo(() => {
    const cutoff = Date.now() + 30 * 24 * 60 * 60 * 1000;
    return safeInventory.filter(i => {
      if (!i.expiryDate) return false;
      const ms = new Date(i.expiryDate).getTime();
      return !Number.isNaN(ms) && ms <= cutoff;
    }).length;
  }, [safeInventory]);

  // 🔫 BARCODE SCANNER (USB/BLUETOOTH GUN + PHONE CAMERA + FULL-DB LOOKUP + SCAN-TO-LINK + SEND-TO-ADMIN)
  const [scannerListening, setScannerListening] = useState(true);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isLookingUpBarcode, setIsLookingUpBarcode] = useState(false);
  const [barcodeInput, setBarcodeInput] = useState("");
  const [scanResult, setScanResult] = useState(null);
  const [scanPriceInput, setScanPriceInput] = useState("");
  const [scanMrpInput, setScanMrpInput] = useState("");
  const [linkSearchQuery, setLinkSearchQuery] = useState("");
  const [linkSearchResults, setLinkSearchResults] = useState([]);
  const [isSearchingLinkCandidates, setIsSearchingLinkCandidates] = useState(false);
  const [selectedLinkProduct, setSelectedLinkProduct] = useState(null);
  const [isLinkingBarcode, setIsLinkingBarcode] = useState(false);
  const [isReassigningBarcode, setIsReassigningBarcode] = useState(false);

  // 📩 SEND MISSING ITEM + BARCODE TO ADMIN
  const initialAdminReqForm = {
    name: "", brand: "", category: "", subCategory: "",
    mrp: "", qnty: "", barcode: "", emoji: "", image: "", notes: ""
  };
  const [isAdminRequestOpen, setIsAdminRequestOpen] = useState(false);
  const [adminReqForm, setAdminReqForm] = useState(initialAdminReqForm);
  const [isSubmittingAdminReq, setIsSubmittingAdminReq] = useState(false);
  const [isUploadingAdminReqImg, setIsUploadingAdminReqImg] = useState(false);
  const [showMyRequests, setShowMyRequests] = useState(false);
  const [myCatalogRequests, setMyCatalogRequests] = useState([]);
  const [isLoadingMyRequests, setIsLoadingMyRequests] = useState(false);

  const fetchMyCatalogRequests = useCallback(async () => {
    if (!shopData?._id) return;
    setIsLoadingMyRequests(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/catalog-requests`);
      if (res.ok) {
        const data = await res.json();
        setMyCatalogRequests(Array.isArray(data) ? data : []);
      }
    } catch {
      /* ignore */
    } finally {
      setIsLoadingMyRequests(false);
    }
  }, [shopData]);

  useEffect(() => {
    if (showMyRequests) {
      fetchMyCatalogRequests();
    }
  }, [showMyRequests, fetchMyCatalogRequests]);

  const handleOpenSendToAdmin = (prefillBarcode = "") => {
    setAdminReqForm({ ...initialAdminReqForm, barcode: String(prefillBarcode || "").trim() });
    setIsAdminRequestOpen(true);
  };

  const handleSubmitAdminCatalogRequest = async (e) => {
    e.preventDefault();
    if (isSubmittingAdminReq) return;
    if (!adminReqForm.name.trim()) {
      return toast("Please enter product name", "error");
    }
    const mrpNum = Number(adminReqForm.mrp);
    if (!Number.isFinite(mrpNum) || mrpNum <= 0) {
      return toast("Please enter a valid MRP", "error");
    }
    setIsSubmittingAdminReq(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/catalog-requests`, {
        method: "POST",
        body: JSON.stringify({
          ...adminReqForm,
          name: adminReqForm.name.trim(),
          brand: adminReqForm.brand.trim(),
          category: adminReqForm.category.trim(),
          subCategory: adminReqForm.subCategory.trim(),
          qnty: adminReqForm.qnty.trim(),
          barcode: adminReqForm.barcode.trim(),
          emoji: adminReqForm.emoji.trim(),
          image: adminReqForm.image.trim(),
          notes: adminReqForm.notes.trim(),
          mrp: mrpNum,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.existingProduct) {
        toast(data.error || "Barcode already exists in Master Catalog!", "warn");
        setScanPriceInput(String(data.existingProduct.mrp ?? ""));
        setScanMrpInput(String(data.existingProduct.mrp ?? ""));
        setScanResult({
          status: 'in_catalog',
          barcode: data.existingProduct.barcode || adminReqForm.barcode.trim(),
          invItem: null,
          masterItem: data.existingProduct,
        });
        setIsAdminRequestOpen(false);
        return;
      }
      if (!res.ok) {
        toast(data.error || "Failed to send request to Admin", "error");
        return;
      }
      toast("📩 Sent to Admin! Once Admin approves, it will appear in the Master Catalog.");
      setAdminReqForm(initialAdminReqForm);
      setIsAdminRequestOpen(false);
      setScanResult(null);
      setBarcodeInput("");
      if (showMyRequests) fetchMyCatalogRequests();
    } catch {
      toast("Network error while sending request", "error");
    } finally {
      setIsSubmittingAdminReq(false);
    }
  };

  const playScannerBeep = (isSuccess = true) => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = isSuccess ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(isSuccess ? 920 : 340, ctx.currentTime);
      gain.gain.setValueAtTime(0.14, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + (isSuccess ? 0.09 : 0.22));
    } catch { /* ignore */ }
  };

  const handleBarcodeLookup = async (rawCode) => {
    const code = String(rawCode || "").trim();
    if (!code) return;
    if (code.length < 3) {
      toast("Barcode must be at least 3 characters", "warn");
      return;
    }
    setBarcodeInput(code);
    setSelectedLinkProduct(null);
    setLinkSearchQuery("");
    setLinkSearchResults([]);
    setIsReassigningBarcode(false);
    setIsLookingUpBarcode(true);

    try {
      const res = await shopFetch(
        shopData,
        `/shops/${shopData._id}/barcode-lookup?code=${encodeURIComponent(code)}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || "Barcode lookup failed", "error");
        setIsLookingUpBarcode(false);
        return;
      }

      if (data.status === 'in_shop' && data.invItem) {
        playScannerBeep(true);
        const masterMrp = data.masterItem?.mrp ?? data.invItem?.product?.mrp ?? "";
        setScanPriceInput(String(data.invItem.sellingPrice ?? masterMrp ?? ""));
        setScanMrpInput(String(masterMrp));
        setScanResult({
          status: 'in_shop',
          barcode: code,
          invItem: data.invItem,
          masterItem: data.masterItem || data.invItem.product,
        });
      } else if (data.status === 'in_catalog' && data.masterItem) {
        playScannerBeep(true);
        setScanPriceInput(String(data.masterItem.mrp ?? ""));
        setScanMrpInput(String(data.masterItem.mrp ?? ""));
        setScanResult({
          status: 'in_catalog',
          barcode: code,
          invItem: null,
          masterItem: data.masterItem,
        });
      } else {
        playScannerBeep(false);
        setScanPriceInput("");
        setScanMrpInput("");
        setScanResult({
          status: 'unlinked',
          barcode: code,
          invItem: null,
          masterItem: null,
        });
      }
    } catch {
      toast("Network error while checking barcode", "error");
    } finally {
      setIsLookingUpBarcode(false);
    }
  };

  useEffect(() => {
    if (!shopData?.canUseBarcodeScanner || !scannerListening) return;
    let buffer = "";
    let lastKeyTime = 0;

    const onKeyDown = (e) => {
      const tag = (e.target?.tagName || "").toUpperCase();
      const isInputFocused = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (isInputFocused) return;

      const now = Date.now();
      if (now - lastKeyTime > 80) {
        buffer = "";
      }
      lastKeyTime = now;

      if (e.key === "Enter") {
        if (buffer.length >= 4) {
          e.preventDefault();
          const scanned = buffer;
          buffer = "";
          handleBarcodeLookup(scanned);
        }
        return;
      }

      if (e.key && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        buffer += e.key;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [shopData?.canUseBarcodeScanner, scannerListening, shopData?._id]);

  // Search full Master Catalog DB when linking an unrecognized barcode or reassigning a wrong barcode
  useEffect(() => {
    if ((scanResult?.status !== 'unlinked' && !isReassigningBarcode) || selectedLinkProduct) return;
    const q = linkSearchQuery.trim();
    if (q.length < 2) {
      setLinkSearchResults([]);
      setIsSearchingLinkCandidates(false);
      return;
    }

    let cancelled = false;
    setIsSearchingLinkCandidates(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`${BASE_URL}/master-products?q=${encodeURIComponent(q)}&limit=24`);
        if (!res.ok) throw new Error('Search failed');
        const data = await res.json();
        const items = Array.isArray(data) ? data : (data?.items || []);
        if (!cancelled) setLinkSearchResults(items);
      } catch {
        if (!cancelled) setLinkSearchResults([]);
      } finally {
        if (!cancelled) setIsSearchingLinkCandidates(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [linkSearchQuery, scanResult?.status, isReassigningBarcode, selectedLinkProduct]);

  const handleUnlinkWrongBarcode = async () => {
    if (!scanResult?.barcode || !canReassignBarcode || isLinkingBarcode) return;
    const ok = await confirmDialog({
      title: 'Unlink Wrong Barcode',
      message: `Remove barcode "${scanResult.barcode}" from "${scanResult.masterItem?.name || 'this product'}"? You can then link it to the right product.`,
      confirmText: 'Unlink Barcode',
    });
    if (!ok) return;
    setIsLinkingBarcode(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/barcode-unlink`, {
        method: 'POST',
        body: JSON.stringify({
          barcode: scanResult.barcode,
          productId: scanResult.masterItem?._id || '',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Failed to unlink barcode', 'error');
      } else {
        toast(`🔓 Unlinked barcode "${scanResult.barcode}" from "${scanResult.masterItem?.name}"!`);
        setIsReassigningBarcode(false);
        setSelectedLinkProduct(null);
        setLinkSearchQuery('');
        setScanResult({
          status: 'unlinked',
          barcode: scanResult.barcode,
          invItem: null,
          masterItem: null,
        });
        if (fetchMasterCatalog) await fetchMasterCatalog();
      }
    } catch {
      toast('Network error while unlinking barcode', 'error');
    } finally {
      setIsLinkingBarcode(false);
    }
  };

  const handleLinkBarcodeAndAdd = async () => {
    if (!scanResult?.barcode || !selectedLinkProduct?._id) return;
    const priceNum = Number(scanPriceInput || selectedLinkProduct.mrp || 0);
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      toast("Please enter a valid selling price (₹)", "error");
      return;
    }
    if (isReassigningBarcode) {
      const ok = await confirmDialog({
        title: 'Replace Barcode Product',
        message: `Move barcode "${scanResult.barcode}" from "${scanResult.masterItem?.name || 'existing item'}" → "${selectedLinkProduct.name}" (${selectedLinkProduct.qnty || '-'}) and add to your store at ₹${priceNum}?`,
        confirmText: 'Replace & Link',
      });
      if (!ok) return;
    }
    setIsLinkingBarcode(true);
    try {
      if (
        canEditMrp &&
        handleGlobalMrpUpdate &&
        scanMrpInput !== "" &&
        Number(scanMrpInput) > 0 &&
        Number(scanMrpInput) !== Number(selectedLinkProduct.mrp)
      ) {
        await handleGlobalMrpUpdate(selectedLinkProduct._id, Number(scanMrpInput));
      }

      const res = await shopFetch(shopData, `/shops/${shopData._id}/barcode-link`, {
        method: "POST",
        body: JSON.stringify({
          barcode: scanResult.barcode,
          productId: selectedLinkProduct._id,
          sellingPrice: priceNum,
          inStock: true,
          forceReassign: isReassigningBarcode && canReassignBarcode,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.existingProduct) {
        toast(data.error || "Barcode already belongs to another product!", "warn");
        setScanPriceInput(String(data.existingProduct.mrp ?? ""));
        setScanMrpInput(String(data.existingProduct.mrp ?? ""));
        setScanResult({
          status: 'in_catalog',
          barcode: data.existingProduct.barcode || scanResult.barcode,
          invItem: null,
          masterItem: data.existingProduct,
        });
        setSelectedLinkProduct(null);
        setLinkSearchQuery("");
        setIsReassigningBarcode(false);
      } else if (!res.ok) {
        toast(data.error || "Failed to link barcode", "error");
      } else {
        toast(
          isReassigningBarcode
            ? `🔄 Replaced barcode ${scanResult.barcode} → "${selectedLinkProduct.name}" & added to store at ₹${priceNum}!`
            : `🔗 Linked barcode ${scanResult.barcode} to "${selectedLinkProduct.name}" & added to store at ₹${priceNum}!`
        );
        if (fetchMasterCatalog) await fetchMasterCatalog();
        if (onInventoryRefresh) await onInventoryRefresh();
        setScanResult(null);
        setBarcodeInput("");
        setSelectedLinkProduct(null);
        setLinkSearchQuery("");
        setIsReassigningBarcode(false);
      }
    } catch {
      toast("Network error while linking barcode", "error");
    }
    setIsLinkingBarcode(false);
  };

  // ⭐ FEATURED DIRECT RANK SETTER WITH AUTO-SHIFT (Rank 1 shifts old #1 to #2, etc.)
  const handleSetDirectRank = async (item, targetRankNumber) => {
    const featuredList = [...safeInventory.filter(i => i.isFeatured)].sort((a, b) => (Number(a.featuredRank ?? 999)) - (Number(b.featuredRank ?? 999)));
    const currentIndex = featuredList.findIndex(f => f.product._id === item.product._id);
    if (currentIndex === -1) return;

    const targetRank = Math.max(1, Math.min(Number(targetRankNumber) || 1, featuredList.length));
    const targetIndex = targetRank - 1;
    if (targetIndex === currentIndex) return;

    // Remove item from its current position and insert at new target position
    const [moved] = featuredList.splice(currentIndex, 1);
    featuredList.splice(targetIndex, 0, moved);

    // Re-assign ranks 1..N so all below targetRank shift down by 1
    const ranksPayload = featuredList.map((f, idx) => ({
      productId: f.product._id,
      featuredRank: idx + 1
    }));

    setIsUpdatingRank(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/inventory/featured-ranks`, {
        method: 'POST',
        body: JSON.stringify({ ranks: ranksPayload })
      });
      if (res.ok) {
        toast(`Set "${item.product.name}" to Rank #${targetRank}! ⭐`);
        if (onInventoryRefresh) await onInventoryRefresh();
      } else {
        const err = await res.json().catch(() => ({}));
        toast(err.error || 'Failed to update rank', 'error');
      }
    } catch (e) {
      toast('Network error', 'error');
    } finally {
      setIsUpdatingRank(false);
    }
  };

  // ⭐ FEATURED RANK REORDER HANDLER (Step Up/Down)
  const handleMoveRank = async (item, direction) => {
    const featuredList = [...safeInventory.filter(i => i.isFeatured)].sort((a, b) => (Number(a.featuredRank ?? 999)) - (Number(b.featuredRank ?? 999)));
    const currentIndex = featuredList.findIndex(f => f.product._id === item.product._id);
    if (currentIndex === -1) return;
    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= featuredList.length) return;

    // Swap items in featuredList
    const [moved] = featuredList.splice(currentIndex, 1);
    featuredList.splice(targetIndex, 0, moved);

    // Re-assign ranks 1..N
    const ranksPayload = featuredList.map((f, idx) => ({
      productId: f.product._id,
      featuredRank: idx + 1
    }));

    setIsUpdatingRank(true);
    try {
      const res = await shopFetch(shopData, `/shops/${shopData._id}/inventory/featured-ranks`, {
        method: 'POST',
        body: JSON.stringify({ ranks: ranksPayload })
      });
      if (res.ok) {
        toast(`Moved "${item.product.name}" to Rank #${targetIndex + 1}! ⭐`);
        if (onInventoryRefresh) await onInventoryRefresh();
      } else {
        const err = await res.json().catch(() => ({}));
        toast(err.error || 'Failed to update rank', 'error');
      }
    } catch (e) {
      toast('Network error', 'error');
    } finally {
      setIsUpdatingRank(false);
    }
  };

  // ==========================================
  // ⚡ DYNAMIC BULK IMPORT FUNCTION
  // ==========================================
  const handleBulkImport = async () => {
    const shopId = shopData?._id;
    if (!shopId) {
      toast("Shop ID is missing!", 'error');
      return;
    }

    // 1. Ask the admin for a discount percentage
    const discountInput = await askForValue({
      title: 'Bulk Import Discount',
      message: 'Enter the discount percentage to apply to ALL master products (e.g., 5 for 5% off, or 0 for full MRP).',
      defaultValue: '5',
      placeholder: '0 - 100',
      inputMode: 'numeric',
      confirmText: 'Continue',
    });

    if (discountInput === null) return; // user cancelled

    const discountPercent = Number(discountInput);
    if (isNaN(discountPercent) || discountPercent < 0 || discountPercent > 100) {
      toast("Please enter a valid number between 0 and 100.", 'warn');
      return;
    }

    const confirmImport = await confirmDialog({
      title: 'Wipe & re-import inventory?',
      message: `This will erase your current inventory and import ALL master products at a ${discountPercent}% discount. This cannot be undone.`,
      confirmText: 'Yes, replace inventory',
      cancelText: 'Cancel',
      danger: true,
    });
    if (!confirmImport) return;

    setIsImporting(true);
    try {
      const response = await shopFetch(shopData, `/shops/${shopId}/bulk-import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ discountPercent: discountPercent })
      });

      const data = await response.json();
      if (response.ok) {
        toast(data.message || 'Inventory imported!');
        setAvailableItems([]);
        setAvailableHasMore(false);
        setUnfilteredMissingTotal(0);
        setFilteredMissingTotal(0);
        if (onInventoryRefresh) await onInventoryRefresh();
      } else {
        toast(data.error || 'Import failed', 'error');
      }
    } catch (err) {
      toast("Network error. Could not reach the server.", 'error');
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div style={{ paddingBottom: '30px', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
        <h3 style={{ margin: 0, color: '#0f172a', fontSize: '1.3rem', fontWeight: '800' }}>📦 Store Inventory</h3>
        <div style={{ fontSize: '0.85rem', color: '#64748b', backgroundColor: '#f1f5f9', padding: '6px 12px', borderRadius: '20px', fontWeight: 'bold' }}>
          {filteredInventory.length} Items Live
        </div>
      </div>

      {/* ========================================= */}
      {/* 🔫 BARCODE SCANNER (GUN + CAMERA + FULL DB + SCAN-TO-LINK) */}
      {shopData?.canUseBarcodeScanner && (
        <div style={{ marginBottom: '22px', padding: '16px', backgroundColor: '#eff6ff', borderRadius: '16px', border: '1.5px solid #93c5fd', boxShadow: '0 4px 12px rgba(37, 99, 235, 0.08)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
            <div>
              <h4 style={{ margin: 0, color: '#1e3a8a', fontSize: '1.05rem', fontWeight: 900, display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span>🔫 Barcode Scanner</span>
                <span style={{ fontSize: '0.7rem', padding: '2px 8px', borderRadius: '999px', backgroundColor: scannerListening ? '#dcfce7' : '#f1f5f9', color: scannerListening ? '#15803d' : '#64748b', border: scannerListening ? '1px solid #86efac' : '1px solid #cbd5e1' }}>
                  {scannerListening ? '🟢 USB/Bluetooth Gun Ready' : '⏸️ Gun Paused'}
                </span>
              </h4>
              <div style={{ fontSize: '0.78rem', color: '#3b82f6', fontWeight: 600, marginTop: '3px' }}>
                Scan with your phone camera, pull trigger on your barcode gun, or enter a barcode to check the entire database.
              </div>
            </div>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setIsCameraOpen(true)}
                style={{ padding: '7px 12px', borderRadius: '8px', border: 'none', backgroundColor: '#0284c7', color: '#fff', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer', boxShadow: '0 2px 6px rgba(2,132,199,0.25)' }}
              >
                📷 Phone Camera Scan
              </button>
              <button
                type="button"
                onClick={() => {
                  setInventoryFilter('all');
                  setSearchInventoryInput('loose');
                  toast('Filtering Loose / Unpacked items');
                }}
                style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', backgroundColor: '#fff', color: '#334155', fontWeight: 700, fontSize: '0.76rem', cursor: 'pointer' }}
                title="Quickly filter loose/unbranded items without barcodes"
              >
                🌾 Loose Items
              </button>
              <button
                type="button"
                onClick={() => setScannerListening(prev => !prev)}
                style={{ padding: '6px 12px', borderRadius: '8px', border: 'none', backgroundColor: scannerListening ? '#1e3a8a' : '#64748b', color: '#fff', fontWeight: 800, fontSize: '0.76rem', cursor: 'pointer' }}
              >
                {scannerListening ? '⏸️ Pause Gun' : '▶️ Resume Gun'}
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <input
              type="text"
              placeholder="Scan with gun / camera or type barcode (e.g. 8901058851250) & press Enter..."
              value={barcodeInput}
              onChange={(e) => setBarcodeInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleBarcodeLookup(barcodeInput);
                }
              }}
              style={{ ...searchInputStyle, flex: 1, minWidth: '180px', marginBottom: 0, border: '1.5px solid #60a5fa' }}
            />
            <button
              type="button"
              disabled={isLookingUpBarcode}
              onClick={() => handleBarcodeLookup(barcodeInput)}
              style={{ padding: '10px 16px', backgroundColor: '#2563eb', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: 800, fontSize: '0.88rem', cursor: isLookingUpBarcode ? 'wait' : 'pointer', flexShrink: 0 }}
            >
              {isLookingUpBarcode ? '⏳ Checking DB...' : '🔍 Scan / Lookup'}
            </button>
            {(barcodeInput || scanResult) && (
              <button
                type="button"
                onClick={() => { setBarcodeInput(''); setScanResult(null); setSelectedLinkProduct(null); setLinkSearchQuery(''); setLinkSearchResults([]); setIsReassigningBarcode(false); }}
                style={{ padding: '10px 12px', backgroundColor: '#fff', color: '#64748b', border: '1px solid #cbd5e1', borderRadius: '10px', fontWeight: 800, cursor: 'pointer' }}
              >
                ✕
              </button>
            )}
          </div>

          {/* 🎯 CASE 1: BARCODE FOUND IN THIS SHOP'S INVENTORY */}
          {scanResult?.status === 'in_shop' && scanResult.invItem && !isReassigningBarcode && (
            <div style={{ marginTop: '12px', backgroundColor: '#fff', borderRadius: '12px', padding: '14px', border: '2px solid #22c55e', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div style={{ width: '50px', height: '50px', borderRadius: '10px', backgroundColor: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '22px' }}>
                  {scanResult.masterItem?.image ? <img src={cdnImage(scanResult.masterItem.image, 120)} style={{ maxWidth: '42px', maxHeight: '42px', objectFit: 'contain' }} alt="" /> : (scanResult.masterItem?.emoji || '📦')}
                </div>
                <div>
                  <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#16a34a', textTransform: 'uppercase' }}>
                    ✅ In Your Store • Barcode: {scanResult.barcode}
                  </div>
                  <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.98rem' }}>{scanResult.masterItem?.name}</div>
                  <div style={{ fontSize: '0.78rem', color: '#64748b', fontWeight: 600 }}>
                    {scanResult.masterItem?.qnty} • MRP ₹{scanResult.masterItem?.mrp}
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                {canEditMrp && handleGlobalMrpUpdate && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <span style={{ fontWeight: 800, color: '#92400e', fontSize: '0.85rem' }}>MRP ₹</span>
                    <input
                      type="number"
                      value={scanMrpInput}
                      onChange={(e) => setScanMrpInput(e.target.value)}
                      style={{ width: '74px', padding: '8px', borderRadius: '8px', border: '2px solid #f59e0b', fontWeight: 800, fontSize: '0.9rem' }}
                      title="Edit global Master Catalog MRP"
                    />
                  </div>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ fontWeight: 800, color: '#0f172a' }}>Selling ₹</span>
                  <input
                    type="number"
                    value={scanPriceInput}
                    onChange={(e) => setScanPriceInput(e.target.value)}
                    onKeyDown={async (e) => {
                      if (e.key === 'Enter') {
                        if (canEditMrp && handleGlobalMrpUpdate && scanMrpInput !== "" && Number(scanMrpInput) !== Number(scanResult.masterItem?.mrp)) {
                          await handleGlobalMrpUpdate(scanResult.masterItem._id, scanMrpInput);
                        }
                        await handleInventoryUpdate(scanResult.masterItem._id, scanPriceInput, scanResult.invItem.inStock);
                        setScanResult(null);
                        setBarcodeInput('');
                      }
                    }}
                    style={{ width: '80px', padding: '8px', borderRadius: '8px', border: '2px solid #16a34a', fontWeight: 800, fontSize: '0.95rem' }}
                    autoFocus
                  />
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    if (canEditMrp && handleGlobalMrpUpdate && scanMrpInput !== "" && Number(scanMrpInput) !== Number(scanResult.masterItem?.mrp)) {
                      await handleGlobalMrpUpdate(scanResult.masterItem._id, scanMrpInput);
                    }
                    await handleInventoryUpdate(scanResult.masterItem._id, scanPriceInput, scanResult.invItem.inStock);
                    setScanResult(null);
                    setBarcodeInput('');
                  }}
                  style={{ padding: '9px 14px', backgroundColor: '#16a34a', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}
                >
                  💾 Save
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const nextStock = !scanResult.invItem.inStock;
                    await handleInventoryUpdate(scanResult.masterItem._id, scanPriceInput || scanResult.invItem.sellingPrice, nextStock);
                    setScanResult(null);
                    setBarcodeInput('');
                  }}
                  style={{ padding: '9px 12px', backgroundColor: scanResult.invItem.inStock ? '#fef2f2' : '#f0fdf4', color: scanResult.invItem.inStock ? '#dc2626' : '#16a34a', border: '1px solid #cbd5e1', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}
                >
                  {scanResult.invItem.inStock ? '🔴 Mark Out of Stock' : '🟢 Mark In Stock'}
                </button>
                {canReassignBarcode && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsReassigningBarcode(true);
                      setSelectedLinkProduct(null);
                      setLinkSearchQuery('');
                      setLinkSearchResults([]);
                    }}
                    style={{ padding: '9px 12px', backgroundColor: '#fffbeb', color: '#b45309', border: '1px solid #fde68a', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}
                  >
                    ⚠️ Wrong Product? Change Barcode
                  </button>
                )}
              </div>
              {!canReassignBarcode && (
                <div style={{ width: '100%', fontSize: '0.73rem', color: '#64748b' }}>
                  Wrong product on this barcode? Ask Admin to fix or enable Replace Barcode permission.
                </div>
              )}
            </div>
          )}

          {/* 📦 CASE 2: BARCODE FOUND IN MASTER CATALOG (NOT IN SHOP YET) */}
          {scanResult?.status === 'in_catalog' && scanResult.masterItem && !isReassigningBarcode && (
            <div style={{ marginTop: '12px', backgroundColor: '#fff', borderRadius: '12px', padding: '14px', border: '2px solid #3b82f6', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div style={{ width: '50px', height: '50px', borderRadius: '10px', backgroundColor: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '22px' }}>
                  {scanResult.masterItem?.image ? <img src={cdnImage(scanResult.masterItem.image, 120)} style={{ maxWidth: '42px', maxHeight: '42px', objectFit: 'contain' }} alt="" /> : (scanResult.masterItem?.emoji || '📦')}
                </div>
                <div>
                  <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#2563eb', textTransform: 'uppercase' }}>
                    📦 Found in Master Catalog • Barcode: {scanResult.barcode}
                  </div>
                  <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.98rem' }}>{scanResult.masterItem?.name}</div>
                  <div style={{ fontSize: '0.78rem', color: '#64748b', fontWeight: 600 }}>
                    {scanResult.masterItem?.qnty} • MRP ₹{scanResult.masterItem?.mrp}
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                {canEditMrp && handleGlobalMrpUpdate && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <span style={{ fontWeight: 800, color: '#92400e', fontSize: '0.85rem' }}>MRP ₹</span>
                    <input
                      type="number"
                      value={scanMrpInput}
                      onChange={(e) => setScanMrpInput(e.target.value)}
                      style={{ width: '74px', padding: '8px', borderRadius: '8px', border: '2px solid #f59e0b', fontWeight: 800, fontSize: '0.9rem' }}
                      title="Edit global Master Catalog MRP"
                    />
                  </div>
                )}
                <span style={{ fontWeight: 800, color: '#0f172a' }}>Selling ₹</span>
                <input
                  type="number"
                  value={scanPriceInput}
                  onChange={(e) => setScanPriceInput(e.target.value)}
                  onKeyDown={async (e) => {
                    if (e.key === 'Enter') {
                      if (canEditMrp && handleGlobalMrpUpdate && scanMrpInput !== "" && Number(scanMrpInput) !== Number(scanResult.masterItem?.mrp)) {
                        await handleGlobalMrpUpdate(scanResult.masterItem._id, scanMrpInput);
                      }
                      await handleInventoryUpdate(scanResult.masterItem._id, scanPriceInput || scanMrpInput || scanResult.masterItem.mrp, true, undefined, undefined, scanResult.masterItem);
                      if (onInventoryRefresh) await onInventoryRefresh();
                      setScanResult(null);
                      setBarcodeInput('');
                    }
                  }}
                  style={{ width: '80px', padding: '8px', borderRadius: '8px', border: '2px solid #2563eb', fontWeight: 800, fontSize: '0.95rem' }}
                  autoFocus
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (canEditMrp && handleGlobalMrpUpdate && scanMrpInput !== "" && Number(scanMrpInput) !== Number(scanResult.masterItem?.mrp)) {
                      await handleGlobalMrpUpdate(scanResult.masterItem._id, scanMrpInput);
                    }
                    await handleInventoryUpdate(scanResult.masterItem._id, scanPriceInput || scanMrpInput || scanResult.masterItem.mrp, true, undefined, undefined, scanResult.masterItem);
                    if (onInventoryRefresh) await onInventoryRefresh();
                    setScanResult(null);
                    setBarcodeInput('');
                  }}
                  style={{ padding: '9px 14px', backgroundColor: '#2563eb', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}
                >
                  ➕ Add to Store
                </button>
                {canReassignBarcode && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsReassigningBarcode(true);
                      setSelectedLinkProduct(null);
                      setLinkSearchQuery('');
                      setLinkSearchResults([]);
                    }}
                    style={{ padding: '9px 12px', backgroundColor: '#fffbeb', color: '#b45309', border: '1px solid #fde68a', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}
                  >
                    ⚠️ Wrong Product? Change Barcode
                  </button>
                )}
              </div>
              {!canReassignBarcode && (
                <div style={{ width: '100%', fontSize: '0.73rem', color: '#64748b' }}>
                  Wrong product on this barcode? Ask Admin to fix or enable Replace Barcode permission.
                </div>
              )}
            </div>
          )}

          {/* 🔗 CASE 3: BARCODE NOT RECOGNIZED YET (OR REASSIGNING WRONG BARCODE) */}
          {(scanResult?.status === 'unlinked' || isReassigningBarcode) && scanResult?.barcode && (
            <div style={{ marginTop: '12px', backgroundColor: '#fffbeb', borderRadius: '12px', padding: '14px', border: '2px solid #f59e0b' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
                <div>
                  <div style={{ fontWeight: 900, color: '#92400e', fontSize: '0.92rem' }}>
                    {isReassigningBarcode
                      ? `🔄 Replace Barcode "${scanResult.barcode}" (currently on: ${scanResult.masterItem?.name || 'another item'})`
                      : `🔗 Barcode "${scanResult.barcode}" was not found in the database`}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#b45309', fontWeight: 600 }}>
                    {isReassigningBarcode
                      ? 'Search the correct Master Catalog product below to move this barcode onto it, or unlink the wrong barcode first.'
                      : 'Search an existing Master Catalog item to link this barcode, or send the new item details + barcode to Admin.'}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {isReassigningBarcode ? (
                    <>
                      <button
                        type="button"
                        disabled={isLinkingBarcode}
                        onClick={handleUnlinkWrongBarcode}
                        style={{ padding: '7px 12px', backgroundColor: '#fee2e2', color: '#b91c1c', border: '1px solid #fecaca', borderRadius: '8px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}
                      >
                        🔓 Just Unlink Wrong Barcode
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsReassigningBarcode(false);
                          setSelectedLinkProduct(null);
                          setLinkSearchQuery('');
                        }}
                        style={{ padding: '7px 12px', backgroundColor: '#e2e8f0', color: '#334155', border: 'none', borderRadius: '8px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}
                      >
                        ✕ Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      {canRequestCatalog && (
                        <button
                          type="button"
                          onClick={() => handleOpenSendToAdmin(scanResult.barcode)}
                          style={{ padding: '7px 12px', backgroundColor: '#0f766e', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}
                        >
                          📩 Send Item + Barcode to Admin
                        </button>
                      )}
                      {shopData?.canAddMasterProducts && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsCreatingProduct(true);
                            setNewProductForm(prev => ({ ...prev, barcode: scanResult.barcode }));
                            setScanResult(null);
                          }}
                          style={{ padding: '7px 12px', backgroundColor: '#a21caf', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}
                        >
                          ✨ Create Directly in Catalog
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {!selectedLinkProduct ? (
                <>
                  <input
                    type="text"
                    placeholder="Search entire Master Catalog by name/brand to link barcode (e.g. Maggi, Parle G)..."
                    value={linkSearchQuery}
                    onChange={(e) => setLinkSearchQuery(e.target.value)}
                    style={{ ...searchInputStyle, marginBottom: '8px', border: '1.5px solid #f59e0b' }}
                    autoFocus
                  />
                  {isSearchingLinkCandidates ? (
                    <div style={{ fontSize: '0.8rem', color: '#92400e', fontWeight: 700, padding: '6px 0' }}>
                      ⏳ Searching entire catalog...
                    </div>
                  ) : linkSearchQuery.trim().length >= 2 && linkSearchResults.length === 0 ? (
                    <div style={{ fontSize: '0.8rem', color: '#92400e', fontWeight: 700, padding: '8px', backgroundColor: '#fef3c7', borderRadius: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                      <span>No matching product found in Master Catalog for "{linkSearchQuery}".</span>
                      {canRequestCatalog && (
                        <button
                          type="button"
                          onClick={() => {
                            setAdminReqForm({ ...initialAdminReqForm, name: linkSearchQuery.trim(), barcode: scanResult.barcode });
                            setIsAdminRequestOpen(true);
                          }}
                          style={{ padding: '6px 12px', backgroundColor: '#0f766e', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}
                        >
                          📩 Send "{linkSearchQuery.trim()}" to Admin
                        </button>
                      )}
                    </div>
                  ) : linkSearchResults.length > 0 && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '8px', maxHeight: '250px', overflowY: 'auto' }}>
                      {linkSearchResults.map(cand => (
                        <div
                          key={cand._id}
                          style={{ backgroundColor: '#fff', padding: '8px 10px', borderRadius: '8px', border: '1px solid #fde68a', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '8px' }}
                        >
                          <div
                            onClick={() => {
                              setSelectedLinkProduct(cand);
                              setScanPriceInput(String(cand.mrp || ''));
                              setScanMrpInput(String(cand.mrp || ''));
                            }}
                            style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}
                          >
                            <div style={{ width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                              {cand.image ? <img src={cdnImage(cand.image, 80)} style={{ maxWidth: '32px', maxHeight: '32px', objectFit: 'contain' }} alt="" /> : (cand.emoji || '📦')}
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 800, fontSize: '0.8rem', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cand.name}</div>
                              <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 600 }}>{cand.qnty} • MRP ₹{cand.mrp}</div>
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedLinkProduct(cand);
                                setScanPriceInput(String(cand.mrp || ''));
                                setScanMrpInput(String(cand.mrp || ''));
                              }}
                              style={{ flex: 1, padding: '5px 6px', borderRadius: '6px', border: '1px solid #f59e0b', backgroundColor: '#fffbeb', color: '#b45309', fontWeight: 800, fontSize: '0.72rem', cursor: 'pointer' }}
                            >
                              🔗 Same Item
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenVariantModal(cand, scanResult.barcode)}
                              style={{ flex: 1, padding: '5px 6px', borderRadius: '6px', border: '1px solid #7dd3fc', backgroundColor: '#f0f9ff', color: '#0369a1', fontWeight: 800, fontSize: '0.72rem', cursor: 'pointer' }}
                              title="Create a new pack size/variant using this product's photo & details with the scanned barcode auto-filled"
                            >
                              ⚖️ New Size
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div style={{ backgroundColor: '#fff', padding: '12px', borderRadius: '10px', border: '1.5px solid #f59e0b', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                  <div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#d97706' }}>LINKING BARCODE {scanResult.barcode} TO:</div>
                    <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.95rem' }}>{selectedLinkProduct.name} ({selectedLinkProduct.qnty})</div>
                    <div style={{ fontSize: '0.76rem', color: '#64748b' }}>Current Catalog MRP: ₹{selectedLinkProduct.mrp}</div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    {canEditMrp && handleGlobalMrpUpdate && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <span style={{ fontWeight: 800, color: '#92400e', fontSize: '0.85rem' }}>MRP ₹</span>
                        <input
                          type="number"
                          value={scanMrpInput}
                          onChange={(e) => setScanMrpInput(e.target.value)}
                          style={{ width: '74px', padding: '8px', borderRadius: '8px', border: '2px solid #f59e0b', fontWeight: 800 }}
                        />
                      </div>
                    )}
                    <span style={{ fontWeight: 800, color: '#0f172a' }}>Selling ₹</span>
                    <input
                      type="number"
                      value={scanPriceInput}
                      onChange={(e) => setScanPriceInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') handleLinkBarcodeAndAdd(); }}
                      style={{ width: '80px', padding: '8px', borderRadius: '8px', border: '2px solid #f59e0b', fontWeight: 800 }}
                      autoFocus
                    />
                    <button
                      type="button"
                      disabled={isLinkingBarcode}
                      onClick={handleLinkBarcodeAndAdd}
                      style={{ padding: '9px 14px', backgroundColor: '#d97706', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}
                    >
                      {isLinkingBarcode ? '⏳ Linking...' : (isReassigningBarcode ? '🔄 Replace & Link Barcode' : '🔗 Link Barcode & Add to Store')}
                    </button>
                    {!isReassigningBarcode && (
                      <button
                        type="button"
                        onClick={() => handleOpenVariantModal(selectedLinkProduct, scanResult.barcode)}
                        style={{ padding: '9px 12px', backgroundColor: '#e0f2fe', color: '#0369a1', border: '1px solid #7dd3fc', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}
                        title="Add a different pack size/variant with this barcode auto-filled"
                      >
                        ⚖️ Different Size?
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedLinkProduct(null)}
                      style={{ padding: '9px 10px', backgroundColor: '#f1f5f9', color: '#475569', border: 'none', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}
                    >
                      Change
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 📩 SEND MISSING ITEM + BARCODE TO ADMIN SECTION */}
      {canRequestCatalog && (
        <div style={{ marginBottom: '22px', padding: '15px', backgroundColor: '#f0fdfa', borderRadius: '16px', border: '1.5px solid #99f6e4' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h4 style={{ margin: 0, color: '#0f766e', fontSize: '1.02rem', fontWeight: 900 }}>
                📩 Item Not in Catalog? Send to Admin
              </h4>
              <div style={{ fontSize: '0.78rem', color: '#115e59', fontWeight: 600, marginTop: '2px' }}>
                Submit missing item details &amp; barcode so Admin can add it to the Master Catalog.
              </div>
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setShowMyRequests(prev => !prev)}
                style={{ backgroundColor: '#fff', color: '#0f766e', padding: '7px 12px', borderRadius: '8px', border: '1px solid #5eead4', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' }}
              >
                {showMyRequests ? 'Hide My Requests' : '📋 My Sent Requests'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (isAdminRequestOpen) {
                    setIsAdminRequestOpen(false);
                  } else {
                    handleOpenSendToAdmin(barcodeInput);
                  }
                }}
                style={{ backgroundColor: '#0f766e', color: '#fff', padding: '7px 14px', borderRadius: '8px', border: 'none', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer' }}
              >
                {isAdminRequestOpen ? '✕ Cancel' : '+ Send New Item to Admin'}
              </button>
            </div>
          </div>

          {isAdminRequestOpen && (
            <form onSubmit={handleSubmitAdminCatalogRequest} style={{ marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '10px', backgroundColor: '#fff', padding: '14px', borderRadius: '12px', border: '1px solid #ccfbf1' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '10px' }}>
                <input required type="text" placeholder="Product Name *" value={adminReqForm.name} onChange={e => setAdminReqForm({ ...adminReqForm, name: e.target.value })} style={searchInputStyle} />
                <BrandSelect
                  value={adminReqForm.brand}
                  onChange={(val) => setAdminReqForm({ ...adminReqForm, brand: val })}
                  products={masterCatalog}
                  style={searchInputStyle}
                  placeholder="Brand (e.g. Britannia)"
                />
                <select value={adminReqForm.category} onChange={e => setAdminReqForm({ ...adminReqForm, category: e.target.value })} style={searchInputStyle}>
                  <option value="">Select Category</option>
                  {REQUEST_CATEGORIES.map(cat => <option key={cat} value={cat}>{cat}</option>)}
                </select>
                <SubCategorySelect
                  category={adminReqForm.category}
                  value={adminReqForm.subCategory}
                  onChange={(val) => setAdminReqForm({ ...adminReqForm, subCategory: val })}
                  products={masterCatalog}
                  style={searchInputStyle}
                  placeholder="Sub Category (Optional)"
                />
                <input required type="number" step="any" min="0.01" placeholder="MRP (₹) *" value={adminReqForm.mrp} onChange={e => setAdminReqForm({ ...adminReqForm, mrp: e.target.value })} style={searchInputStyle} />
                <input type="text" placeholder="Pack Size (e.g. 100g, 1L)" value={adminReqForm.qnty} onChange={e => setAdminReqForm({ ...adminReqForm, qnty: e.target.value })} style={searchInputStyle} />
                <div style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
                  <input type="text" placeholder="Barcode (Optional)" value={adminReqForm.barcode} onChange={e => setAdminReqForm({ ...adminReqForm, barcode: e.target.value })} style={{ ...searchInputStyle, flex: 1, marginBottom: 0 }} />
                </div>
                <input type="text" placeholder="Emoji (e.g. 🍪)" value={adminReqForm.emoji} onChange={e => setAdminReqForm({ ...adminReqForm, emoji: e.target.value })} style={searchInputStyle} />
                <div style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
                  <input type="text" placeholder="Image URL (Optional)" value={adminReqForm.image} onChange={e => setAdminReqForm({ ...adminReqForm, image: e.target.value })} style={{ ...searchInputStyle, flex: 1, marginBottom: 0 }} />
                  <label style={{ cursor: isUploadingAdminReqImg ? 'wait' : 'pointer', padding: '12px 10px', backgroundColor: '#14b8a6', color: 'white', borderRadius: '8px', fontSize: '0.8rem', fontWeight: 'bold', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center' }}>
                    {isUploadingAdminReqImg ? '⏳' : '📁 Photo'}
                    <input
                      type="file"
                      accept="image/*"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        await uploadProductImageFile(
                          file,
                          (url) => setAdminReqForm(prev => ({ ...prev, image: url })),
                          setIsUploadingAdminReqImg
                        );
                        e.target.value = null;
                      }}
                      style={{ display: 'none' }}
                      disabled={isUploadingAdminReqImg}
                    />
                  </label>
                </div>
              </div>
              <input
                type="text"
                placeholder="Notes for Admin (optional, e.g. pack color / flavor)"
                value={adminReqForm.notes}
                onChange={e => setAdminReqForm({ ...adminReqForm, notes: e.target.value })}
                style={searchInputStyle}
              />
              <button
                type="submit"
                disabled={isSubmittingAdminReq}
                style={{ padding: '12px', backgroundColor: isSubmittingAdminReq ? '#94a3b8' : '#0f766e', color: 'white', border: 'none', borderRadius: '8px', fontWeight: '800', cursor: isSubmittingAdminReq ? 'wait' : 'pointer' }}
              >
                {isSubmittingAdminReq ? '⏳ Sending to Admin...' : '📩 Send Item & Barcode to Admin'}
              </button>
            </form>
          )}

          {showMyRequests && (
            <div style={{ marginTop: '12px', backgroundColor: '#fff', padding: '12px', borderRadius: '12px', border: '1px solid #ccfbf1' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontWeight: 800, fontSize: '0.85rem', color: '#0f172a' }}>
                  My Sent Catalog Requests ({myCatalogRequests.length})
                </span>
                <button
                  type="button"
                  onClick={fetchMyCatalogRequests}
                  style={{ background: 'none', border: 'none', color: '#0f766e', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}
                >
                  🔄 Refresh
                </button>
              </div>
              {isLoadingMyRequests ? (
                <div style={{ fontSize: '0.82rem', color: '#64748b' }}>Loading your requests...</div>
              ) : myCatalogRequests.length === 0 ? (
                <div style={{ fontSize: '0.82rem', color: '#64748b' }}>You have not sent any item requests yet.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '240px', overflowY: 'auto' }}>
                  {myCatalogRequests.map(req => (
                    <div key={req._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', padding: '8px 10px', borderRadius: '8px', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ fontWeight: 800, fontSize: '0.85rem', color: '#0f172a' }}>
                          {req.name} {req.qnty ? `(${req.qnty})` : ''} • MRP ₹{req.mrp}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                          {req.brand ? `${req.brand} • ` : ''}
                          {req.barcode ? `Barcode: ${req.barcode}` : 'No barcode'}
                        </div>
                        {req.status === 'Rejected' && req.rejectionReason && (
                          <div style={{ fontSize: '0.74rem', color: '#dc2626', fontWeight: 700, marginTop: '2px' }}>
                            Reason: {req.rejectionReason}
                          </div>
                        )}
                      </div>
                      <span
                        style={{
                          padding: '3px 8px',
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
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 🛠️ CREATE CUSTOM PRODUCT SECTION            */}
      {/* ========================================= */}
      {shopData?.canAddMasterProducts && (
        <div style={{ marginBottom: '25px', padding: '15px', backgroundColor: '#fdf4ff', borderRadius: '16px', border: '1px solid #f5d0fe' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
            <h4 style={{ margin: 0, color: '#a21caf', fontSize: '1.1rem', fontWeight: '800' }}>✨ Create Custom Product</h4>
            <button
              onClick={() => setIsCreatingProduct(!isCreatingProduct)}
              style={{ backgroundColor: '#a21caf', color: '#fff', padding: '6px 12px', borderRadius: '8px', border: 'none', fontWeight: '800', cursor: 'pointer' }}
            >
              {isCreatingProduct ? "Cancel" : "+ New Product"}
            </button>
          </div>

          {isCreatingProduct && (
            <form onSubmit={handleCreateMasterProduct} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '10px' }}>
                <input required type="text" placeholder="Name (e.g. Local Bread)" value={newProductForm.name} onChange={e => setNewProductForm({ ...newProductForm, name: e.target.value })} style={searchInputStyle} />
                <BrandSelect
                  required
                  value={newProductForm.brand}
                  onChange={(val) => setNewProductForm({ ...newProductForm, brand: val })}
                  products={masterCatalog}
                  style={searchInputStyle}
                  placeholder="Brand"
                />
                <select required value={newProductForm.category} onChange={e => setNewProductForm({ ...newProductForm, category: e.target.value })} style={searchInputStyle}>
                  <option value="">Select Category</option>
                  {CATEGORIES.map(cat => <option key={cat} value={cat}>{cat}</option>)}
                </select>
                <input required type="number" placeholder="MRP (₹)" value={newProductForm.mrp} onChange={e => setNewProductForm({ ...newProductForm, mrp: e.target.value })} style={searchInputStyle} />
                <input required type="text" placeholder="Quantity (e.g. 1 unit)" value={newProductForm.qnty} onChange={e => setNewProductForm({ ...newProductForm, qnty: e.target.value })} style={searchInputStyle} />
                <input type="text" placeholder="Emoji (e.g. 🍞)" value={newProductForm.emoji} onChange={e => setNewProductForm({ ...newProductForm, emoji: e.target.value })} style={searchInputStyle} />
                <input type="text" placeholder="Barcode (Optional)" value={newProductForm.barcode || ""} onChange={e => setNewProductForm({ ...newProductForm, barcode: e.target.value })} style={searchInputStyle} />
                <div style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
                  <input type="text" placeholder="Image URL (Optional)" value={newProductForm.image} onChange={e => setNewProductForm({ ...newProductForm, image: e.target.value })} style={{ ...searchInputStyle, flex: 1, marginBottom: 0 }} />
                  <label style={{ cursor: isUploadingImage ? 'wait' : 'pointer', padding: '12px 10px', backgroundColor: '#e879f9', color: 'white', borderRadius: '8px', fontSize: '0.8rem', fontWeight: 'bold', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', height: '100%' }}>
                    {isUploadingImage ? '⏳' : '📁 Upload'}
                    <input type="file" accept="image/*" onChange={handleImageUpload} style={{ display: 'none' }} disabled={isUploadingImage} />
                  </label>
                </div>
              </div>
              <button type="submit" style={{ padding: '12px', backgroundColor: '#a21caf', color: 'white', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', marginTop: '5px' }}>
                Save & Auto-Add to Store
              </button>
            </form>
          )}
        </div>
      )}

      {/* ========================================= */}
      {/* 🚀 ADD NEW PRODUCTS SECTION               */}
      {/* ===      {/* ========================================= */}
      {/* 🚀 ADD NEW PRODUCTS SECTION (COLLAPSIBLE) */}
      {/* ========================================= */}
      <div style={{ marginBottom: '22px', borderRadius: '16px', border: '1.5px solid #bae6fd', backgroundColor: '#f0f9ff', overflow: 'hidden', boxShadow: '0 2px 8px rgba(2, 132, 199, 0.06)' }}>

        <button
          type="button"
          onClick={() => setIsAddProductsOpen(prev => !prev)}
          style={{
            width: '100%',
            padding: '14px 18px',
            background: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
            color: 'white',
            border: 'none',
            fontWeight: '800',
            fontSize: '0.95rem',
            cursor: 'pointer',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center'
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span>➕</span>
            <span>Add New Products to Store ({(isCatalogLoading && masterCatalogTotal === 0) ? 'Loading…' : `${remainingCatalogCount} remaining`})</span>
          </span>
          <span style={{ fontSize: '0.8rem', backgroundColor: 'rgba(255,255,255,0.2)', padding: '4px 10px', borderRadius: '20px' }}>
            {isAddProductsOpen ? '▲ Collapse' : '▼ Tap to Open'}
          </span>
        </button>

        {isAddProductsOpen && (
          <div style={{ padding: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px', gap: '10px', flexWrap: 'wrap' }}>
              <div style={{ fontSize: '0.85rem', color: '#0369a1', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span>
                  {searchMaster.trim()
                    ? (loadedMasterQuery === searchMaster.trim()
                      ? `Showing ${displayedAvailable.length} of ${filteredMissingTotal} matching unadded items`
                      : `Showing ${displayedAvailable.length} instant matches…`)
                    : `Showing ${displayedAvailable.length} of ${remainingCatalogCount} remaining catalog items`}
                </span>
                {isLoadingAvailable && displayedAvailable.length > 0 && (
                  <span style={{ fontSize: '0.75rem', color: '#0284c7', backgroundColor: '#e0f2fe', padding: '2px 8px', borderRadius: '999px' }}>
                    ⏳ Searching full catalog...
                  </span>
                )}
              </div>

              {/* ⚡ THE BULK IMPORT BUTTON ⚡ */}
              <button
                onClick={handleBulkImport}
                disabled={isImporting || remainingCatalogCount === 0}
                style={{
                  backgroundColor: (isImporting || remainingCatalogCount === 0) ? '#94a3b8' : '#0f172a',
                  color: '#fff',
                  padding: '8px 12px',
                  borderRadius: '8px',
                  fontWeight: '800',
                  fontSize: '0.8rem',
                  border: 'none',
                  cursor: (isImporting || remainingCatalogCount === 0) ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  boxShadow: '0 4px 10px rgba(0,0,0,0.1)'
                }}
              >
                {isImporting ? '⏳ Importing...' : '⚡ Bulk Import Catalog'}
              </button>
            </div>

            {/* Search Master Catalog */}
            <div style={{ position: 'relative' }}>
              <input
                type="text"
                placeholder="🔍 Search catalog by name, brand, size (500ml), Hindi word (doodh, haldi)..."
                value={searchMaster}
                onChange={(e) => setSearchMaster(e.target.value)}
                style={{ ...searchInputStyle, paddingRight: searchMaster ? '36px' : '14px' }}
              />
              {searchMaster && (
                <button
                  type="button"
                  onClick={() => setSearchMaster('')}
                  aria-label="Clear catalog search"
                  style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#94a3b8', fontSize: '1rem', cursor: 'pointer', padding: '4px' }}
                >
                  ✕
                </button>
              )}
            </div>

            {isLoadingAvailable && displayedAvailable.length === 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '30px 10px', gap: '10px', color: '#0284c7' }}>
                <div className="pio-spinner" style={{ width: '28px', height: '28px', border: '3px solid #bae6fd', borderTopColor: '#0284c7', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
                <span style={{ fontSize: '0.88rem', fontWeight: '600' }}>Loading remaining products...</span>
              </div>
            ) : availableError ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '24px 10px', gap: '10px', textAlign: 'center' }}>
                <span style={{ fontSize: '0.88rem', color: '#dc2626', fontWeight: '600' }}>⚠️ Could not load remaining products ({availableError})</span>
                <button
                  type="button"
                  onClick={() => fetchAvailableProducts({ page: 1, q: searchMaster.trim(), append: false })}
                  style={{ padding: '8px 18px', backgroundColor: '#0284c7', color: 'white', border: 'none', borderRadius: '8px', fontWeight: '700', cursor: 'pointer', fontSize: '0.85rem' }}
                >
                  🔄 Retry
                </button>
              </div>
            ) : displayedAvailable.length === 0 ? (
              searchMaster.trim() ? (
                <div style={{ fontSize: '0.88rem', color: '#64748b', marginTop: '15px', fontWeight: '600', textAlign: 'center' }}>
                  No unadded products found matching "{searchMaster}".
                </div>
              ) : (
                <div style={{ fontSize: '0.9rem', color: '#0284c7', marginTop: '15px', fontWeight: 'bold', textAlign: 'center' }}>
                  🎉 You have added every available product! ({masterCatalogTotal || shopProductIdSet.size} items)
                </div>
              )
            ) : (
              <>
                <div
                  ref={availableScrollRef}
                  onScroll={handleAvailableScroll}
                  style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: '10px', marginTop: '10px', maxHeight: '340px', overflowY: 'auto', paddingRight: '5px' }}
                >
                  {displayedAvailable.map(m => (
                    <div key={m._id} style={{ backgroundColor: 'white', padding: '10px', borderRadius: '12px', border: '1px solid #bae6fd', textAlign: 'center', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>

                      {/* Product Info */}
                      <div style={{ marginBottom: '10px' }}>
                        <div style={{ fontSize: '24px', marginBottom: '5px' }}>{m.image ? <img src={cdnImage(m.image, 100)} alt="" loading="lazy" decoding="async" style={{ height: '30px', objectFit: 'contain' }} /> : m.emoji}</div>
                        <div style={{ fontSize: '0.8rem', fontWeight: 'bold', color: '#0f172a', lineHeight: '1.2', height: '30px', overflow: 'hidden' }}>{m.name}</div>
                        <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '4px', fontWeight: '600' }}>
                          {m.qnty ? `${m.qnty} • ` : ''}MRP: ₹{m.mrp}
                        </div>
                      </div>

                      {/* Inline Add Action */}
                      {addingId === m._id ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                          <input type="number" placeholder={`₹${m.mrp}`} value={tempPrice} onChange={e => setTempPrice(e.target.value)} style={{ padding: '6px', borderRadius: '6px', border: '2px solid #0284c7', outline: 'none', fontSize: '0.9rem', textAlign: 'center', fontWeight: 'bold' }} autoFocus />
                          <div style={{ display: 'flex', gap: '5px' }}>
                            <button onClick={() => setAddingId(null)} style={{ flex: 1, padding: '6px', backgroundColor: '#f1f5f9', border: 'none', borderRadius: '6px', cursor: 'pointer' }}>❌</button>
                            <button
                              onClick={async () => {
                                const itemId = String(m._id);
                                const priceToSave = tempPrice || m.mrp;
                                setLocallyAddedIds(prev => {
                                  const next = new Set(prev);
                                  next.add(itemId);
                                  return next;
                                });
                                setAddingId(null);
                                setTempPrice("");
                                await handleInventoryUpdate(m._id, priceToSave, true, undefined, undefined, m);
                                if (onInventoryRefresh) onInventoryRefresh();
                              }}
                              style={{ flex: 1, padding: '6px', backgroundColor: '#0284c7', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold' }}>
                              Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                          <button onClick={() => { setAddingId(m._id); setTempPrice(m.mrp); }} style={{ width: '100%', padding: '8px 6px', backgroundColor: '#e0f2fe', color: '#0284c7', border: 'none', borderRadius: '8px', fontWeight: '800', cursor: 'pointer' }}>
                            + Add to Store
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenVariantModal(m)}
                            style={{
                              width: '100%',
                              padding: '5px 4px',
                              backgroundColor: '#f8fafc',
                              color: '#0369a1',
                              border: '1px dashed #7dd3fc',
                              borderRadius: '6px',
                              fontSize: '0.72rem',
                              fontWeight: '700',
                              cursor: 'pointer'
                            }}
                            title="Add this product with different weight, pack size, or price (e.g. 35g for ₹10)"
                          >
                            ⚖️ Different Size?
                          </button>
                        </div>
                      )}
                    </div>
                  ))}

                  {isLoadingMoreAvailable && (
                    <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '12px', color: '#0284c7', fontSize: '0.82rem', fontWeight: '700' }}>
                      <div className="pio-spinner" style={{ width: '18px', height: '18px', border: '2.5px solid #bae6fd', borderTopColor: '#0284c7', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
                      <span>Loading more remaining products...</span>
                    </div>
                  )}
                </div>

                {availableHasMore && !isLoadingMoreAvailable && (
                  <button
                    type="button"
                    onClick={() => fetchAvailableProducts({ page: availablePage + 1, q: searchMaster.trim(), append: true })}
                    style={{
                      width: '100%',
                      marginTop: '10px',
                      padding: '8px',
                      backgroundColor: '#e0f2fe',
                      color: '#0369a1',
                      border: '1px solid #7dd3fc',
                      borderRadius: '8px',
                      fontWeight: '800',
                      fontSize: '0.82rem',
                      cursor: 'pointer'
                    }}
                  >
                    Scroll down or tap to load more ({Math.max(0, filteredMissingTotal - availableItems.length)} more)
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* ========================================= */}
      {/* 📦 EXISTING INVENTORY SECTION             */}
      {/* ========================================= */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '0 0 12px 0', flexWrap: 'wrap', gap: '10px' }}>
        <h4 style={{ margin: 0, color: '#0f172a', fontSize: '1.15rem', fontWeight: '800' }}>Active Store Inventory</h4>
        <div style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: '600' }}>
          Showing {Math.min(visibleCount, filteredInventory.length)} of {filteredInventory.length}
        </div>
      </div>

      {/* 📊 INVENTORY MODE SWITCHER (MANUAL vs AUTO STOCK COUNT) */}
      <div style={{
        backgroundColor: isStockCountMode ? '#eff6ff' : '#f8fafc',
        border: `1.5px solid ${isStockCountMode ? '#93c5fd' : '#e2e8f0'}`,
        borderRadius: '14px',
        padding: '12px 14px',
        marginBottom: '14px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '12px',
        flexWrap: 'wrap',
      }}>
        <div style={{ minWidth: '220px', flex: 1 }}>
          <div style={{ fontWeight: 900, fontSize: '0.9rem', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span>{isStockCountMode ? '📊 Auto Stock Count Mode' : '🟢 Manual Stock Mode'}</span>
            {isStockCountMode && lowStockCount > 0 && (
              <span style={{ background: '#fef3c7', color: '#b45309', border: '1px solid #fcd34d', padding: '1px 8px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 800 }}>
                ⚠️ {lowStockCount} Low Stock
              </span>
            )}
          </div>
          <div style={{ fontSize: '0.76rem', color: '#475569', marginTop: '2px' }}>
            {isStockCountMode
              ? 'Deducts stock automatically on POS bills & accepted online orders, and marks Out of Stock at 0.'
              : 'Uses simple In Stock / Out of Stock switches. Switch to Auto Stock Count to track unit quantities.'}
          </div>
        </div>
        <div style={{ display: 'flex', background: '#e2e8f0', borderRadius: '10px', padding: '3px', gap: '3px' }}>
          <button
            type="button"
            disabled={isSavingInventoryMode}
            onClick={() => handleToggleInventoryMode('manual')}
            style={{
              padding: '6px 12px',
              borderRadius: '8px',
              border: 'none',
              fontSize: '0.78rem',
              fontWeight: 800,
              cursor: isSavingInventoryMode ? 'wait' : 'pointer',
              backgroundColor: !isStockCountMode ? '#0f172a' : 'transparent',
              color: !isStockCountMode ? '#ffffff' : '#475569',
            }}
          >
            🟢 Manual
          </button>
          <button
            type="button"
            disabled={isSavingInventoryMode}
            onClick={() => handleToggleInventoryMode('stock_count')}
            style={{
              padding: '6px 12px',
              borderRadius: '8px',
              border: 'none',
              fontSize: '0.78rem',
              fontWeight: 800,
              cursor: isSavingInventoryMode ? 'wait' : 'pointer',
              backgroundColor: isStockCountMode ? '#2563eb' : 'transparent',
              color: isStockCountMode ? '#ffffff' : '#475569',
            }}
          >
            📊 Stock Count
          </button>
        </div>
      </div>

      {/* 🏷️ FILTER PILLS FOR FAST GROUPING & FEATURED OVERVIEW */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '15px', overflowX: 'auto', paddingBottom: '4px' }}>
        <button
          onClick={() => { setInventoryFilter('all'); setSearchInventoryInput(''); }}
          style={{
            padding: '8px 14px',
            borderRadius: '20px',
            border: 'none',
            fontSize: '0.85rem',
            fontWeight: '700',
            cursor: 'pointer',
            backgroundColor: inventoryFilter === 'all' ? '#0f172a' : '#e2e8f0',
            color: inventoryFilter === 'all' ? '#fff' : '#475569',
            transition: '0.15s'
          }}
        >
          📦 All Items ({safeInventory.length})
        </button>
        <button
          onClick={() => { setInventoryFilter('featured'); setSearchInventoryInput(''); }}
          style={{
            padding: '8px 14px',
            borderRadius: '20px',
            border: 'none',
            fontSize: '0.85rem',
            fontWeight: '700',
            cursor: 'pointer',
            backgroundColor: inventoryFilter === 'featured' ? '#d97706' : '#fef3c7',
            color: inventoryFilter === 'featured' ? '#fff' : '#b45309',
            boxShadow: inventoryFilter === 'featured' ? '0 2px 8px rgba(217,119,6,0.3)' : 'none',
            transition: '0.15s'
          }}
        >
          ⭐ Featured Picks ({featuredCount})
        </button>
        <button
          onClick={() => { setInventoryFilter('outOfStock'); setSearchInventoryInput(''); }}
          style={{
            padding: '8px 14px',
            borderRadius: '20px',
            border: 'none',
            fontSize: '0.85rem',
            fontWeight: '700',
            cursor: 'pointer',
            backgroundColor: inventoryFilter === 'outOfStock' ? '#dc2626' : '#fee2e2',
            color: inventoryFilter === 'outOfStock' ? '#fff' : '#b91c1c',
            transition: '0.15s'
          }}
        >
          🔴 Out of Stock ({outOfStockCount})
        </button>
        {(isStockCountMode || lowStockCount > 0) && (
          <button
            onClick={() => { setInventoryFilter('lowStock'); setSearchInventoryInput(''); }}
            style={{
              padding: '8px 14px',
              borderRadius: '20px',
              border: 'none',
              fontSize: '0.85rem',
              fontWeight: '700',
              cursor: 'pointer',
              backgroundColor: inventoryFilter === 'lowStock' ? '#ea580c' : '#ffedd5',
              color: inventoryFilter === 'lowStock' ? '#fff' : '#c2410c',
              transition: '0.15s',
              whiteSpace: 'nowrap',
            }}
          >
            ⚠️ Low Stock ({lowStockCount})
          </button>
        )}
        {expiringSoonCount > 0 && (
          <button
            onClick={() => { setInventoryFilter('expiringSoon'); setSearchInventoryInput(''); }}
            style={{
              padding: '8px 14px',
              borderRadius: '20px',
              border: 'none',
              fontSize: '0.85rem',
              fontWeight: '700',
              cursor: 'pointer',
              backgroundColor: inventoryFilter === 'expiringSoon' ? '#b91c1c' : '#fef2f2',
              color: inventoryFilter === 'expiringSoon' ? '#fff' : '#991b1b',
              transition: '0.15s',
              whiteSpace: 'nowrap',
            }}
          >
            ⏰ Expiring Soon ({expiringSoonCount})
          </button>
        )}
      </div>

      {inventoryFilter === 'featured' && (
        <div style={{ backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '12px', padding: '10px 14px', marginBottom: '15px', fontSize: '0.85rem', color: '#92400e', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span>💡</span>
          <span><strong>Shopkeeper's Picks Ranking:</strong> Use the ⬆️ and ⬇️ buttons below to order which item shows 1st, 2nd, etc. on the customer app home screen!</span>
        </div>
      )}

      {/* Live Instant Search in Current Inventory */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
        <div style={{ position: 'relative', flex: 1 }}>
          <input
            ref={inventorySearchInputRef}
            type="text"
            placeholder={`Search in ${inventoryFilter === 'featured' ? 'Featured Picks' : inventoryFilter === 'outOfStock' ? 'Out of Stock' : 'Store'} (name, brand, 500ml, Hindi, barcode)...`}
            value={searchInventoryInput}
            onChange={(e) => setSearchInventoryInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setVisibleCount(30);
                e.currentTarget.blur();
              }
            }}
            style={{ ...searchInputStyle, paddingRight: searchInventoryInput ? '36px' : '14px', marginBottom: 0 }}
          />
          {searchInventoryInput && (
            <button
              type="button"
              onClick={() => {
                setSearchInventoryInput('');
                setVisibleCount(30);
                inventorySearchInputRef.current?.focus();
              }}
              aria-label="Clear inventory search"
              style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#94a3b8', fontSize: '1rem', cursor: 'pointer', padding: '4px' }}
            >
              ✕
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setVisibleCount(30);
            inventorySearchInputRef.current?.focus();
          }}
          style={{
            padding: '0 16px',
            backgroundColor: '#0f172a',
            color: '#fff',
            border: 'none',
            borderRadius: '10px',
            fontWeight: '800',
            fontSize: '0.88rem',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            flexShrink: 0
          }}
        >
          🔍 Search
        </button>
      </div>

      {deferredInventorySearch.trim() && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#e0f2fe', padding: '6px 12px', borderRadius: '8px', marginBottom: '12px', fontSize: '0.82rem', color: '#0369a1', fontWeight: '700' }}>
          <span>Search results for "{deferredInventorySearch.trim()}" ({filteredInventory.length} matching)</span>
          <button onClick={() => setSearchInventoryInput('')} style={{ background: 'none', border: 'none', color: '#0284c7', cursor: 'pointer', fontWeight: '800', textDecoration: 'underline' }}>
            Show All
          </button>
        </div>
      )}

      {isInventoryLoading && safeInventory.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '40px 20px', backgroundColor: 'white', borderRadius: '16px', color: '#0284c7', fontWeight: '600', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
          <div className="pio-spinner" style={{ width: '28px', height: '28px', border: '3px solid #bae6fd', borderTopColor: '#0284c7', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
          <span>Loading store inventory...</span>
        </div>
      ) : filteredInventory.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '40px 20px', backgroundColor: 'white', borderRadius: '16px', color: '#64748b', fontWeight: '600' }}>
          <div style={{ fontSize: '2rem', marginBottom: '10px' }}>🔍</div>
          <div>No items match your {deferredInventorySearch.trim() ? 'search query' : 'selected filter'}.</div>
          {(inventoryFilter !== 'all' || deferredInventorySearch.trim()) && (
            <button
              onClick={() => { setInventoryFilter('all'); setSearchInventoryInput(''); }}
              style={{ marginTop: '12px', padding: '8px 16px', backgroundColor: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: '8px', cursor: 'pointer', fontWeight: '700', fontSize: '0.85rem' }}
            >
              View All Items
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
          {filteredInventory.slice(0, visibleCount).map((item, index) => {
            if (!item?.product) return null;
            const isOutOfStock = !item.inStock;
            const isFeaturedView = inventoryFilter === 'featured';

            return (
              <div key={item.product._id} style={{ ...cardStyle, border: item.isFeatured ? '2px solid #fde68a' : isOutOfStock ? '2px solid #fecaca' : '1px solid #e2e8f0', opacity: isOutOfStock ? 0.85 : 1, position: 'relative' }}>

                {/* 🌟 FEATURED RANK BADGE & REORDER CONTROLS */}
                {item.isFeatured && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#fffbeb', padding: '8px 12px', borderRadius: '10px', marginBottom: '10px', border: '1px solid #fef3c7', flexWrap: 'wrap', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ fontSize: '1rem' }}>⭐</span>
                      <span style={{ fontWeight: '800', color: '#b45309', fontSize: '0.85rem' }}>
                        Shopkeeper Pick #{index + 1}
                      </span>
                    </div>

                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      {/* DIRECT RANK SELECTOR DROPDOWN */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <span style={{ fontSize: '0.78rem', color: '#92400e', fontWeight: '700' }}>Rank:</span>
                        <select
                          value={index + 1}
                          disabled={isUpdatingRank}
                          onChange={(e) => handleSetDirectRank(item, Number(e.target.value))}
                          style={{
                            padding: '4px 8px',
                            borderRadius: '6px',
                            border: '1.5px solid #f59e0b',
                            backgroundColor: '#fff',
                            fontWeight: '800',
                            color: '#b45309',
                            fontSize: '0.82rem',
                            cursor: isUpdatingRank ? 'wait' : 'pointer',
                            outline: 'none'
                          }}
                        >
                          {Array.from({ length: featuredCount }, (_, i) => i + 1).map(r => (
                            <option key={r} value={r}>
                              #{r} {r === 1 ? '🥇' : r === 2 ? '🥈' : r === 3 ? '🥉' : ''}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* ⬆️ / ⬇️ STEP BUTTONS */}
                      <div style={{ display: 'flex', gap: '3px' }}>
                        <button
                          title="Move Up by 1 step"
                          disabled={isUpdatingRank || index === 0}
                          onClick={() => handleMoveRank(item, 'up')}
                          style={{
                            backgroundColor: index === 0 ? '#f1f5f9' : '#fef3c7',
                            color: index === 0 ? '#94a3b8' : '#b45309',
                            border: '1px solid #fde68a',
                            padding: '4px 8px',
                            borderRadius: '6px',
                            cursor: (isUpdatingRank || index === 0) ? 'not-allowed' : 'pointer',
                            fontWeight: '800',
                            fontSize: '0.8rem'
                          }}
                        >
                          ⬆️
                        </button>
                        <button
                          title="Move Down by 1 step"
                          disabled={isUpdatingRank || index === filteredInventory.length - 1}
                          onClick={() => handleMoveRank(item, 'down')}
                          style={{
                            backgroundColor: index === filteredInventory.length - 1 ? '#f1f5f9' : '#fef3c7',
                            color: index === filteredInventory.length - 1 ? '#94a3b8' : '#b45309',
                            border: '1px solid #fde68a',
                            padding: '4px 8px',
                            borderRadius: '6px',
                            cursor: (isUpdatingRank || index === filteredInventory.length - 1) ? 'not-allowed' : 'pointer',
                            fontWeight: '800',
                            fontSize: '0.8rem'
                          }}
                        >
                          ⬇️
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', gap: '15px', alignItems: 'center', width: '100%' }}>
                  {/* Image/Emoji */}
                  <div style={{ width: '56px', height: '56px', backgroundColor: '#f8fafc', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '24px', flexShrink: 0 }}>
                    {item.product.image ? <img src={cdnImage(item.product.image, 150)} loading="lazy" decoding="async" style={{ maxWidth: '44px', maxHeight: '44px', objectFit: 'contain' }} alt="" /> : item.product.emoji}
                  </div>

                  {/* Details */}
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: '800', color: '#0f172a', fontSize: '0.95rem', lineHeight: '1.2' }}>{item.product.name}</div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' }}>
                      <span style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: '600' }}>
                        {item.product.qnty} • MRP ₹{item.product.mrp}
                      </span>
                      {canEditMrp && handleGlobalMrpUpdate && (
                        editingMrpId === item.product._id ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <input
                              type="number"
                              step="any"
                              min="1"
                              value={tempMrp}
                              onChange={e => setTempMrp(e.target.value)}
                              style={{ width: '64px', padding: '3px 6px', borderRadius: '6px', border: '1.5px solid #f59e0b', fontSize: '0.76rem', fontWeight: '800' }}
                              autoFocus
                            />
                            <button
                              type="button"
                              disabled={isSavingMrp}
                              onClick={async () => {
                                setIsSavingMrp(true);
                                const ok = await handleGlobalMrpUpdate(item.product._id, tempMrp);
                                setIsSavingMrp(false);
                                if (ok) setEditingMrpId(null);
                              }}
                              style={{ padding: '3px 8px', backgroundColor: '#d97706', color: '#fff', border: 'none', borderRadius: '6px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer' }}
                            >
                              {isSavingMrp ? '...' : 'Save MRP'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingMrpId(null)}
                              style={{ padding: '3px 6px', backgroundColor: '#f1f5f9', border: 'none', borderRadius: '6px', fontSize: '0.72rem', cursor: 'pointer' }}
                            >
                              ✕
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMrpId(item.product._id);
                              setTempMrp(String(item.product.mrp ?? ''));
                            }}
                            style={{
                              background: '#fffbeb',
                              border: '1px solid #fde68a',
                              color: '#b45309',
                              fontSize: '0.72rem',
                              cursor: 'pointer',
                              fontWeight: '800',
                              padding: '2px 8px',
                              borderRadius: '6px',
                            }}
                            title="Update global Master Catalog MRP (for old/new MRP stock)"
                          >
                            🏷️ Edit MRP
                          </button>
                        )
                      )}
                      <button
                        type="button"
                        onClick={() => handleOpenVariantModal(item.product)}
                        style={{
                          background: '#f0f9ff',
                          border: '1px solid #bae6fd',
                          color: '#0369a1',
                          fontSize: '0.72rem',
                          cursor: 'pointer',
                          fontWeight: '800',
                          padding: '2px 8px',
                          borderRadius: '6px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px'
                        }}
                        title="Add another pack size or weight for this product (e.g. 35g, 500g)"
                      >
                        <span>⚖️</span> + Add Size
                      </button>
                    </div>

                    {/* Inline Price Editor */}
                    {editingId === item.product._id ? (
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <span style={{ fontWeight: 'bold', color: '#334155' }}>₹</span>
                        <input type="number" value={tempPrice} onChange={e => setTempPrice(e.target.value)} style={{ width: '70px', padding: '6px', borderRadius: '6px', border: '2px solid #16a34a', outline: 'none', fontWeight: 'bold' }} autoFocus />
                        <button onClick={() => { handleInventoryUpdate(item.product._id, tempPrice, item.inStock); setEditingId(null); }} style={{ padding: '6px 12px', backgroundColor: '#16a34a', color: 'white', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}>Save</button>
                        <button onClick={() => setEditingId(null)} style={{ padding: '6px 10px', backgroundColor: '#f1f5f9', border: 'none', borderRadius: '6px', cursor: 'pointer' }}>❌</button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: '900', color: '#16a34a', fontSize: '1.1rem' }}>₹{item.sellingPrice}</span>
                        <button onClick={() => { setEditingId(item.product._id); setTempPrice(item.sellingPrice); }} style={{ background: 'none', border: 'none', color: '#3b82f6', fontSize: '0.8rem', cursor: 'pointer', fontWeight: '800', padding: 0, textDecoration: 'underline' }}>
                          Edit Price
                        </button>
                      </div>
                    )}

                    {/* Inline Cost / Purchase Price Editor (for Daily Net Profit tracking) */}
                    {editingCostId === item.product._id ? (
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginTop: '6px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.76rem', fontWeight: 800, color: '#334155' }}>Cost ₹:</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={tempPurchasePrice}
                          onChange={e => setTempPurchasePrice(e.target.value)}
                          style={{ width: '74px', padding: '4px 7px', borderRadius: '6px', border: '2px solid #0d9488', outline: 'none', fontWeight: 'bold', fontSize: '0.82rem' }}
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const nextCost = Math.max(0, Math.round((Number(tempPurchasePrice) || 0) * 100) / 100);
                            handleInventoryUpdate(item.product._id, item.sellingPrice, item.inStock, undefined, undefined, item.product, undefined, nextCost);
                            setEditingCostId(null);
                          }}
                          style={{ padding: '4px 10px', backgroundColor: '#0d9488', color: 'white', border: 'none', borderRadius: '6px', fontWeight: 'bold', fontSize: '0.76rem', cursor: 'pointer' }}
                        >
                          Save Cost
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCostId(null)}
                          style={{ padding: '4px 8px', backgroundColor: '#f1f5f9', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '0.76rem' }}
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '5px', flexWrap: 'wrap' }}>
                        {(() => {
                          const costNum = Number(item.purchasePrice) || 0;
                          const sellNum = Number(item.sellingPrice) || 0;
                          const marginRs = Math.round((sellNum - costNum) * 100) / 100;
                          const marginPct = sellNum > 0 && costNum > 0 ? Math.round((marginRs / sellNum) * 100) : 0;
                          return (
                            <span style={{
                              fontSize: '0.73rem',
                              fontWeight: 800,
                              padding: '2px 7px',
                              borderRadius: '999px',
                              backgroundColor: costNum > 0 ? '#f0fdfa' : '#f8fafc',
                              color: costNum > 0 ? (marginRs >= 0 ? '#0f766e' : '#dc2626') : '#64748b',
                              border: `1px solid ${costNum > 0 ? '#99f6e4' : '#e2e8f0'}`,
                            }}>
                              {costNum > 0 ? `💰 Cost: ₹${costNum} (${marginRs >= 0 ? '+' : ''}₹${marginRs} / ${marginPct}%)` : '💰 Cost: Not set'}
                            </span>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCostId(item.product._id);
                            setTempPurchasePrice(String(item.purchasePrice ?? ''));
                          }}
                          style={{ background: 'none', border: 'none', color: '#0d9488', fontSize: '0.74rem', cursor: 'pointer', fontWeight: '800', padding: 0, textDecoration: 'underline' }}
                        >
                          {Number(item.purchasePrice) > 0 ? 'Edit Cost' : '+ Set Cost'}
                        </button>
                      </div>
                    )}

                    {/* Inline Stock Qty Editor */}
                    {editingStockId === item.product._id ? (
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginTop: '6px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.78rem', fontWeight: 800, color: '#334155' }}>Qty:</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={tempStockCount}
                          onChange={e => setTempStockCount(e.target.value)}
                          style={{ width: '74px', padding: '5px 8px', borderRadius: '6px', border: '2px solid #2563eb', outline: 'none', fontWeight: 'bold', fontSize: '0.85rem' }}
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const nextQty = Math.max(0, Number(tempStockCount) || 0);
                            const nextInStock = isStockCountMode ? (nextQty > 0) : item.inStock;
                            handleInventoryUpdate(item.product._id, item.sellingPrice, nextInStock, undefined, undefined, item.product, nextQty);
                            setEditingStockId(null);
                          }}
                          style={{ padding: '5px 10px', backgroundColor: '#2563eb', color: 'white', border: 'none', borderRadius: '6px', fontWeight: 'bold', fontSize: '0.78rem', cursor: 'pointer' }}
                        >
                          Save Qty
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingStockId(null)}
                          style={{ padding: '5px 8px', backgroundColor: '#f1f5f9', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '0.78rem' }}
                        >
                          ❌
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px', flexWrap: 'wrap' }}>
                        {(() => {
                          const qtyVal = Number(item.stockCount) || 0;
                          const isLow = qtyVal > 0 && qtyVal <= 5;
                          const isZero = qtyVal <= 0;
                          return (
                            <span style={{
                              fontSize: '0.76rem',
                              fontWeight: 800,
                              padding: '2px 8px',
                              borderRadius: '999px',
                              backgroundColor: isZero && isStockCountMode ? '#fee2e2' : isLow ? '#fef3c7' : '#eff6ff',
                              color: isZero && isStockCountMode ? '#b91c1c' : isLow ? '#b45309' : '#1d4ed8',
                              border: `1px solid ${isZero && isStockCountMode ? '#fecaca' : isLow ? '#fde68a' : '#bfdbfe'}`,
                            }}>
                              📦 Stock: {qtyVal}{isLow ? ' (Low)' : ''}
                            </span>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={() => {
                            setEditingStockId(item.product._id);
                            setTempStockCount(String(item.stockCount ?? 0));
                          }}
                          style={{ background: 'none', border: 'none', color: '#2563eb', fontSize: '0.76rem', cursor: 'pointer', fontWeight: '800', padding: 0, textDecoration: 'underline' }}
                        >
                          Edit Stock
                        </button>
                      </div>
                    )}

                    {/* Inline Expiry Date Editor */}
                    {editingExpiryId === item.product._id ? (
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginTop: '5px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#334155' }}>Exp:</span>
                        <input
                          type="date"
                          value={tempExpiryDate}
                          onChange={e => setTempExpiryDate(e.target.value)}
                          style={{ padding: '4px 6px', borderRadius: '6px', border: '1.5px solid #dc2626', fontSize: '0.78rem', fontWeight: 700 }}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            handleInventoryUpdate(item.product._id, item.sellingPrice, item.inStock, undefined, undefined, item.product, undefined, undefined, tempExpiryDate || '');
                            setEditingExpiryId(null);
                          }}
                          style={{ padding: '4px 8px', backgroundColor: '#dc2626', color: 'white', border: 'none', borderRadius: '6px', fontWeight: 'bold', fontSize: '0.72rem', cursor: 'pointer' }}
                        >
                          Save
                        </button>
                        {item.expiryDate && (
                          <button
                            type="button"
                            onClick={() => {
                              handleInventoryUpdate(item.product._id, item.sellingPrice, item.inStock, undefined, undefined, item.product, undefined, undefined, '');
                              setEditingExpiryId(null);
                            }}
                            style={{ padding: '4px 7px', backgroundColor: '#f1f5f9', border: 'none', borderRadius: '6px', fontSize: '0.72rem', cursor: 'pointer' }}
                          >
                            Clear
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditingExpiryId(null)}
                          style={{ padding: '4px 7px', backgroundColor: '#f1f5f9', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '0.72rem' }}
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '5px', flexWrap: 'wrap' }}>
                        {item.expiryDate && (() => {
                          const expMs = new Date(item.expiryDate).getTime();
                          const daysLeft = Math.ceil((expMs - Date.now()) / (24 * 60 * 60 * 1000));
                          const isExpired = daysLeft <= 0;
                          const isSoon = daysLeft > 0 && daysLeft <= 30;
                          return (
                            <span style={{
                              fontSize: '0.72rem',
                              fontWeight: 800,
                              padding: '2px 7px',
                              borderRadius: '999px',
                              backgroundColor: isExpired ? '#fee2e2' : isSoon ? '#fffbeb' : '#f1f5f9',
                              color: isExpired ? '#b91c1c' : isSoon ? '#b45309' : '#475569',
                              border: `1px solid ${isExpired ? '#fca5a5' : isSoon ? '#fde68a' : '#cbd5e1'}`,
                            }}>
                              ⏰ {isExpired ? 'EXPIRED' : isSoon ? `Exp in ${daysLeft}d` : `Exp: ${new Date(item.expiryDate).toLocaleDateString('en-IN')}`}
                            </span>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={() => {
                            setEditingExpiryId(item.product._id);
                            setTempExpiryDate(item.expiryDate ? new Date(item.expiryDate).toISOString().slice(0, 10) : '');
                          }}
                          style={{ background: 'none', border: 'none', color: '#64748b', fontSize: '0.72rem', cursor: 'pointer', fontWeight: '700', padding: 0, textDecoration: 'underline' }}
                        >
                          {item.expiryDate ? 'Edit Expiry' : '+ Expiry Date'}
                        </button>
                      </div>
                    )}

                    {/* Inline GST% & HSN Editor */}
                    {editingGstId === item.product._id ? (
                      <div style={{ display: 'flex', gap: '5px', alignItems: 'center', marginTop: '5px', flexWrap: 'wrap' }}>
                        <select
                          value={tempGstRate}
                          onChange={e => setTempGstRate(e.target.value)}
                          style={{ padding: '4px 6px', borderRadius: '6px', border: '1.5px solid #6366f1', fontSize: '0.75rem', fontWeight: 700, background: '#fff' }}
                        >
                          <option value="">Auto</option>
                          {GST_SLABS.map(r => (
                            <option key={r} value={String(r)}>{r}% GST</option>
                          ))}
                        </select>
                        <input
                          type="text"
                          placeholder="HSN"
                          value={tempHsnCode}
                          onChange={e => setTempHsnCode(e.target.value.toUpperCase().slice(0, 12))}
                          style={{ width: '70px', padding: '4px 6px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.75rem', fontWeight: 700 }}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const gVal = tempGstRate === '' ? null : Number(tempGstRate);
                            handleInventoryUpdate(item.product._id, item.sellingPrice, item.inStock, undefined, undefined, item.product, undefined, undefined, undefined, undefined, gVal, tempHsnCode.trim());
                            setEditingGstId(null);
                          }}
                          style={{ padding: '4px 8px', backgroundColor: '#4f46e5', color: 'white', border: 'none', borderRadius: '6px', fontWeight: 'bold', fontSize: '0.72rem', cursor: 'pointer' }}
                        >
                          Save Tax
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingGstId(null)}
                          style={{ padding: '4px 7px', backgroundColor: '#f1f5f9', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '0.72rem' }}
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '7px', marginTop: '4px', flexWrap: 'wrap' }}>
                        {(() => {
                          const gm = resolveItemGstMeta({
                            itemGstRate: item.gstRate,
                            itemHsnCode: item.hsnCode,
                            masterGstRate: item.product?.gstRate,
                            masterHsnCode: item.product?.hsnCode,
                            category: item.product?.category || '',
                            subCategory: item.product?.subCategory || '',
                            name: item.product?.name || '',
                          });
                          const isCustom = item.gstRate !== null && item.gstRate !== undefined;
                          return (
                            <span style={{
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              padding: '1px 6px',
                              borderRadius: '999px',
                              backgroundColor: isCustom ? '#eef2ff' : '#f8fafc',
                              color: isCustom ? '#4338ca' : '#64748b',
                              border: `1px solid ${isCustom ? '#c7d2fe' : '#e2e8f0'}`,
                            }}>
                              🧾 GST {gm.gstRate}%{isCustom ? '' : ' (Auto)'} {gm.hsnCode ? `• HSN ${gm.hsnCode}` : ''}
                            </span>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={() => {
                            setEditingGstId(item.product._id);
                            setTempGstRate(item.gstRate !== null && item.gstRate !== undefined ? String(item.gstRate) : '');
                            setTempHsnCode(item.hsnCode || item.product?.hsnCode || '');
                          }}
                          style={{ background: 'none', border: 'none', color: '#4f46e5', fontSize: '0.7rem', cursor: 'pointer', fontWeight: '700', padding: 0, textDecoration: 'underline' }}
                        >
                          Edit GST/HSN
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* 🔴🟢 MASSIVE OUT OF STOCK & FEATURED TOGGLES */}
                <div style={{ display: 'flex', gap: '10px', marginTop: '15px' }}>
                  <button
                    onClick={() => handleInventoryUpdate(item.product._id, item.sellingPrice, !item.inStock)}
                    style={{
                      flex: 1,
                      padding: '12px',
                      borderRadius: '10px',
                      fontWeight: '800',
                      fontSize: '0.85rem',
                      cursor: 'pointer',
                      display: 'flex',
                      justifyContent: 'center',
                      alignItems: 'center',
                      gap: '4px',
                      backgroundColor: item.inStock ? '#f0fdf4' : '#fef2f2',
                      color: item.inStock ? '#16a34a' : '#dc2626',
                      border: item.inStock ? '1px solid #bbf7d0' : '1px solid #fecaca',
                      transition: '0.2s',
                      boxShadow: item.inStock ? '0 4px 6px rgba(22, 163, 74, 0.05)' : 'none'
                    }}
                  >
                    {item.inStock ? "🟢 IN STOCK" : "🔴 OUT OF STOCK"}
                  </button>
                  <button
                    onClick={() => {
                      const nextFeatured = !item.isFeatured;
                      const nextRank = nextFeatured ? (featuredCount + 1) : 999;
                      handleInventoryUpdate(item.product._id, item.sellingPrice, item.inStock, nextFeatured, nextRank);
                    }}
                    style={{
                      flex: 1,
                      padding: '12px',
                      borderRadius: '10px',
                      fontWeight: '800',
                      fontSize: '0.85rem',
                      cursor: 'pointer',
                      display: 'flex',
                      justifyContent: 'center',
                      alignItems: 'center',
                      gap: '4px',
                      backgroundColor: item.isFeatured ? '#fffbeb' : '#f8fafc',
                      color: item.isFeatured ? '#d97706' : '#64748b',
                      border: item.isFeatured ? '1px solid #fde68a' : '1px solid #e2e8f0',
                      transition: '0.2s',
                    }}
                  >
                    {item.isFeatured ? "⭐ FEATURED" : "☆ FEATURE ITEM"}
                  </button>
                  <button
                    onClick={async () => {
                      if (await confirmDialog({ title: 'Remove Item?', message: 'Are you sure you want to remove this item from your store?', confirmText: 'Yes, Remove', danger: true })) {
                        const removedId = String(item.product._id);
                        await handleInventoryRemove(item.product._id);
                        setLocallyAddedIds(prev => {
                          if (!prev.has(removedId)) return prev;
                          const next = new Set(prev);
                          next.delete(removedId);
                          return next;
                        });
                        setUnfilteredMissingTotal(prev => (prev !== null ? prev + 1 : prev));
                        if (isAddProductsOpen) {
                          fetchAvailableProducts({ page: 1, q: searchMaster.trim(), append: false });
                        }
                      }
                    }}
                    style={{
                      padding: '12px 18px',
                      borderRadius: '10px',
                      fontWeight: '800',
                      fontSize: '0.85rem',
                      cursor: 'pointer',
                      backgroundColor: '#fff1f2',
                      color: '#e11d48',
                      border: '1px solid #fecdd3',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    🗑️
                  </button>
                </div>

              </div>
            );
          })}

          {/* ⚡ LOAD MORE BUTTON (ELIMINATES BROWSER FREEZING/CRASHING) */}
          {filteredInventory.length > visibleCount && (
            <button
              onClick={() => setVisibleCount(prev => prev + 30)}
              style={{
                padding: '14px',
                borderRadius: '12px',
                backgroundColor: '#0f172a',
                color: '#fff',
                border: 'none',
                fontWeight: '800',
                fontSize: '0.95rem',
                cursor: 'pointer',
                marginTop: '10px',
                boxShadow: '0 4px 10px rgba(0,0,0,0.1)'
              }}
            >
              📥 Load More Items ({filteredInventory.length - visibleCount} remaining)
            </button>
          )}
        </div>
      )}

      {/* ⚖️ ADD VARIANT / PACK SIZE MODAL */}
      {variantModalProduct && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.65)',
          backdropFilter: 'blur(3px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: '16px'
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: '16px',
            maxWidth: '460px',
            width: '100%',
            padding: '22px',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
            maxHeight: '90vh',
            overflowY: 'auto'
          }}>
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.15rem', color: '#0f172a', fontWeight: '800' }}>
                  ⚖️ Add Size / Variant
                </h3>
                <p style={{ margin: '4px 0 0 0', fontSize: '0.8rem', color: '#64748b' }}>
                  Reuses master product photo & info. Enter your shop's pack size and price.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVariantModalProduct(null)}
                style={{ background: 'none', border: 'none', fontSize: '1.2rem', color: '#94a3b8', cursor: 'pointer', padding: '4px' }}
              >
                ✕
              </button>
            </div>

            {/* Base Product Preview */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              backgroundColor: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '12px',
              padding: '10px 12px',
              marginBottom: '16px'
            }}>
              <div style={{ width: '44px', height: '44px', backgroundColor: '#fff', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, border: '1px solid #e2e8f0' }}>
                {variantModalProduct.image ? (
                  <img src={cdnImage(variantModalProduct.image, 100)} alt="" style={{ maxWidth: '36px', maxHeight: '36px', objectFit: 'contain' }} />
                ) : (
                  <span style={{ fontSize: '1.4rem' }}>{variantModalProduct.emoji || '📦'}</span>
                )}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: '0.88rem', fontWeight: '800', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {variantModalProduct.name}
                </div>
                <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '2px' }}>
                  {variantModalProduct.brand ? `${variantModalProduct.brand} • ` : ''}Base Pack: {variantModalProduct.qnty || 'Standard'} (MRP ₹{variantModalProduct.mrp})
                </div>
              </div>
            </div>

            {/* Form */}
            <form onSubmit={handleSubmitVariant} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: '#334155', marginBottom: '4px' }}>
                    Pack Size / Weight *
                  </label>
                  <input
                    required
                    type="text"
                    placeholder="e.g. 35g, 500g, 1L"
                    value={variantForm.qnty}
                    onChange={(e) => handleVariantQntyChange(e.target.value)}
                    style={{ ...searchInputStyle, padding: '10px 12px', fontSize: '0.88rem' }}
                    autoFocus
                  />
                  <div style={{ fontSize: '0.7rem', color: '#94a3b8', marginTop: '3px' }}>e.g. 35g, 100g, 500ml</div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: '#334155', marginBottom: '4px' }}>
                    Pack MRP (₹)
                  </label>
                  <input
                    type="number"
                    placeholder="e.g. 10"
                    value={variantForm.mrp}
                    onChange={(e) => setVariantForm(prev => ({ ...prev, mrp: e.target.value }))}
                    style={{ ...searchInputStyle, padding: '10px 12px', fontSize: '0.88rem' }}
                  />
                  <div style={{ fontSize: '0.7rem', color: '#94a3b8', marginTop: '3px' }}>Printed on pack</div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: '#16a34a', marginBottom: '4px' }}>
                    Your Selling Price (₹) *
                  </label>
                  <input
                    required
                    type="number"
                    placeholder="e.g. 10"
                    value={variantForm.sellingPrice}
                    onChange={(e) => setVariantForm(prev => ({ ...prev, sellingPrice: e.target.value }))}
                    style={{ ...searchInputStyle, padding: '10px 12px', fontSize: '0.88rem', borderColor: '#86efac', backgroundColor: '#f0fdf4' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: '#334155', marginBottom: '4px' }}>
                    Barcode (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="Scan or type barcode"
                    value={variantForm.barcode}
                    onChange={(e) => setVariantForm(prev => ({ ...prev, barcode: e.target.value }))}
                    style={{ ...searchInputStyle, padding: '10px 12px', fontSize: '0.88rem' }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: '#334155', marginBottom: '4px' }}>
                  Variant Name
                </label>
                <input
                  type="text"
                  placeholder="Product Name with Size"
                  value={variantForm.name}
                  onChange={(e) => setVariantForm(prev => ({ ...prev, name: e.target.value }))}
                  style={{ ...searchInputStyle, padding: '10px 12px', fontSize: '0.88rem' }}
                />
              </div>

              {/* Actions */}
              <div style={{ display: 'flex', gap: '10px', marginTop: '6px' }}>
                <button
                  type="button"
                  onClick={() => setVariantModalProduct(null)}
                  style={{
                    flex: 1,
                    padding: '10px',
                    borderRadius: '10px',
                    border: '1px solid #cbd5e1',
                    backgroundColor: '#f8fafc',
                    color: '#475569',
                    fontWeight: '800',
                    fontSize: '0.88rem',
                    cursor: 'pointer'
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingVariant}
                  style={{
                    flex: 2,
                    padding: '10px',
                    borderRadius: '10px',
                    border: 'none',
                    backgroundColor: '#0284c7',
                    color: '#fff',
                    fontWeight: '800',
                    fontSize: '0.88rem',
                    cursor: isSubmittingVariant ? 'wait' : 'pointer',
                    boxShadow: '0 4px 10px rgba(2, 132, 199, 0.25)',
                    opacity: isSubmittingVariant ? 0.7 : 1
                  }}
                >
                  {isSubmittingVariant ? 'Adding to Store...' : '✨ Add Variant to Store'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <CameraBarcodeModal
        open={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onDetected={(code) => handleBarcodeLookup(code)}
      />
    </div>
  );
}

// PREMIUM STYLING
const searchInputStyle = { width: '100%', padding: '14px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '0.95rem', boxSizing: 'border-box', outline: 'none', backgroundColor: 'white', fontWeight: '500' };
const cardStyle = { backgroundColor: 'white', padding: '16px', borderRadius: '16px', boxShadow: '0 4px 15px rgba(0,0,0,0.03)', display: 'flex', flexDirection: 'column', transition: '0.2s' };

