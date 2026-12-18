import { NextResponse } from "next/server";
import { errorMessage, getImportContext } from "@/lib/imports/server";

type Context = { params: Promise<{ id: string }> };
const text = (value: unknown) => String(value ?? "").trim();
const validStatus = (value: string) => /^[a-z][a-z0-9 _-]{0,39}$/.test(value);
const parseDate = (value: unknown) => {
  const textValue = text(value);
  const match = textValue.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (calendarDate.getUTCFullYear() !== year || calendarDate.getUTCMonth() !== month - 1 || calendarDate.getUTCDate() !== day) return null;
  return new Date(textValue + "T12:00:00+05:30").toISOString();
};

export async function PATCH(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const { supabase, workspaceId } = await getImportContext();
    const body = await request.json();
    const marketplaceId = text(body.marketplaceId);
    const externalOrderId = text(body.orderId);
    const orderDate = parseDate(body.orderDate);
    const skuId = text(body.skuId) || null;
    const externalSku = text(body.skuText);
    const quantity = Number(body.quantity);
    const unitPricePaise = Number(body.unitPricePaise);
    const status = text(body.status || "unknown").toLowerCase();
    if (!marketplaceId || !externalOrderId || !orderDate) return NextResponse.json({ error: "Marketplace, order ID and a valid order date are required." }, { status: 400 });
    if (!skuId && !externalSku) return NextResponse.json({ error: "Select a SKU or enter a marketplace SKU." }, { status: 400 });
    if (!Number.isInteger(quantity) || quantity <= 0 || !Number.isSafeInteger(unitPricePaise) || unitPricePaise < 0 || !validStatus(status)) {
      return NextResponse.json({ error: "Enter a valid quantity, unit price and order status." }, { status: 400 });
    }
    const totalPricePaise = quantity * unitPricePaise;
    if (!Number.isSafeInteger(totalPricePaise)) return NextResponse.json({ error: "Order total is too large." }, { status: 400 });
    const { data: current, error: currentError } = await supabase.from("orders")
      .select("id,marketplace_id,external_order_id,order_date,status,gross_amount_paise").eq("id", id).eq("workspace_id", workspaceId).maybeSingle();
    if (currentError) throw new Error(currentError.message);
    if (!current) return NextResponse.json({ error: "Order not found in this workspace." }, { status: 404 });
    const identityChanged = current.marketplace_id !== marketplaceId || current.external_order_id !== externalOrderId;
    if (identityChanged) {
      const { count, error: paymentError } = await supabase.from("order_payments")
        .select("external_order_id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId)
        .eq("marketplace_id", current.marketplace_id)
        .eq("external_order_id", current.external_order_id);
      if (paymentError) throw new Error(paymentError.message);
      if ((count || 0) > 0) {
        return NextResponse.json({
          error: "This order has linked marketplace payment records. Its marketplace and order ID cannot be changed because that would disconnect its financial history. Update its date, status or item details without changing its identity.",
        }, { status: 409 });
      }
    }
    const { data: items, error: itemsError } = await supabase.from("order_items")
      .select("id").eq("order_id", id).eq("workspace_id", workspaceId);
    if (itemsError) throw new Error(itemsError.message);
    if ((items || []).length > 1) return NextResponse.json({ error: "This order contains multiple SKU lines. Editing multi-item orders is not available yet; no changes were made." }, { status: 409 });
    const { data: marketplace, error: marketplaceError } = await supabase.from("marketplaces")
      .select("id").eq("id", marketplaceId).eq("workspace_id", workspaceId).maybeSingle();
    if (marketplaceError) throw new Error(marketplaceError.message);
    if (!marketplace) return NextResponse.json({ error: "Choose a marketplace from this workspace." }, { status: 400 });
    if (skuId) {
      const { data: sku, error: skuError } = await supabase.from("skus").select("id")
        .eq("id", skuId).eq("workspace_id", workspaceId).maybeSingle();
      if (skuError) throw new Error(skuError.message);
      if (!sku) return NextResponse.json({ error: "The selected SKU is not available in this workspace." }, { status: 400 });
    }
    const { error: updateError } = await supabase.from("orders").update({
      marketplace_id: marketplaceId,
      external_order_id: externalOrderId,
      order_date: orderDate,
      status,
      gross_amount_paise: totalPricePaise,
    }).eq("id", id).eq("workspace_id", workspaceId);
    if (updateError) {
      if (updateError.code === "23505") return NextResponse.json({ error: "This order ID already exists for the selected marketplace." }, { status: 409 });
      throw new Error(updateError.message);
    }
    const itemPayload = {
      workspace_id: workspaceId,
      order_id: id,
      sku_id: skuId,
      external_sku: externalSku || null,
      quantity,
      unit_price_paise: unitPricePaise,
      total_price_paise: totalPricePaise,
    };
    const itemResult = items?.[0]?.id
      ? await supabase.from("order_items").update(itemPayload).eq("id", items[0].id).eq("workspace_id", workspaceId)
      : await supabase.from("order_items").insert(itemPayload);
    if (itemResult.error) {
      const { error: rollbackError } = await supabase.from("orders").update({
        marketplace_id: current.marketplace_id,
        external_order_id: current.external_order_id,
        order_date: current.order_date,
        status: current.status,
        gross_amount_paise: current.gross_amount_paise,
      }).eq("id", id).eq("workspace_id", workspaceId);
      if (rollbackError) {
        throw new Error(`Order item save failed: ${itemResult.error.message}. Restoring the order also failed: ${rollbackError.message}. Order ${id} may need review.`);
      }
      throw new Error(`Order item save failed; the order changes were rolled back. ${itemResult.error.message}`);
    }
    return NextResponse.json({ success: true, id });
  } catch (error) {
    const message = errorMessage(error);
    return NextResponse.json({ error: message }, { status: /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : 400 });
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const { supabase, workspaceId } = await getImportContext();
    const { data: order, error: lookupError } = await supabase.from("orders")
      .select("id,marketplace_id,external_order_id")
      .eq("id", id).eq("workspace_id", workspaceId).maybeSingle();
    if (lookupError) throw new Error(lookupError.message);
    if (!order) return NextResponse.json({ error: "Order not found in this workspace." }, { status: 404 });
    const { count, error: paymentError } = await supabase.from("order_payments")
      .select("external_order_id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .eq("marketplace_id", order.marketplace_id)
      .eq("external_order_id", order.external_order_id);
    if (paymentError) throw new Error(paymentError.message);
    if ((count || 0) > 0) {
      return NextResponse.json({
        error: "This order has linked marketplace payment records and cannot be deleted. Keep the financial history intact and correct the order details instead.",
      }, { status: 409 });
    }
    const { data, error } = await supabase.from("orders").delete()
      .eq("id", id).eq("workspace_id", workspaceId).select("id").maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return NextResponse.json({ error: "Order not found in this workspace." }, { status: 404 });
    return NextResponse.json({ success: true, id });
  } catch (error) {
    const message = errorMessage(error);
    return NextResponse.json({ error: message }, { status: /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : 400 });
  }
}
