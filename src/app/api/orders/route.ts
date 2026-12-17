import { NextResponse } from "next/server";
import { errorMessage, getImportContext } from "@/lib/imports/server";
import { createApiPerformance } from "@/lib/api-performance";

const normalizeText = (value: unknown) => String(value ?? "").trim();
const positiveInt = (value: unknown) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : 0;
};
const nonNegativePaise = (value: unknown) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : -1;
};
const dateToIso = (value: unknown) => {
  const text = normalizeText(value);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (calendarDate.getUTCFullYear() !== year || calendarDate.getUTCMonth() !== month - 1 || calendarDate.getUTCDate() !== day) return null;
  return new Date(text + "T12:00:00+05:30").toISOString();
};
const validStatus = (value: string) => /^[a-z][a-z0-9 _-]{0,39}$/.test(value);

async function validateReferences(supabase: Awaited<ReturnType<typeof getImportContext>>["supabase"], workspaceId: string, marketplaceId: string, skuId: string | null) {
  const { data: marketplace, error: marketplaceError } = await supabase.from("marketplaces").select("id").eq("id", marketplaceId).eq("workspace_id", workspaceId).maybeSingle();
  if (marketplaceError) throw new Error(marketplaceError.message);
  if (!marketplace) throw new Error("Choose a marketplace from this workspace.");
  if (skuId) {
    const { data: sku, error: skuError } = await supabase.from("skus").select("id").eq("id", skuId).eq("workspace_id", workspaceId).maybeSingle();
    if (skuError) throw new Error(skuError.message);
    if (!sku) throw new Error("The selected SKU is not available in this workspace.");
  }
}

export const preferredRegion = "bom1";

export async function GET(request: Request) {
  const perf = createApiPerformance("/api/orders");
  try {
    const { supabase, workspaceId } = await getImportContext();
    perf.mark("auth_workspace");
    const url = new URL(request.url);
    const search = normalizeText(url.searchParams.get("q"));
    const marketplaceId = normalizeText(url.searchParams.get("marketplace"));
    let query = supabase.from("orders")
      .select("id,marketplace_id,external_order_id,order_date,status,gross_amount_paise,created_at")
      .eq("workspace_id", workspaceId)
      .order("order_date", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(150);
    if (marketplaceId) query = query.eq("marketplace_id", marketplaceId);
    if (search) query = query.ilike("external_order_id", `%${search.replace(/[%_,]/g, " ")}%`);
    const { data: orders, error } = await query;
    if (error) throw new Error(error.message);
    perf.mark("orders_query");
    const ids = (orders || []).map((order) => order.id);
    const [marketplacesResult, itemsResult, skusResult] = await Promise.all([
      supabase.from("marketplaces").select("id,code,display_name").eq("workspace_id", workspaceId),
      ids.length ? supabase.from("order_items").select("id,order_id,sku_id,external_sku,quantity,unit_price_paise,total_price_paise").eq("workspace_id", workspaceId).in("order_id", ids) : Promise.resolve({ data: [], error: null }),
      supabase.from("skus").select("id,sku_code,title").eq("workspace_id", workspaceId),
    ]);
    if (marketplacesResult.error) throw new Error(marketplacesResult.error.message);
    if (itemsResult.error) throw new Error(itemsResult.error.message);
    if (skusResult.error) throw new Error(skusResult.error.message);
    perf.mark("related_data_queries");
    const marketplaceMap = new Map((marketplacesResult.data || []).map((item) => [item.id, item]));
    const skuMap = new Map((skusResult.data || []).map((item) => [item.id, item]));
    const itemsByOrder = new Map<string, typeof itemsResult.data>();
    for (const item of itemsResult.data || []) itemsByOrder.set(item.order_id, [...(itemsByOrder.get(item.order_id) || []), item]);
    const result = (orders || []).map((order) => ({
      ...order,
      marketplace: marketplaceMap.get(order.marketplace_id || "") || null,
      items: (itemsByOrder.get(order.id) || []).map((item) => ({
        ...item,
        sku: item.sku_id ? skuMap.get(item.sku_id) || null : null,
      })),
    }));
    return perf.finish(NextResponse.json({ orders: result, marketplaces: marketplacesResult.data || [], skus: skusResult.data || [], total: result.length, limit: 150 }));
  } catch (error) {
    const message = errorMessage(error);
    return perf.finish(NextResponse.json({ error: message }, { status: /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : 500 }), error);
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, workspaceId } = await getImportContext();
    const body = await request.json();
    const marketplaceId = normalizeText(body.marketplaceId);
    const externalOrderId = normalizeText(body.orderId);
    const orderDate = dateToIso(body.orderDate);
    const skuId = normalizeText(body.skuId) || null;
    const externalSku = normalizeText(body.skuText);
    const quantity = positiveInt(body.quantity);
    const unitPricePaise = nonNegativePaise(body.unitPricePaise);
    const status = normalizeText(body.status || "unknown").toLowerCase();
    if (!marketplaceId || !externalOrderId || !orderDate) return NextResponse.json({ error: "Marketplace, order ID and a valid order date are required." }, { status: 400 });
    if (!skuId && !externalSku) return NextResponse.json({ error: "Select a SKU or enter a marketplace SKU." }, { status: 400 });
    if (!quantity || unitPricePaise < 0 || !validStatus(status)) return NextResponse.json({ error: "Enter a valid quantity, unit price and order status." }, { status: 400 });
    await validateReferences(supabase, workspaceId, marketplaceId, skuId);
    const totalPricePaise = quantity * unitPricePaise;
    if (!Number.isSafeInteger(totalPricePaise)) return NextResponse.json({ error: "Order total is too large." }, { status: 400 });
    const { data: order, error: orderError } = await supabase.from("orders").insert({
      workspace_id: workspaceId,
      marketplace_id: marketplaceId,
      external_order_id: externalOrderId,
      order_date: orderDate,
      status,
      currency: "INR",
      gross_amount_paise: totalPricePaise,
      fees_amount_paise: 0,
      tax_amount_paise: 0,
      net_amount_paise: 0,
      raw_data: { source: "manual" },
    }).select("id").single();
    if (orderError) {
      if (orderError.code === "23505") return NextResponse.json({ error: "This order ID already exists for the selected marketplace." }, { status: 409 });
      throw new Error(orderError.message);
    }
    const { error: itemError } = await supabase.from("order_items").insert({
      workspace_id: workspaceId,
      order_id: order.id,
      sku_id: skuId,
      external_sku: externalSku || null,
      quantity,
      unit_price_paise: unitPricePaise,
      total_price_paise: totalPricePaise,
    });
    if (itemError) {
      const { error: rollbackError } = await supabase.from("orders").delete().eq("id", order.id).eq("workspace_id", workspaceId);
      if (rollbackError) {
        throw new Error(`Order item save failed: ${itemError.message}. Automatic cleanup also failed: ${rollbackError.message}. Order ${order.id} may need review.`);
      }
      throw new Error(`Order item save failed; the new order was rolled back. ${itemError.message}`);
    }
    return NextResponse.json({ success: true, id: order.id }, { status: 201 });
  } catch (error) {
    const message = errorMessage(error);
    return NextResponse.json({ error: message }, { status: /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : 400 });
  }
}
