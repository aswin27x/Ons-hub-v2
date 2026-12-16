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
  const message = error instanceof Error ? error.message : "Could not process expenses.";
  return NextResponse.json({ error: message }, { status: /unauthorized/i.test(message) ? 401 : 500 });
}
function isValidDate(value: unknown) {
  const match = String(value || "").match(/^(\\d{4})-(\\d{2})-(\\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
export async function GET() {
  try {
    const { supabase, workspaceId } = await context();
    const { data, error } = await supabase.from("expenses").select("id,category,description,amount_paise,expense_date,gst_amount_paise,notes,created_at").eq("workspace_id", workspaceId).order("expense_date", { ascending: false }).limit(500);
    if (error) throw error;
    return NextResponse.json({ expenses: data || [] });
  } catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  try {
    const { supabase, workspaceId } = await context();
    const body = await request.json();
    const amount = Number(body.amount_paise), gst = Number(body.gst_amount_paise || 0);
    if (!String(body.category || "").trim() || !String(body.description || "").trim()) return NextResponse.json({ error: "Category and description are required." }, { status: 400 });
    if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(gst) || gst < 0) return NextResponse.json({ error: "Enter a valid expense amount and GST amount." }, { status: 400 });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.expense_date || ""))) return NextResponse.json({ error: "Choose a valid expense date." }, { status: 400 });
    const { data, error } = await supabase.from("expenses").insert({ workspace_id: workspaceId, category: String(body.category).trim(), description: String(body.description).trim(), amount_paise: amount, expense_date: body.expense_date, gst_amount_paise: gst, notes: String(body.notes || "").trim() || null }).select("id,category,description,amount_paise,expense_date,gst_amount_paise,notes,created_at").single();
    if (error) throw error;
    return NextResponse.json({ expense: data }, { status: 201 });
  } catch (error) { return failure(error); }
}
export async function PATCH(request: Request) {
  try {
    const { supabase, workspaceId } = await context();
    const body = await request.json(), id = String(body.id || "");
    const amount = Number(body.amount_paise), gst = Number(body.gst_amount_paise || 0);
    if (!id || !String(body.category || "").trim() || !String(body.description || "").trim() || !Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(gst) || gst < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(String(body.expense_date || ""))) return NextResponse.json({ error: "Check the expense details and try again." }, { status: 400 });
    const { data, error } = await supabase.from("expenses").update({ category: String(body.category).trim(), description: String(body.description).trim(), amount_paise: amount, expense_date: body.expense_date, gst_amount_paise: gst, notes: String(body.notes || "").trim() || null }).eq("id", id).eq("workspace_id", workspaceId).select("id,category,description,amount_paise,expense_date,gst_amount_paise,notes,created_at").single();
    if (error) throw error;
    return NextResponse.json({ expense: data });
  } catch (error) { return failure(error); }
}
export async function DELETE(request: Request) {
  try {
    const { supabase, workspaceId } = await context();
    const id = new URL(request.url).searchParams.get("id");
    if (!id) return NextResponse.json({ error: "Expense ID is required." }, { status: 400 });
    const { error } = await supabase.from("expenses").delete().eq("id", id).eq("workspace_id", workspaceId);
    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (error) { return failure(error); }
}
