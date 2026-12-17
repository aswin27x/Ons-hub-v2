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

    const duplicatePaymentKeys = new Set<string>();
    const duplicatePaymentRows = parsed.payments.reduce((count, row) => {
      const key = [row.externalOrderId, row.externalItemId, row.lineType].join("::");
      if (duplicatePaymentKeys.has(key)) return count + 1;
      duplicatePaymentKeys.add(key);
      return count;
    }, 0);
    const duplicateOrderKeys = new Set<string>();
    const duplicateOrderRows = parsed.orders.reduce((count, row) => {
      if (duplicateOrderKeys.has(row.externalOrderId)) return count + 1;
      duplicateOrderKeys.add(row.externalOrderId);
      return count;
    }, 0) + parsed.errors.filter((message) => /duplicate order_id/i.test(message)).length;
    const existingOrderIds = new Set<string>();
    const existingPaymentKeys = new Set<string>();
    const marketplaceResult = await supabase.from("marketplaces").select("id")
      .eq("workspace_id", workspaceId).eq("code", parsed.marketplace).maybeSingle();
    if (marketplaceResult.error) throw new Error(marketplaceResult.error.message);
    const orderIds = [...new Set(parsed.orders.map((row) => row.externalOrderId))];
    if (marketplaceResult.data?.id) {
      for (let index = 0; index < orderIds.length; index += 200) {
        const { data, error } = await supabase.from("orders").select("external_order_id")
          .eq("workspace_id", workspaceId).eq("marketplace_id", marketplaceResult.data.id)
          .in("external_order_id", orderIds.slice(index, index + 200));
        if (error) throw new Error(error.message);
        for (const row of data || []) existingOrderIds.add(row.external_order_id);
      }
    }
    if (parsed.payments.length && marketplaceResult.data?.id) {
      const paymentOrderIds = [...new Set(parsed.payments.map((row) => row.externalOrderId))];
      for (let index = 0; index < paymentOrderIds.length; index += 200) {
        const { data, error } = await supabase.from("order_payments")
          .select("external_order_id,external_item_id,line_type")
          .eq("workspace_id", workspaceId).eq("marketplace_id", marketplaceResult.data.id)
          .in("external_order_id", paymentOrderIds.slice(index, index + 200));
        if (error) throw new Error(error.message);
        for (const row of data || []) existingPaymentKeys.add([row.external_order_id, row.external_item_id || "", row.line_type].join("::"));
      }
    }
    const existingOrderRows = parsed.orders.filter((row) => existingOrderIds.has(row.externalOrderId)).length;
    const existingPaymentRows = parsed.payments.filter((row) => existingPaymentKeys.has([row.externalOrderId, row.externalItemId || "", row.lineType].join("::"))).length;
    const duplicateTransactions = duplicatePaymentRows + duplicateOrderRows;
    const existingTransactions = existingOrderRows + existingPaymentRows;

    const validRows = Math.max(0, parsed.rowCount - parsed.errors.length);
    const settlementNetPaise = parsed.settlements.reduce((sum, row) => sum + row.netAmountPaise, 0);
    const controlNetPaise = parsed.controlTotals?.netPaise ?? settlementNetPaise;
    const hasControlTotal = parsed.controlTotals?.netPaise !== undefined || parsed.settlements.length > 0;
    const controlDifferencePaise = parsed.reportType === "payments" && hasControlTotal ? Math.abs(parsed.totals.netPaise - controlNetPaise) : 0;
    const warnings = [...parsed.warnings];
    if (duplicateTransactions > 0) warnings.push(`${duplicateTransactions} duplicate order/payment keys appear inside this file. Import is blocked until the source report is corrected.`);
    if (existingTransactions > 0) warnings.push(`${existingTransactions} order/payment records already exist in this workspace. Matching records will be updated rather than inserted as new copies.`);
    const importInProgress = existing?.status === "validating" || existing?.status === "importing";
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
      duplicateTransactions,
      existingTransactions,
      importInProgress,
      totals: parsed.totals,
      settlementNetPaise,
      controlDifferencePaise,
      errors: parsed.errors.slice(0, 20),
      warnings,
      sample: parsed.sample,
      flipkartPnl: parsed.flipkartPnl ? {
        periodStart: parsed.flipkartPnl.periodStart,
        periodEnd: parsed.flipkartPnl.periodEnd,
        skuRows: parsed.flipkartPnl.skuRows.length,
        orderRows: parsed.flipkartPnl.orderRows.length,
      } : null,
      alreadyImported: existing?.status === "completed",
      existingJob: existing || null,
      canImport: validRows > 0 && duplicateTransactions === 0 && controlDifferencePaise <= 100 && existing?.status !== "completed" && !importInProgress,
    });
  } catch (error) {
    const message = errorMessage(error);
    const status = /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

