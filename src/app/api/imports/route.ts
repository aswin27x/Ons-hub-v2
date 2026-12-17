import { NextResponse } from "next/server";
import { errorMessage, getImportContext } from "@/lib/imports/server";

export async function GET() {
  try {
    const { supabase, workspaceId } = await getImportContext();
    const { data, error } = await supabase
      .from("import_jobs")
      .select("id,file_name,report_type,status,row_count,imported_count,error_count,error_summary,created_at,marketplaces(display_name,code)")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) throw new Error(error.message);
    return NextResponse.json({ imports: data || [] });
  } catch (error) {
    const message = errorMessage(error);
    return NextResponse.json({ error: message }, { status: /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : 500 });
  }
}
