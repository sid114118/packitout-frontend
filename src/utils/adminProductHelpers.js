import * as XLSX from 'xlsx';
import { adminFetch } from './api.js';

/**
 * Upload an image file from desktop to Cloudinary via the backend admin endpoint.
 * Returns the hosted Cloudinary URL.
 */
export async function uploadAdminProductImage(file) {
  if (!file) throw new Error('No image file selected');
  if (file.type && !file.type.startsWith('image/')) {
    throw new Error('Please select a valid image file (PNG, JPG, WebP, etc.)');
  }

  const formData = new FormData();
  formData.append('image', file);

  const res = await adminFetch('/master-products/upload-image', {
    method: 'POST',
    body: formData,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.url) {
    throw new Error(data?.error || 'Failed to upload image to Cloudinary');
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
