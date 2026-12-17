import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { parseMarketplaceListings } from "@/lib/imports/listings";
import { errorMessage, getImportContext } from "@/lib/imports/server";

export const runtime = "nodejs";
const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
const skuKey = (value: string) => value.trim();
const chunks = <T,>(items: T[], size = 100) => {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
};

export async function POST(request: Request) {
  let supabase: Awaited<ReturnType<typeof getImportContext>>["supabase"] | null = null;
  let workspaceId = "";
  let jobId = "";
  let productsCreated = 0;
  let productsRenamed = 0;
  let skusCreated = 0;
  let skusUpdated = 0;
  try {
    const context = await getImportContext();
    supabase = context.supabase;
    workspaceId = context.workspaceId;
    const form = await request.formData();
    const file = form.get("file");
    const expectedHash = String(form.get("fileSha256") || "");
    if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
      return NextResponse.json({ error: "Choose the listing file again before importing." }, { status: 400 });
    }
    if (file.size > 12 * 1024 * 1024) return NextResponse.json({ error: "File is larger than 12 MB." }, { status: 413 });
    const extension = file.name.toLowerCase().split(".").pop();
    if (!["csv", "xls", "xlsx"].includes(extension || "")) {
      return NextResponse.json({ error: "Choose a CSV, XLS, or XLSX listing export." }, { status: 400 });
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const fileSha256 = createHash("sha256").update(buffer).digest("hex");
    if (expectedHash && expectedHash !== fileSha256) {
      return NextResponse.json({ error: "The selected file changed after preview. Preview it again before importing." }, { status: 409 });
    }
    const parsed = parseMarketplaceListings(file.name, buffer);
    if (!parsed.rows.length || parsed.errors.length) {
      return NextResponse.json({ error: parsed.errors[0] || "No valid product listings were found." }, { status: 422 });
    }

    const { data: marketplace, error: marketplaceError } = await supabase.from("marketplaces")
      .select("id").eq("workspace_id", workspaceId).eq("code", parsed.marketplace).maybeSingle();
    if (marketplaceError) throw new Error(marketplaceError.message);
    if (!marketplace?.id) throw new Error(`The ${parsed.marketplace} marketplace is not configured in this workspace.`);

    const { data: previous, error: previousError } = await supabase.from("import_jobs").select("id,status")
      .eq("workspace_id", workspaceId).eq("file_sha256", fileSha256).eq("report_type", "listings").maybeSingle();
    if (previousError) throw new Error(previousError.message);
    if (previous?.status === "completed") {
      return NextResponse.json({ alreadyImported: true, jobId: previous.id, message: "This exact listing file was already imported. No rows were changed." });
    }
    if (previous?.status === "validating" || previous?.status === "importing") {
      return NextResponse.json({ error: "This exact file already has an import in progress. Refresh import history before retrying." }, { status: 409 });
    }

    const jobValues = {
      workspace_id: workspaceId,
      marketplace_id: marketplace.id,
      file_name: file.name,
      file_sha256: fileSha256,
      report_type: "listings",
      status: "validating",
      row_count: parsed.rowCount,
      imported_count: 0,
      error_count: 0,
      error_summary: [],
    };
    if (previous?.id) {
      const { error } = await supabase.from("import_jobs").update(jobValues).eq("id", previous.id);
      if (error) throw new Error(error.message);
      jobId = previous.id;
    } else {
      const { data, error } = await supabase.from("import_jobs").insert(jobValues).select("id").single();
      if (error) throw new Error(error.message);
      jobId = data.id;
    }
    const { error: startError } = await supabase.from("import_jobs").update({ status: "importing" }).eq("id", jobId);
    if (startError) throw new Error(startError.message);

    const [productsResult, skusResult] = await Promise.all([
      supabase.from("products").select("id,title").eq("workspace_id", workspaceId),
      supabase.from("skus").select("id,sku_code,title,product_id").eq("workspace_id", workspaceId),
    ]);
    if (productsResult.error) throw new Error(productsResult.error.message);
    if (skusResult.error) throw new Error(skusResult.error.message);
    const productsById = new Map((productsResult.data || []).map((product) => [product.id, product] as const));
    const productsByTitle = new Map<string, string>();
    for (const product of productsResult.data || []) {
      const key = normalize(product.title);
      if (!productsByTitle.has(key)) productsByTitle.set(key, product.id);
    }
    const skusByCode = new Map((skusResult.data || []).map((sku) => [skuKey(sku.sku_code), sku] as const));

    // If a product name was mistakenly saved as its SKU, use the richer listing name.
    const renameCandidates = new Map<string, string[]>();
    for (const row of parsed.rows) {
      const sku = skusByCode.get(skuKey(row.skuCode));
      const product = sku?.product_id ? productsById.get(sku.product_id) : null;
      if (sku && product && normalize(product.title) === normalize(sku.sku_code) && normalize(product.title) !== normalize(row.productTitle)) {
        renameCandidates.set(product.id, [...(renameCandidates.get(product.id) || []), row.productTitle]);
      }
    }
    const productTitlesToRename = new Map<string, string>();
    for (const [productId, titles] of renameCandidates) {
      // A shared product can have slightly different marketplace titles. Keep the most descriptive one.
      productTitlesToRename.set(productId, titles.sort((a, b) => b.length - a.length)[0]);
    }
    for (const [productId, title] of productTitlesToRename) {
      const { error } = await supabase.from("products").update({ title }).eq("id", productId).eq("workspace_id", workspaceId);
      if (error) throw new Error(error.message);
      const oldTitle = productsById.get(productId)?.title || "";
      productsByTitle.delete(normalize(oldTitle));
      productsByTitle.set(normalize(title), productId);
      productsRenamed++;
    }

    const missingProductTitles = new Map<string, string>();
    const targetProductIdBySku = new Map<string, string>();
    for (const row of parsed.rows) {
      const normalizedSku = skuKey(row.skuCode);
      const existingSku = skusByCode.get(normalizedSku);
      const linkedProduct = existingSku?.product_id ? productsById.get(existingSku.product_id) : null;
      if (existingSku?.product_id && linkedProduct) {
        targetProductIdBySku.set(normalizedSku, existingSku.product_id);
        continue;
      }
      const titleKey = normalize(row.productTitle);
      const existingProductId = productsByTitle.get(titleKey);
      if (existingProductId) targetProductIdBySku.set(normalizedSku, existingProductId);
      else missingProductTitles.set(titleKey, row.productTitle);
    }

    for (const batch of chunks([...missingProductTitles.values()])) {
      const { data, error } = await supabase.from("products")
        .insert(batch.map((title) => ({ workspace_id: workspaceId, title })))
        .select("id,title");
      if (error) throw new Error(error.message);
      for (const product of data || []) productsByTitle.set(normalize(product.title), product.id);
      productsCreated += data?.length || 0;
    }
    for (const row of parsed.rows) {
      const normalizedSku = skuKey(row.skuCode);
      if (!targetProductIdBySku.has(normalizedSku)) {
        const productId = productsByTitle.get(normalize(row.productTitle));
        if (productId) targetProductIdBySku.set(normalizedSku, productId);
      }
    }

    const skuPayloads = parsed.rows.map((row) => ({
      workspace_id: workspaceId,
      sku_code: row.skuCode,
      title: row.productTitle,
      product_id: targetProductIdBySku.get(skuKey(row.skuCode)) || null,
    }));
    for (const batch of chunks(skuPayloads)) {
      const { error } = await supabase.from("skus").upsert(batch, { onConflict: "workspace_id,sku_code" });
      if (error) throw new Error(error.message);
      for (const row of batch) {
        if (skusByCode.has(skuKey(row.sku_code))) skusUpdated++;
        else skusCreated++;
      }
    }

    const { error: finishError } = await supabase.from("import_jobs").update({
      status: "completed",
      imported_count: parsed.rows.length,
      error_count: 0,
      error_summary: [],
    }).eq("id", jobId);
    if (finishError) throw new Error(finishError.message);
    return NextResponse.json({ success: true, jobId, marketplace: parsed.marketplace, importedRows: parsed.rows.length, productsCreated, productsRenamed, skusCreated, skusUpdated });
  } catch (error) {
    const message = errorMessage(error);
    if (supabase && jobId) {
      await supabase.from("import_jobs").update({
        status: "failed",
        error_count: 1,
        error_summary: [{ message, productsCreated, productsRenamed, skusCreated, skusUpdated }],
      }).eq("id", jobId);
    }
    const status = /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : /larger than/i.test(message) ? 413 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

