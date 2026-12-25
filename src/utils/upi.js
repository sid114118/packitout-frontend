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
