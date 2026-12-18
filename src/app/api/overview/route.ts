import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

function indiaDate(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
function monthStart(date: string) { return `${date.slice(0, 7)}-01`; }
function daysAgo(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() - days);
  return value.toISOString().slice(0, 10);
}

export async function GET() {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: authError?.message || "Unauthorized" }, { status: 401 });

    const { data: membership, error: membershipError } = await supabase
      .from("workspace_members")
      .select("workspace_id")
      .eq("user_id", user.id)
      .limit(1)
      .maybeSingle();
    if (membershipError) return NextResponse.json({ error: membershipError.message }, { status: 500 });
    if (!membership?.workspace_id) return NextResponse.json({ error: "No workspace is linked to this account." }, { status: 404 });

    const today = indiaDate();
    const reportStartDate = "2026-12-01";
    const workspaceId = membership.workspace_id;

    const [pnl, daily, inventory, alerts, payouts, imports] = await Promise.all([
      supabase.from("v_pnl_monthly").select("month,orders,returned_orders,sale_paise,refund_paise,fees_paise,net_settlement_paise,cogs_paise,packing_paise,order_profit_paise,ads_paise,expenses_paise,net_profit_paise").eq("workspace_id", workspaceId).gte("month", reportStartDate).lte("month", monthStart(today)).order("month", { ascending: true }),
      supabase.from("v_profit_daily").select("day,marketplace,orders,returned_orders,pending_orders,sale_paise,profit_paise,cost_missing").eq("workspace_id", workspaceId).gte("day", reportStartDate).lte("day", today).order("day", { ascending: true }),
      supabase.from("v_inventory").select("sku,title,on_hand,reorder_level,tracked,status").eq("workspace_id", workspaceId).eq("tracked", true).order("on_hand", { ascending: true }).limit(100),
      supabase.from("v_alerts").select("severity,title,detail,sort_order").eq("workspace_id", workspaceId).order("sort_order", { ascending: true }).limit(6),
      supabase.from("v_payouts").select("due_date,marketplace,orders,payout_paise,status").eq("workspace_id", workspaceId).eq("status", "upcoming").gte("due_date", today).order("due_date", { ascending: true }).limit(5),
      supabase.from("import_jobs").select("file_name,report_type,status,created_at,imported_count,error_count").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(4),
    ]);

    for (const result of [pnl, daily, inventory, alerts, payouts, imports]) {
      if (result.error) return NextResponse.json({ error: result.error.message }, { status: 500 });
    }

    const monthlyRows = pnl.data || [];
    const pnlFields = ["orders","returned_orders","sale_paise","refund_paise","fees_paise","net_settlement_paise","cogs_paise","packing_paise","order_profit_paise","ads_paise","expenses_paise","net_profit_paise"] as const;
    const periodPnl = monthlyRows.length ? {
      month: reportStartDate,
      ...Object.fromEntries(pnlFields.map((field) => [field, monthlyRows.reduce((sum, row) => sum + Number(row[field] || 0), 0)])),
    } : null;

    const rows = daily.data || [];
    const byMarketplace = new Map<string, { marketplace: string; orders: number; sales: number; profit: number }>();
    for (const row of rows) {
      const key = row.marketplace || "Other";
      const item = byMarketplace.get(key) || { marketplace: key, orders: 0, sales: 0, profit: 0 };
      item.orders += Number(row.orders || 0);
      item.sales += Number(row.sale_paise || 0);
      item.profit += Number(row.profit_paise || 0);
      byMarketplace.set(key, item);
    }

    return NextResponse.json({
      today,
      month: reportStartDate,
      reportStartDate,
      pnl: periodPnl,
      daily: rows,
      marketplaces: Array.from(byMarketplace.values()).sort((a, b) => b.sales - a.sales),
      inventory: (inventory.data || []).filter((item) => item.status !== "ok").slice(0, 5),
      alerts: alerts.data || [],
      payouts: payouts.data || [],
      imports: imports.data || [],
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load dashboard data." }, { status: 500 });
  }
}
