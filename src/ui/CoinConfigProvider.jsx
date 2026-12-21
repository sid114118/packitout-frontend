import React, { createContext, useContext, useEffect, useState, useMemo, useCallback } from 'react';

const BASE_URL = (import.meta.env.VITE_API_BASE || 'https://darkslategrey-snail-415133.hostingersite.com');

export const DEFAULT_COIN_CONFIG = {
  enabled: true,
  coinsPerRupee: 10,
  maxDiscountPercent: 10,
  minOrderToRedeem: 0,
  onlineEarnRupeesPerCoin: 10,
  minOrderToEarn: 0,
  posEarnRupeesPerCoin: 20,
  posMinEarnCoins: 2,
  posWelcomeBonus: 10,
  referralBonusCoins: 50,
};

const STORAGE_KEY = 'packitout_coin_config_v1';

const normalizeCoinConfig = (raw = {}) => {
  const num = (v, def, min = 0) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(min, n) : def;
  };
  return {
    enabled: raw.enabled !== false,
    coinsPerRupee: num(raw.coinsPerRupee, DEFAULT_COIN_CONFIG.coinsPerRupee, 1),
    maxDiscountPercent: Math.min(100, num(raw.maxDiscountPercent, DEFAULT_COIN_CONFIG.maxDiscountPercent, 0)),
    minOrderToRedeem: num(raw.minOrderToRedeem, DEFAULT_COIN_CONFIG.minOrderToRedeem, 0),
    onlineEarnRupeesPerCoin: num(raw.onlineEarnRupeesPerCoin, DEFAULT_COIN_CONFIG.onlineEarnRupeesPerCoin, 1),
    minOrderToEarn: num(raw.minOrderToEarn, DEFAULT_COIN_CONFIG.minOrderToEarn, 0),
    posEarnRupeesPerCoin: num(raw.posEarnRupeesPerCoin, DEFAULT_COIN_CONFIG.posEarnRupeesPerCoin, 1),
    posMinEarnCoins: Math.floor(num(raw.posMinEarnCoins, DEFAULT_COIN_CONFIG.posMinEarnCoins, 0)),
    posWelcomeBonus: Math.floor(num(raw.posWelcomeBonus, DEFAULT_COIN_CONFIG.posWelcomeBonus, 0)),
    referralBonusCoins: Math.floor(num(raw.referralBonusCoins, DEFAULT_COIN_CONFIG.referralBonusCoins, 0)),
  };
};

function loadCached() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return normalizeCoinConfig(parsed);
  } catch { /* ignore */ }
  return null;
}

const CoinConfigContext = createContext({
  config: DEFAULT_COIN_CONFIG,
  refresh: () => {},
});

/**
 * Provides global coin distribution & redemption rules synced from `/coin-config`.
 */
export function CoinConfigProvider({ children }) {
  const [config, setConfig] = useState(() => loadCached() || DEFAULT_COIN_CONFIG);

  const fetchConfig = useCallback(async () => {
    try {
      const res = await fetch(`${BASE_URL}/coin-config`);
      if (!res.ok) return;
      const doc = await res.json();
      const normalized = normalizeCoinConfig(doc);
      setConfig(normalized);
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized)); } catch { /* ignore */ }
    } catch { /* offline -> keep cached */ }
  }, []);

  useEffect(() => { fetchConfig(); }, [fetchConfig]);

  const value = useMemo(() => ({ config, refresh: fetchConfig }), [config, fetchConfig]);
  return <CoinConfigContext.Provider value={value}>{children}</CoinConfigContext.Provider>;
}

export function useCoinConfig() {
  return useContext(CoinConfigContext);
}

/**
 * Mirrors backend computeCoinRedemption() for Cart and Counter POS previews.
 */
export function calcCoinRedemption(subtotal, userCoins, coinConfig, shop) {
  const cfg = coinConfig || DEFAULT_COIN_CONFIG;
  const safeSubtotal = Math.max(0, Number(subtotal) || 0);
  const safeUserCoins = Math.max(0, Math.floor(Number(userCoins) || 0));
  const shopAllows = shop?.coinsRedeemEnabled !== false;
  const meetsMin = safeSubtotal >= (cfg.minOrderToRedeem || 0);

  if (!cfg.enabled || !shopAllows || !meetsMin) {
    return {
      canRedeem: Boolean(cfg.enabled && shopAllows),
      meetsMin,
      maxCoinsConsumable: 0,
      maxUsableDiscount: 0,
      coinsToUse: 0,
      discount: 0,
    };
  }

  const maxDiscountAllowed = safeSubtotal * ((cfg.maxDiscountPercent || 0) / 100);
  const maxCoinsConsumable = Math.floor(maxDiscountAllowed * (cfg.coinsPerRupee || 10));
  const maxUsableDiscount = Number((maxCoinsConsumable / (cfg.coinsPerRupee || 10)).toFixed(2));
  const coinsToUse = Math.min(safeUserCoins, maxCoinsConsumable);
  const discount = Number((coinsToUse / (cfg.coinsPerRupee || 10)).toFixed(2));

  return {
    canRedeem: true,
    meetsMin: true,
    maxCoinsConsumable,
    maxUsableDiscount,
    coinsToUse,
    discount,
  };
}

export function calcOnlineEarnPreview(orderTotal, coinConfig, shop) {
  const cfg = coinConfig || DEFAULT_COIN_CONFIG;
  const safeTotal = Math.max(0, Number(orderTotal) || 0);
  if (!cfg.enabled || shop?.coinsEarnEnabled === false || safeTotal < (cfg.minOrderToEarn || 0)) {
    return 0;
  }
  return Math.floor(safeTotal / (cfg.onlineEarnRupeesPerCoin || 10));
}

export function calcPosEarnPreview(finalTotal, isNewCustomer, coinConfig, shop) {
  const cfg = coinConfig || DEFAULT_COIN_CONFIG;
  const safeTotal = Math.max(0, Number(finalTotal) || 0);
  if (!cfg.enabled || shop?.coinsEarnEnabled === false) {
    return 0;
  }
  let baseEarned = 0;
  if (safeTotal >= (cfg.minOrderToEarn || 0)) {
    const rate = cfg.posEarnRupeesPerCoin || 20;
    const minCoins = cfg.posMinEarnCoins ?? 2;
    baseEarned = safeTotal >= rate
      ? Math.max(minCoins, Math.floor(safeTotal / rate))
      : (minCoins > 0 ? 1 : 0);
  }
  return baseEarned + (isNewCustomer ? (cfg.posWelcomeBonus || 0) : 0);
}
