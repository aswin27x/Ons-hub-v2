import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { parseMarketplaceListings } from "@/lib/imports/listings";
import { errorMessage, getImportContext } from "@/lib/imports/server";

export const runtime = "nodejs";
const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
const skuKey = (value: string) => value.trim();

export async function POST(request: Request) {
  try {
    const { supabase, workspaceId } = await getImportContext();
    const form = await request.formData();
    const file = form.get("file");
    if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
      return NextResponse.json({ error: "Choose an Amazon, Flipkart, or Meesho listing file first." }, { status: 400 });
    }
    if (file.size > 12 * 1024 * 1024) return NextResponse.json({ error: "File is larger than 12 MB." }, { status: 413 });
    const extension = file.name.toLowerCase().split(".").pop();
    if (!["csv", "xls", "xlsx"].includes(extension || "")) {
      return NextResponse.json({ error: "Choose a CSV, XLS, or XLSX listing export." }, { status: 400 });
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const fileSha256 = createHash("sha256").update(buffer).digest("hex");
    const parsed = parseMarketplaceListings(file.name, buffer);
    const [existingJob, marketplace, skus, products] = await Promise.all([
      supabase.from("import_jobs").select("id,status,imported_count")
        .eq("workspace_id", workspaceId).eq("file_sha256", fileSha256).eq("report_type", "listings").maybeSingle(),
      supabase.from("marketplaces").select("id").eq("workspace_id", workspaceId).eq("code", parsed.marketplace).maybeSingle(),
      supabase.from("skus").select("sku_code,product_id").eq("workspace_id", workspaceId),
      supabase.from("products").select("id,title").eq("workspace_id", workspaceId),
    ]);
    for (const result of [existingJob, marketplace, skus, products]) if (result.error) throw new Error(result.error.message);

    const skuMap = new Map((skus.data || []).map((sku) => [skuKey(sku.sku_code), sku] as const));
    const productMap = new Map((products.data || []).map((product) => [product.id, product] as const));
    const existingSkus = parsed.rows.filter((row) => skuMap.has(skuKey(row.skuCode)));
    const productNamesToFix = new Set<string>();
    for (const row of existingSkus) {
      const sku = skuMap.get(skuKey(row.skuCode));
      const product = sku?.product_id ? productMap.get(sku.product_id) : null;
      if (product && normalize(product.title) === normalize(row.skuCode) && normalize(product.title) !== normalize(row.productTitle)) {
        productNamesToFix.add(product.id);
      }
    }
    const importInProgress = existingJob.data?.status === "validating" || existingJob.data?.status === "importing";
    const alreadyImported = existingJob.data?.status === "completed";
    const warnings = [...parsed.warnings];
    if (existingSkus.length) warnings.push(`${existingSkus.length} SKU${existingSkus.length === 1 ? " already exists" : "s already exist"}; matching items will be updated.`);
    if (productNamesToFix.size) warnings.push(`${productNamesToFix.size} existing product name${productNamesToFix.size === 1 ? " is" : "s are"} currently the same as its SKU and will be corrected from this listing file.`);
    return NextResponse.json({
      fileName: file.name,
      fileSha256,
      marketplace: parsed.marketplace,
      rowCount: parsed.rowCount,
      validRows: parsed.rows.length,
      newSkus: parsed.rows.length - existingSkus.length,
      existingSkus: existingSkus.length,
      productNamesToFix: productNamesToFix.size,
      errors: parsed.errors.slice(0, 20),
      warnings,
      sample: parsed.rows.slice(0, 8).map((row) => ({ productName: row.productTitle, sku: row.skuCode })),
      alreadyImported,
      importInProgress,
      canImport: parsed.rows.length > 0 && parsed.errors.length === 0 && !alreadyImported && !importInProgress && Boolean(marketplace.data?.id),
      marketplaceConfigured: Boolean(marketplace.data?.id),
    });
  } catch (error) {
    const message = errorMessage(error);
    const status = /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

