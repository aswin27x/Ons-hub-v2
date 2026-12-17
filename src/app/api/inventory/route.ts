import { NextResponse } from "next/server";
import { errorMessage, getImportContext } from "@/lib/imports/server";
import { createApiPerformance } from "@/lib/api-performance";

const allowedTypes = new Set(["purchase", "adjustment", "damage"]);
const safeInteger = (value: unknown) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && Math.abs(parsed) <= 2147483647 ? parsed : null;
};

export const preferredRegion = "bom1";

export async function GET() {
  const perf = createApiPerformance("/api/inventory");
  try {
    const { supabase, workspaceId } = await getImportContext();
    perf.mark("auth_workspace");
    const [skus, movements] = await Promise.all([
      supabase.from("skus").select("id,product_id,sku_code,title").eq("workspace_id", workspaceId).order("sku_code"),
      supabase.from("inventory_movements").select("id,sku_id,movement_type,quantity_delta,reference,notes,created_at").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(100),
    ]);
    if (skus.error) throw new Error(skus.error.message);
    if (movements.error) throw new Error(movements.error.message);
    perf.mark("sku_movement_queries");
    const productIds = [...new Set((skus.data || []).map((sku) => sku.product_id).filter(Boolean))];
    const { data: products, error: productsError } = productIds.length
      ? await supabase.from("products").select("id,title").eq("workspace_id", workspaceId).in("id", productIds)
      : { data: [], error: null };
    if (productsError) throw new Error(productsError.message);
    perf.mark("product_labels_query");
    const productMap = new Map((products || []).map((product) => [product.id, product.title]));
    const enrichedSkus = (skus.data || []).map((sku) => ({ ...sku, product_title: sku.product_id ? productMap.get(sku.product_id) || null : null }));
    const skuMap = new Map(enrichedSkus.map((sku) => [sku.id, sku]));
    return perf.finish(NextResponse.json({
      skus: enrichedSkus,
      movements: (movements.data || []).map((movement) => ({ ...movement, sku: skuMap.get(movement.sku_id) || null })),
    }));
  } catch (error) {
    const message = errorMessage(error);
    return perf.finish(NextResponse.json({ error: message }, { status: /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : 500 }), error);
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, workspaceId } = await getImportContext();
    const body = await request.json();
    const id = String(body.id || "").trim();
    const skuId = String(body.skuId || "").trim();
    const movementType = String(body.movementType || "").trim();
    const quantity = safeInteger(body.quantity);
    const reference = String(body.reference || "").trim();
    const notes = String(body.notes || "").trim();
    if (!id || !skuId || !allowedTypes.has(movementType) || quantity === null || quantity === 0) {
      return NextResponse.json({ error: "Choose a SKU, movement type and a non-zero whole-unit quantity." }, { status: 400 });
    }
    if (movementType !== "adjustment" && quantity < 1) {
      return NextResponse.json({ error: "Purchase and damage quantities must be entered as positive whole units." }, { status: 400 });
    }
    if (reference.length > 100 || notes.length > 500) {
      return NextResponse.json({ error: "Reference must be 100 characters or less and notes 500 characters or less." }, { status: 400 });
    }
    const [existing, sku] = await Promise.all([
      supabase.from("inventory_movements").select("id").eq("id", id).eq("workspace_id", workspaceId).maybeSingle(),
      supabase.from("skus").select("id").eq("id", skuId).eq("workspace_id", workspaceId).maybeSingle(),
    ]);
    if (existing.error) throw new Error(existing.error.message);
    if (sku.error) throw new Error(sku.error.message);
    if (!existing.data) return NextResponse.json({ error: "This stock movement is not available in your workspace." }, { status: 404 });
    if (!sku.data) return NextResponse.json({ error: "This SKU is not available in your workspace." }, { status: 404 });
    const quantityDelta = movementType === "damage" ? -quantity : quantity;
    const { data, error } = await supabase.from("inventory_movements").update({
      sku_id: skuId, movement_type: movementType, quantity_delta: quantityDelta,
      reference: reference || null, notes: notes || null,
    }).eq("id", id).eq("workspace_id", workspaceId).select("id,sku_id,movement_type,quantity_delta,reference,notes,created_at").single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ movement: data });
  } catch (error) {
    const message = errorMessage(error);
    return NextResponse.json({ error: message }, { status: /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : 500 });
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, workspaceId } = await getImportContext();
    const body = await request.json();
    const skuId = String(body.skuId || "").trim();
    const movementType = String(body.movementType || "").trim();
    const quantity = safeInteger(body.quantity);
    const reference = String(body.reference || "").trim();
    const notes = String(body.notes || "").trim();
    if (!skuId || !allowedTypes.has(movementType) || quantity === null || quantity === 0) {
      return NextResponse.json({ error: "Choose a SKU, movement type and a non-zero whole-unit quantity." }, { status: 400 });
    }
    if (movementType !== "adjustment" && quantity < 1) {
      return NextResponse.json({ error: "Purchase and damage quantities must be entered as positive whole units." }, { status: 400 });
    }
    if (reference.length > 100 || notes.length > 500) {
      return NextResponse.json({ error: "Reference must be 100 characters or less and notes 500 characters or less." }, { status: 400 });
    }
    const { data: sku, error: skuError } = await supabase.from("skus").select("id").eq("id", skuId).eq("workspace_id", workspaceId).maybeSingle();
    if (skuError) throw new Error(skuError.message);
    if (!sku) return NextResponse.json({ error: "This SKU is not available in your workspace." }, { status: 404 });
    const quantityDelta = movementType === "damage" ? -quantity : quantity;
    const { data, error } = await supabase.from("inventory_movements").insert({
      workspace_id: workspaceId,
      sku_id: skuId,
      movement_type: movementType,
      quantity_delta: quantityDelta,
      reference: reference || null,
      notes: notes || null,
    }).select("id,sku_id,movement_type,quantity_delta,reference,notes,created_at").single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ movement: data }, { status: 201 });
  } catch (error) {
    const message = errorMessage(error);
    return NextResponse.json({ error: message }, { status: /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : 500 });
  }
}
