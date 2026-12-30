// Local-First IndexedDB Storage Layer for Counter POS
// Stores slim inventory, Khata balances, recent/offline bills, and FIFO sync outbox
// scoped by shopId so multiple shop accounts on one browser never collide.

const DB_NAME = 'zeepzy_pos_db_v1';
const DB_VERSION = 1;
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
      const adjustedStock = pendingDeduction > 0 ? Math.max(0, r3(serverStock - pendingDeduction)) : serverStock;
      const adjustedInStock = (isStockMode && pendingDeduction > 0 && adjustedStock === 0)
        ? false
        : (item.inStock !== false);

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
        stockCount: adjustedStock,
        inStock: adjustedInStock,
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

  // 4. Update sync_meta
  const prevMeta = (await reqToPromise(metaStore.get(sid))) || {};
  metaStore.put({
    shopId: sid,
    lastSyncAt: payload.serverTime || new Date().toISOString(),
    offlineSeqCounter: Number(prevMeta.offlineSeqCounter || 0),
    shopMeta: payload.shopMeta || prevMeta.shopMeta || null,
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
      },
      sellingPrice: r.sellingPrice,
      stockCount: r.stockCount,
      inStock: r.inStock !== false,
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
      },
      sellingPrice: r.sellingPrice,
      stockCount: r.stockCount,
      inStock: r.inStock !== false,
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
