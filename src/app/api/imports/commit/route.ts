import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { parseMarketplaceFile, type ParsedImport, type ParsedOrderItem } from "@/lib/imports/parser";
import { errorMessage, getImportContext } from "@/lib/imports/server";

export const runtime = "nodejs";

const chunks = <T,>(items: T[], size = 100) => {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
};
const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
const orderItemPayload = (item: ParsedOrderItem, orderId: string, workspaceId: string, skuMap: Map<string, string>, existing?: { id: string; sku_id: string | null; external_sku: string | null }) => {
  const skuId = skuMap.get(normalize(item.sku)) || existing?.sku_id || null;
  return {
    ...(existing?.id ? { id: existing.id } : {}),
    workspace_id: workspaceId,
    order_id: orderId,
    sku_id: skuId,
    external_sku: item.sku || existing?.external_sku || null,
    quantity: item.quantity,
    unit_price_paise: item.unitPricePaise,
    total_price_paise: item.grossAmountPaise,
  };
};

export async function POST(request: Request) {
  let supabase: Awaited<ReturnType<typeof getImportContext>>["supabase"] | null = null;
  let workspaceId = "";
  let jobId = "";
  let parsedImport: ParsedImport | null = null;
  const partialProgress = { ordersUpserted: 0, orderItemsUpserted: 0, paymentRowsUpserted: 0, settlementsUpserted: 0 };
  try {
    const context = await getImportContext();
    supabase = context.supabase;
    workspaceId = context.workspaceId;
    const form = await request.formData();
    const file = form.get("file");
    const expectedHash = String(form.get("fileSha256") || "");
    if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
      return NextResponse.json({ error: "Choose the report file again before importing." }, { status: 400 });
    }
    if (file.size > 12 * 1024 * 1024) return NextResponse.json({ error: "File is larger than 12 MB." }, { status: 413 });
    const buffer = Buffer.from(await file.arrayBuffer());
    const fileSha256 = createHash("sha256").update(buffer).digest("hex");
    if (expectedHash && expectedHash !== fileSha256) return NextResponse.json({ error: "The selected file changed after preview. Preview it again before importing." }, { status: 409 });

    const parsed = await parseMarketplaceFile(file.name, buffer);
    parsedImport = parsed;
    const { data: marketplace, error: marketplaceError } = await supabase
      .from("marketplaces").select("id").eq("workspace_id", workspaceId).eq("code", parsed.marketplace).maybeSingle();
    if (marketplaceError) throw new Error(marketplaceError.message);
    if (!marketplace?.id) throw new Error(`The ${parsed.marketplace} marketplace is not configured in this workspace.`);

    const { data: previous, error: previousError } = await supabase
      .from("import_jobs").select("id,status")
      .eq("workspace_id", workspaceId).eq("file_sha256", fileSha256).eq("report_type", parsed.reportType).maybeSingle();
    if (previousError) throw new Error(previousError.message);
    if (previous?.status === "completed") {
      return NextResponse.json({ alreadyImported: true, jobId: previous.id, message: "This exact file has already been imported. No rows were changed." });
    }
    if (previous?.status === "validating" || previous?.status === "importing") {
      return NextResponse.json({ error: "This file already has an import in progress. Refresh import history before retrying." }, { status: 409 });
    }

    const paymentKeys = new Set<string>();
    const duplicatePaymentRows = parsed.payments.reduce((count, row) => {
      const key = [row.externalOrderId, row.externalItemId || "", row.lineType].join("::");
      if (paymentKeys.has(key)) return count + 1;
      paymentKeys.add(key);
      return count;
    }, 0);
    const orderKeys = new Set<string>();
    const duplicateOrderRows = parsed.orders.reduce((count, row) => {
      if (orderKeys.has(row.externalOrderId)) return count + 1;
      orderKeys.add(row.externalOrderId);
      return count;
    }, 0) + parsed.errors.filter((message) => /duplicate order_id/i.test(message)).length;
    const duplicateRows = duplicatePaymentRows + duplicateOrderRows;
    if (duplicateRows > 0) {
      return NextResponse.json({
        error: `Import stopped: ${duplicateRows} duplicate order/payment keys were found inside this file. Correct the source report and preview it again; no records were written.`,
        duplicateRows,
      }, { status: 422 });
    }

    const validRows = Math.max(0, parsed.rowCount - parsed.errors.length);
    if (!validRows) throw new Error("There are no valid data rows to import.");
    const settlementNetPaise = parsed.settlements.reduce((sum, row) => sum + row.netAmountPaise, 0);
    const controlNetPaise = parsed.controlTotals?.netPaise ?? settlementNetPaise;
    const hasControlTotal = parsed.controlTotals?.netPaise !== undefined || parsed.settlements.length > 0;
    const controlDifferencePaise = parsed.reportType === "payments" && hasControlTotal ? Math.abs(parsed.totals.netPaise - controlNetPaise) : 0;
    if (controlDifferencePaise > 100) throw new Error("The payment rows do not reconcile to the settlement total within ₹1.00. Import was stopped.");

    const jobValues = {
      workspace_id: workspaceId,
      marketplace_id: marketplace.id,
      file_name: file.name,
      file_sha256: fileSha256,
      report_type: parsed.reportType,
      status: "validating",
      row_count: parsed.rowCount,
      imported_count: 0,
      error_count: parsed.errors.length,
      error_summary: parsed.errors.slice(0, 100),
    };
    if (previous?.id) {
      const { error } = await supabase.from("import_jobs").update(jobValues).eq("id", previous.id);
      if (error) throw new Error(error.message);
      jobId = previous.id;
    } else {
      const { data, error } = await supabase.from("import_jobs").insert(jobValues).select("id").single();
      if (error) throw new Error(error.message);
      jobId = data.id;
    }

    const { error: statusError } = await supabase.from("import_jobs").update({ status: "importing" }).eq("id", jobId);
    if (statusError) throw new Error(statusError.message);

    if (parsed.flipkartPnl) {
      const { error: reportError } = await supabase.from("flipkart_pnl_reports").insert({
        workspace_id: workspaceId,
        import_job_id: jobId,
        file_sha256: fileSha256,
        period_start: parsed.flipkartPnl.periodStart,
        period_end: parsed.flipkartPnl.periodEnd,
        summary: parsed.flipkartPnl.summary,
        sku_rows: parsed.flipkartPnl.skuRows,
        order_rows: parsed.flipkartPnl.orderRows,
      });
      if (reportError) throw new Error(reportError.message);
      const { error: finishError } = await supabase.from("import_jobs").update({
        status: "completed", imported_count: validRows, error_count: 0, error_summary: [],
      }).eq("id", jobId);
      if (finishError) throw new Error(finishError.message);
      return NextResponse.json({
        success: true, jobId, fileName: file.name, importedRows: validRows,
        paymentRows: 0, settlements: 0, reportType: "flipkart_pnl",
        skuRows: parsed.flipkartPnl.skuRows.length, orderRows: parsed.flipkartPnl.orderRows.length,
      });
    }

    const rows = parsed.orders;
    let createdOrders = 0;
    const orderIds = new Map<string, string>();
    const orderPayloads = rows.map((row) => ({
      workspace_id: workspaceId,
      marketplace_id: marketplace.id,
      import_job_id: jobId,
      external_order_id: row.externalOrderId,
      order_date: row.orderDate,
      status: row.status,
      currency: "INR",
      gross_amount_paise: row.grossAmountPaise,
      fees_amount_paise: 0,
      tax_amount_paise: 0,
      net_amount_paise: 0,
      raw_data: row.rawData,
    }));

    if (parsed.reportType === "orders") {
      for (const batch of chunks(orderPayloads)) {
        const { data, error } = await supabase.from("orders")
          .upsert(batch, { onConflict: "workspace_id,marketplace_id,external_order_id" })
          .select("id,external_order_id");
        if (error) throw new Error(error.message);
        for (const row of data || []) orderIds.set(row.external_order_id, row.id);
        createdOrders += batch.length;
        partialProgress.ordersUpserted += batch.length;
      }
    } else {
      const externalIds = [...new Set(rows.map((row) => row.externalOrderId))];
      const existingOrders = new Map<string, string>();
      for (const batch of chunks(externalIds)) {
        const { data, error } = await supabase.from("orders").select("id,external_order_id")
          .eq("workspace_id", workspaceId).eq("marketplace_id", marketplace.id).in("external_order_id", batch);
        if (error) throw new Error(error.message);
        for (const row of data || []) existingOrders.set(row.external_order_id, row.id);
      }
      const missing = orderPayloads.filter((row) => !existingOrders.has(row.external_order_id));
      for (const batch of chunks(missing)) {
        const { data, error } = await supabase.from("orders").upsert(batch, { onConflict: "workspace_id,marketplace_id,external_order_id" }).select("id,external_order_id");
        if (error) throw new Error(error.message);
        for (const row of data || []) existingOrders.set(row.external_order_id, row.id);
        createdOrders += batch.length;
        partialProgress.ordersUpserted += batch.length;
      }
      for (const [id, orderId] of existingOrders) orderIds.set(id, orderId);
    }

    const skuResult = await supabase.from("skus").select("id,sku_code").eq("workspace_id", workspaceId);
    if (skuResult.error) throw new Error(skuResult.error.message);
    const skuMap = new Map<string, string>((skuResult.data || []).map((sku) => [normalize(sku.sku_code), sku.id] as [string, string]));
    const externalIds = [...new Set(rows.map((row) => row.externalOrderId))];
    const dbOrderIds = externalIds.map((id) => orderIds.get(id)).filter((id): id is string => Boolean(id));
    const existingItems = new Map<string, Array<{ id: string; sku_id: string | null; external_sku: string | null }>>();
    for (const batch of chunks(dbOrderIds)) {
      const { data, error } = await supabase.from("order_items").select("id,order_id,sku_id,external_sku")
        .eq("workspace_id", workspaceId).in("order_id", batch);
      if (error) throw new Error(error.message);
      for (const item of data || []) existingItems.set(item.order_id, [...(existingItems.get(item.order_id) || []), item]);
    }
    const usedItemIds = new Set<string>();
    const itemPayloads = rows.flatMap((row) => {
      const orderId = orderIds.get(row.externalOrderId);
      if (!orderId) return [];
      const items: ParsedOrderItem[] = row.items?.length ? row.items : [{
        productTitle: row.productTitle,
        sku: row.sku,
        quantity: row.quantity,
        unitPricePaise: row.unitPricePaise,
        grossAmountPaise: row.grossAmountPaise,
        rawData: row.rawData,
      }];
      return items.map((item) => {
        const existing = (existingItems.get(orderId) || []).find((candidate) =>
          !usedItemIds.has(candidate.id) && normalize(candidate.external_sku || "") === normalize(item.sku || ""));
        if (existing) usedItemIds.add(existing.id);
        return orderItemPayload(item, orderId, workspaceId, skuMap, existing);
      });
    });
    for (const batch of chunks(itemPayloads)) {
      const { error } = await supabase.from("order_items").upsert(batch, { onConflict: "id" });
      if (error) throw new Error(error.message);
      partialProgress.orderItemsUpserted += batch.length;
    }

    let paymentCount = 0;
    const paymentPayloads = parsed.payments.map((row) => ({
      workspace_id: workspaceId,
      marketplace_id: marketplace.id,
      import_job_id: jobId,
      external_order_id: row.externalOrderId,
      external_item_id: row.externalItemId,
      line_type: row.lineType,
      order_date: row.orderDate,
      due_date: row.dueDate,
      sale_amount_paise: row.saleAmountPaise,
      refund_amount_paise: row.refundAmountPaise,
      commission_paise: row.commissionPaise,
      fixed_fee_paise: row.fixedFeePaise,
      shipping_fee_paise: row.shippingFeePaise,
      other_fees_paise: row.otherFeesPaise,
      tax_on_fees_paise: row.taxOnFeesPaise,
      tcs_paise: row.tcsPaise,
      tds_paise: row.tdsPaise,
      net_settlement_paise: row.netSettlementPaise,
      raw_data: row.rawData,
    }));
    for (const batch of chunks(paymentPayloads)) {
      const { error } = await supabase.from("order_payments").upsert(batch, {
        onConflict: "workspace_id,marketplace_id,external_order_id,external_item_id,line_type",
      });
      if (error) throw new Error(error.message);
      paymentCount += batch.length;
      partialProgress.paymentRowsUpserted += batch.length;
    }

    let settlementCount = 0;
    for (const settlement of parsed.settlements) {
      const { data: existingSettlement, error: lookupError } = await supabase.from("settlements")
        .select("id").eq("workspace_id", workspaceId).eq("marketplace_id", marketplace.id)
        .eq("external_settlement_id", settlement.externalSettlementId).maybeSingle();
      if (lookupError) throw new Error(lookupError.message);
      const settlementPayload = {
        workspace_id: workspaceId,
        marketplace_id: marketplace.id,
        import_job_id: jobId,
        external_settlement_id: settlement.externalSettlementId,
        period_start: settlement.periodStart,
        period_end: settlement.periodEnd,
        gross_amount_paise: settlement.grossAmountPaise,
        deductions_paise: settlement.deductionsPaise,
        net_amount_paise: settlement.netAmountPaise,
        payout_date: settlement.payoutDate,
        raw_data: settlement.rawData,
      };
      const result = existingSettlement?.id
        ? await supabase.from("settlements").update(settlementPayload).eq("id", existingSettlement.id)
        : await supabase.from("settlements").insert(settlementPayload);
      if (result.error) throw new Error(result.error.message);
      settlementCount++;
      partialProgress.settlementsUpserted++;
    }

    const { error: finishError } = await supabase.from("import_jobs").update({
      status: "completed",
      imported_count: validRows,
      error_count: parsed.errors.length,
      error_summary: parsed.errors.slice(0, 100),
    }).eq("id", jobId);
    if (finishError) throw new Error(finishError.message);

    return NextResponse.json({
      success: true,
      jobId,
      fileName: file.name,
      importedRows: validRows,
      createdOrders,
      paymentRows: paymentCount,
      settlements: settlementCount,
      errorCount: parsed.errors.length,
      errors: parsed.errors.slice(0, 20),
    });
  } catch (error) {
    const message = errorMessage(error);
    if (supabase && jobId) {
      await supabase.from("import_jobs").update({
        status: "failed",
        error_count: (parsedImport?.errors.length || 0) + 1,
        error_summary: [
          ...(parsedImport?.errors || []).slice(0, 99).map((detail) => ({ message: detail })),
          { message, partial: partialProgress },
        ],
      }).eq("id", jobId);
    }
    const status = /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : /larger than/i.test(message) ? 413 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

