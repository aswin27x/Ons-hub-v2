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
    const [inventory, returns, marketplaces] = await Promise.all([
      supabase.from("v_inventory").select("sku_id,sku,title,opening_stock,stock_as_of,reorder_level,unit_cost_paise,sold_units,returned_units,restocked_units,manual_moves,on_hand,tracked,units_per_day_30d,days_of_cover,suggested_order_units_30d,status").eq("workspace_id", workspaceId).order("status").order("title"),
      supabase.from("returns").select("id,marketplace_id,order_id,external_return_id,reason,status,refund_amount_paise,return_date,created_at").eq("workspace_id", workspaceId).order("return_date",{ascending:false}).limit(300),
      supabase.from("marketplaces").select("id,display_name").eq("workspace_id", workspaceId),
    ]);
    for (const result of [inventory,returns,marketplaces]) if (result.error) return NextResponse.json({ error: result.error.message }, { status: 500 });
    const names = new Map((marketplaces.data||[]).map(m=>[m.id,m.display_name]));
    return NextResponse.json({ inventory: inventory.data||[], returns: (returns.data||[]).map(r=>({...r,marketplace: names.get(r.marketplace_id)||"Marketplace"})) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load operations data." }, { status: 500 });
  }
}
