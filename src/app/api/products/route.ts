import { NextResponse } from "next/server";
import { errorMessage, getImportContext } from "@/lib/imports/server";
import { createApiPerformance } from "@/lib/api-performance";

const safePaise = (value: unknown) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : -1;
};

export const preferredRegion = "bom1";

export async function GET() {
  const perf = createApiPerformance("/api/products");
  try {
    const { supabase, workspaceId } = await getImportContext();
    perf.mark("auth_workspace");
    const [productsResult, skusResult, performanceResult] = await Promise.all([
      supabase.from("products").select("id,title,brand,category,hsn_code,gst_rate,active").eq("workspace_id", workspaceId).order("title"),
      supabase.from("skus").select("id,product_id,sku_code,title,unit_cost_paise,packing_cost_paise,opening_stock,reorder_level,stock_as_of").eq("workspace_id", workspaceId).order("sku_code"),
      supabase.from("v_sku_profit").select("sku_id,units,orders,settled_orders,returned_orders,return_rate_pct,profit_paise,margin_pct,cost_missing").eq("workspace_id", workspaceId),
    ]);
    if (productsResult.error) throw new Error(productsResult.error.message);
    if (skusResult.error) throw new Error(skusResult.error.message);
    if (performanceResult.error) throw new Error(performanceResult.error.message);
    perf.mark("catalogue_and_profit_queries");
    const productMap = new Map((productsResult.data || []).map((product) => [product.id, product]));
    const performanceMap = new Map((performanceResult.data || []).filter((row) => row.sku_id).map((row) => [row.sku_id, row]));
    const items = (skusResult.data || []).map((sku) => ({
      ...sku,
      product: sku.product_id ? productMap.get(sku.product_id) || null : null,
      performance: performanceMap.get(sku.id) || null,
    }));
    return perf.finish(NextResponse.json({ items, total: items.length }));
  } catch (error) {
    const message = errorMessage(error);
    return perf.finish(NextResponse.json({ error: message }, { status: /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : 500 }), error);
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, workspaceId } = await getImportContext();
    const body = await request.json();
    const skuId = String(body.skuId || "").trim();
    const unitCostPaise = safePaise(body.unitCostPaise);
    const packingCostPaise = safePaise(body.packingCostPaise);
    if (!skuId || unitCostPaise < 0 || packingCostPaise < 0) {
      return NextResponse.json({ error: "Choose a SKU and enter valid non-negative costs." }, { status: 400 });
    }
    const { data: existing, error: lookupError } = await supabase.from("skus")
      .select("id,product_id").eq("id", skuId).eq("workspace_id", workspaceId).maybeSingle();
    if (lookupError) throw new Error(lookupError.message);
    if (!existing) return NextResponse.json({ error: "This SKU is not available in your workspace." }, { status: 404 });
    const productId = String(body.productId || "").trim();
    const productTitle = String(body.productTitle || "").trim();
    let previousProductTitle: string | null = null;
    let productTitleChanged = false;
    if (productId || productTitle) {
      if (!productId || !productTitle || productTitle.length > 500 || existing.product_id !== productId) {
        return NextResponse.json({ error: "Enter a valid product name linked to this SKU." }, { status: 400 });
      }
      const { data: product, error: productLookupError } = await supabase.from("products")
        .select("title").eq("id", productId).eq("workspace_id", workspaceId).maybeSingle();
      if (productLookupError) throw new Error(productLookupError.message);
      if (!product) return NextResponse.json({ error: "This product is not available in your workspace." }, { status: 404 });
      previousProductTitle = product.title;
      if (previousProductTitle !== productTitle) {
        const { error: productUpdateError } = await supabase.from("products").update({ title: productTitle })
          .eq("id", productId).eq("workspace_id", workspaceId);
        if (productUpdateError) throw new Error(productUpdateError.message);
        productTitleChanged = true;
      }
    }
    const { error: updateError } = await supabase.from("skus").update({
      unit_cost_paise: unitCostPaise,
      packing_cost_paise: packingCostPaise,
    }).eq("id", skuId).eq("workspace_id", workspaceId);
    if (updateError) {
      if (productTitleChanged && previousProductTitle !== null && productId) {
        const { error: rollbackError } = await supabase.from("products").update({ title: previousProductTitle })
          .eq("id", productId).eq("workspace_id", workspaceId);
        if (rollbackError) {
          throw new Error(`SKU cost update failed: ${updateError.message}. Product title rollback also failed: ${rollbackError.message}. Product ${productId} may need review.`);
        }
      }
      throw new Error(`SKU update failed; any product title change was rolled back. ${updateError.message}`);
    }
    return NextResponse.json({ success: true, skuId });
  } catch (error) {
    const message = errorMessage(error);
    return NextResponse.json({ error: message }, { status: /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : 400 });
  }
}

