import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET() {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: authError?.message || "Unauthorized" }, { status: 401 });
    const { data: membership, error: membershipError } = await supabase.from("workspace_members").select("workspace_id").eq("user_id", user.id).limit(1).maybeSingle();
    if (membershipError) return NextResponse.json({ error: membershipError.message }, { status: 500 });
    if (!membership?.workspace_id) return NextResponse.json({ error: "No workspace is linked to this account." }, { status: 404 });
    const workspaceId = membership.workspace_id;
    const [monthly, daily, sku, payouts, payments, ads, flipkartPnl] = await Promise.all([
      supabase.from("v_pnl_monthly").select("month,orders,returned_orders,sale_paise,refund_paise,fees_paise,net_settlement_paise,cogs_paise,packing_paise,order_profit_paise,ads_paise,expenses_paise,net_profit_paise").eq("workspace_id", workspaceId).order("month", { ascending: false }).limit(12),
      supabase.from("v_profit_daily").select("day,marketplace,orders,returned_orders,pending_orders,sale_paise,refund_paise,fees_paise,net_settlement_paise,cogs_paise,packing_paise,profit_paise,cost_missing").eq("workspace_id", workspaceId).order("day", { ascending: false }).limit(270),
      supabase.from("v_sku_profit").select("sku,title,units,orders,settled_orders,returned_orders,return_rate_pct,sale_paise,net_settlement_paise,cogs_paise,packing_paise,profit_paise,margin_pct,cost_missing").eq("workspace_id", workspaceId).order("profit_paise", { ascending: false }).limit(100),
      supabase.from("v_payouts").select("due_date,marketplace,orders,payout_paise,status").eq("workspace_id", workspaceId).order("due_date", { ascending: false }).limit(100),
      supabase.from("v_payments_daily").select("day,marketplace,orders,return_lines,sale_paise,refund_paise,commission_paise,fixed_fee_paise,shipping_fee_paise,other_fees_paise,tax_on_fees_paise,tcs_paise,tds_paise,net_settlement_paise").eq("workspace_id", workspaceId).order("day", { ascending: false }).limit(90),
      supabase.from("v_ads_daily").select("day,marketplace,ads_spend_paise").eq("workspace_id", workspaceId).order("day", { ascending: false }).limit(90),
      supabase.from("flipkart_pnl_reports").select("period_start,period_end,summary,sku_rows,order_rows,created_at,import_jobs(file_name)").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    for (const result of [monthly,daily,sku,payouts,payments,ads,flipkartPnl]) if (result.error) return NextResponse.json({ error: result.error.message }, { status: 500 });
    return NextResponse.json({ monthly: monthly.data || [], daily: daily.data || [], sku: sku.data || [], payouts: payouts.data || [], payments: payments.data || [], ads: ads.data || [], flipkartPnl: flipkartPnl.data || null });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load finance data." }, { status: 500 });
  }
}

