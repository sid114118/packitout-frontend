/**
 * Builds an NPCI-compatible `upi://pay?...` deep link.
 * Keeps `@` unencoded inside `pa` so UPI apps like BHIM show `user@bank`
 * instead of `user%40bank`, while URL-encoding payee name and note cleanly.
 */
export const buildUpiDeepLink = ({ upiId, payeeName, amount, note } = {}) => {
  const cleanUpi = String(upiId || '').trim().replace(/\s+/g, '');
  if (!cleanUpi || !cleanUpi.includes('@')) return '';

  const encodedPa = encodeURIComponent(cleanUpi).replace(/%40/g, '@');
  const parts = [`pa=${encodedPa}`];

  const cleanName = String(payeeName || '').trim();
  if (cleanName) parts.push(`pn=${encodeURIComponent(cleanName)}`);

  const numAmt = Number(amount);
  if (Number.isFinite(numAmt) && numAmt > 0) {
    parts.push(`am=${numAmt.toFixed(2)}`);
  }

  parts.push('cu=INR');

  const cleanNote = String(note || '').trim();
  if (cleanNote) parts.push(`tn=${encodeURIComponent(cleanNote)}`);

  return `upi://pay?${parts.join('&')}`;
};

export const ANDROID_UPI_APPS = [
  {
    id: 'gpay',
    label: 'Google Pay',
    shortLabel: 'GPay',
    pkg: 'com.google.android.apps.nbu.paisa.user',
    accent: '#1d4ed8',
    bg: '#eff6ff',
    border: '#bfdbfe',
  },
  {
    id: 'phonepe',
    label: 'PhonePe',
    shortLabel: 'PhonePe',
    pkg: 'com.phonepe.app',
    accent: '#6d28d9',
    bg: '#f5f3ff',
    border: '#ddd6fe',
  },
  {
    id: 'paytm',
    label: 'Paytm',
    shortLabel: 'Paytm',
    pkg: 'net.one97.paytm',
    accent: '#0369a1',
    bg: '#f0f9ff',
    border: '#bae6fd',
  },
];

export const isAndroidDevice = () => {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent || '');
};

/**
 * Opens an Android UPI app home screen cleanly by package name (without passing
 * an unsigned `upi://pay?pa=...&am=...` intent), falling back to the checkout URL
 * if that specific app is not installed.
 */
export const buildAndroidAppIntentUrl = (packageName, fallbackUrl = '') => {
  if (!packageName) return '';
  const fallbackPart = fallbackUrl
    ? `S.browser_fallback_url=${encodeURIComponent(fallbackUrl)};`
    : '';
  return `intent://#Intent;package=${packageName};${fallbackPart}end`;
};

export const copyToClipboard = async (text) => {
  const val = String(text || '');
  if (!val) return false;
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(val);
      return true;
    }
  } catch { /* fall through to textarea copy */ }

  try {
    const el = document.createElement('textarea');
    el.value = val;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.left = '-9999px';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
};
