import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const preferredRegion = "bom1";

export async function GET() {
  try {
    const supabase = await createClient();
    // Verify the JWT locally; the workspace membership query remains protected by RLS.
    const { data: jwt, error: authError } = await supabase.auth.getClaims();
    const userId = typeof jwt?.claims?.sub === "string" ? jwt.claims.sub : null;
    if (authError) return NextResponse.json({error:authError.message},{status:401});
    if (!userId) return NextResponse.json({error:"Unauthorized"},{status:401});

    const { data:membership, error:memberError } = await supabase
      .from("workspace_members")
      .select("workspace_id,role,workspaces(id,name)")
      .eq("user_id",userId)
      .limit(1)
      .maybeSingle();
    if (memberError) return NextResponse.json({error:memberError.message},{status:500});
    if (membership) {
      const workspace = Array.isArray(membership.workspaces) ? membership.workspaces[0] : membership.workspaces;
      return NextResponse.json({workspace:{id:membership.workspace_id,name:workspace?.name},role:membership.role});
    }

    // A single RPC attempt is made for this authenticated workspace bootstrap request.
    const { data,error } = await supabase.rpc("create_my_workspace",{workspace_name:"ONS FAST FREIGHT"});
    if (error) return NextResponse.json({error:error.message},{status:500});
    const created = Array.isArray(data) ? data[0] : data;
    if (!created?.id) return NextResponse.json({error:"Workspace creation returned no workspace."},{status:500});
    return NextResponse.json({workspace:{id:created.id,name:created.name||"ONS FAST FREIGHT"},role:"owner"});
  } catch(e) {
    return NextResponse.json({error:e instanceof Error?e.message:"Workspace initialization failed."},{status:500});
  }
}
