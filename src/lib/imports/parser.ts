import * as XLSX from "xlsx";

export type ImportMarketplace = "flipkart" | "meesho" | "amazon";
export type ImportReportType = "orders" | "payments" | "flipkart_pnl";
export type ParsedFlipkartPnl = {
  periodStart: string | null;
  periodEnd: string | null;
  summary: Record<string, string | number>;
  skuRows: Record<string, string | number>[];
  orderRows: Record<string, string | number>[];
};
export type ParsedOrderItem = {
  productTitle: string;
  sku: string;
  quantity: number;
  unitPricePaise: number;
  grossAmountPaise: number;
  rawData: Record<string, unknown>;
};
export type ParsedOrder = {
  externalOrderId: string;
  orderDate: string | null;
  status: string;
  grossAmountPaise: number;
  productTitle: string;
  sku: string;
  quantity: number;
  unitPricePaise: number;
  rawData: Record<string, unknown>;
  items?: ParsedOrderItem[];
};
export type ParsedPayment = {
  externalOrderId: string;
  externalItemId: string;
  lineType: "order" | "return" | "other" | "adjustment";
  orderDate: string | null;
  dueDate: string | null;
  saleAmountPaise: number;
  refundAmountPaise: number;
  commissionPaise: number;
  fixedFeePaise: number;
  shippingFeePaise: number;
  otherFeesPaise: number;
  taxOnFeesPaise: number;
  tcsPaise: number;
  tdsPaise: number;
  netSettlementPaise: number;
  productTitle: string;
  sku: string;
  quantity: number;
  rawData: Record<string, unknown>;
};
export type ParsedSettlement = {
  externalSettlementId: string;
  periodStart: string | null;
  periodEnd: string | null;
  grossAmountPaise: number;
  deductionsPaise: number;
  netAmountPaise: number;
  payoutDate: string | null;
  rawData: Record<string, unknown>;
};
export type ParsedImport = {
  marketplace: ImportMarketplace;
  reportType: ImportReportType;
  rowCount: number;
  orders: ParsedOrder[];
  payments: ParsedPayment[];
  settlements: ParsedSettlement[];
  totals: { salePaise: number; refundPaise: number; feesPaise: number; netPaise: number };
  controlTotals?: { netPaise?: number };
  errors: string[];
  warnings: string[];
  sample: Array<{ orderId: string; date: string; product: string; amountPaise: number; status: string }>;
  flipkartPnl?: ParsedFlipkartPnl;
};

const clean = (value: unknown) => String(value ?? "").replace(/^\uFEFF/, "").trim();
const headerKey = (value: unknown) => clean(value).toLowerCase().replace(/[\r\n]+/g, " ").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
const asRecord = (headers: string[], values: unknown[]) => {
  const row: Record<string, string> = {};
  const counts = new Map<string, number>();
  headers.forEach((header, index) => {
    if (!header) return;
    const count = (counts.get(header) || 0) + 1;
    counts.set(header, count);
    row[count === 1 ? header : `${header} #${count}`] = clean(values[index]);
  });
  return row;
};
const pick = (row: Record<string, string>, ...candidates: string[]) => {
  const entries = Object.entries(row).map(([key, value]) => [headerKey(key), value] as [string, string]);
  for (const candidate of candidates) {
    const key = headerKey(candidate);
    const exact = entries.find(([header, value]) => header === key && value !== "");
    if (exact) return exact[1];
    const extended = entries.find(([header, value]) => header.startsWith(key + " ") && value !== "");
    if (extended) return extended[1];
  }
  return "";
};
const numeric = (value: unknown) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  let text = clean(value).replace(/[₹,\s]/g, "");
  if (!text || text === "-" || /^na$/i.test(text)) return 0;
  const negative = /^\(.*\)$/.test(text);
  text = text.replace(/[()]/g, "");
  const parsed = Number(text);
  return Number.isFinite(parsed) ? (negative ? -Math.abs(parsed) : parsed) : 0;
};
const paise = (value: unknown) => Math.round(numeric(value) * 100);
const positiveFee = (value: unknown) => {
  const amount = paise(value);
  return amount > 0 ? -amount : amount;
};
const validCalendarDate = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};
const formatDate = (year: number, month: number, day: number): string | null =>
  validCalendarDate(year, month, day)
    ? String(year).padStart(4, "0") + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0")
    : null;
const excelDate = (value: unknown): string | null => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value === "number" && value > 20000 && value < 80000) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.round(value * 86400000));
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
  }
  const text = clean(value);
  if (!text) return null;
  if (/^\d{5}(?:\.\d+)?$/.test(text) && Number(text) > 20000 && Number(text) < 80000) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.round(Number(text) * 86400000));
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
  }
  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[T\s])/);
  if (match) return formatDate(Number(match[1]), Number(match[2]), Number(match[3]));
  match = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:$|[T\s])/);
  if (match) return formatDate(Number(match[3]), Number(match[2]), Number(match[1]));
  match = text.match(/^([A-Za-z]{3,})\s+(\d{1,2}),?\s+(\d{4})/);
  if (match) {
    const month = new Date(match[1] + " 1, 2000").getMonth() + 1;
    return month > 0 ? formatDate(Number(match[3]), month, Number(match[2])) : null;
  }
  const parsed = new Date(text.replace(/ UTC$/i, "Z"));
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
};
const indiaTimestamp = (date: string | null) => date ? `${date}T00:00:00+05:30` : null;
const statusOf = (value: string) => {
  const status = value.toLowerCase();
  if (/return|rto|rvp|refund/.test(status)) return "returned";
  if (/cancel/.test(status)) return "cancelled";
  if (/deliver/.test(status)) return "delivered";
  if (/ship|dispatch|transit/.test(status)) return "shipped";
  if (/pending|process|new|packed/.test(status)) return "pending";
  return status ? status.replace(/\s+/g, "_") : "unknown";
};
const feeSum = (...values: unknown[]) => values.reduce<number>((sum, value) => sum + positiveFee(value), 0);
const feeSumMatching = (row: Record<string, string>, candidate: string) => {
  const key = headerKey(candidate);
  return Object.entries(row).reduce((sum, [header, value]) => {
    const normalized = headerKey(header);
    return normalized === key || normalized.startsWith(key + " ") ? sum + positiveFee(value) : sum;
  }, 0);
};

function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      row.push(cell); cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((value) => value.trim() !== "")) rows.push(row);
      row = [];
    } else cell += char;
  }
  row.push(cell);
  if (row.some((value) => value.trim() !== "")) rows.push(row);
  return rows;
}

function workbookFrom(buffer: Buffer) {
  return XLSX.read(buffer, { type: "buffer", cellDates: true, raw: true });
}
function worksheetRows(sheet: XLSX.WorkSheet) {
  return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: true }) as unknown[][];
}
function findHeader(rows: unknown[][], required: string[][]) {
  for (let index = 0; index < Math.min(rows.length, 18); index++) {
    const keys = rows[index].map(headerKey);
    if (required.every((group) => group.some((candidate) => {
      const key = headerKey(candidate);
      return keys.some((header) => header === key || header.startsWith(key + " "));
    }))) return index;
  }
  return -1;
}
function rowObjects(rows: unknown[][], headerIndex: number) {
  const headers = rows[headerIndex].map(clean);
  return rows.slice(headerIndex + 1).map((values) => asRecord(headers, values));
}
function findLabeledAmount(sheet: XLSX.WorkSheet | undefined, labels: string[]) {
  if (!sheet) return null;
  const rows = worksheetRows(sheet);
  const wanted = labels.map(headerKey);
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    for (let column = 0; column < rows[rowIndex].length; column++) {
      const label = headerKey(rows[rowIndex][column]);
      if (!label || !wanted.some((candidate) => label === candidate)) continue;
      for (let offset = 1; offset <= 4; offset++) {
        const value = rows[rowIndex][column + offset];
        if (value !== undefined && /^-?\(?\d[\d,]*(?:\.\d+)?\)?$/.test(clean(value).replace(/[₹\s]/g, ""))) return paise(value);
      }
    }
  }
  return null;
}
function totalsFor(payments: ParsedPayment[]) {
  return payments.reduce((totals, row) => ({
    salePaise: totals.salePaise + row.saleAmountPaise,
    refundPaise: totals.refundPaise + row.refundAmountPaise,
    feesPaise: totals.feesPaise + row.commissionPaise + row.fixedFeePaise + row.shippingFeePaise + row.otherFeesPaise + row.taxOnFeesPaise + row.tcsPaise + row.tdsPaise,
    netPaise: totals.netPaise + row.netSettlementPaise,
  }), { salePaise: 0, refundPaise: 0, feesPaise: 0, netPaise: 0 });
}
function makeSample(orders: ParsedOrder[], payments: ParsedPayment[]) {
  const rows = orders.length ? orders.map((row) => ({ orderId: row.externalOrderId, date: row.orderDate || "", product: row.productTitle || row.sku, amountPaise: row.grossAmountPaise, status: row.status })) : payments.map((row) => ({ orderId: row.externalOrderId, date: row.orderDate || "", product: row.productTitle || row.sku, amountPaise: row.saleAmountPaise || row.netSettlementPaise, status: row.lineType }));
  return rows.slice(0, 6);
}

function parseFlipkartOrders(text: string): ParsedImport {
  const rows = parseDelimited(text, ",");
  if (!rows.length) throw new Error("The CSV file is empty.");
  const headerIndex = findHeader(rows, [["order_id", "order id"], ["ordered_on", "order date"], ["order_state", "status"]]);
  if (headerIndex < 0) throw new Error("This CSV does not look like a Flipkart Orders report. Required columns include order_id, ordered_on and order_state.");
  const headers = rows[headerIndex].map(clean);
  const data = rows.slice(headerIndex + 1).filter((values) => values.some((value) => clean(value) !== ""));
  const errors: string[] = [];
  const ordersById = new Map<string, ParsedOrder>();
  for (let index = 0; index < data.length; index++) {
    const raw = asRecord(headers, data[index]);
    const orderId = pick(raw, "order_id", "order id");
    if (!orderId) { errors.push(`Row ${headerIndex + index + 2}: missing order_id`); continue; }
    const date = excelDate(pick(raw, "ordered_on", "order date"));
    const quantity = Math.max(1, Math.round(numeric(pick(raw, "quantity")) || 1));
    const invoiceAmount = pick(raw, "invoice_amount", "invoice amount");
    const sellingPricePerItem = pick(raw, "selling price per item", "selling price");
    // Flipkart's standard Orders export uses Selling Price Per Item, not invoice_amount.
    // Treat that column as a unit price and extend it by quantity; invoice_amount remains
    // a line-total fallback for alternate report variants.
    const amount = sellingPricePerItem
      ? paise(sellingPricePerItem) * quantity
      : paise(invoiceAmount);
    const productTitle = pick(raw, "product", "product name");
    const sku = pick(raw, "sku", "seller sku");
    const item: ParsedOrderItem = {
      productTitle, sku, quantity, grossAmountPaise: amount,
      unitPricePaise: Math.round(amount / quantity), rawData: raw,
    };
    const existing = ordersById.get(orderId);
    if (existing) {
      existing.grossAmountPaise += amount;
      existing.quantity += quantity;
      existing.unitPricePaise = Math.round(existing.grossAmountPaise / Math.max(1, existing.quantity));
      existing.items ||= [];
      const itemKey = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
      const sameItem = existing.items.find((candidate) => itemKey(candidate.sku || candidate.productTitle) === itemKey(sku || productTitle));
      if (sameItem) {
        sameItem.quantity += quantity;
        sameItem.grossAmountPaise += amount;
        sameItem.unitPricePaise = Math.round(sameItem.grossAmountPaise / Math.max(1, sameItem.quantity));
        sameItem.rawData = { ...sameItem.rawData, additional_rows: [...(Array.isArray(sameItem.rawData.additional_rows) ? sameItem.rawData.additional_rows : []), raw] };
      } else {
        existing.items.push(item);
      }
      existing.rawData = { ...existing.rawData, additional_rows: [...(Array.isArray(existing.rawData.additional_rows) ? existing.rawData.additional_rows : []), raw] };
      continue;
    }
    ordersById.set(orderId, {
      externalOrderId: orderId, orderDate: indiaTimestamp(date), status: statusOf(pick(raw, "order_state", "order state")),
      grossAmountPaise: amount, productTitle, sku, quantity,
      unitPricePaise: Math.round(amount / quantity), rawData: raw, items: [item],
    });
  }
  const orders = [...ordersById.values()];
  const result: ParsedImport = { marketplace: "flipkart", reportType: "orders", rowCount: data.length, orders, payments: [], settlements: [], totals: { salePaise: orders.reduce((s, r) => s + r.grossAmountPaise, 0), refundPaise: 0, feesPaise: 0, netPaise: 0 }, errors, warnings: [], sample: [] };
  result.sample = makeSample(orders, []);
  return result;
}

function parseFlipkartPayments(workbook: XLSX.WorkBook): ParsedImport {
  const sheet = workbook.Sheets["Orders"];
  if (!sheet) throw new Error("Flipkart payment workbook is missing the Orders sheet.");
  const rows = worksheetRows(sheet);
  const headerIndex = findHeader(rows, [["Order ID"], ["Sale Amount (Rs.)", "Sale Amount"], ["Bank Settlement Value (Rs.)", "Bank Settlement Value"]]);
  if (headerIndex < 0) throw new Error("Could not find the Flipkart payment column headers in the Orders sheet.");
  const data = rowObjects(rows, headerIndex).filter((row) => pick(row, "Order ID"));
  const errors: string[] = [], payments: ParsedPayment[] = [], ordersById = new Map<string, ParsedOrder>();
  for (const [index, raw] of data.entries()) {
    const orderId = pick(raw, "Order ID");
    const itemId = pick(raw, "Order item ID", "Order Item ID");
    const sale = paise(pick(raw, "Sale Amount (Rs.)", "Sale Amount"));
    const refund = paise(pick(raw, "Refund (Rs.)", "Refund"));
    const bank = paise(pick(raw, "Bank Settlement Value (Rs.)", "Bank Settlement Value"));
    const date = excelDate(pick(raw, "Order Date"));
    const due = excelDate(pick(raw, "Due Date"));
    if (!orderId) { errors.push(`Data row ${index + 1}: missing Order ID`); continue; }
    const commission = positiveFee(pick(raw, "Commission (Rs.)", "Commission"));
    const fixed = positiveFee(pick(raw, "Fixed Fee (Rs.)", "Fixed Fee"));
    const shipping = feeSum(pick(raw, "Shipping Fee (Rs.)", "Shipping Fee"), pick(raw, "Reverse Shipping Fee (Rs.)", "Reverse Shipping Fee"));
    const other = feeSum(
      pick(raw, "Franchise Fee (Rs.)", "Franchise Fee"), pick(raw, "Collection Fee (Rs.)", "Collection Fee"),
      pick(raw, "Pick And Pack Fee (Rs.)", "Pick And Pack Fee"), pick(raw, "Shopsy Marketing Fee (Rs.)", "Shopsy Marketing Fee"),
      pick(raw, "Installation Fee (Rs.)", "Installation Fee"), pick(raw, "Tech Visit Fee (Rs.)", "Tech Visit Fee"),
      pick(raw, "Product Cancellation Fee (Rs.)", "Product Cancellation Fee"), pick(raw, "Protection Fund (Rs.)", "Protection Fund"),
      pick(raw, "Uninstallation & Packaging Fee (Rs.)", "Uninstallation & Packaging Fee")
    ) + paise(pick(raw, "Customer Add-ons Amount Recovery (Rs.)", "Customer Add-ons Amount Recovery"));
    const tax = positiveFee(pick(raw, "GST on MP Fees (Rs.)", "GST on MP Fees"));
    const tcs = positiveFee(pick(raw, "TCS (Rs.)", "TCS"));
    const tds = positiveFee(pick(raw, "Income Tax Credits (Rs.) [TDS]", "TDS (Rs.)", "TDS"));
    const lineType = refund < 0 || /return/i.test(pick(raw, "Return Type", "Item Return Status")) ? "return" : "order";
    payments.push({
      externalOrderId: orderId, externalItemId: itemId, lineType, orderDate: indiaTimestamp(date), dueDate: due,
      saleAmountPaise: sale, refundAmountPaise: refund, commissionPaise: commission, fixedFeePaise: fixed,
      shippingFeePaise: shipping, otherFeesPaise: other, taxOnFeesPaise: tax, tcsPaise: tcs, tdsPaise: tds,
      netSettlementPaise: bank, productTitle: pick(raw, "Product", "Product Name"), sku: pick(raw, "Seller SKU", "SKU"),
      quantity: Math.max(1, Math.round(numeric(pick(raw, "Quantity")) || 1)), rawData: raw,
    });
    const order = ordersById.get(orderId) || {
      externalOrderId: orderId, orderDate: indiaTimestamp(date), status: "unknown",
      grossAmountPaise: 0, productTitle: pick(raw, "Product", "Product Name"), sku: pick(raw, "Seller SKU", "SKU"),
      quantity: 1, unitPricePaise: 0, rawData: raw,
    };
    order.grossAmountPaise += sale;
    if (lineType === "return") order.status = "returned";
    order.quantity = Math.max(order.quantity, Math.max(1, Math.round(numeric(pick(raw, "Quantity")) || 1)));
    order.unitPricePaise = Math.round(order.grossAmountPaise / order.quantity);
    ordersById.set(orderId, order);
  }
  const total = totalsFor(payments);
  const settlements = new Map<string, ParsedSettlement>();
  for (const payment of payments) {
    const date = payment.dueDate;
    if (!date) continue;
    const key = `FLIPKART-${date}`;
    const row = settlements.get(key) || { externalSettlementId: key, periodStart: date, periodEnd: date, grossAmountPaise: 0, deductionsPaise: 0, netAmountPaise: 0, payoutDate: date, rawData: { source: "Flipkart payment report", due_date: date } };
    row.grossAmountPaise += payment.saleAmountPaise;
    row.netAmountPaise += payment.netSettlementPaise;
    row.deductionsPaise = row.grossAmountPaise - row.netAmountPaise;
    settlements.set(key, row);
  }
  const summaryNet = findLabeledAmount(workbook.Sheets["Summary of report"], ["orders"]);
  const result: ParsedImport = { marketplace: "flipkart", reportType: "payments", rowCount: data.length, orders: [...ordersById.values()], payments, settlements: [...settlements.values()], totals: total, ...(summaryNet !== null ? { controlTotals: { netPaise: summaryNet } } : {}), errors, warnings: [], sample: [] };
  result.sample = makeSample(result.orders, payments);
  return result;
}

function parseMeeshoPayments(workbook: XLSX.WorkBook): ParsedImport {
  const sheet = workbook.Sheets["Order Payments"];
  if (!sheet) throw new Error("Meesho payment workbook is missing the Order Payments sheet.");
  const rows = worksheetRows(sheet);
  const headerIndex = findHeader(rows, [["Sub Order No"], ["Final Settlement Amount"], ["Order Date"]]);
  if (headerIndex < 0) throw new Error("Could not find the Meesho Order Payments column headers.");
  const data = rowObjects(rows, headerIndex).filter((row) => pick(row, "Sub Order No"));
  const errors: string[] = [], payments: ParsedPayment[] = [], ordersById = new Map<string, ParsedOrder>();
  for (const [index, raw] of data.entries()) {
    const orderId = pick(raw, "Sub Order No");
    const date = excelDate(pick(raw, "Order Date"));
    const due = excelDate(pick(raw, "Payment Date"));
    const sale = paise(pick(raw, "Total Sale Amount (Incl. Shipping & GST)", "Listing Price (Incl. taxes)"));
    const refund = -Math.abs(paise(pick(raw, "Total Sale Return Amount (Incl. Shipping & GST)")));
    const net = paise(pick(raw, "Final Settlement Amount"));
    if (!orderId) { errors.push(`Data row ${index + 1}: missing Sub Order No`); continue; }
    const commission = positiveFee(pick(raw, "Meesho Commission (Incl. GST)"));
    const fixed = feeSumMatching(raw, "Fixed Fee (Incl. GST)") + feeSum(pick(raw, "Meesho gold platform fee (Incl. GST)"), pick(raw, "Meesho mall platform fee (Incl. GST)"), pick(raw, "Return premium (incl GST)"), pick(raw, "Return premium (incl GST) of Return"));
    const shipping = feeSum(pick(raw, "Shipping Charge (Incl. GST)"), pick(raw, "Return Shipping Charge (Incl. GST)"));
    const other = positiveFee(pick(raw, "Net Other Support Service Charges (Excl. GST)"))
      + paise(pick(raw, "Waivers (Excl. GST)")) + paise(pick(raw, "Compensation"))
      + paise(pick(raw, "Recovery")) + paise(pick(raw, "Claims"))
      + feeSumMatching(raw, "Warehousing fee");
    const tax = positiveFee(pick(raw, "GST on Net Other Support Service Charges"));
    const tcs = positiveFee(pick(raw, "TCS"));
    const tds = positiveFee(pick(raw, "TDS"));
    const status = statusOf(pick(raw, "Live Order Status"));
    payments.push({
      externalOrderId: orderId, externalItemId: "", lineType: refund < 0 || status === "returned" ? "return" : "order",
      orderDate: indiaTimestamp(date), dueDate: due, saleAmountPaise: sale, refundAmountPaise: refund,
      commissionPaise: commission, fixedFeePaise: fixed, shippingFeePaise: shipping, otherFeesPaise: other,
      taxOnFeesPaise: tax, tcsPaise: tcs, tdsPaise: tds, netSettlementPaise: net,
      productTitle: pick(raw, "Product Name"), sku: pick(raw, "Supplier SKU"),
      quantity: Math.max(1, Math.round(numeric(pick(raw, "Quantity")) || 1)), rawData: raw,
    });
    if (!ordersById.has(orderId)) ordersById.set(orderId, {
      externalOrderId: orderId, orderDate: indiaTimestamp(date), status,
      grossAmountPaise: sale, productTitle: pick(raw, "Product Name"), sku: pick(raw, "Supplier SKU"),
      quantity: Math.max(1, Math.round(numeric(pick(raw, "Quantity")) || 1)),
      unitPricePaise: Math.round(sale / Math.max(1, numeric(pick(raw, "Quantity")) || 1)), rawData: raw,
    });
  }
  const totals = totalsFor(payments);
  const settlements = new Map<string, ParsedSettlement>();
  for (const payment of payments) {
    if (!payment.dueDate) continue;
    const key = `MEESHO-${payment.dueDate}`;
    const row = settlements.get(key) || { externalSettlementId: key, periodStart: payment.orderDate?.slice(0, 10) || payment.dueDate, periodEnd: payment.orderDate?.slice(0, 10) || payment.dueDate, grossAmountPaise: 0, deductionsPaise: 0, netAmountPaise: 0, payoutDate: payment.dueDate, rawData: { source: "Meesho payment report", payment_date: payment.dueDate } };
    row.grossAmountPaise += payment.saleAmountPaise;
    row.netAmountPaise += payment.netSettlementPaise;
    row.deductionsPaise = row.grossAmountPaise - row.netAmountPaise;
    settlements.set(key, row);
  }
  const result: ParsedImport = { marketplace: "meesho", reportType: "payments", rowCount: data.length, orders: [...ordersById.values()], payments, settlements: [...settlements.values()], totals, errors, warnings: [], sample: [] };
  result.sample = makeSample(result.orders, payments);
  return result;
}

function parseFlipkartPnl(workbook: XLSX.WorkBook): ParsedImport {
  const summarySheet = workbook.Sheets["Overall Summary"];
  const skuSheet = workbook.Sheets["SKU-level P&L"];
  const orderSheet = workbook.Sheets["Orders P&L"];
  if (!summarySheet || !skuSheet || !orderSheet) {
    throw new Error("This Flipkart P&L workbook must contain Overall Summary, SKU-level P&L and Orders P&L sheets.");
  }
  const toRows = (sheet: XLSX.WorkSheet, required: string[][]) => {
    const rows = worksheetRows(sheet);
    const headerIndex = findHeader(rows, required);
    if (headerIndex < 0) return [];
    const headers = rows[headerIndex].map(clean);
    return rows.slice(headerIndex + 1).filter(values => values.some(value => clean(value) !== ""))
      .map(values => asRecord(headers, values))
      .filter(row => Object.values(row).some(Boolean));
  };
  const rawSkuRows = toRows(skuSheet, [["SKU ID"], ["Net Units"], ["Estimated Net Sales"]]);
  const rawOrderRows = toRows(orderSheet, [["Order ID"], ["Order Item ID"], ["SKU Name"]]);
  if (!rawSkuRows.length && !rawOrderRows.length) throw new Error("No data rows were found in the Flipkart P&L sheets.");
  const moneyFields = ["Estimated Net Sales", "Sum of Order Item Value", "Accounted Net Sales", "Total Expenses", "Rewards & Other Benefits", "Bank Settlement", "Input Tax Credits", "Net Earnings", "Amount Settled", "Amount Pending", "Final Selling Price", "Order Item Value"];
  const normalizeRows = (rows: Record<string,string>[]) => rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => {
    const normalized = headerKey(key);
    const isMoney = moneyFields.some(field => normalized === headerKey(field) || normalized.startsWith(headerKey(field) + " "));
    const isCount = /units|quantity|orders/.test(normalized);
    return [key, isMoney ? paise(value) : isCount ? numeric(value) : value];
  })) as Record<string,string|number>[]);
  const summaryRows = worksheetRows(summarySheet);
  let periodStart: string | null = null, periodEnd: string | null = null;
  const summary: Record<string,string|number> = {};
  for (const row of summaryRows) {
    const label = clean(row[0]);
    const value = row[1];
    if (!label || value === undefined || value === "") continue;
    summary[label] = /sales|earnings|expenses|settlement|units|value|profit|returns|fees/i.test(label) ? paise(value) : clean(value);
    if (/order dates? from|period from/i.test(label)) periodStart = excelDate(value);
    if (/order dates? to|period to/i.test(label)) periodEnd = excelDate(value);
  }
  // Flipkart's standard report prints the date range as a descriptive cell near the top.
  const summaryText = summaryRows.flat().map(clean).join(" ");
  const range = summaryText.match(/(?:order dates?\s*:?\s*)?(\d{1,2}[/-]\d{1,2}[/-]\d{4})\s*(?:to|-)\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4})/i);
  if (range) { periodStart ||= excelDate(range[1]); periodEnd ||= excelDate(range[2]); }
  return {
    marketplace: "flipkart", reportType: "flipkart_pnl", rowCount: rawSkuRows.length + rawOrderRows.length,
    orders: [], payments: [], settlements: [], totals: { salePaise: 0, refundPaise: 0, feesPaise: 0, netPaise: 0 },
    errors: [], warnings: ["This P&L report is stored separately and does not update order, payment or payout totals."], sample: [],
    flipkartPnl: { periodStart, periodEnd, summary, skuRows: normalizeRows(rawSkuRows), orderRows: normalizeRows(rawOrderRows) },
  };
}

function parseAmazon(text: string): ParsedImport {
  const rows = parseDelimited(text.replace(/^\uFEFF/, ""), "\t");
  if (!rows.length) throw new Error("The Amazon settlement file is empty.");
  const headers = rows[0].map(clean);
  const keys = new Set(headers.map(headerKey));
  if (!keys.has("settlement id") || !keys.has("transaction type") || !keys.has("amount")) {
    throw new Error("This TXT/TSV does not contain the Amazon settlement columns.");
  }
  const records = rows.slice(1).map((values) => asRecord(headers, values));
  const paymentsMap = new Map<string, ParsedPayment>();
  const settlementsMap = new Map<string, ParsedSettlement>();
  const ordersMap = new Map<string, ParsedOrder>();
  const settlementGross = new Map<string, number>();
  const settlementNet = new Map<string, number>();

  for (const raw of records) {
    const settlementId = pick(raw, "settlement-id");
    if (!settlementId) continue;
    const startDate = excelDate(pick(raw, "settlement-start-date"));
    const endDate = excelDate(pick(raw, "settlement-end-date"));
    const payoutDate = excelDate(pick(raw, "deposit-date"));
    const summaryNet = paise(pick(raw, "total-amount"));
    if (summaryNet || startDate || endDate || payoutDate) {
      const current = settlementsMap.get(settlementId) || {
        externalSettlementId: settlementId, periodStart: startDate, periodEnd: endDate,
        grossAmountPaise: 0, deductionsPaise: 0, netAmountPaise: summaryNet,
        payoutDate, rawData: raw,
      };
      if (summaryNet) current.netAmountPaise = summaryNet;
      if (startDate) current.periodStart = startDate;
      if (endDate) current.periodEnd = endDate;
      if (payoutDate) current.payoutDate = payoutDate;
      settlementsMap.set(settlementId, current);
    }

    const transactionType = pick(raw, "transaction-type");
    const amountType = pick(raw, "amount-type");
    const description = pick(raw, "amount-description");
    if (!transactionType || !amountType) continue;

    const amount = paise(pick(raw, "amount"));
    const originalOrderId = pick(raw, "order-id");
    const orderId = originalOrderId || `ADJ-${settlementId}-${pick(raw, "adjustment-id") || pick(raw, "posted-date") || description || "other"}`;
    const itemId = pick(raw, "order-item-code", "merchant-order-item-id");
    const sku = pick(raw, "sku");
    const quantity = Math.max(1, Math.round(numeric(pick(raw, "quantity-purchased")) || 1));
    const isPrice = /itemprice/i.test(amountType) && /principal/i.test(description);
    const isRefund = /refund/i.test(transactionType);
    const lineType: ParsedPayment["lineType"] = isRefund ? "return" : /other-transaction/i.test(amountType + " " + transactionType) ? "other" : "order";
    const groupKey = [orderId, itemId, lineType].join("|");
    const current = paymentsMap.get(groupKey) || {
      externalOrderId: orderId, externalItemId: itemId, lineType,
      orderDate: indiaTimestamp(excelDate(pick(raw, "posted-date"))), dueDate: payoutDate,
      saleAmountPaise: 0, refundAmountPaise: 0, commissionPaise: 0, fixedFeePaise: 0,
      shippingFeePaise: 0, otherFeesPaise: 0, taxOnFeesPaise: 0, tcsPaise: 0, tdsPaise: 0,
      netSettlementPaise: 0, productTitle: "", sku, quantity, rawData: {},
    };

    current.netSettlementPaise += amount;
    if (isPrice && !isRefund) current.saleAmountPaise += amount;
    if (isPrice && isRefund) current.refundAmountPaise -= Math.abs(amount);
    if (/commission|referral fee/i.test(description)) current.commissionPaise += amount;
    else if (/fixed closing|closing fee|per item fee/i.test(description)) current.fixedFeePaise += amount;
    else if (/\btcs\b/i.test(description)) current.tcsPaise += amount;
    else if (/\btds\b/i.test(description)) current.tdsPaise += amount;
    else if (/igst|cgst|sgst|tax/i.test(description)) current.taxOnFeesPaise += amount;
    else if (/easy ship|shipping|postage/i.test(description)) current.shippingFeePaise += amount;
    else if (!isPrice) current.otherFeesPaise += amount;
    current.rawData = { ...current.rawData, [`line_${Object.keys(current.rawData).length + 1}`]: raw };
    paymentsMap.set(groupKey, current);

    if (isPrice && !isRefund) settlementGross.set(settlementId, (settlementGross.get(settlementId) || 0) + amount);
    settlementNet.set(settlementId, (settlementNet.get(settlementId) || 0) + amount);

    if (originalOrderId) {
      const order = ordersMap.get(orderId) || {
        externalOrderId: orderId, orderDate: current.orderDate, status: "unknown",
        grossAmountPaise: 0, productTitle: "", sku, quantity, unitPricePaise: 0, rawData: raw,
      };
      if (isPrice && !isRefund) order.grossAmountPaise += amount;
      if (isRefund) order.status = "returned";
      if (!order.sku && sku) order.sku = sku;
      if (!order.orderDate) order.orderDate = current.orderDate;
      order.quantity = Math.max(order.quantity, quantity);
      order.unitPricePaise = order.grossAmountPaise;
      ordersMap.set(orderId, order);
    }
  }

  const payments = [...paymentsMap.values()];
  const totals = totalsFor(payments);
  for (const settlement of settlementsMap.values()) {
    if (!settlement.netAmountPaise) settlement.netAmountPaise = settlementNet.get(settlement.externalSettlementId) || 0;
    settlement.grossAmountPaise = settlementGross.get(settlement.externalSettlementId) || 0;
    settlement.deductionsPaise = settlement.grossAmountPaise - settlement.netAmountPaise;
  }
  const result: ParsedImport = {
    marketplace: "amazon", reportType: "payments",
    rowCount: records.filter((row) => pick(row, "transaction-type")).length,
    orders: [...ordersMap.values()], payments, settlements: [...settlementsMap.values()],
    totals, controlTotals: { netPaise: [...settlementsMap.values()].reduce((sum, row) => sum + row.netAmountPaise, 0) }, errors: [], warnings: [], sample: [],
  };
  result.sample = makeSample(result.orders, payments);
  return result;
}

export async function parseMarketplaceFile(fileName: string, buffer: Buffer): Promise<ParsedImport> {
  const extension = fileName.toLowerCase().split(".").pop();
  if (extension === "csv") return parseFlipkartOrders(buffer.toString("utf8"));
  if (extension === "txt" || extension === "tsv") return parseAmazon(buffer.toString("utf8"));
  if (extension === "xlsx" || extension === "xls") {
    const workbook = workbookFrom(buffer);
    if (workbook.Sheets["Order Payments"]) return parseMeeshoPayments(workbook);
    if (workbook.Sheets["Orders"] && workbook.Sheets["Summary of report"]) return parseFlipkartPayments(workbook);
    if (workbook.Sheets["Overall Summary"] && workbook.Sheets["SKU-level P&L"] && workbook.Sheets["Orders P&L"]) return parseFlipkartPnl(workbook);
    throw new Error("Unrecognized Excel report. Supported workbooks: Flipkart payment report, Flipkart Profit & Loss report, or Meesho Order Payments report.");
  }
  throw new Error("Unsupported file type. Upload CSV, XLSX/XLS or Amazon TXT/TSV reports.");
}

