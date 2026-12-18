import React, { useMemo, useRef, useState, useEffect } from 'react';
import { cdnImage } from '../utils/cloudinaryUrl.js';

const buildSearchBlob = (item) => {
  const parts = [
    item.name,
    item.brand && item.brand !== 'nan' ? item.brand : '',
    item.category,
    item.subCategory,
    Array.isArray(item.searchTags) ? item.searchTags.join(' ') : item.searchTags,
  ];
  if (Array.isArray(item.variants)) {
    item.variants.forEach((v) => {
      if (v?.name) parts.push(v.name);
      if (v?.qnty) parts.push(v.qnty);
    });
  }
  return parts.filter(Boolean).join(' ').toLowerCase();
};

const isLooseItem = (item, blob) => {
  const b = String(item.brand || '').trim().toLowerCase();
  const unbranded = !b || b === 'nan' || b === 'loose' || b === 'general' || b === 'standard' || b === 'local' || b === 'unbranded';
  return unbranded || /\b(loose|khula)\b/i.test(blob);
};

const STATIONERY_RE = /\b(stationery|stationary|notebooks?|registers?|exercise\s*books?|sketch\s*books?|drawing\s*books?|diar(y|ies)|pens?|ballpoint|gel\s*pen|pencils?|colou?r\s*pencils?|crayons?|sketch\s*pen|erasers?|sharpeners?|highlighters?|markers?|geometry|rulers?|staplers?|fevicol|glue\s*stick|chart\s*paper)\b/i;
const MAKEUP_RE = /\b(makeup|make\s*up|lipsticks?|lip\s*gloss|lip\s*liner|lip\s*tint|kajal|eyeliners?|eye\s*liners?|mascara|foundations?|compact\s*powder|concealers?|blush|primers?|bb\s*cream|cc\s*cream|nail\s*polish|nail\s*paint|nail\s*(polish\s*)?remover|makeup\s*remover|sindoor|bindi|eyeshadow|eye\s*shadow|beauty\s*blender|makeup\s*brush)\b/i;
const BEAUTY_GROOMING_RE = /\b(beauty|grooming|soaps?|shampoos?|conditioners?|face\s*wash|creams?|lotions?|moisturi[sz]ers?|razors?|shaving|body\s*wash|deodorants?|perfumes?|talc|serums?|sunscreens?|lip\s*balm)\b/i;
const CANDLES_RE = /\b(candles?|mombatti|tea\s*lights?|tealights?|wax\s*candles?|birthday\s*candles?|pillar\s*candles?)\b/i;
const DIYAS_RE = /\b(diyas?|deepaks?|earthen\s*lamps?|mitti\s*diya|clay\s*diya)\b/i;
const GARAM_MASALA_RE = /\b(garam\s*masala|laung|cloves?|elaichi|cardamom|badi\s*elaichi|marich|kali\s*mirch|black\s*pepper|peppercorns?|tej\s*patta|bay\s*lea(f|ves)|dalchini|cinnamon|jeera|cumin|jaiphal|nutmeg|javitri|mace|star\s*anise|chakra\s*phool|shahi\s*jeera|saunf|fennel|ajwain|carom|methi\s*dana|kalonji|nigella|sabut\s*masala|whole\s*spices?)\b/i;
const LOOSE_LONG_CLOVE_RE = /\blong\b(?!\s*(grain|life|lasting|stay|hair|wear))/i;
const LOOSE_STAPLES_RE = /\b(atta|aata|wheat\s*flour|besan|sooji|suji|rava|maida|daliya|poha|rice|chawal|basmati|sona\s*masoori|dal|daal|toor|arhar|moong|masoor|urad|chana|rajma|kabuli|lobia|matar|peas|methi|mathi|dhaniya|coriander|sugar|chini|cheeni|jaggery|gud|sabudana|muri|murmura|soya\s*chunks?)\b/i;
const DRY_FRUITS_RE = /\b(dry\s*fruits?|dryfruits?|badam|almonds?|kaju|cashews?|kishmish|kissmis|raisins?|makhana|fox\s*nuts?|foxnuts?|pista|pistachios?|akhrot|walnuts?|anjeer|figs?|khajoor|dates|chironji|munakka|apricots?|khubani|panchmewa|mixed\s*nuts)\b/i;
const DRY_FRUITS_EXCLUDE_RE = /\b(biscuits?|cookies?|chocolates?|ice\s*cream|kulfi|cornflakes|muesli|oats|soaps?|shampoos?|creams?|hair\s*oil|milk\s*shake|badam\s*drink)\b/i;

const SPOTLIGHT_DEFS = [
  {
    id: 'stationery',
    title: 'Stationery Essentials',
    subtitle: 'Notebooks, pens, colours, pencils & more',
    listTitle: 'Stationery',
    image: 'https://res.cloudinary.com/dj48tkcsw/image/upload/v1797611729/packitout/categories/spotlight_stationery.jpg',
    bgColor: '#eef2f6',
    dark: false,
    preserveOrder: false,
    match: (items) =>
      items.filter(({ item, blob }) => {
        const cat = String(item.category || '').toLowerCase();
        const sub = String(item.subCategory || '').toLowerCase();
        return sub.includes('stationer') || cat.includes('stationer') || STATIONERY_RE.test(blob);
      }).map(e => e.item),
  },
  {
    id: 'makeup',
    title: 'Makeup & Beauty Studio',
    subtitle: 'Lipsticks, kajal, foundation, nail paint & grooming',
    listTitle: 'Makeup & Beauty',
    image: 'https://res.cloudinary.com/dj48tkcsw/image/upload/v1797611731/packitout/categories/spotlight_makeup.jpg',
    bgColor: '#f5ebe7',
    dark: false,
    preserveOrder: true,
    match: (items) => {
      const tier1 = [];
      const tier2 = [];
      const seen = new Set();
      items.forEach(({ item, blob }) => {
        const id = String(item._id);
        const cat = String(item.category || '').toLowerCase();
        const sub = String(item.subCategory || '').toLowerCase();
        if (MAKEUP_RE.test(blob) || sub.includes('makeup') || sub.includes('cosmetic')) {
          tier1.push(item);
          seen.add(id);
        } else if (
          !seen.has(id) &&
          (cat.includes('beauty') || cat.includes('grooming') || BEAUTY_GROOMING_RE.test(blob))
        ) {
          tier2.push(item);
          seen.add(id);
        }
      });
      return [...tier1, ...tier2];
    },
  },
  {
    id: 'candles',
    title: 'Candles & Glow',
    subtitle: 'Birthday, wax, tealight candles & diyas',
    listTitle: 'Candles & Diyas',
    image: 'https://res.cloudinary.com/dj48tkcsw/image/upload/v1797611733/packitout/categories/spotlight_candles.jpg',
    bgColor: '#3b0a14',
    dark: true,
    preserveOrder: true,
    match: (items) => {
      const tier1 = [];
      const tier2 = [];
      const seen = new Set();
      items.forEach(({ item, blob }) => {
        const id = String(item._id);
        if (CANDLES_RE.test(blob)) {
          tier1.push(item);
          seen.add(id);
        } else if (!seen.has(id) && DIYAS_RE.test(blob)) {
          tier2.push(item);
          seen.add(id);
        }
      });
      return [...tier1, ...tier2];
    },
  },
  {
    id: 'masala',
    title: 'Loose Garam Masala',
    subtitle: 'Laung, elaichi, kali mirch, tej patta, dalchini & jeera',
    listTitle: 'Loose Garam Masala',
    image: 'https://res.cloudinary.com/dj48tkcsw/image/upload/v1797611769/packitout/categories/spotlight_masala.jpg',
    bgColor: '#ebe0d1',
    dark: false,
    preserveOrder: false,
    match: (items) =>
      items.filter(({ item, blob }) => {
        if (!isLooseItem(item, blob)) return false;
        if (GARAM_MASALA_RE.test(blob)) return true;
        const cat = String(item.category || '').toLowerCase();
        return cat.includes('spice') && LOOSE_LONG_CLOVE_RE.test(blob);
      }).map(e => e.item),
  },
  {
    id: 'loose',
    title: 'Everyday Loose Staples',
    subtitle: 'Loose atta, rice, dal, methi, matar & dhaniya',
    listTitle: 'Loose Products',
    image: 'https://res.cloudinary.com/dj48tkcsw/image/upload/v1797611779/packitout/categories/spotlight_loose.jpg',
    bgColor: '#e6dfd5',
    dark: false,
    preserveOrder: false,
    match: (items) =>
      items.filter(({ item, blob }) => {
        if (!isLooseItem(item, blob)) return false;
        if (GARAM_MASALA_RE.test(blob)) return false;
        return LOOSE_STAPLES_RE.test(blob);
      }).map(e => e.item),
  },
  {
    id: 'dryfruits',
    title: 'Dry Fruits & Nuts',
    subtitle: 'Badam, kaju, kishmish, makhana — loose & packed',
    listTitle: 'Dry Fruits',
    image: 'https://res.cloudinary.com/dj48tkcsw/image/upload/v1797611781/packitout/categories/spotlight_dryfruits.jpg',
    bgColor: '#0f2454',
    dark: true,
    preserveOrder: false,
    match: (items) =>
      items.filter(({ item, blob }) => {
        if (DRY_FRUITS_EXCLUDE_RE.test(blob)) return false;
        if (DRY_FRUITS_RE.test(blob)) return true;
        const sub = String(item.subCategory || '').toLowerCase();
        return sub.includes('dry fruit') || sub.includes('dryfruit') || sub.includes('nuts');
      }).map(e => e.item),
  },
];

/**
 * Horizontal peek-style spotlight collections carousel placed between Price Crash
 * and Top Picks for You. Auto-scrolls smoothly with CSS snap-points and pauses on interaction.
 */
export default function SpotlightCarousel({ items = [], onSelectCollection }) {
  const trackRef = useRef(null);
  const activeIndexRef = useRef(0);
  const isAutoScrollingRef = useRef(false);
  const autoScrollClearRef = useRef(null);
  const [isPaused, setIsPaused] = useState(false);
  const resumeTimerRef = useRef(null);

  const collections = useMemo(() => {
    const indexed = (Array.isArray(items) ? items : [])
      .filter(i => i && i.inStock !== false)
      .map(item => ({ item, blob: buildSearchBlob(item) }));

    return SPOTLIGHT_DEFS
      .map(def => ({ ...def, matchedItems: def.match(indexed) }))
      .filter(col => col.matchedItems.length > 0);
  }, [items]);

  const pauseBriefly = () => {
    setIsPaused(true);
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
  };

  const scheduleResume = () => {
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    resumeTimerRef.current = setTimeout(() => setIsPaused(false), 2000);
  };

  useEffect(() => {
    return () => {
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
      if (autoScrollClearRef.current) clearTimeout(autoScrollClearRef.current);
    };
  }, []);

  useEffect(() => {
    if (collections.length <= 1 || isPaused) return;
    const timer = setInterval(() => {
      const next = (activeIndexRef.current + 1) % collections.length;
      activeIndexRef.current = next;
      const track = trackRef.current;
      const cardEl = track?.children?.[next];
      if (track && cardEl) {
        isAutoScrollingRef.current = true;
        if (autoScrollClearRef.current) clearTimeout(autoScrollClearRef.current);
        autoScrollClearRef.current = setTimeout(() => {
          isAutoScrollingRef.current = false;
        }, 650);
        const targetLeft = cardEl.offsetLeft - (track.clientWidth - cardEl.clientWidth) / 2;
        track.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [collections.length, isPaused]);

  const handleTrackScroll = () => {
    if (isAutoScrollingRef.current) return;
    const track = trackRef.current;
    if (!track || !track.children.length) return;
    const center = track.scrollLeft + track.clientWidth / 2;
    let closestIdx = 0;
    let minDist = Infinity;
    Array.from(track.children).forEach((el, idx) => {
      const elCenter = el.offsetLeft + el.clientWidth / 2;
      const dist = Math.abs(elCenter - center);
      if (dist < minDist) {
        minDist = dist;
        closestIdx = idx;
      }
    });
    activeIndexRef.current = closestIdx;
  };

  if (collections.length === 0) return null;

  return (
    <div style={{ margin: '10px 0 22px 0' }}>
      <div
        ref={trackRef}
        className="hide-scroll"
        onScroll={handleTrackScroll}
        onMouseEnter={pauseBriefly}
        onMouseLeave={() => setIsPaused(false)}
        onTouchStart={pauseBriefly}
        onTouchEnd={scheduleResume}
        onPointerDown={pauseBriefly}
        onPointerUp={scheduleResume}
        style={{
          display: 'flex',
          gap: '12px',
          overflowX: 'auto',
          padding: '4px 16px 6px',
          scrollSnapType: 'x mandatory',
          scrollBehavior: 'smooth',
          WebkitOverflowScrolling: 'touch',
          scrollbarWidth: 'none'
        }}
      >
        {collections.map((col) => (
          <div
            key={col.id}
            role="button"
            tabIndex={0}
            onClick={() => onSelectCollection && onSelectCollection({
              title: col.listTitle,
              items: col.matchedItems,
              preserveOrder: col.preserveOrder,
            })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectCollection && onSelectCollection({
                  title: col.listTitle,
                  items: col.matchedItems,
                  preserveOrder: col.preserveOrder,
                });
              }
            }}
            className="pio-press"
            style={{
              flex: '0 0 68%',
              minWidth: '238px',
              maxWidth: '300px',
              height: '240px',
              borderRadius: '18px',
              backgroundColor: col.bgColor,
              position: 'relative',
              overflow: 'hidden',
              scrollSnapAlign: 'center',
              cursor: 'pointer',
              boxShadow: '0 4px 16px rgba(15, 23, 42, 0.08)',
              fontFamily: 'system-ui, -apple-system, sans-serif',
              userSelect: 'none'
            }}
          >
            <img
              src={cdnImage(col.image, 500)}
              alt={col.title}
              loading="lazy"
              decoding="async"
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                objectPosition: 'right bottom',
                pointerEvents: 'none'
              }}
            />

            <div
              style={{
                position: 'relative',
                zIndex: 2,
                height: '100%',
                padding: '18px 16px',
                boxSizing: 'border-box',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                alignItems: 'flex-start'
              }}
            >
              <div>
                <h3
                  style={{
                    margin: 0,
                    fontSize: '1.16rem',
                    fontWeight: 900,
                    lineHeight: 1.18,
                    letterSpacing: '-0.3px',
                    color: col.dark ? '#ffffff' : '#0f172a',
                    maxWidth: '84%'
                  }}
                >
                  {col.title}
                </h3>
                <p
                  style={{
                    margin: '7px 0 0 0',
                    fontSize: '0.78rem',
                    fontWeight: 500,
                    lineHeight: 1.35,
                    color: col.dark ? 'rgba(255, 255, 255, 0.88)' : '#334155',
                    maxWidth: '78%'
                  }}
                >
                  {col.subtitle}
                </p>
              </div>

              <span
                style={{
                  display: 'inline-block',
                  padding: '8px 15px',
                  borderRadius: '10px',
                  fontSize: '0.8rem',
                  fontWeight: 800,
                  backgroundColor: col.dark ? '#ffffff' : '#0f172a',
                  color: col.dark ? '#0f172a' : '#ffffff',
                  boxShadow: '0 2px 8px rgba(0, 0, 0, 0.14)'
                }}
              >
                Shop now
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
