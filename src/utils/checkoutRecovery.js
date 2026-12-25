const CHECKOUT_DRAFT_KEY = 'packitout_pending_checkout_v1';
const DRAFT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

/**
 * Deterministic fingerprint of cart items + shop so a stale recovery draft
 * from an old basket is never re-applied to a modified cart.
 */
export const computeCartSignature = (cart = []) => {
  const clean = (Array.isArray(cart) ? cart : []).filter(Boolean);
  if (clean.length === 0) return '';
  const shopId = String(clean[0]?.shopId || '');
  const itemsPart = clean
    .map((item) => `${String(item._id)}:${Number(item.qty || 1)}`)
    .sort()
    .join('|');
  return `${shopId}::${itemsPart}`;
};

export const loadCheckoutDraft = ({ userId, cart }) => {
  try {
    const raw = localStorage.getItem(CHECKOUT_DRAFT_KEY);
    if (!raw) return null;
    const draft = JSON.parse(raw);
    if (!draft || typeof draft !== 'object') return null;

    if (!draft.savedAt || Date.now() - Number(draft.savedAt) > DRAFT_TTL_MS) {
      localStorage.removeItem(CHECKOUT_DRAFT_KEY);
      return null;
    }

    if (userId && draft.userId && String(draft.userId) !== String(userId)) {
      return null;
    }

    const currentSig = computeCartSignature(cart);
    if (!currentSig || draft.cartSignature !== currentSig) {
      return null;
    }

    return draft;
  } catch {
    return null;
  }
};

export const saveCheckoutDraft = (partial = {}) => {
  try {
    const existingRaw = localStorage.getItem(CHECKOUT_DRAFT_KEY);
    const existing = existingRaw ? JSON.parse(existingRaw) : {};
    const next = {
      ...(existing && typeof existing === 'object' ? existing : {}),
      ...partial,
      savedAt: Date.now(),
    };
    localStorage.setItem(CHECKOUT_DRAFT_KEY, JSON.stringify(next));
    return next;
  } catch {
    return null;
  }
};

export const clearCheckoutDraft = () => {
  try {
    localStorage.removeItem(CHECKOUT_DRAFT_KEY);
  } catch {}
};

export const validateUpiRefClient = (raw) => {
  const clean = String(raw || '').trim().replace(/\s+/g, '').toUpperCase();
  if (!clean) {
    return { ok: false, error: 'Please paste your UPI Transaction ID / 12-digit UTR number after paying.' };
  }
  if (!/^[A-Z0-9_-]{8,45}$/.test(clean)) {
    return { ok: false, error: 'Transaction ID / UTR must be 8 to 45 letters or digits (no spaces).' };
  }
  if (/^(.)\1+$/.test(clean) || clean === '12345678' || clean === '1234567890' || clean === '123456789012') {
    return { ok: false, error: 'Please enter the real Transaction ID / UTR from your UPI payment receipt.' };
  }
  return { ok: true, value: clean };
};
