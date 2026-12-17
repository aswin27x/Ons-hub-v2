import * as XLSX from "xlsx";

export type ListingMarketplace = "amazon" | "flipkart" | "meesho";
export type ListingRow = {
  skuCode: string;
  productTitle: string;
  category: string | null;
  rawData: Record<string, string>;
};
export type ParsedListings = {
  marketplace: ListingMarketplace;
  rowCount: number;
  rows: ListingRow[];
  errors: string[];
  warnings: string[];
};

const clean = (value: unknown) => String(value ?? "").replace(/^\uFEFF/, "").trim();
const key = (value: unknown) => clean(value).toLowerCase().replace(/[\r\n]+/g, " ").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
const skuKey = (value: string) => value.trim();

function rowsFor(buffer: Buffer) {
  const workbook = XLSX.read(buffer, { type: "buffer", raw: true, cellDates: false });
  return workbook.SheetNames.map((name) => ({
    name,
    rows: XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: "", raw: true }) as unknown[][],
  }));
}

function headerIndex(rows: unknown[][], required: string[][]) {
  for (let index = 0; index < Math.min(rows.length, 30); index++) {
    const headers = rows[index].map(key);
    if (required.every((group) => group.some((candidate) => headers.includes(key(candidate))))) return index;
  }
  return -1;
}

function record(headers: string[], values: unknown[]) {
  const result: Record<string, string> = {};
  headers.forEach((header, index) => { if (header) result[header] = clean(values[index]); });
  return result;
}

function pick(row: Record<string, string>, ...candidates: string[]) {
  const entries = Object.entries(row).map(([name, value]) => [key(name), value] as const);
  for (const candidate of candidates) {
    const wanted = key(candidate);
    const found = entries.find(([name, value]) => value && (name === wanted || name.startsWith(`${wanted} `)));
    if (found) return found[1];
  }
  return "";
}

function findSheet(sheets: ReturnType<typeof rowsFor>, required: string[][]) {
  for (const sheet of sheets) {
    const index = headerIndex(sheet.rows, required);
    if (index >= 0) return { ...sheet, index };
  }
  return null;
}

export function parseMarketplaceListings(fileName: string, buffer: Buffer): ParsedListings {
  const sheets = rowsFor(buffer);
  const normalizedName = fileName.toLowerCase();
  const errors: string[] = [];
  const warnings: string[] = [];
  let marketplace: ListingMarketplace;
  let sheet: (typeof sheets)[number] & { index: number } | null = null;
  let titleCandidates: string[];
  let skuCandidates: string[];
  let categoryCandidates: string[] = [];
  let skuForRow: (row: Record<string, string>) => string;

  const meesho = findSheet(sheets, [["catalog id"], ["product name"], ["style id"], ["variation id"]]);
  if (meesho || /meesho/i.test(normalizedName)) {
    marketplace = "meesho";
    sheet = meesho;
    titleCandidates = ["product name"];
    skuCandidates = [];
    skuForRow = (row) => {
      const style = pick(row, "style id");
      const variation = pick(row, "variation id");
      return style && variation ? `${style}-${variation}` : style || variation;
    };
  } else {
    const amazon = findSheet(sheets, [["product name"], ["asin"], ["sku"]]);
    if (amazon || /amazon/i.test(normalizedName)) {
      marketplace = "amazon";
      sheet = amazon;
      titleCandidates = ["product name", "product title", "item name"];
      skuCandidates = ["seller sku", "sku"];
      categoryCandidates = ["product type", "category"];
      skuForRow = (row) => pick(row, ...skuCandidates);
    } else {
      marketplace = "flipkart";
      sheet = findSheet(sheets, [["seller sku", "seller sku id", "seller_sku", "sku", "sku id", "sku code"], ["product title", "listing title", "product name", "listing name", "title", "item name"]]);
      titleCandidates = ["product title", "listing title", "product name", "listing name", "title", "item name"];
      skuCandidates = ["seller sku", "seller sku id", "seller_sku", "sku", "sku id", "sku code"];
      categoryCandidates = ["vertical", "category"];
      skuForRow = (row) => pick(row, ...skuCandidates);
    }
  }

  if (!sheet) throw new Error(`Could not find the ${marketplace} listing columns. Check that you selected the marketplace Active Listings or inventory update export.`);
  const headers = sheet.rows[sheet.index].map(clean);
  const dataRows = sheet.rows.slice(sheet.index + 1).filter((values) => values.some((value) => clean(value)) &&
    !(marketplace === "meesho" && /^row identifier$/i.test(clean(values[0]))));
  const listings: ListingRow[] = [];
  const skuRows = new Map<string, ListingRow>();
  for (const [index, values] of dataRows.entries()) {
    const rawData = record(headers, values);
    const productTitle = pick(rawData, ...titleCandidates);
    const skuCode = skuForRow(rawData);
    if (!productTitle || !skuCode) {
      errors.push(`Row ${sheet.index + index + 2}: missing ${!productTitle ? "product name" : "SKU"}.`);
      continue;
    }
    if (productTitle.length > 500 || skuCode.length > 200) {
      errors.push(`Row ${sheet.index + index + 2}: product name must be 500 characters or fewer and SKU must be 200 characters or fewer.`);
      continue;
    }
    const listing = { skuCode, productTitle, category: pick(rawData, ...categoryCandidates) || null, rawData };
    const normalizedSku = skuKey(skuCode);
    const previous = skuRows.get(normalizedSku);
    if (previous) {
      if (normalize(previous.productTitle) !== normalize(productTitle)) {
        errors.push(`Row ${sheet.index + index + 2}: SKU ${skuCode} appears with more than one product name.`);
      } else {
        errors.push(`Row ${sheet.index + index + 2}: duplicate SKU ${skuCode}.`);
      }
      continue;
    }
    skuRows.set(normalizedSku, listing);
    listings.push(listing);
    if (normalize(productTitle) === normalize(skuCode)) warnings.push(`SKU ${skuCode} has the same text as its product name in the source file.`);
  }
  if (!listings.length && !errors.length) errors.push("No product listings were found in this file.");
  return { marketplace, rowCount: dataRows.length, rows: listings, errors, warnings: [...new Set(warnings)] };
}

