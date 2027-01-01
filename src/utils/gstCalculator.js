// Shared GST Slabs, Smart Category Defaults, Reverse Inclusive Math & Multi-Sheet CA Excel Exporter
import * as XLSX from 'xlsx';

export const GST_SLABS = [0, 3, 5, 12, 18, 28];

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export function inferDefaultGstByCategory(category = '', subCategory = '', name = '') {
  const hay = `${category} ${subCategory} ${name}`.toLowerCase();
  if (/(fresh|vegetable|fruit|sabzi|tomato|potato|onion|banana|apple|egg|bread|milk|curd|dahi|paneer loose|salt\b)/i.test(hay)) {
    return { gstRate: 0, hsnCode: '0701' };
  }
  if (/(personal|cosmetic|shampoo|soap|detergent|clean|toilet|toothpaste|brush|deodorant|cream|chocolate|cold drink|cola|soda|pepsi|coke|sprite)/i.test(hay)) {
    return { gstRate: 18, hsnCode: '3401' };
  }
  if (/(biscuit|namkeen|chips|snack|noodle|maggi|beverage|juice|jam|ketchup|sauce|ghee|butter|cheese|paneer)/i.test(hay)) {
    return { gstRate: 12, hsnCode: '2106' };
  }
  if (/(atta|flour|rice|dal|pulse|sugar|tea|coffee|spice|masala|oil|mustard|sunflower|kirana|grocery|staple|dry fruit)/i.test(hay)) {
    return { gstRate: 5, hsnCode: '1006' };
  }
  return { gstRate: 5, hsnCode: '2106' };
}

export function resolveItemGstMeta({
  itemGstRate,
  itemHsnCode,
  masterGstRate,
  masterHsnCode,
  category = '',
  subCategory = '',
  name = '',
} = {}) {
  const fallback = inferDefaultGstByCategory(category, subCategory, name);
  const gstRate = (itemGstRate !== null && itemGstRate !== undefined && itemGstRate !== '' && Number.isFinite(Number(itemGstRate)))
    ? Number(itemGstRate)
    : ((masterGstRate !== null && masterGstRate !== undefined && masterGstRate !== '' && Number.isFinite(Number(masterGstRate)))
      ? Number(masterGstRate)
      : fallback.gstRate);
  const hsnCode = String(itemHsnCode || masterHsnCode || fallback.hsnCode || '').trim().toUpperCase().slice(0, 12);
  return { gstRate: Math.max(0, Math.min(28, gstRate)), hsnCode };
}

export function computeInclusiveGstSummary(items = [], finalPayableAmount = 0, gstMode = 'NONE', shopGstin = '') {
  const mode = ['REGULAR', 'COMPOSITION'].includes(String(gstMode || '').toUpperCase())
    ? String(gstMode).toUpperCase()
    : 'NONE';

  if (mode === 'NONE') {
    return {
      items,
      gstSummary: { enabled: false, mode: 'NONE', gstin: '', taxableAmount: 0, cgstAmount: 0, sgstAmount: 0, totalGstAmount: 0, slabs: [] },
    };
  }
  if (mode === 'COMPOSITION') {
    return {
      items,
      gstSummary: {
        enabled: true,
        mode: 'COMPOSITION',
        gstin: String(shopGstin || '').trim(),
        taxableAmount: r2(finalPayableAmount),
        cgstAmount: 0,
        sgstAmount: 0,
        totalGstAmount: 0,
        slabs: [],
      },
    };
  }

  const grossSum = items.reduce((s, it) => s + r2((Number(it.price ?? it.sellingPrice ?? 0)) * (Number(it.qty) || 1)), 0);
  const ratio = grossSum > 0 ? Math.max(0, Number(finalPayableAmount) / grossSum) : 1;

  let taxableTotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let allocatedRunning = 0;
  const slabMap = new Map();

  const enrichedItems = items.map((it, idx) => {
    const lineGross = r2((Number(it.price ?? it.sellingPrice ?? 0)) * (Number(it.qty) || 1));
    const isLast = idx === items.length - 1;
    const netLine = isLast
      ? Math.max(0, r2(Number(finalPayableAmount) - allocatedRunning))
      : r2(lineGross * ratio);
    if (!isLast) allocatedRunning = r2(allocatedRunning + netLine);

    const rate = Math.max(0, Number(it.gstRate) || 0);
    const hsnCode = String(it.hsnCode || '').trim();
    const taxable = rate > 0 ? r2(netLine / (1 + rate / 100)) : netLine;
    const totalTax = r2(netLine - taxable);
    const cgst = r2(totalTax / 2);
    const sgst = r2(totalTax - cgst);

    taxableTotal = r2(taxableTotal + taxable);
    cgstTotal = r2(cgstTotal + cgst);
    sgstTotal = r2(sgstTotal + sgst);

    const existingSlab = slabMap.get(rate) || { rate, taxableAmount: 0, cgstAmount: 0, sgstAmount: 0, totalTax: 0 };
    existingSlab.taxableAmount = r2(existingSlab.taxableAmount + taxable);
    existingSlab.cgstAmount = r2(existingSlab.cgstAmount + cgst);
    existingSlab.sgstAmount = r2(existingSlab.sgstAmount + sgst);
    existingSlab.totalTax = r2(existingSlab.totalTax + totalTax);
    slabMap.set(rate, existingSlab);

    return {
      ...it,
      gstRate: rate,
      hsnCode,
      taxableAmount: taxable,
      cgstAmount: cgst,
      sgstAmount: sgst,
    };
  });

  const slabs = Array.from(slabMap.values()).sort((a, b) => a.rate - b.rate);
  return {
    items: enrichedItems,
    gstSummary: {
      enabled: true,
      mode: 'REGULAR',
      gstin: String(shopGstin || '').trim(),
      taxableAmount: taxableTotal,
      cgstAmount: cgstTotal,
      sgstAmount: sgstTotal,
      totalGstAmount: r2(cgstTotal + sgstTotal),
      slabs,
    },
  };
}

export function exportCaReportsWorkbook({
  shopName = 'Store',
  gstin = '',
  range = {},
  summary = {},
  salesRows = [],
  hsnSummary = [],
  taxRateSummary = [],
  topItems = [],
  deadStock = [],
  purchaseRows = [],
  expenseRows = [],
}) {
  const wb = XLSX.utils.book_new();

  // 1. Summary Sheet
  const summarySheetRows = [
    { Metric: 'Store Name', Value: shopName },
    { Metric: 'GSTIN', Value: gstin || 'Not Set' },
    { Metric: 'Period', Value: `${range.from || ''} to ${range.to || ''} (${range.source || 'BOTH'})` },
    { Metric: 'Total Net Sales (₹)', Value: summary.totalSales || 0 },
    { Metric: 'Counter POS Sales (₹)', Value: summary.posSales || 0 },
    { Metric: 'Online Store Sales (₹)', Value: summary.onlineSales || 0 },
    { Metric: 'Total Bills Count', Value: summary.billCount || 0 },
    { Metric: 'Taxable Sales Value (₹)', Value: summary.taxableTotal || 0 },
    { Metric: 'Total CGST (₹)', Value: summary.cgstTotal || 0 },
    { Metric: 'Total SGST (₹)', Value: summary.sgstTotal || 0 },
    { Metric: 'Total GST Collected (₹)', Value: summary.gstTotal || 0 },
    { Metric: 'Estimated Gross Profit on Costed Items (₹)', Value: summary.estimatedProfit || 0 },
    { Metric: 'Total Purchases Stock-In (₹)', Value: summary.totalPurchases || 0 },
    { Metric: 'Total Petty Expenses (₹)', Value: summary.totalExpenses || 0 },
    { Metric: 'Net Operating Profit (Profit - Expenses) (₹)', Value: summary.netOperatingProfit || 0 },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summarySheetRows), 'Summary');

  // 2. Sales Register
  const salesSheet = (salesRows || []).map(r => ({
    Date: r.date,
    'Invoice No': r.invoiceNumber,
    Channel: r.orderSource,
    Customer: r.customerName,
    Phone: r.customerPhone || '',
    Payment: r.paymentMethod,
    'Taxable (₹)': r.taxableAmount,
    'CGST (₹)': r.cgstAmount,
    'SGST (₹)': r.sgstAmount,
    'Total GST (₹)': r.totalGstAmount,
    'Returned (₹)': r.returnedAmount || 0,
    'Net Total (₹)': r.netTotal,
    'Est Profit (₹)': r.profit || 0,
    Items: r.itemsSummary || '',
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(salesSheet.length ? salesSheet : [{ Note: 'No sales in range' }]), 'Sales Register');

  // 3. GSTR-1 HSN Summary
  const hsnSheet = (hsnSummary || []).map(h => ({
    'HSN Code': h.hsnCode,
    'GST Rate (%)': h.gstRate,
    UQC: h.uqc || 'PCS',
    'Total Qty': h.totalQty,
    'Total Value (₹)': h.totalValue,
    'Taxable Value (₹)': h.taxableValue,
    'CGST (₹)': h.cgstAmount,
    'SGST (₹)': h.sgstAmount,
    'Total Tax (₹)': h.totalTax,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(hsnSheet.length ? hsnSheet : [{ Note: 'No HSN summary data' }]), 'GSTR1 HSN Summary');

  // 4. Tax Slabs
  const slabSheet = (taxRateSummary || []).map(s => ({
    'GST Rate (%)': s.rate,
    'Gross Value (₹)': s.totalValue,
    'Taxable Value (₹)': s.taxableValue,
    'CGST (₹)': s.cgstAmount,
    'SGST (₹)': s.sgstAmount,
    'Total GST (₹)': s.totalTax,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(slabSheet.length ? slabSheet : [{ Note: 'No tax slabs' }]), 'GST Slabs');

  // 5. Item Performance
  const itemsSheet = (topItems || []).map(it => ({
    Product: it.name,
    Pack: it.qnty || '',
    Category: it.category || '',
    'Qty Sold': it.qtySold,
    'Revenue (₹)': it.revenue,
    'Est Profit (₹)': it.profit || 0,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(itemsSheet.length ? itemsSheet : [{ Note: 'No item sales' }]), 'Top Items & Profit');

  // 6. Dead Stock
  const deadSheet = (deadStock || []).map(d => ({
    Product: d.name,
    Pack: d.qnty || '',
    Category: d.category || '',
    'Stock Qty': d.stockCount,
    'Cost Price (₹)': d.purchasePrice,
    'Selling Price (₹)': d.sellingPrice,
    'Locked Value (₹)': d.lockedValue,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(deadSheet.length ? deadSheet : [{ Note: 'No dead stock in range' }]), 'Dead Stock');

  // 7. Purchases
  const purSheet = (purchaseRows || []).map(p => ({
    Date: p.date,
    'Purchase Bill No': p.invoiceNumber,
    Supplier: p.supplierName,
    Mode: p.paymentMode,
    'Total Amount (₹)': p.totalAmount,
    'Paid (₹)': p.paidAmount,
    'Udhaar Added (₹)': p.balanceAdded,
    SKUs: p.itemsCount,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(purSheet.length ? purSheet : [{ Note: 'No purchases in range' }]), 'Purchases');

  // 8. Expenses
  const expSheet = (expenseRows || []).map(e => ({
    Date: e.date,
    Title: e.title,
    Category: e.category,
    Mode: e.paymentMode,
    'Amount (₹)': e.amount,
    Staff: e.createdByCashier,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(expSheet.length ? expSheet : [{ Note: 'No expenses in range' }]), 'Petty Expenses');

  const safeName = (shopName || 'Store').replace(/[^a-zA-Z0-9]/g, '_');
  const fileName = `${safeName}_CA_Report_${range.from || 'start'}_to_${range.to || 'end'}.xlsx`;
  XLSX.writeFile(wb, fileName);
  return fileName;
}

export function exportArchiveBundle({
  shopName = 'Store',
  cutoffDateKey = '',
  orders = [],
  purchases = [],
  registers = [],
}) {
  const safeName = (shopName || 'Store').replace(/[^a-zA-Z0-9]/g, '_');
  const stamp = cutoffDateKey || new Date().toISOString().slice(0, 10);

  // 1. Readable Excel Workbook
  const wb = XLSX.utils.book_new();
  const orderRows = (orders || []).map(o => ({
    Date: o.createdAt ? new Date(o.createdAt).toLocaleString('en-IN') : '',
    'Invoice / ID': o.invoiceNumber || String(o._id || '').slice(-5).toUpperCase(),
    Channel: o.orderSource || 'ONLINE',
    Customer: o.customerName || '',
    Phone: o.customerPhone || '',
    Payment: o.paymentMethod || '',
    Status: o.status || '',
    'Total (₹)': Number(o.totalAmount) || 0,
    'Returned (₹)': Number(o.posReturn?.returnedAmount) || 0,
    Items: Array.isArray(o.items) ? o.items.map(i => `${i.qty}x ${i.name} (₹${i.price})`).join('; ') : '',
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(orderRows.length ? orderRows : [{ Note: 'No archived orders' }]), 'Archived Bills');

  const purchaseRows = (purchases || []).map(p => ({
    Date: p.invoiceDate ? new Date(p.invoiceDate).toLocaleDateString('en-IN') : '',
    'Bill No': p.invoiceNumber || '',
    Supplier: p.supplierName || '',
    Mode: p.paymentMode || '',
    'Total (₹)': Number(p.totalAmount) || 0,
    'Paid (₹)': Number(p.paidAmount) || 0,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(purchaseRows.length ? purchaseRows : [{ Note: 'No archived purchases' }]), 'Archived Purchases');

  const regRows = (registers || []).map(r => ({
    Date: r.dateKey || '',
    Status: r.status || '',
    'Opening Cash (₹)': Number(r.openingCash) || 0,
    'Expected Cash (₹)': Number(r.expectedCash) || 0,
    'Counted Cash (₹)': r.actualClosingCash ?? '',
    'Variance (₹)': Number(r.cashVariance) || 0,
    'Expenses (₹)': Array.isArray(r.expenses) ? r.expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0) : 0,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(regRows.length ? regRows : [{ Note: 'No archived registers' }]), 'Archived Registers');

  const xlsxName = `${safeName}_Archive_Before_${stamp}.xlsx`;
  XLSX.writeFile(wb, xlsxName);

  // 2. Lossless Raw JSON Backup
  const jsonPayload = JSON.stringify({
    exportedAt: new Date().toISOString(),
    shopName,
    cutoffDateKey,
    counts: { orders: orders.length, purchases: purchases.length, registers: registers.length },
    orders,
    purchases,
    registers,
  });
  const blob = new Blob([jsonPayload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}_Archive_Before_${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { xlsxName, jsonName: `${safeName}_Archive_Before_${stamp}.json` };
}
