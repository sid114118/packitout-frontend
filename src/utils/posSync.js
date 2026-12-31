// FIFO Background Sync Worker for Local-First Counter POS
import { shopFetch } from './api.js';
import {
  isPosDbSupported,
  ensurePersistentStorage,
  getOutboxItems,
  getOutboxSummary,
  getSyncMeta,
  savePosSnapshot,
  markOutboxItemSynced,
  markOutboxItemFailed,
  retryFailedOutboxItems,
  upsertLearnedItemLocal,
  saveLocalRegisterState,
} from './posDb.js';

const inFlightByShop = new Map();
let syncChannel = null;

try {
  if (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
    syncChannel = new window.BroadcastChannel('zeepzy_pos_sync');
  }
} catch {
  syncChannel = null;
}

export function emitPosSyncEvent(detail = {}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('ZEEPZY_POS_SYNC_EVENT', { detail }));
  try {
    syncChannel?.postMessage({ ...detail, fromTab: true });
  } catch {
    /* ignore */
  }
}

export function onPosSyncEvent(handler) {
  if (typeof window === 'undefined') return () => {};
  const onWin = (e) => handler(e.detail || {});
  const onChan = (e) => handler(e.data || {});
  window.addEventListener('ZEEPZY_POS_SYNC_EVENT', onWin);
  syncChannel?.addEventListener('message', onChan);
  return () => {
    window.removeEventListener('ZEEPZY_POS_SYNC_EVENT', onWin);
    syncChannel?.removeEventListener('message', onChan);
  };
}

async function fetchWithTimeout(shopData, path, init = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await shopFetch(shopData, path, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function flushPosOutbox(shopData, { retryFailed = false } = {}) {
  const shopId = shopData?._id ? String(shopData._id) : '';
  if (!shopId || !isPosDbSupported()) {
    return { syncedCount: 0, pendingCount: 0, failedCount: 0 };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const summary = await getOutboxSummary(shopId);
    return { ...summary, syncedCount: 0, offline: true };
  }

  if (inFlightByShop.has(shopId)) {
    return inFlightByShop.get(shopId);
  }

  const runPromise = (async () => {
    if (retryFailed) {
      await retryFailedOutboxItems(shopId);
    }

    const allItems = await getOutboxItems(shopId);
    const pendingItems = allItems.filter(it => it.status !== 'failed');
    if (pendingItems.length === 0) {
      const summary = await getOutboxSummary(shopId);
      return { ...summary, syncedCount: 0 };
    }

    emitPosSyncEvent({ shopId, syncing: true, pendingCount: pendingItems.length });

    let syncedCount = 0;
    let authExpired = false;
    let networkError = false;
    let lastSyncedBill = null;

    for (const job of pendingItems) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        networkError = true;
        break;
      }

      try {
        if (job.type === 'CREATE_POS_BILL') {
          const res = await fetchWithTimeout(
            shopData,
            `/shops/${shopId}/pos-bills`,
            {
              method: 'POST',
              body: JSON.stringify(job.payload),
            },
            14000
          );

          if (res.status === 401) {
            authExpired = true;
            break;
          }

          const data = await res.json().catch(() => ({}));
          if (res.ok && data?.success) {
            await markOutboxItemSynced(shopId, job.clientMutationId, data.order);
            syncedCount += 1;
            lastSyncedBill = data;
            emitPosSyncEvent({
              shopId,
              itemSynced: true,
              type: 'CREATE_POS_BILL',
              clientBillId: job.clientMutationId,
              order: data.order,
              khataAccount: data.khataAccount,
              inventoryUpdates: data.inventoryUpdates,
            });
          } else if (res.status >= 400 && res.status < 500) {
            await markOutboxItemFailed(shopId, job.clientMutationId, data?.error || `Rejected (${res.status})`, true);
          } else {
            await markOutboxItemFailed(shopId, job.clientMutationId, data?.error || `Server error (${res.status})`, false);
            networkError = true;
            break;
          }
        } else if (job.type === 'KHATA_RECORD_PAYMENT') {
          const res = await fetchWithTimeout(
            shopData,
            `/shops/${shopId}/khata/record-payment`,
            {
              method: 'POST',
              body: JSON.stringify(job.payload),
            },
            12000
          );

          if (res.status === 401) {
            authExpired = true;
            break;
          }

          const data = await res.json().catch(() => ({}));
          if (res.ok && data?.success) {
            await markOutboxItemSynced(shopId, job.clientMutationId, null);
            syncedCount += 1;
            emitPosSyncEvent({
              shopId,
              itemSynced: true,
              type: 'KHATA_RECORD_PAYMENT',
              clientMutationId: job.clientMutationId,
              account: data.account,
            });
          } else if (res.status >= 400 && res.status < 500) {
            await markOutboxItemFailed(shopId, job.clientMutationId, data?.error || `Rejected (${res.status})`, true);
          } else {
            await markOutboxItemFailed(shopId, job.clientMutationId, data?.error || `Server error (${res.status})`, false);
            networkError = true;
            break;
          }
        } else if (job.type === 'LEARN_POS_ITEM') {
          const res = await fetchWithTimeout(
            shopData,
            `/shops/${shopId}/pos-learn-item`,
            {
              method: 'POST',
              body: JSON.stringify(job.payload),
            },
            12000
          );

          if (res.status === 401) {
            authExpired = true;
            break;
          }

          const data = await res.json().catch(() => ({}));
          if (res.ok && data?.success) {
            if (data.item) {
              await upsertLearnedItemLocal(shopId, data.item, { queueSync: false });
            }
            await markOutboxItemSynced(shopId, job.clientMutationId, null);
            syncedCount += 1;
            emitPosSyncEvent({
              shopId,
              itemSynced: true,
              type: 'LEARN_POS_ITEM',
              clientMutationId: job.clientMutationId,
              item: data.item,
              tempProductId: job.tempProductId,
            });
          } else if (res.status >= 400 && res.status < 500) {
            await markOutboxItemFailed(shopId, job.clientMutationId, data?.error || `Rejected (${res.status})`, true);
          } else {
            await markOutboxItemFailed(shopId, job.clientMutationId, data?.error || `Server error (${res.status})`, false);
            networkError = true;
            break;
          }
        } else if (job.type === 'POS_BILL_RETURN') {
          const res = await fetchWithTimeout(
            shopData,
            `/shops/${shopId}/pos-bills/${encodeURIComponent(job.targetOrderId)}/return`,
            {
              method: 'POST',
              body: JSON.stringify(job.payload),
            },
            12000
          );

          if (res.status === 401) {
            authExpired = true;
            break;
          }

          const data = await res.json().catch(() => ({}));
          if (res.ok && data?.success) {
            await markOutboxItemSynced(shopId, job.clientMutationId, data.order || null);
            syncedCount += 1;
            emitPosSyncEvent({
              shopId,
              itemSynced: true,
              type: 'POS_BILL_RETURN',
              clientMutationId: job.clientMutationId,
              order: data.order,
              inventoryUpdates: data.inventoryUpdates,
              khataAccount: data.khataAccount,
            });
          } else if (res.status >= 400 && res.status < 500) {
            await markOutboxItemFailed(shopId, job.clientMutationId, data?.error || `Rejected (${res.status})`, true);
          } else {
            await markOutboxItemFailed(shopId, job.clientMutationId, data?.error || `Server error (${res.status})`, false);
            networkError = true;
            break;
          }
        } else if (job.type === 'CASH_REGISTER_ACTION') {
          const res = await fetchWithTimeout(
            shopData,
            `/shops/${shopId}${job.endpointPath}`,
            {
              method: job.method || 'POST',
              body: JSON.stringify(job.payload || {}),
            },
            12000
          );

          if (res.status === 401) {
            authExpired = true;
            break;
          }

          const data = await res.json().catch(() => ({}));
          if (res.ok && data?.success) {
            if (data.session) {
              await saveLocalRegisterState(shopId, data.session, data.todayKhataCollections || null);
            }
            await markOutboxItemSynced(shopId, job.clientMutationId, null);
            syncedCount += 1;
            emitPosSyncEvent({
              shopId,
              itemSynced: true,
              type: 'CASH_REGISTER_ACTION',
              clientMutationId: job.clientMutationId,
              todayRegister: data.session || null,
              todayKhataCollections: data.todayKhataCollections || null,
            });
          } else if (res.status >= 400 && res.status < 500) {
            await markOutboxItemFailed(shopId, job.clientMutationId, data?.error || `Rejected (${res.status})`, true);
          } else {
            await markOutboxItemFailed(shopId, job.clientMutationId, data?.error || `Server error (${res.status})`, false);
            networkError = true;
            break;
          }
        } else if (job.type === 'PURCHASE_STOCK_IN') {
          const res = await fetchWithTimeout(
            shopData,
            `/shops/${shopId}/purchases`,
            {
              method: 'POST',
              body: JSON.stringify(job.payload || {}),
            },
            14000
          );

          if (res.status === 401) {
            authExpired = true;
            break;
          }

          const data = await res.json().catch(() => ({}));
          if (res.ok && data?.success) {
            await markOutboxItemSynced(shopId, job.clientMutationId, null);
            syncedCount += 1;
            emitPosSyncEvent({
              shopId,
              itemSynced: true,
              type: 'PURCHASE_STOCK_IN',
              clientMutationId: job.clientMutationId,
              invoice: data.invoice || null,
              supplier: data.supplier || null,
              inventoryUpdates: data.inventoryUpdates || [],
            });
          } else if (res.status >= 400 && res.status < 500) {
            await markOutboxItemFailed(shopId, job.clientMutationId, data?.error || `Rejected (${res.status})`, true);
          } else {
            await markOutboxItemFailed(shopId, job.clientMutationId, data?.error || `Server error (${res.status})`, false);
            networkError = true;
            break;
          }
        }
      } catch (err) {
        await markOutboxItemFailed(shopId, job.clientMutationId, err?.message || 'Network timeout', false);
        networkError = true;
        break;
      }
    }

    const summary = await getOutboxSummary(shopId);
    const meta = await getSyncMeta(shopId);
    emitPosSyncEvent({
      shopId,
      syncing: false,
      pendingCount: summary.pendingCount,
      failedCount: summary.failedCount,
      syncedCount,
      authExpired,
      networkError,
      lastSyncAt: meta?.lastSyncAt || null,
    });

    return {
      ...summary,
      syncedCount,
      authExpired,
      networkError,
      lastSyncedBill,
    };
  })();

  inFlightByShop.set(shopId, runPromise);
  try {
    return await runPromise;
  } finally {
    inFlightByShop.delete(shopId);
  }
}

export async function syncShopPosBootstrap(shopData) {
  const shopId = shopData?._id ? String(shopData._id) : '';
  if (!shopId || !isPosDbSupported()) return null;

  ensurePersistentStorage();

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return null;
  }

  // Always push pending offline mutations before pulling fresh state
  const flushRes = await flushPosOutbox(shopData);
  if (flushRes?.authExpired) return { authExpired: true };

  try {
    const res = await fetchWithTimeout(shopData, `/shops/${shopId}/pos-sync`, {}, 15000);
    if (!res.ok) {
      if (res.status === 401) return { authExpired: true };
      return null;
    }
    const payload = await res.json().catch(() => null);
    if (!payload) return null;
    await savePosSnapshot(shopId, payload);

    const summary = await getOutboxSummary(shopId);
    emitPosSyncEvent({
      shopId,
      bootstrapped: true,
      syncing: false,
      pendingCount: summary.pendingCount,
      failedCount: summary.failedCount,
      lastSyncAt: payload.serverTime,
      shopMeta: payload.shopMeta || null,
      todayRegister: payload.todayRegister !== undefined ? payload.todayRegister : undefined,
      todayKhataCollections: payload.todayKhataCollections || null,
      suppliers: Array.isArray(payload.suppliers) ? payload.suppliers : [],
    });
    return payload;
  } catch {
    return null;
  }
}
