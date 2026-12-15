import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { parseMarketplaceFile } from "@/lib/imports/parser";
import { errorMessage, getImportContext } from "@/lib/imports/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const { supabase, workspaceId } = await getImportContext();
    const form = await request.formData();
    const file = form.get("file");
    if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
      return NextResponse.json({ error: "Choose a marketplace report file first." }, { status: 400 });
    }
    if (file.size > 12 * 1024 * 1024) {
      return NextResponse.json({ error: "File is larger than 12 MB. Split the report and upload smaller parts." }, { status: 413 });
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const fileSha256 = createHash("sha256").update(buffer).digest("hex");
    const parsed = await parseMarketplaceFile(file.name, buffer);
    const { data: existing, error: existingError } = await supabase
      .from("import_jobs")
      .select("id,file_name,status,row_count,imported_count,error_count,created_at")
      .eq("workspace_id", workspaceId)
      .eq("file_sha256", fileSha256)
      .eq("report_type", parsed.reportType)
      .maybeSingle();
    if (existingError) throw new Error(existingError.message);

    const validRows = Math.max(0, parsed.rowCount - parsed.errors.length);
    const settlementNetPaise = parsed.settlements.reduce((sum, row) => sum + row.netAmountPaise, 0);
    const controlNetPaise = parsed.controlTotals?.netPaise ?? settlementNetPaise;
    const hasControlTotal = parsed.controlTotals?.netPaise !== undefined || parsed.settlements.length > 0;
    const controlDifferencePaise = parsed.reportType === "payments" && hasControlTotal ? Math.abs(parsed.totals.netPaise - controlNetPaise) : 0;
    const warnings = [...parsed.warnings];
    if (controlDifferencePaise > 100) warnings.push("Payment rows differ from the settlement control total by more than ₹1.00. Review the report before importing.");
    else if (controlDifferencePaise > 0) warnings.push("Payment rows differ from the settlement control total by less than ₹1.00, within the allowed tolerance.");
    return NextResponse.json({
      fileName: file.name,
      fileSha256,
      marketplace: parsed.marketplace,
      reportType: parsed.reportType,
      rowCount: parsed.rowCount,
      validRows,
      errorCount: parsed.errors.length,
      uniqueOrders: parsed.orders.length,
      paymentRows: parsed.payments.length,
      settlementCount: parsed.settlements.length,
      totals: parsed.totals,
      settlementNetPaise,
      controlDifferencePaise,
      errors: parsed.errors.slice(0, 20),
      warnings,
      sample: parsed.sample,
      alreadyImported: existing?.status === "completed",
      existingJob: existing || null,
      canImport: validRows > 0 && controlDifferencePaise <= 100 && existing?.status !== "completed",
    });
  } catch (error) {
    const message = errorMessage(error);
    const status = /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
