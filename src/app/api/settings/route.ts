import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

async function context() {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) throw new Error("Unauthorized");
  const { data: member, error } = await supabase.from("workspace_members").select("workspace_id").eq("user_id", user.id).limit(1).maybeSingle();
  if (error) throw error;
  if (!member?.workspace_id) throw new Error("No workspace is linked to this account.");
  return { supabase, workspaceId: member.workspace_id as string };
}
function failure(error: unknown) {
  const message = error instanceof Error ? error.message : "Could not load workspace settings.";
  return NextResponse.json({ error: message }, { status: /unauthorized/i.test(message) ? 401 : 400 });
}
export async function GET() {
  try {
    const { supabase, workspaceId } = await context();
    const [settings, workspace] = await Promise.all([
      supabase.from("workspace_settings").select("default_packing_cost_paise,returned_goods_loss_percent,low_stock_cover_days,updated_at").eq("workspace_id", workspaceId).maybeSingle(),
      supabase.from("workspaces").select("name").eq("id", workspaceId).maybeSingle()
    ]);
    if (settings.error) throw settings.error;
    if (workspace.error) throw workspace.error;
    return NextResponse.json({ settings: settings.data || { default_packing_cost_paise: 0, returned_goods_loss_percent: 0, low_stock_cover_days: 14 }, workspace: workspace.data });
  } catch (error) { return failure(error); }
}
export async function PUT(request: Request) {
  try {
    const { supabase, workspaceId } = await context();
    const body = await request.json();
    const packing = Number(body.default_packing_cost_paise), loss = Number(body.returned_goods_loss_percent), cover = Number(body.low_stock_cover_days);
    if (!Number.isSafeInteger(packing) || packing < 0 || !Number.isFinite(loss) || loss < 0 || loss > 100 || !Number.isInteger(cover) || cover < 1 || cover > 365) return NextResponse.json({ error: "Enter valid packing cost, return loss percentage and stock cover days." }, { status: 400 });
    const { data, error } = await supabase.from("workspace_settings").upsert({ workspace_id: workspaceId, default_packing_cost_paise: packing, returned_goods_loss_percent: loss, low_stock_cover_days: cover, updated_at: new Date().toISOString() }, { onConflict: "workspace_id" }).select("default_packing_cost_paise,returned_goods_loss_percent,low_stock_cover_days,updated_at").single();
    if (error) throw error;
    return NextResponse.json({ settings: data });
  } catch (error) { return failure(error); }
}
