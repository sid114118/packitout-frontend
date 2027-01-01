// Local-First IndexedDB Storage Layer for Counter POS
// Stores slim inventory, Khata balances, recent/offline bills, and FIFO sync outbox
// scoped by shopId so multiple shop accounts on one browser never collide.

const DB_NAME = 'zeepzy_pos_db_v1';
const DB_VERSION = 2;
const SYNCED_BILL_RETENTION_MS = 14 * 24 * 60 * 60 * 1000; // keep 14 days locally

let dbPromise = null;
let persistenceRequested = false;

export function isPosDbSupported() {
  try {
    return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
  } catch {
    return false;
  }
}

export async function ensurePersistentStorage() {
  if (persistenceRequested) return null;
  persistenceRequested = true;
  try {
    if (navigator?.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function generateClientId(prefix = 'pos') {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID()}`;
    }
  } catch {
    /* fallback below */
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function openPosDb() {
  if (!isPosDbSupported()) {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains('inventory')) {
        const invStore = db.createObjectStore('inventory', { keyPath: 'key' });
        invStore.createIndex('by_shop', 'shopId', { unique: false });
        invStore.createIndex('by_shop_barcode', ['shopId', 'barcodeLower'], { unique: false });
      }

      if (!db.objectStoreNames.contains('customers_khata')) {
        const khataStore = db.createObjectStore('customers_khata', { keyPath: 'key' });
        khataStore.createIndex('by_shop', 'shopId', { unique: false });
      }

      if (!db.objectStoreNames.contains('local_bills')) {
        const billsStore = db.createObjectStore('local_bills', { keyPath: 'key' });
        billsStore.createIndex('by_shop', 'shopId', { unique: false });
        billsStore.createIndex('by_shop_created', ['shopId', 'createdAtMs'], { unique: false });
      }

      if (!db.objectStoreNames.contains('sync_outbox')) {
        const outboxStore = db.createObjectStore('sync_outbox', { keyPath: 'clientMutationId' });
        outboxStore.createIndex('by_shop', 'shopId', { unique: false });
        outboxStore.createIndex('by_shop_created', ['shopId', 'createdAtMs'], { unique: false });
      }

      if (!db.objectStoreNames.contains('sync_meta')) {
        db.createObjectStore('sync_meta', { keyPath: 'shopId' });
      }

      if (!db.objectStoreNames.contains('held_bills')) {
        const heldStore = db.createObjectStore('held_bills', { keyPath: 'id' });
        heldStore.createIndex('by_shop', 'shopId', { unique: false });
      }
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Failed to open IndexedDB'));
    };
  });

  return dbPromise;
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

export async function getSyncMeta(shopId) {
  if (!shopId || !isPosDbSupported()) return null;
  try {
    const db = await openPosDb();
    const tx = db.transaction('sync_meta', 'readonly');
    return await reqToPromise(tx.objectStore('sync_meta').get(String(shopId)));
  } catch {
    return null;
  }
}

export async function getOutboxItems(shopId) {
  if (!shopId || !isPosDbSupported()) return [];
  try {
    const db = await openPosDb();
    const tx = db.transaction('sync_outbox', 'readonly');
    const idx = tx.objectStore('sync_outbox').index('by_shop_created');
    const range = IDBKeyRange.bound([String(shopId), 0], [String(shopId), Number.MAX_SAFE_INTEGER]);
    const items = await reqToPromise(idx.getAll(range));
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

export async function getOutboxSummary(shopId) {
  const items = await getOutboxItems(shopId);
  let pendingCount = 0;
  let failedCount = 0;
  for (const it of items) {
    if (it.status === 'failed') failedCount += 1;
    else pendingCount += 1;
  }
  return { pendingCount, failedCount, items };
}

export async function savePosSnapshot(shopId, payload) {
  if (!shopId || !payload || !isPosDbSupported()) return;
  const sid = String(shopId);
  const outbox = await getOutboxItems(sid);

  // Preserve pending local deductions/credits so server snapshot refresh never reverts unsynced bills
  const pendingStockDeductions = new Map();
  const pendingKhataDeltas = new Map();
  const pendingLocalBillIds = new Set();

  for (const job of outbox) {
    if (job.type === 'CREATE_POS_BILL') {
      if (job.clientMutationId) pendingLocalBillIds.add(job.clientMutationId);
      const lines = job.payload?.items || [];
      for (const line of lines) {
        if (!line?.productId || line.isCustomItem) continue;
        const pid = String(line.productId);
        pendingStockDeductions.set(pid, r3((pendingStockDeductions.get(pid) || 0) + (Number(line.qty) || 1)));
      }
      const phone = String(job.payload?.customerPhone || '').trim();
      const addedKhata = Number(job.khataDelta || 0);
      if (phone && addedKhata > 0) {
        pendingKhataDeltas.set(phone, r2((pendingKhataDeltas.get(phone) || 0) + addedKhata));
      }
    } else if (job.type === 'KHATA_RECORD_PAYMENT') {
      const phone = String(job.payload?.phone || '').trim();
      const paid = Number(job.payload?.amount || 0);
      if (phone && paid > 0) {
        pendingKhataDeltas.set(phone, r2((pendingKhataDeltas.get(phone) || 0) - paid));
      }
    } else if (job.type === 'PURCHASE_STOCK_IN') {
      const lines = job.payload?.items || [];
      for (const line of lines) {
        if (!line?.productId) continue;
        const pid = String(line.productId);
        pendingStockDeductions.set(pid, r3((pendingStockDeductions.get(pid) || 0) - (Number(line.qty) || 0)));
      }
    }
  }

  const db = await openPosDb();
  const tx = db.transaction(['inventory', 'customers_khata', 'local_bills', 'sync_meta'], 'readwrite');
  const invStore = tx.objectStore('inventory');
  const khataStore = tx.objectStore('customers_khata');
  const billStore = tx.objectStore('local_bills');
  const metaStore = tx.objectStore('sync_meta');

  const isStockMode = payload.shopMeta?.inventoryMode === 'stock_count';

  // 1. Replace shop's inventory slice cleanly
  if (Array.isArray(payload.inventory)) {
    const existingKeys = await reqToPromise(invStore.index('by_shop').getAllKeys(sid));
    const incomingKeySet = new Set();

    for (const item of payload.inventory) {
      const pid = String(item.productId || '');
      if (!pid) continue;
      const key = `${sid}::${pid}`;
      incomingKeySet.add(key);

      const pendingDeduction = pendingStockDeductions.get(pid) || 0;
      const serverStock = Number(item.stockCount) || 0;
      const adjustedStock = pendingDeduction !== 0 ? Math.max(0, r3(serverStock - pendingDeduction)) : serverStock;
      const adjustedInStock = (isStockMode && pendingDeduction > 0 && adjustedStock === 0)
        ? false
        : (pendingDeduction < 0 ? true : (item.inStock !== false));

      invStore.put({
        key,
        shopId: sid,
        productId: pid,
        name: item.name || '',
        brand: item.brand || '',
        category: item.category || '',
        qnty: item.qnty || '',
        mrp: Number(item.mrp) || 0,
        emoji: item.emoji || '🛒',
        image: item.image || '',
        barcode: item.barcode || '',
        barcodeLower: String(item.barcode || '').trim().toLowerCase(),
        searchTags: Array.isArray(item.searchTags) ? item.searchTags : [],
        sellingPrice: Number(item.sellingPrice ?? item.mrp ?? 0),
        purchasePrice: Number(item.purchasePrice) || 0,
        stockCount: adjustedStock,
        minStockLevel: Number(item.minStockLevel ?? 5),
        expiryDate: item.expiryDate || null,
        gstRate: (item.gstRate !== null && item.gstRate !== undefined) ? Number(item.gstRate) : null,
        hsnCode: item.hsnCode || '',
        inStock: adjustedInStock,
        isLocalBarcodeItem: Boolean(item.isLocalBarcodeItem),
      });
    }

    for (const oldKey of existingKeys) {
      if (!incomingKeySet.has(oldKey)) {
        invStore.delete(oldKey);
      }
    }
  }

  // 2. Sync Khata account balances
  if (Array.isArray(payload.khataAccounts)) {
    const existingKhataKeys = await reqToPromise(khataStore.index('by_shop').getAllKeys(sid));
    const seenKhataKeys = new Set();

    for (const acc of payload.khataAccounts) {
      const phone = String(acc.customerPhone || '').trim();
      if (!phone) continue;
      const key = `${sid}::${phone}`;
      seenKhataKeys.add(key);
      const delta = pendingKhataDeltas.get(phone) || 0;
      khataStore.put({
        key,
        shopId: sid,
        accountId: acc._id ? String(acc._id) : null,
        customerPhone: phone,
        customerName: acc.customerName || 'Customer',
        currentBalance: Math.max(0, r2((Number(acc.currentBalance) || 0) + delta)),
        totalCreditGiven: r2(acc.totalCreditGiven),
        totalSettled: r2(acc.totalSettled),
        creditLimit: r2(acc.creditLimit),
        lastTransactionAt: acc.lastTransactionAt || null,
      });
    }

    // Keep local accounts created offline that aren't on server yet
    for (const oldKey of existingKhataKeys) {
      if (!seenKhataKeys.has(oldKey)) {
        const phone = String(oldKey).split('::')[1] || '';
        if (!pendingKhataDeltas.has(phone)) {
          khataStore.delete(oldKey);
        }
      }
    }
  }

  // 3. Upsert recent server bills & prune synced bills older than 14 days
  if (Array.isArray(payload.recentPosBills)) {
    for (const srvBill of payload.recentPosBills) {
      if (!srvBill?._id) continue;
      const billId = String(srvBill.clientBillId || srvBill._id);
      if (pendingLocalBillIds.has(billId)) continue;
      const createdAtMs = srvBill.createdAt ? new Date(srvBill.createdAt).getTime() : Date.now();
      billStore.put({
        key: `${sid}::${billId}`,
        shopId: sid,
        clientBillId: billId,
        createdAtMs,
        syncStatus: 'synced',
        order: srvBill,
      });
    }
  }

  const cutoffMs = Date.now() - SYNCED_BILL_RETENTION_MS;
  const allLocalBills = await reqToPromise(billStore.index('by_shop').getAll(sid));
  for (const row of allLocalBills) {
    if (row.syncStatus === 'synced' && row.createdAtMs < cutoffMs) {
      billStore.delete(row.key);
    }
  }

  // 4. Update sync_meta (preserve local register updates if pending register action exists in outbox)
  const prevMeta = (await reqToPromise(metaStore.get(sid))) || {};
  const hasPendingRegAction = outbox.some(j => j.type === 'CASH_REGISTER_ACTION');
  metaStore.put({
    shopId: sid,
    lastSyncAt: payload.serverTime || new Date().toISOString(),
    offlineSeqCounter: Number(prevMeta.offlineSeqCounter || 0),
    shopMeta: payload.shopMeta || prevMeta.shopMeta || null,
    todayRegister: hasPendingRegAction
      ? (prevMeta.todayRegister ?? payload.todayRegister ?? null)
      : (payload.todayRegister !== undefined ? payload.todayRegister : (prevMeta.todayRegister ?? null)),
    todayKhataCollections: payload.todayKhataCollections || prevMeta.todayKhataCollections || { cash: 0, upi: 0 },
    suppliers: Array.isArray(payload.suppliers) ? payload.suppliers : (prevMeta.suppliers || []),
  });

  await txDone(tx);
}

export async function getLocalInventory(shopId) {
  if (!shopId || !isPosDbSupported()) return [];
  try {
    const db = await openPosDb();
    const tx = db.transaction('inventory', 'readonly');
    const rows = await reqToPromise(tx.objectStore('inventory').index('by_shop').getAll(String(shopId)));
    return (rows || []).map(r => ({
      product: {
        _id: r.productId,
        name: r.name,
        brand: r.brand,
        category: r.category,
        qnty: r.qnty,
        mrp: r.mrp,
        emoji: r.emoji,
        image: r.image,
        barcode: r.barcode,
        searchTags: r.searchTags || [],
        isLocalBarcodeItem: Boolean(r.isLocalBarcodeItem),
      },
      sellingPrice: r.sellingPrice,
      purchasePrice: Number(r.purchasePrice) || 0,
      stockCount: r.stockCount,
      minStockLevel: Number(r.minStockLevel ?? 5),
      expiryDate: r.expiryDate || null,
      gstRate: (r.gstRate !== null && r.gstRate !== undefined) ? Number(r.gstRate) : null,
      hsnCode: r.hsnCode || '',
      inStock: r.inStock !== false,
      isLocalBarcodeItem: Boolean(r.isLocalBarcodeItem),
    }));
  } catch {
    return [];
  }
}

export async function findLocalByBarcode(shopId, rawCode) {
  const clean = String(rawCode || '').trim().toLowerCase();
  if (!shopId || !clean || !isPosDbSupported()) return null;
  try {
    const db = await openPosDb();
    const tx = db.transaction('inventory', 'readonly');
    const r = await reqToPromise(tx.objectStore('inventory').index('by_shop_barcode').get([String(shopId), clean]));
    if (!r) return null;
    return {
      product: {
        _id: r.productId,
        name: r.name,
        brand: r.brand,
        category: r.category,
        qnty: r.qnty,
        mrp: r.mrp,
        emoji: r.emoji,
        image: r.image,
        barcode: r.barcode,
        searchTags: r.searchTags || [],
        isLocalBarcodeItem: Boolean(r.isLocalBarcodeItem),
      },
      sellingPrice: r.sellingPrice,
      purchasePrice: Number(r.purchasePrice) || 0,
      stockCount: r.stockCount,
      minStockLevel: Number(r.minStockLevel ?? 5),
      expiryDate: r.expiryDate || null,
      gstRate: (r.gstRate !== null && r.gstRate !== undefined) ? Number(r.gstRate) : null,
      hsnCode: r.hsnCode || '',
      inStock: r.inStock !== false,
      isLocalBarcodeItem: Boolean(r.isLocalBarcodeItem),
    };
  } catch {
    return null;
  }
}

export async function getLocalCustomerLookup(shopId, cleanPhone) {
  if (!shopId || !cleanPhone || !isPosDbSupported()) return null;
  try {
    const sid = String(shopId);
    const db = await openPosDb();
    const tx = db.transaction(['customers_khata', 'local_bills'], 'readonly');
    const khataAcc = await reqToPromise(tx.objectStore('customers_khata').get(`${sid}::${cleanPhone}`));
    const bills = await reqToPromise(tx.objectStore('local_bills').index('by_shop').getAll(sid));

    const matchingBills = (bills || []).filter(b => {
      const o = b.order;
      const p = String(o?.customerPhone || o?.userId?.phone || '').replace(/\D/g, '').slice(-10);
      return p === cleanPhone && !/cancel|reject/i.test(o?.status || '');
    });

    if (!khataAcc && matchingBills.length === 0) return null;

    const latestBill = matchingBills.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))[0]?.order;
    const resolvedName = khataAcc?.customerName || latestBill?.customerName || latestBill?.userId?.name || '';

    return {
      found: Boolean(latestBill?.userId || khataAcc),
      fromOfflineCache: true,
      user: resolvedName ? {
        _id: latestBill?.userId?._id || null,
        name: resolvedName,
        phone: cleanPhone,
        coins: Number(latestBill?.userId?.coins || 0),
      } : null,
      pastOrdersCount: matchingBills.length,
      khata: khataAcc ? {
        hasAccount: true,
        accountId: khataAcc.accountId || null,
        customerName: khataAcc.customerName || resolvedName,
        currentBalance: r2(khataAcc.currentBalance),
        totalCreditGiven: r2(khataAcc.totalCreditGiven),
        totalSettled: r2(khataAcc.totalSettled),
        creditLimit: r2(khataAcc.creditLimit),
        isFirstTimeKhata: r2(khataAcc.totalCreditGiven) === 0,
        pendingVerificationCount: 0,
        lastTransactionAt: khataAcc.lastTransactionAt,
      } : {
        hasAccount: false,
        accountId: null,
        customerName: resolvedName,
        currentBalance: 0,
        totalCreditGiven: 0,
        totalSettled: 0,
        creditLimit: 0,
        isFirstTimeKhata: true,
        pendingVerificationCount: 0,
        lastTransactionAt: null,
      },
    };
  } catch {
    return null;
  }
}

export async function getLocalBills(shopId) {
  if (!shopId || !isPosDbSupported()) return [];
  try {
    const db = await openPosDb();
    const tx = db.transaction('local_bills', 'readonly');
    const rows = await reqToPromise(tx.objectStore('local_bills').index('by_shop').getAll(String(shopId)));
    return (rows || [])
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))
      .map(r => ({
        ...(r.order || {}),
        clientBillId: r.clientBillId,
        _offlineSyncStatus: r.syncStatus || 'synced',
        _offlineSyncError: r.syncError || '',
      }));
  } catch {
    return [];
  }
}

export async function saveOfflineBillLocal(shopId, {
  clientBillId,
  clientCreatedAt,
  billPayload,
  orderPreview,
  inventoryMode = 'manual',
  khataDelta = 0,
  customerName = '',
}) {
  const sid = String(shopId);
  const db = await openPosDb();
  const tx = db.transaction(['local_bills', 'inventory', 'customers_khata', 'sync_outbox', 'sync_meta'], 'readwrite');

  const billStore = tx.objectStore('local_bills');
  const invStore = tx.objectStore('inventory');
  const khataStore = tx.objectStore('customers_khata');
  const outboxStore = tx.objectStore('sync_outbox');
  const metaStore = tx.objectStore('sync_meta');

  const meta = (await reqToPromise(metaStore.get(sid))) || { shopId: sid, offlineSeqCounter: 0 };
  const nextSeq = Number(meta.offlineSeqCounter || 0) + 1;
  const createdAtMs = clientCreatedAt ? new Date(clientCreatedAt).getTime() : Date.now();
  const localTag = `OFF-${String(nextSeq).padStart(4, '0')}`;

  const enrichedOrder = {
    ...orderPreview,
    _id: orderPreview._id || clientBillId,
    clientBillId,
    offlineRef: localTag,
    createdAt: clientCreatedAt || new Date(createdAtMs).toISOString(),
    _offlineSyncStatus: 'pending',
  };

  // 1. Update local inventory stockCount immediately
  const inventoryUpdates = [];
  const isStockMode = inventoryMode === 'stock_count';
  for (const item of billPayload?.items || []) {
    if (!item?.productId || item.isCustomItem) continue;
    const pid = String(item.productId);
    const invRow = await reqToPromise(invStore.get(`${sid}::${pid}`));
    if (invRow) {
      const curr = Number(invRow.stockCount) || 0;
      if (curr > 0) {
        const nextCount = Math.max(0, r3(curr - (Number(item.qty) || 1)));
        invRow.stockCount = nextCount;
        if (isStockMode && nextCount === 0) {
          invRow.inStock = false;
        }
        invStore.put(invRow);
        inventoryUpdates.push({
          productId: pid,
          stockCount: nextCount,
          inStock: invRow.inStock !== false,
        });
      }
    }
  }

  // 2. Update local customer Khata balance immediately
  let updatedKhataAcc = null;
  const cleanPhone = String(billPayload?.customerPhone || '').trim();
  if (khataDelta > 0 && cleanPhone) {
    const khataKey = `${sid}::${cleanPhone}`;
    const existing = await reqToPromise(khataStore.get(khataKey));
    const prevBal = r2(existing?.currentBalance || 0);
    const newBal = r2(prevBal + khataDelta);
    updatedKhataAcc = {
      key: khataKey,
      shopId: sid,
      accountId: existing?.accountId || null,
      customerPhone: cleanPhone,
      customerName: customerName || existing?.customerName || 'Customer',
      currentBalance: newBal,
      totalCreditGiven: r2((existing?.totalCreditGiven || 0) + khataDelta),
      totalSettled: r2(existing?.totalSettled || 0),
      creditLimit: r2(existing?.creditLimit || 0),
      lastTransactionAt: enrichedOrder.createdAt,
    };
    khataStore.put(updatedKhataAcc);
  }

  // 3. Save bill locally
  billStore.put({
    key: `${sid}::${clientBillId}`,
    shopId: sid,
    clientBillId,
    createdAtMs,
    syncStatus: 'pending',
    order: enrichedOrder,
  });

  // 4. Push to FIFO sync_outbox
  outboxStore.put({
    clientMutationId: clientBillId,
    shopId: sid,
    type: 'CREATE_POS_BILL',
    status: 'pending',
    retryCount: 0,
    lastError: '',
    createdAtMs,
    khataDelta: r2(khataDelta),
    payload: {
      ...billPayload,
      clientBillId,
      clientCreatedAt: enrichedOrder.createdAt,
    },
  });

  // 5. Save incremented offline sequence counter
  metaStore.put({
    ...meta,
    shopId: sid,
    offlineSeqCounter: nextSeq,
  });

  await txDone(tx);

  return {
    order: enrichedOrder,
    inventoryUpdates,
    khataAccount: updatedKhataAcc,
  };
}

export async function queueKhataPaymentLocal(shopId, {
  clientMutationId,
  paymentPayload,
  phone,
  customerName,
  paidAmount,
}) {
  const sid = String(shopId);
  const db = await openPosDb();
  const tx = db.transaction(['customers_khata', 'sync_outbox'], 'readwrite');
  const khataStore = tx.objectStore('customers_khata');
  const outboxStore = tx.objectStore('sync_outbox');

  const cleanPhone = String(phone || '').trim();
  let updatedAcc = null;
  if (cleanPhone) {
    const khataKey = `${sid}::${cleanPhone}`;
    const existing = await reqToPromise(khataStore.get(khataKey));
    const prevBal = r2(existing?.currentBalance || 0);
    const newBal = Math.max(0, r2(prevBal - Number(paidAmount || 0)));
    updatedAcc = {
      key: khataKey,
      shopId: sid,
      accountId: existing?.accountId || paymentPayload?.accountId || null,
      customerPhone: cleanPhone,
      customerName: customerName || existing?.customerName || 'Customer',
      currentBalance: newBal,
      totalCreditGiven: r2(existing?.totalCreditGiven || 0),
      totalSettled: r2((existing?.totalSettled || 0) + Number(paidAmount || 0)),
      creditLimit: r2(existing?.creditLimit || 0),
      lastTransactionAt: new Date().toISOString(),
    };
    khataStore.put(updatedAcc);
  }

  outboxStore.put({
    clientMutationId,
    shopId: sid,
    type: 'KHATA_RECORD_PAYMENT',
    status: 'pending',
    retryCount: 0,
    lastError: '',
    createdAtMs: Date.now(),
    payload: {
      ...paymentPayload,
      clientMutationId,
    },
  });

  await txDone(tx);
  return updatedAcc;
}

export async function markOutboxItemSynced(shopId, clientMutationId, serverOrder = null) {
  if (!isPosDbSupported()) return;
  const sid = String(shopId);
  const db = await openPosDb();
  const tx = db.transaction(['sync_outbox', 'local_bills'], 'readwrite');
  tx.objectStore('sync_outbox').delete(clientMutationId);

  if (serverOrder && serverOrder._id) {
    const billStore = tx.objectStore('local_bills');
    const existing = await reqToPromise(billStore.get(`${sid}::${clientMutationId}`));
    const createdAtMs = serverOrder.createdAt
      ? new Date(serverOrder.createdAt).getTime()
      : (existing?.createdAtMs || Date.now());
    billStore.put({
      key: `${sid}::${clientMutationId}`,
      shopId: sid,
      clientBillId: clientMutationId,
      createdAtMs,
      syncStatus: 'synced',
      syncError: '',
      order: {
        ...serverOrder,
        clientBillId: clientMutationId,
      },
    });
  }
  await txDone(tx);
}

export async function markOutboxItemFailed(shopId, clientMutationId, errorMsg = '', permanent = false) {
  if (!isPosDbSupported()) return;
  const sid = String(shopId);
  const db = await openPosDb();
  const tx = db.transaction(['sync_outbox', 'local_bills'], 'readwrite');
  const outboxStore = tx.objectStore('sync_outbox');
  const billStore = tx.objectStore('local_bills');

  const item = await reqToPromise(outboxStore.get(clientMutationId));
  if (item) {
    item.retryCount = Number(item.retryCount || 0) + 1;
    item.lastError = String(errorMsg || 'Sync failed');
    if (permanent) item.status = 'failed';
    outboxStore.put(item);
  }

  if (permanent) {
    const billRow = await reqToPromise(billStore.get(`${sid}::${clientMutationId}`));
    if (billRow) {
      billRow.syncStatus = 'failed';
      billRow.syncError = String(errorMsg || 'Sync failed');
      billStore.put(billRow);
    }
  }
  await txDone(tx);
}

export async function retryFailedOutboxItems(shopId) {
  if (!shopId || !isPosDbSupported()) return;
  const sid = String(shopId);
  const db = await openPosDb();
  const tx = db.transaction(['sync_outbox', 'local_bills'], 'readwrite');
  const outboxStore = tx.objectStore('sync_outbox');
  const billStore = tx.objectStore('local_bills');
  const items = await reqToPromise(outboxStore.index('by_shop').getAll(sid));
  for (const item of items || []) {
    if (item.status === 'failed') {
      item.status = 'pending';
      item.lastError = '';
      outboxStore.put(item);
      const billRow = await reqToPromise(billStore.get(`${sid}::${item.clientMutationId}`));
      if (billRow) {
        billRow.syncStatus = 'pending';
        billRow.syncError = '';
        billStore.put(billRow);
      }
    }
  }
  await txDone(tx);
}

// --- HELD / PARKED BILLS (F6) ---
export async function getHeldBills(shopId) {
  if (!shopId || !isPosDbSupported()) return [];
  try {
    const db = await openPosDb();
    const tx = db.transaction('held_bills', 'readonly');
    const rows = await reqToPromise(tx.objectStore('held_bills').index('by_shop').getAll(String(shopId)));
    return (rows || []).sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
  } catch {
    return [];
  }
}

export async function saveHeldBill(shopId, heldBill) {
  if (!shopId || !heldBill || !isPosDbSupported()) return null;
  const sid = String(shopId);
  const id = heldBill.id || generateClientId('hold');
  const record = {
    ...heldBill,
    id,
    shopId: sid,
    updatedAtMs: Date.now(),
  };
  const db = await openPosDb();
  const tx = db.transaction('held_bills', 'readwrite');
  tx.objectStore('held_bills').put(record);
  await txDone(tx);
  return record;
}

export async function deleteHeldBill(heldId) {
  if (!heldId || !isPosDbSupported()) return;
  const db = await openPosDb();
  const tx = db.transaction('held_bills', 'readwrite');
  tx.objectStore('held_bills').delete(String(heldId));
  await txDone(tx);
}

// --- LEARN-AS-YOU-BILL LOCAL CACHE + SYNC QUEUE ---
export async function upsertLearnedItemLocal(shopId, item, { queueSync = false, learnPayload = null, clientMutationId = null } = {}) {
  if (!shopId || !item?.productId || !isPosDbSupported()) return null;
  const sid = String(shopId);
  const pid = String(item.productId);
  const db = await openPosDb();
  const stores = queueSync ? ['inventory', 'sync_outbox'] : ['inventory'];
  const tx = db.transaction(stores, 'readwrite');
  const invStore = tx.objectStore('inventory');

  invStore.put({
    key: `${sid}::${pid}`,
    shopId: sid,
    productId: pid,
    name: item.name || '',
    brand: item.brand || '',
    category: item.category || 'Grocery',
    qnty: item.qnty || '1 unit',
    mrp: Number(item.mrp || item.sellingPrice || 0),
    emoji: item.emoji || '🛒',
    image: item.image || '',
    barcode: item.barcode || '',
    barcodeLower: String(item.barcode || '').trim().toLowerCase(),
    searchTags: Array.isArray(item.searchTags) ? item.searchTags : [],
    sellingPrice: Number(item.sellingPrice ?? item.mrp ?? 0),
    purchasePrice: Number(item.purchasePrice) || 0,
    stockCount: Number(item.stockCount) || 0,
    inStock: item.inStock !== false,
    isLocalBarcodeItem: Boolean(item.isLocalBarcodeItem),
  });

  if (queueSync && learnPayload) {
    const mutId = clientMutationId || generateClientId('learn');
    tx.objectStore('sync_outbox').put({
      clientMutationId: mutId,
      shopId: sid,
      type: 'LEARN_POS_ITEM',
      status: 'pending',
      retryCount: 0,
      lastError: '',
      createdAtMs: Date.now(),
      tempProductId: pid,
      payload: {
        ...learnPayload,
        clientMutationId: mutId,
      },
    });
  }

  await txDone(tx);
  return item;
}

// --- POS RETURN / VOID LOCAL UPDATE + SYNC QUEUE ---
export async function applyPosReturnLocal(shopId, {
  clientMutationId,
  order,
  returnPayload,
  returnedNow,
  returnedItems,
  inventoryMode = 'manual',
}) {
  if (!shopId || !order || !isPosDbSupported()) return null;
  const sid = String(shopId);
  const billKeyId = String(order.clientBillId || order._id || '');
  const db = await openPosDb();
  const tx = db.transaction(['local_bills', 'inventory', 'customers_khata', 'sync_outbox'], 'readwrite');
  const billStore = tx.objectStore('local_bills');
  const invStore = tx.objectStore('inventory');
  const khataStore = tx.objectStore('customers_khata');
  const outboxStore = tx.objectStore('sync_outbox');

  const isVoid = returnPayload?.returnType === 'void';
  const prevRetAmt = r2(order.posReturn?.returnedAmount || 0);
  const totalRet = r2(prevRetAmt + Number(returnedNow || 0));
  const isFull = isVoid || totalRet >= r2(Number(order.totalAmount || 0) - 0.01);

  const updatedOrder = {
    ...order,
    status: isVoid ? 'Voided ❌' : order.status,
    posReturn: {
      status: isVoid ? 'void' : (isFull ? 'full' : 'partial'),
      returnedAmount: totalRet,
      refundMode: returnPayload?.refundMode || 'CASH',
      reason: returnPayload?.reason || '',
      returnedAt: new Date().toISOString(),
      returnedItems: [...(order.posReturn?.returnedItems || []), ...(returnedItems || [])],
    },
  };

  if (billKeyId) {
    const existingRow = await reqToPromise(billStore.get(`${sid}::${billKeyId}`));
    billStore.put({
      key: `${sid}::${billKeyId}`,
      shopId: sid,
      clientBillId: billKeyId,
      createdAtMs: existingRow?.createdAtMs || (order.createdAt ? new Date(order.createdAt).getTime() : Date.now()),
      syncStatus: existingRow?.syncStatus || 'synced',
      order: updatedOrder,
    });
  }

  const inventoryUpdates = [];
  const isStockMode = inventoryMode === 'stock_count';
  for (const ri of returnedItems || []) {
    if (!ri?.productId) continue;
    const pid = String(ri.productId);
    const invRow = await reqToPromise(invStore.get(`${sid}::${pid}`));
    if (invRow) {
      const nextCount = r3((Number(invRow.stockCount) || 0) + (Number(ri.qty) || 0));
      invRow.stockCount = nextCount;
      if (isStockMode && nextCount > 0) invRow.inStock = true;
      invStore.put(invRow);
      inventoryUpdates.push({ productId: pid, stockCount: nextCount, inStock: invRow.inStock !== false });
    }
  }

  const cleanPhone = String(order.customerPhone || order.userId?.phone || '').replace(/\D/g, '').slice(-10);
  if (cleanPhone && (returnPayload?.refundMode === 'KHATA_ADJUST' || order.paymentMethod === 'KHATA') && returnedNow > 0) {
    const khataKey = `${sid}::${cleanPhone}`;
    const kAcc = await reqToPromise(khataStore.get(khataKey));
    if (kAcc && r2(kAcc.currentBalance) > 0) {
      const newBal = Math.max(0, r2(kAcc.currentBalance - Number(returnedNow)));
      kAcc.currentBalance = newBal;
      kAcc.totalSettled = r2((kAcc.totalSettled || 0) + Number(returnedNow));
      khataStore.put(kAcc);
    }
  }

  outboxStore.put({
    clientMutationId,
    shopId: sid,
    type: 'POS_BILL_RETURN',
    status: 'pending',
    retryCount: 0,
    lastError: '',
    createdAtMs: Date.now(),
    targetOrderId: String(order._id || order.clientBillId || ''),
    payload: {
      ...returnPayload,
      clientMutationId,
    },
  });

  await txDone(tx);
  return { order: updatedOrder, inventoryUpdates };
}

// --- CASH REGISTER & PETTY EXPENSE OFFLINE HELPERS ---
export async function saveLocalRegisterState(shopId, todayRegister, todayKhataCollections = null) {
  if (!shopId || !isPosDbSupported()) return;
  const sid = String(shopId);
  const db = await openPosDb();
  const tx = db.transaction('sync_meta', 'readwrite');
  const metaStore = tx.objectStore('sync_meta');
  const prevMeta = (await reqToPromise(metaStore.get(sid))) || { shopId: sid, offlineSeqCounter: 0 };
  metaStore.put({
    ...prevMeta,
    shopId: sid,
    todayRegister: todayRegister !== undefined ? todayRegister : prevMeta.todayRegister,
    todayKhataCollections: todayKhataCollections || prevMeta.todayKhataCollections || { cash: 0, upi: 0 },
  });
  await txDone(tx);
}

export async function queueCashRegisterActionLocal(shopId, {
  clientMutationId,
  endpointPath,
  method = 'POST',
  payload = {},
  updatedRegister = null,
}) {
  if (!shopId || !isPosDbSupported()) return null;
  const sid = String(shopId);
  const mutId = clientMutationId || generateClientId('reg');
  const db = await openPosDb();
  const tx = db.transaction(['sync_meta', 'sync_outbox'], 'readwrite');
  const metaStore = tx.objectStore('sync_meta');
  const prevMeta = (await reqToPromise(metaStore.get(sid))) || { shopId: sid, offlineSeqCounter: 0 };

  if (updatedRegister) {
    metaStore.put({
      ...prevMeta,
      shopId: sid,
      todayRegister: updatedRegister,
    });
  }

  tx.objectStore('sync_outbox').put({
    clientMutationId: mutId,
    shopId: sid,
    type: 'CASH_REGISTER_ACTION',
    status: 'pending',
    retryCount: 0,
    lastError: '',
    createdAtMs: Date.now(),
    endpointPath,
    method,
    payload: {
      ...payload,
      clientMutationId: mutId,
    },
  });

  await txDone(tx);
  return { todayRegister: updatedRegister, clientMutationId: mutId };
}

// --- PURCHASE STOCK-IN LOCAL CACHE + SYNC QUEUE (Phase 4A) ---
export async function applyPurchaseStockInLocal(shopId, {
  clientMutationId,
  purchasePayload,
}) {
  if (!shopId || !purchasePayload || !isPosDbSupported()) return null;
  const sid = String(shopId);
  const mutId = clientMutationId || generateClientId('pur');
  const db = await openPosDb();
  const tx = db.transaction(['inventory', 'sync_meta', 'sync_outbox'], 'readwrite');
  const invStore = tx.objectStore('inventory');
  const metaStore = tx.objectStore('sync_meta');
  const outboxStore = tx.objectStore('sync_outbox');

  const inventoryUpdates = [];
  for (const line of purchasePayload.items || []) {
    const pid = String(line?.productId || '');
    if (!pid) continue;
    const key = `${sid}::${pid}`;
    const existing = await reqToPromise(invStore.get(key));
    const qty = Math.max(0.01, r3(Number(line.qty) || 0));
    const nextStock = r3((Number(existing?.stockCount) || 0) + qty);
    const nextCost = Number(line.purchasePrice) > 0 ? r2(line.purchasePrice) : Number(existing?.purchasePrice || 0);
    const nextSell = Number(line.sellingPrice) > 0 ? r2(line.sellingPrice) : Number(existing?.sellingPrice ?? line.mrp ?? 0);
    const nextExp = line.expiryDate || existing?.expiryDate || null;

    invStore.put({
      key,
      shopId: sid,
      productId: pid,
      name: line.name || existing?.name || '',
      brand: line.brand || existing?.brand || '',
      category: line.category || existing?.category || 'Grocery',
      qnty: line.qnty || existing?.qnty || '1 unit',
      mrp: Number(line.mrp || existing?.mrp || nextSell || 0),
      emoji: line.emoji || existing?.emoji || '🛒',
      image: line.image || existing?.image || '',
      barcode: line.barcode || existing?.barcode || '',
      barcodeLower: String(line.barcode || existing?.barcode || '').trim().toLowerCase(),
      searchTags: Array.isArray(existing?.searchTags) ? existing.searchTags : [],
      sellingPrice: nextSell,
      purchasePrice: nextCost,
      stockCount: nextStock,
      minStockLevel: Number(existing?.minStockLevel ?? 5),
      expiryDate: nextExp,
      inStock: true,
      isLocalBarcodeItem: Boolean(line.isLocalBarcodeItem || existing?.isLocalBarcodeItem),
    });

    inventoryUpdates.push({
      productId: pid,
      stockCount: nextStock,
      inStock: true,
      purchasePrice: nextCost,
      sellingPrice: nextSell,
      expiryDate: nextExp,
    });
  }

  outboxStore.put({
    clientMutationId: mutId,
    shopId: sid,
    type: 'PURCHASE_STOCK_IN',
    status: 'pending',
    retryCount: 0,
    lastError: '',
    createdAtMs: Date.now(),
    payload: {
      ...purchasePayload,
      clientMutationId: mutId,
    },
  });

  await txDone(tx);
  return { clientMutationId: mutId, inventoryUpdates };
}
