import { NextResponse } from "next/server";
import { errorMessage, getImportContext } from "@/lib/imports/server";

type ReconciliationRow = {
  key: string;
  marketplaceId: string;
  marketplace: string;
  marketplaceName: string;
  payoutDate: string | null;
  paymentRows: number;
  paymentNetPaise: number;
  settlementRows: number;
  settlementNetPaise: number;
  grossPaise: number;
  deductionsPaise: number;
  differencePaise: number;
  settlementIds: string[];
  status: "matched" | "difference" | "missing_payout" | "missing_payments" | "missing_date";
};

export async function GET() {
  try {
    const { supabase, workspaceId } = await getImportContext();
    const pageSize = 1000;
    const fetchAllPayments = async () => {
      const rows: Array<{ marketplace_id: string | null; due_date: string | null; net_settlement_paise: number | null }> = [];
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await supabase.from("order_payments")
          .select("marketplace_id,due_date,net_settlement_paise")
          .eq("workspace_id", workspaceId)
          .order("due_date", { ascending: false })
          .range(offset, offset + pageSize - 1);
        if (error) throw new Error(error.message);
        rows.push(...(data || []));
        if (!data || data.length < pageSize) return rows;
      }
    };
    const fetchAllSettlements = async () => {
      const rows: Array<{ id: string; marketplace_id: string | null; payout_date: string | null; net_amount_paise: number | null; gross_amount_paise: number | null; deductions_paise: number | null; external_settlement_id: string | null }> = [];
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await supabase.from("settlements")
          .select("id,marketplace_id,payout_date,net_amount_paise,gross_amount_paise,deductions_paise,external_settlement_id")
          .eq("workspace_id", workspaceId)
          .order("payout_date", { ascending: false })
          .range(offset, offset + pageSize - 1);
        if (error) throw new Error(error.message);
        rows.push(...(data || []));
        if (!data || data.length < pageSize) return rows;
      }
    };
    const [marketplacesResult, payments, settlements] = await Promise.all([
      supabase.from("marketplaces").select("id,code,display_name").eq("workspace_id", workspaceId),
      fetchAllPayments(),
      fetchAllSettlements(),
    ]);
    if (marketplacesResult.error) throw new Error(marketplacesResult.error.message);

    const marketplaceMap = new Map((marketplacesResult.data || []).map((item) => [
      item.id,
      { code: item.code, name: item.display_name },
    ]));
    const grouped = new Map<string, ReconciliationRow>();
    const getGroup = (marketplaceId: string | null, date: string | null) => {
      const safeMarketplaceId = marketplaceId || "unknown";
      const marketplace = marketplaceMap.get(safeMarketplaceId);
      const code = marketplace?.code || "unknown";
      const key = safeMarketplaceId + ":" + (date || "no-date");
      let row = grouped.get(key);
      if (!row) {
        row = {
          key,
          marketplaceId: safeMarketplaceId,
          marketplace: code,
          marketplaceName: marketplace?.name || code,
          payoutDate: date,
          paymentRows: 0,
          paymentNetPaise: 0,
          settlementRows: 0,
          settlementNetPaise: 0,
          grossPaise: 0,
          deductionsPaise: 0,
          differencePaise: 0,
          settlementIds: [],
          status: date ? "missing_payout" : "missing_date",
        };
        grouped.set(key, row);
      }
      return row;
    };

    for (const payment of payments) {
      const row = getGroup(payment.marketplace_id, payment.due_date);
      row.paymentRows += 1;
      row.paymentNetPaise += Number(payment.net_settlement_paise || 0);
    }
    for (const settlement of settlements) {
      const row = getGroup(settlement.marketplace_id, settlement.payout_date);
      row.settlementRows += 1;
      row.settlementNetPaise += Number(settlement.net_amount_paise || 0);
      row.grossPaise += Number(settlement.gross_amount_paise || 0);
      row.deductionsPaise += Number(settlement.deductions_paise || 0);
      if (settlement.external_settlement_id) row.settlementIds.push(settlement.external_settlement_id);
    }

    const rows = [...grouped.values()].map((row) => {
      const differencePaise = row.paymentNetPaise - row.settlementNetPaise;
      let status: ReconciliationRow["status"];
      if (!row.payoutDate) status = "missing_date";
      else if (row.paymentRows > 0 && row.settlementRows === 0) status = "missing_payout";
      else if (row.paymentRows === 0 && row.settlementRows > 0) status = "missing_payments";
      else status = Math.abs(differencePaise) <= 100 ? "matched" : "difference";
      return { ...row, differencePaise, status };
    }).sort((a, b) => (b.payoutDate || "").localeCompare(a.payoutDate || ""));

    const summary = rows.reduce((result, row) => {
      result.total += 1;
      result.paymentRows += row.paymentRows;
      result.settlementRows += row.settlementRows;
      if (row.status === "matched") result.matched += 1;
      else if (row.status === "difference") result.differences += 1;
      else if (row.status === "missing_payout") result.missingPayout += 1;
      else if (row.status === "missing_payments") result.missingPayments += 1;
      else result.missingDate += 1;
      result.netDifferencePaise += row.differencePaise;
      return result;
    }, { total: 0, matched: 0, differences: 0, missingPayout: 0, missingPayments: 0, missingDate: 0, paymentRows: 0, settlementRows: 0, netDifferencePaise: 0 });

    return NextResponse.json({ rows, summary, tolerancePaise: 100 });
  } catch (error) {
    const message = errorMessage(error);
    return NextResponse.json(
      { error: message },
      { status: /sign in|workspace|auth session|unauthorized/i.test(message) ? 401 : 500 },
    );
  }
}
