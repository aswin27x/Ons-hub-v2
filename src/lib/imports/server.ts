import { createClient } from "@/lib/supabase/server";

export async function getImportContext() {
  const supabase = await createClient();
  // Verify the access token locally using Supabase's JWT claims helper.
  // Unlike getUser(), this avoids a separate Auth HTTP request on every API call.
  const { data: jwt, error: authError } = await supabase.auth.getClaims();
  const userId = typeof jwt?.claims?.sub === "string" ? jwt.claims.sub : null;
  if (authError || !userId) throw new Error(authError?.message || "You must be signed in to import reports.");
  const { data: membership, error: membershipError } = await supabase
    .from("workspace_members").select("workspace_id").eq("user_id", userId).limit(1).maybeSingle();
  if (membershipError) throw new Error(membershipError.message);
  if (!membership?.workspace_id) throw new Error("No workspace is linked to this account.");
  return { supabase, user: jwt?.claims, workspaceId: membership.workspace_id as string };
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unexpected import error.";
}
