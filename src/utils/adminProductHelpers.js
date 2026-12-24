import * as XLSX from 'xlsx';
import { adminFetch } from './api.js';

/**
 * Compress/resize a desktop image in memory (max 1000px, WebP/JPEG) so large
 * photos or OneDrive-synced files never fail Multer's 8 MB limit or drop
 * mid-stream during upload. Falls back to an in-memory copy if decoding fails.
 */
async function prepareImageForUpload(file, maxSize = 1000) {
  const safeNameBase = String(file.name || 'product').replace(/\.[^.]+$/, '') || 'product';
  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read selected image file'));
      reader.onload = (ev) => resolve(ev.target.result);
      reader.readAsDataURL(file);
    });

    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onerror = () => reject(new Error('Could not decode image'));
      el.onload = () => resolve(el);
      el.src = dataUrl;
    });

    let { width, height } = img;
    if (width > height) {
      if (width > maxSize) {
        height = Math.round((height * maxSize) / width);
        width = maxSize;
      }
    } else if (height > maxSize) {
      width = Math.round((width * maxSize) / height);
      height = maxSize;
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, width);
    canvas.height = Math.max(1, height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const blob =
      (await new Promise((res) => canvas.toBlob(res, 'image/webp', 0.9))) ||
      (await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.88)));

    if (blob) {
      const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
      return new File([blob], `${safeNameBase}.${ext}`, {
        type: blob.type,
        lastModified: Date.now(),
      });
    }
  } catch {
    // Fallback below if browser cannot decode (e.g. HEIC)
  }

  const buffer = await file.arrayBuffer();
  return new File([buffer], file.name || `${safeNameBase}.jpg`, {
    type: file.type || 'image/jpeg',
    lastModified: Date.now(),
  });
}

/**
 * Upload an image file from desktop to Cloudinary via the backend admin endpoint.
 * Returns the hosted Cloudinary URL.
 */
export async function uploadAdminProductImage(file) {
  if (!file) throw new Error('No image file selected');
  if (file.type && !file.type.startsWith('image/')) {
    throw new Error('Please select a valid image file (PNG, JPG, WebP, etc.)');
  }

  const preparedFile = await prepareImageForUpload(file);
  if (preparedFile.size > 7.5 * 1024 * 1024) {
    throw new Error('Image is still over 7.5 MB after compression. Please pick a smaller image.');
  }

  const formData = new FormData();
  formData.append('image', preparedFile, preparedFile.name);

  let res;
  try {
    res = await adminFetch('/master-products/upload-image', {
      method: 'POST',
      body: formData,
    });
  } catch (err) {
    const kb = Math.max(1, Math.round(preparedFile.size / 1024));
    throw new Error(
      `Upload connection failed (${kb} KB). Please check your internet or backend server and try again.`
    );
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.url) {
    throw new Error(data?.error || `Failed to upload image (HTTP ${res.status})`);
  }

  return data.url;
}

function buildSheetWithColumnWidths(rows, widths, textColumns = []) {
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = widths.map((wch) => ({ wch }));

  // Force text cell type on barcode/phone/pincode/ID columns so Excel never
  // converts long digits into scientific notation (e.g. 8.90103E+12).
  if (textColumns.length > 0 && ws['!ref']) {
    const range = XLSX.utils.decode_range(ws['!ref']);
    for (let r = range.s.r + 1; r <= range.e.r; r += 1) {
      for (const c of textColumns) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = ws[addr];
        if (cell && cell.v !== undefined && cell.v !== null && cell.v !== '') {
          cell.t = 's';
          cell.v = String(cell.v);
          cell.z = '@';
        }
      }
    }
  }

  return ws;
}

function formatShopRequestRow(req) {
  const mrpVal = req?.mrp;
  const parsedMrp = mrpVal !== undefined && mrpVal !== null && mrpVal !== '' ? Number(mrpVal) : '';
  return {
    'Request ID': String(req?._id || ''),
    Status: req?.status || '',
    'Product Name': req?.name || '',
    Brand: req?.brand || '',
    Category: req?.category || '',
    'Sub Category': req?.subCategory || '',
    'MRP (₹)': Number.isFinite(parsedMrp) ? parsedMrp : '',
    'Pack Size': req?.qnty || '',
    Barcode: req?.barcode ? String(req.barcode) : '',
    Emoji: req?.emoji || '',
    'Image URL': req?.image || '',
    'Shop Name': req?.shopId?.name || 'Unknown Shop',
    'Shop Phone': req?.shopId?.phone ? String(req.shopId.phone) : '',
    Notes: req?.notes || '',
    'Rejection Reason': req?.rejectionReason || '',
    'Created At': req?.createdAt ? new Date(req.createdAt).toLocaleString() : '',
  };
}

function formatCustomerRequestRow(req) {
  return {
    'Request ID': String(req?._id || ''),
    Status: req?.status || '',
    'Product Name': req?.productName || '',
    Brand: req?.brand || '',
    'Customer Name': req?.userId?.name || (req?.userId ? 'Customer' : 'Unknown'),
    'Customer Phone': req?.userId?.phone ? String(req.userId.phone) : '',
    'Target Shop': req?.shopId?.name || 'Any shop',
    Pincode: req?.pincode ? String(req.pincode) : '',
    'Created At': req?.createdAt ? new Date(req.createdAt).toLocaleString() : '',
  };
}

const SHOP_COL_WIDTHS = [26, 12, 28, 18, 22, 18, 10, 14, 18, 8, 42, 24, 16, 28, 28, 22];
const SHOP_TEXT_COLS = [0, 8, 12]; // Request ID, Barcode, Shop Phone

const CUSTOMER_COL_WIDTHS = [26, 12, 28, 18, 20, 16, 24, 12, 22];
const CUSTOMER_TEXT_COLS = [0, 5, 7]; // Request ID, Customer Phone, Pincode

/**
 * Export shop and/or customer product requests to a formatted .xlsx file.
 * Returns the count of exported rows.
 */
export function exportRequestsToExcel({
  shopRequests = [],
  customerRequests = [],
  scope = 'all_shop', // 'all_shop' | 'pending_shop' | 'approved_shop' | 'rejected_shop' | 'customer_only' | 'all_combined'
}) {
  const wb = XLSX.utils.book_new();
  const dateStamp = new Date().toISOString().slice(0, 10);

  const filterShopBy = (status) =>
    shopRequests.filter((r) => String(r?.status || '').toLowerCase() === status.toLowerCase());

  let totalRows = 0;
  let filename = `zeepzy_requests_${dateStamp}.xlsx`;

  if (scope === 'customer_only') {
    if (customerRequests.length === 0) return 0;
    const ws = buildSheetWithColumnWidths(
      customerRequests.map(formatCustomerRequestRow),
      CUSTOMER_COL_WIDTHS,
      CUSTOMER_TEXT_COLS
    );
    XLSX.utils.book_append_sheet(wb, ws, 'Customer Requests');
    totalRows = customerRequests.length;
    filename = `zeepzy_customer_requests_${dateStamp}.xlsx`;
  } else if (scope === 'all_combined') {
    if (shopRequests.length === 0 && customerRequests.length === 0) return 0;
    if (shopRequests.length > 0) {
      const wsShop = buildSheetWithColumnWidths(
        shopRequests.map(formatShopRequestRow),
        SHOP_COL_WIDTHS,
        SHOP_TEXT_COLS
      );
      XLSX.utils.book_append_sheet(wb, wsShop, 'Shop Requests');
      totalRows += shopRequests.length;
    }
    if (customerRequests.length > 0) {
      const wsCust = buildSheetWithColumnWidths(
        customerRequests.map(formatCustomerRequestRow),
        CUSTOMER_COL_WIDTHS,
        CUSTOMER_TEXT_COLS
      );
      XLSX.utils.book_append_sheet(wb, wsCust, 'Customer Requests');
      totalRows += customerRequests.length;
    }
    filename = `zeepzy_all_requests_${dateStamp}.xlsx`;
  } else {
    let list = shopRequests;
    let label = 'all';
    if (scope === 'pending_shop') {
      list = filterShopBy('Pending');
      label = 'pending';
    } else if (scope === 'approved_shop') {
      list = filterShopBy('Approved');
      label = 'approved';
    } else if (scope === 'rejected_shop') {
      list = filterShopBy('Rejected');
      label = 'rejected';
    }
    if (list.length === 0) return 0;
    const ws = buildSheetWithColumnWidths(
      list.map(formatShopRequestRow),
      SHOP_COL_WIDTHS,
      SHOP_TEXT_COLS
    );
    XLSX.utils.book_append_sheet(wb, ws, 'Shop Requests');
    totalRows = list.length;
    filename = `zeepzy_shop_requests_${label}_${dateStamp}.xlsx`;
  }

  XLSX.writeFile(wb, filename);
  return totalRows;
}

export const CANONICAL_CATEGORIES = [
  'Breakfast Cereals',
  'Dairy, Bread & Eggs',
  'Fruits & Veg',
  'Atta & Rice',
  'Dals & Pulses',
  'Oil, Ghee & Salt',
  'Sauces & Spreads',
  'Chips & Namkeen',
  'Drinks & Juices',
  'Sweets & Chocolates',
  'Ice Creams',
  'Tea & Coffee',
  'Instant Food',
  'Bakery & Biscuits',
  'Healthy & Diet Snacks',
  'Spices & Condiments',
  'Dry Fruits & Cereals',
  'Bath & Body',
  'Beauty & Grooming',
  'Health & Pharma',
  'Cleaners & Repellents',
  'Baby Care',
  'Pet Care',
  'Pooja Needs',
  'Home & Office',
];

export function getProductAllCategories(item) {
  if (!item) return [];
  const out = [];
  const seen = new Set();
  const add = (val) => {
    const s = String(val || '').trim();
    if (!s || s.toLowerCase() === 'nan') return;
    const k = s.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push(s);
  };
  add(item.category);
  if (Array.isArray(item.extraCategories)) item.extraCategories.forEach(add);
  return out;
}

export function getProductAllSubCategories(item) {
  if (!item) return [];
  const out = [];
  const seen = new Set();
  const add = (val) => {
    const s = String(val || '').trim();
    if (!s || s.toLowerCase() === 'nan') return;
    const k = s.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push(s);
  };
  add(item.subCategory);
  if (Array.isArray(item.extraSubCategories)) item.extraSubCategories.forEach(add);
  return out;
}

export function productMatchesCategory(item, selectedCategory) {
  if (!item || !selectedCategory) return false;
  const searchLower = String(selectedCategory).trim().toLowerCase();
  const searchKey = normalizeCategoryKey(selectedCategory);
  return getProductAllCategories(item).some((c) => {
    const cLower = c.toLowerCase();
    return (
      cLower.includes(searchLower) ||
      searchLower.includes(cLower) ||
      (searchKey && normalizeCategoryKey(c) === searchKey)
    );
  });
}

export function productMatchesSubCategory(item, selectedSub) {
  if (!item || !selectedSub) return false;
  const target = String(selectedSub).trim();
  return getProductAllSubCategories(item).some((s) => s === target);
}

const CANONICAL_SUBCATEGORIES = {
  breakfastcereals: ['Breakfast Cereals', 'Kids Cereals'],
  dairybreadeggs: [
    'Milk & Cream',
    'Bread & Buns',
    'Butter & Cheese',
    'Curd & Yogurt',
    'Paneer & Tofu',
    'Dairy, Bread & Eggs',
  ],
  fruitsveg: ['Fresh Fruits', 'Fresh Vegetables', 'Herbs & Seasonings'],
  attarice: [
    'Atta',
    'Basmati Rice',
    'Daily Rice',
    'Besan, Maida & Suji',
    'Millets',
    'Poha, Dalia & Sabudana',
  ],
  dalpulses: [
    'Toor (Arhar) Dal',
    'Moong & Masoor Dal',
    'Chana Dal & Kala Chana',
    'Urad Dal',
    'Rajma & Chole',
    'Mix Dal & Other Pulses',
  ],
  oilgheesalt: [
    'Cooking Oil',
    'Refined Oils',
    'Mustard Oils',
    'Ghee',
    'Salt',
    'Sugar & Jaggery',
    'Salt & Sugar',
  ],
  saucesspreads: [
    'Ketchup & Tomato Sauces',
    'Jams & Honey',
    'Mayonnaise & Dips',
    'Cooking Sauces',
    'Sauces & Spreads',
  ],
  chipsnamkeen: ['Chips & Crisps', 'Traditional Namkeen', 'Extruded Snacks', 'Snacks'],
  drinksjuices: ['Soft Drinks & Water', 'Fruit Juices', 'Syrups & Squashes', 'Water & Soda', 'Beverages'],
  sweetschocolates: [
    'Chocolates',
    'Candies & Mints',
    'Candies & Gums',
    'Packaged Indian Sweets',
    'Sweets & Chocolates',
  ],
  icecreams: ['Cones & Bars', 'Tubs & Bricks', 'Ice Candies', 'Ice Creams'],
  teacoffee: ['Tea', 'Tea Leaves & Dust', 'Coffee', 'Green & Herbal Tea', 'Health Drinks'],
  instantfood: [
    'Instant Noodles',
    'Cup Noodles & Pasta',
    'Noodles & Pasta',
    'Ready-to-Eat Meals',
    'Soups',
    'Frozen Veg & Snacks',
  ],
  bakerybiscuits: ['Biscuits', 'Cookies', 'Cakes & Muffins', 'Rusk & Khari', 'Bakery', 'Baking Ingredients'],
  healthydietsnacks: ['Roasted Snacks', 'Sugar-Free Foods', 'Snacks'],
  spicescondiments: [
    'Blended Masalas',
    'Powdered Spices',
    'Whole Spices',
    'Ready Masalas',
    'Cooking Paste',
    'Herbs & Seasonings',
    'Spices',
  ],
  dryfruitscereals: [
    'Almonds & Cashews',
    'Pistachios Walnuts',
    'Raisins & Figs',
    'Dry Fruits & Seeds',
    'Seeds & Mixes',
  ],
  bathbody: [
    'Soaps & Body Wash',
    'Bar Soaps',
    'Handwashes',
    'Oral Care',
    'Hair Care',
    'Skin & Face Care',
    'Fragrances & Talc',
    'Bath & Body',
  ],
  beautygrooming: [
    'Skin Care & Lotions',
    'Hair Care & Oils',
    "Men's Grooming",
    'Deodorants & Fragrances',
    'Makeup & Cosmetics',
  ],
  healthpharma: [
    'OTC Medicines',
    'Digestives & Antacids',
    'First Aid',
    'Energy Sports Drinks',
    'Health & Pharma',
  ],
  cleanersrepellents: [
    'Surface Cleaners',
    'Floor & Surface Cleaners',
    'Toilet Cleaners',
    'Dishwash',
    'Laundry Care',
    'Insect Repellents',
    'Home Cleaners',
  ],
  babycare: ['Diapers & Wipes', 'Baby Food & Formula', 'Baby Skin & Bath', 'Baby Grooming & Soaps', 'Baby Care'],
  petcare: ['Dog Food', 'Cat Food'],
  poojaneeds: ['Agarbatti & Dhoop', 'Camphor & Cotton Wicks', 'Pooja Oil & Ghee', 'Pooja Samagri', 'Pooja Essentials'],
  homeoffice: ['Batteries & Electricals', 'Stationery', 'Disposables & Tissues', 'Shoe Care', 'Home & Office'],
};

const CATEGORY_ALIASES = {
  dalspulses: 'dalpulses',
  attaricedal: 'attarice',
  masalasspices: 'spicescondiments',
  softdrinksjuices: 'drinksjuices',
  chocolatescandies: 'sweetschocolates',
  dryfruitsnutsseeds: 'dryfruitscereals',
  pujasamagri: 'poojaneeds',
};

export function normalizeCategoryKey(cat = '') {
  const raw = String(cat || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return CATEGORY_ALIASES[raw] || raw;
}

/**
 * Return clean, deduplicated subcategory options for a given category,
 * combining canonical subcategories with any live ones from the catalog.
 */
export function getSubCategoriesForCategory(category, products = []) {
  const catKey = normalizeCategoryKey(category);
  const seenKeys = new Set();
  const result = [];

  const addOption = (rawSub) => {
    const clean = String(rawSub || '').trim();
    if (!clean) return;
    const subKey = clean.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!subKey || seenKeys.has(subKey)) return;
    seenKeys.add(subKey);
    result.push(clean);
  };

  if (catKey && CANONICAL_SUBCATEGORIES[catKey]) {
    CANONICAL_SUBCATEGORIES[catKey].forEach(addOption);
  }

  for (const p of products || []) {
    if (!p || !p.subCategory) continue;
    if (catKey && normalizeCategoryKey(p.category) !== catKey) continue;
    addOption(p.subCategory);
  }

  return result;
}

const DEFAULT_POPULAR_BRANDS = [
  'Amul', 'Dabur', 'Britannia', 'Haldiram', 'Patanjali', 'Nivea', 'Cadbury',
  'Colgate', 'Himalaya', 'Nestle', 'ITC', 'Parle', 'Godrej', 'Everest', 'MDH',
  'Tata', 'Dettol', 'Dove', "Pond's", 'Boroplus', 'Vaseline', 'Garnier',
  'Coca-Cola', 'Pepsi', 'Maggi', "Kellogg's", "Hershey's", 'Saffola',
  'Fortune', 'Aashirvaad', 'Sunfeast', 'Lays', 'Kurkure', 'Gillette',
];

export function normalizeBrandKey(brand = '') {
  return String(brand || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Extract unique canonical brands from the catalog, collapsing casing and
 * punctuation variants (e.g. "Pond's" / "Ponds" / "POND'S") into the most
 * common spelling.
 */
export function extractBrandsFromProducts(products = []) {
  const groups = new Map(); // normKey -> { variants: Map<string, number>, total: number }

  for (const p of products || []) {
    const raw = String(p?.brand || '').trim();
    if (!raw) continue;
    const key = normalizeBrandKey(raw);
    if (!key) continue;
    let group = groups.get(key);
    if (!group) {
      group = { variants: new Map(), total: 0 };
      groups.set(key, group);
    }
    group.variants.set(raw, (group.variants.get(raw) || 0) + 1);
    group.total += 1;
  }

  for (const fallback of DEFAULT_POPULAR_BRANDS) {
    const key = normalizeBrandKey(fallback);
    if (!groups.has(key)) {
      const variants = new Map([[fallback, 0]]);
      groups.set(key, { variants, total: 0 });
    }
  }

  const list = [];
  for (const [normKey, group] of groups.entries()) {
    // Pick most frequent spelling; tie-break preferring mixed/title case over ALL CAPS
    let bestName = '';
    let bestCount = -1;
    for (const [variant, cnt] of group.variants.entries()) {
      const isAllCaps = variant === variant.toUpperCase() && /[A-Z]/.test(variant);
      const bestIsAllCaps = bestName === bestName.toUpperCase() && /[A-Z]/.test(bestName);
      if (cnt > bestCount || (cnt === bestCount && bestIsAllCaps && !isAllCaps)) {
        bestName = variant;
        bestCount = cnt;
      }
    }
    list.push({ name: bestName, count: group.total, normKey });
  }

  list.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return list;
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array(n + 1);
  const curr = new Array(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j += 1) prev[j] = curr[j];
  }
  return prev[n];
}

/**
 * Detect if the typed brand closely matches an existing canonical brand
 * (casing/punctuation variant or minor spelling mistake).
 */
export function findSimilarBrandSuggestion(input = '', brandEntries = []) {
  const trimmed = String(input || '').trim();
  if (!trimmed || brandEntries.length === 0) return null;

  // Already an exact match
  if (brandEntries.some((b) => b.name === trimmed)) return null;

  const key = normalizeBrandKey(trimmed);
  if (!key) return null;

  const exactNorm = brandEntries.find((b) => b.normKey === key);
  if (exactNorm) {
    return { name: exactNorm.name, reason: 'variant' };
  }

  if (key.length < 3) return null;
  const maxDist = key.length >= 5 ? 2 : 1;
  let best = null;
  let bestDist = Infinity;

  for (const entry of brandEntries) {
    if (Math.abs(entry.normKey.length - key.length) > maxDist) continue;
    const dist = levenshtein(key, entry.normKey);
    if (dist > 0 && dist <= maxDist) {
      if (dist < bestDist || (dist === bestDist && entry.count > (best?.count || 0))) {
        best = entry;
        bestDist = dist;
      }
    }
  }

  return best ? { name: best.name, reason: 'typo' } : null;
}


