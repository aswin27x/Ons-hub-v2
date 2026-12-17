"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Row = Record<string, string | number | boolean | null>;
type FinanceData = { monthly: Row[]; daily: Row[]; sku: Row[]; payouts: Row[]; payments: Row[]; ads: Row[]; flipkartPnl: null | { period_start: string | null; period_end: string | null; summary: Record<string, string | number>; sku_rows: Row[]; order_rows: Row[]; created_at: string; import_jobs: { file_name: string } | null } };
type ReconciliationRow = {
  key: string; marketplace: string; marketplaceName: string; payoutDate: string | null;
  paymentRows: number; paymentNetPaise: number; settlementRows: number; settlementNetPaise: number;
  grossPaise: number; deductionsPaise: number; differencePaise: number; settlementIds: string[];
  status: "matched" | "difference" | "missing_payout" | "missing_payments" | "missing_date";
};
type ReconciliationData = {
  rows: ReconciliationRow[];
  summary: { total: number; matched: number; differences: number; missingPayout: number; missingPayments: number; missingDate: number; paymentRows: number; settlementRows: number; netDifferencePaise: number };
  tolerancePaise: number;
};
const money = (value: unknown) => new Intl.NumberFormat("en-IN", { style:"currency", currency:"INR", maximumFractionDigits:0 }).format(Number(value || 0) / 100);
const fmtDate = (value: unknown) => value ? new Intl.DateTimeFormat("en-IN",{day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Kolkata"}).format(new Date(String(value)+"T12:00:00+05:30")) : "—";
const shortDate = (value: string) => new Intl.DateTimeFormat("en-IN",{day:"numeric",month:"short",timeZone:"Asia/Kolkata"}).format(new Date(value+"T12:00:00+05:30"));
const n = (value: unknown) => new Intl.NumberFormat("en-IN").format(Number(value || 0));

function Table({ rows, columns, empty }: { rows: Row[]; columns: [string,string,((v: unknown)=>string)?][]; empty: string }) {
  if (!rows.length) return <div className="small-empty">{empty}</div>;
  return <div className="import-table-wrap"><table><thead><tr>{columns.map(([label])=><th key={label}>{label}</th>)}</tr></thead><tbody>{rows.map((row,i)=><tr key={String(row.sku||row.day||row.month||row.due_date||i)}>{columns.map(([label,key,render])=><td key={key}>{render?render(row[key]):String(row[key] ?? "—")}</td>)}</tr>)}</tbody></table></div>;
}
export default function FinanceWorkspace({ section }: { section: "Profit" | "Payouts & settlements" | "Ads" }) {
  const [data,setData] = useState<FinanceData|null>(null);
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(true);
  const [profitRange,setProfitRange] = useState("30");
  const [marketplace,setMarketplace] = useState("all");
  const [skuQuery,setSkuQuery] = useState("");
  const [reconciliation,setReconciliation] = useState<ReconciliationData|null>(null);
  const [reconciliationError,setReconciliationError] = useState("");
  const [reconciliationLoading,setReconciliationLoading] = useState(false);
  const [reconciliationStatus,setReconciliationStatus] = useState("all");
  const [reconciliationMarketplace,setReconciliationMarketplace] = useState("all");
  const loadFinance = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response=await fetch("/api/finance",{cache:"no-store"});
      const payload=await response.json();
      if(!response.ok)throw new Error(payload.error||"Could not load finance data.");
      setData(payload as FinanceData);
    } catch(e) { setError(e instanceof Error?e.message:"Could not load finance data."); }
    finally { setLoading(false); }
  }, []);
  useEffect(()=>{void loadFinance();},[loadFinance]);
  const loadReconciliation = useCallback(async () => {
    setReconciliationLoading(true); setReconciliationError("");
    try {
      const response = await fetch("/api/reconciliation",{cache:"no-store"});
      const payload = await response.json();
      if(!response.ok) throw new Error(payload.error||"Could not load settlement reconciliation.");
      setReconciliation(payload as ReconciliationData);
    } catch(e) { setReconciliationError(e instanceof Error?e.message:"Could not load settlement reconciliation."); }
    finally { setReconciliationLoading(false); }
  },[]);
  useEffect(()=>{if(section==="Payouts & settlements") void loadReconciliation();},[section,loadReconciliation]);
  const totals = useMemo(()=>({sales:(data?.monthly||[]).reduce((s,r)=>s+Number(r.sale_paise||0),0),profit:(data?.monthly||[]).reduce((s,r)=>s+Number(r.net_profit_paise||0),0),settlements:(data?.monthly||[]).reduce((s,r)=>s+Number(r.net_settlement_paise||0),0),ads:(data?.ads||[]).reduce((s,r)=>s+Number(r.ads_spend_paise||0),0)}),[data]);
  const filteredDaily=useMemo(()=>{
    const cutoff=new Date(); cutoff.setDate(cutoff.getDate()-Number(profitRange));
    const cutoffKey=cutoff.toISOString().slice(0,10);
    return (data?.daily||[]).filter(row=>String(row.day||"")>=cutoffKey&&(marketplace==="all"||String(row.marketplace||"").toLowerCase()===marketplace));
  },[data,profitRange,marketplace]);
  const rangeTotals=useMemo(()=>filteredDaily.reduce<{sales:number;refunds:number;profit:number;settlements:number;pending:number;orders:number}>((t,r)=>({
    sales:t.sales+Number(r.sale_paise||0), refunds:t.refunds+Math.abs(Number(r.refund_paise||0)),
    profit:t.profit+Number(r.profit_paise||0), settlements:t.settlements+Number(r.net_settlement_paise||0),
    pending:t.pending+Number(r.pending_orders||0),orders:t.orders+Number(r.orders||0)
  }),{sales:0,refunds:0,profit:0,settlements:0,pending:0,orders:0}),[filteredDaily]);
  const dailyTrend=useMemo(()=>{
    const grouped=new Map<string,{day:string;sales:number;profit:number}>();
    for(const row of filteredDaily){const day=String(row.day||"");const current=grouped.get(day)||{day,sales:0,profit:0};current.sales+=Number(row.sale_paise||0);current.profit+=Number(row.profit_paise||0);grouped.set(day,current);}
    return [...grouped.values()].sort((a,b)=>a.day.localeCompare(b.day)).slice(-14);
  },[filteredDaily]);
  const marketplaceRows=useMemo(()=>{
    const grouped=new Map<string,{marketplace:string;orders:number;sales:number;refunds:number;profit:number;settlements:number}>();
    for(const row of filteredDaily){const key=String(row.marketplace||"Unknown");const current=grouped.get(key)||{marketplace:key,orders:0,sales:0,refunds:0,profit:0,settlements:0};current.orders+=Number(row.orders||0);current.sales+=Number(row.sale_paise||0);current.refunds+=Math.abs(Number(row.refund_paise||0));current.profit+=Number(row.profit_paise||0);current.settlements+=Number(row.net_settlement_paise||0);grouped.set(key,current);}
    return [...grouped.values()].sort((a,b)=>b.profit-a.profit) as unknown as Row[];
  },[filteredDaily]);
  const filteredSku=useMemo(()=>{const q=skuQuery.trim().toLowerCase();return (data?.sku||[]).filter(r=>!q||[r.sku,r.title].some(v=>String(v||"").toLowerCase().includes(q)));},[data,skuQuery]);
  const filteredReconciliation=useMemo(()=> (reconciliation?.rows||[]).filter(row=>
    (reconciliationStatus==="all"||row.status===reconciliationStatus) &&
    (reconciliationMarketplace==="all"||row.marketplace===reconciliationMarketplace)
  ),[reconciliation,reconciliationStatus,reconciliationMarketplace]);
  const reconciliationStatusLabel=(status: ReconciliationRow["status"])=>({
    matched:"Matched",difference:"Amount difference",missing_payout:"Missing payout",missing_payments:"Missing payment details",missing_date:"Missing due date"
  }[status]);
  const maxSales=Math.max(1,...dailyTrend.map(r=>r.sales));
  const maxProfit=Math.max(1,...dailyTrend.map(r=>Math.abs(r.profit)));
  if(loading)return <section className="panel loading-state">Loading finance data…</section>;
  if(error)return <section className="panel"><div className="dashboard-error"><b>Finance data unavailable</b><span>{error}</span><button onClick={()=>void loadFinance()}>Retry</button></div></section>;
  if(section==="Profit")return <div className="finance-workspace">
    <div className="kpi-grid"><article className="kpi-card"><div className="kpi-top"><span>12-month sales</span></div><strong>{money(totals.sales)}</strong><small>Monthly P&amp;L view</small></article><article className="kpi-card"><div className="kpi-top"><span>12-month net profit</span></div><strong>{money(totals.profit)}</strong><small>After costs, ads and expenses</small></article><article className="kpi-card"><div className="kpi-top"><span>Net settlements</span></div><strong>{money(totals.settlements)}</strong><small>Marketplace payout totals</small></article><article className="kpi-card"><div className="kpi-top"><span>Missing SKU costs</span></div><strong>{n(data?.sku.filter(r=>r.cost_missing).length)}</strong><small>SKU rows requiring cost review</small></article></div>
    <section className="panel profit-intelligence">
      <div className="panel-heading"><div><h2>Profit intelligence</h2><p>Explore recent sales and order profit by date and marketplace.</p></div><button className="secondary-button" type="button" onClick={()=>void loadFinance()}>↻ Refresh</button></div>
      <div className="profit-filters"><label>Period<select value={profitRange} onChange={e=>setProfitRange(e.target.value)}><option value="30">Last 30 days</option><option value="60">Last 60 days</option><option value="90">Last 90 days</option></select></label><label>Marketplace<select value={marketplace} onChange={e=>setMarketplace(e.target.value)}><option value="all">All marketplaces</option><option value="amazon">Amazon</option><option value="flipkart">Flipkart</option><option value="meesho">Meesho</option></select></label></div>
      <div className="profit-range-kpis"><article><small>Sales</small><b>{money(rangeTotals.sales)}</b></article><article><small>Refunds</small><b>{money(rangeTotals.refunds)}</b></article><article><small>Order profit</small><b>{money(rangeTotals.profit)}</b></article><article><small>Pending orders</small><b>{n(rangeTotals.pending)}</b></article></div>
      <div className="profit-chart-grid">
        <div className="profit-chart-card"><div className="profit-chart-heading"><b>Daily sales</b><small>Latest 14 days in selected period</small></div><div className="profit-bars">{dailyTrend.map(r=><div className="profit-bar-column" key={r.day} title={shortDate(r.day)+": "+money(r.sales)}><div className="profit-bar-track"><span className="profit-sales-bar" style={{height:Math.max(3,r.sales/maxSales*100)+"%"}}/></div><small>{shortDate(r.day)}</small></div>)}</div></div>
        <div className="profit-chart-card"><div className="profit-chart-heading"><b>Daily order profit</b><small>Before advertising and overhead expenses</small></div><div className="profit-bars">{dailyTrend.map(r=><div className="profit-bar-column" key={r.day} title={shortDate(r.day)+": "+money(r.profit)}><div className="profit-bar-track"><span className={r.profit<0?"profit-order-bar is-negative":"profit-order-bar"} style={{height:Math.max(3,Math.abs(r.profit)/maxProfit*100)+"%"}}/></div><small>{shortDate(r.day)}</small></div>)}</div></div>
      </div>
      <div className="panel-heading profit-subheading"><div><h3>Marketplace performance</h3><p>{rangeTotals.orders.toLocaleString("en-IN")} marketplace order records · selected period</p></div></div>
      <Table rows={marketplaceRows} columns={[["Marketplace","marketplace"],["Orders","orders",n],["Sales","sales",money],["Refunds","refunds",money],["Order profit","profit",money],["Settlement","settlements",money]]} empty="No daily marketplace data in this period."/>
      <p className="import-footnote">Daily order profit is before advertising spend and workspace expenses. The monthly P&amp;L below shows net profit after those costs. Daily data is limited to the latest 90 imported/reporting days.</p>
    </section>
    <section className="panel"><div className="panel-heading"><div><h2>Monthly profit &amp; loss</h2><p>Latest 12 months · INR</p></div></div><Table rows={data?.monthly||[]} columns={[[ "Month","month",fmtDate],["Orders","orders",n],["Sales","sale_paise",money],["Refunds","refund_paise",money],["Fees","fees_paise",money],["Product cost","cogs_paise",money],["Packing","packing_paise",money],["Ads","ads_paise",money],["Expenses","expenses_paise",money],["Net profit","net_profit_paise",money]]} empty="Monthly P&L will appear after marketplace reports are imported."/></section>
    <section className="panel"><div className="panel-heading"><div><h2>Flipkart Profit &amp; Loss report</h2><p>{data?.flipkartPnl ? `${data.flipkartPnl.import_jobs?.file_name || "Imported workbook"} · ${fmtDate(data.flipkartPnl.period_start)} to ${fmtDate(data.flipkartPnl.period_end)}` : "Imported Flipkart report details, kept separate from calculated profit and settlements."}</p></div><button className="secondary-button" type="button" onClick={()=>void loadFinance()}>↻ Refresh</button></div>
      {data?.flipkartPnl ? <>
        <div className="import-message import-message-warning">Marketplace-reported figures from this workbook. These values are shown separately and are not added to the dashboard’s calculated profit or payout totals.</div>
        <div className="panel-heading profit-subheading"><div><h3>SKU-level P&amp;L</h3><p>{data.flipkartPnl.sku_rows.length} SKUs</p></div></div>
        <Table rows={data.flipkartPnl.sku_rows} columns={[["SKU","SKU ID"],["Gross units","Gross Units",n],["Net units","Net Units",n],["Estimated net sales","Estimated Net Sales",money],["Total expenses","Total Expenses",money],["Net earnings","Net Earnings",money],["Amount settled","Amount Settled",money],["Amount pending","Amount Pending",money]]} empty="No SKU rows in this report."/>
        <div className="panel-heading profit-subheading"><div><h3>Order-level P&amp;L</h3><p>{data.flipkartPnl.order_rows.length} order items</p></div></div>
        <Table rows={data.flipkartPnl.order_rows} columns={[["Order date","Order Date"],["Order ID","Order ID"],["Item ID","Order Item ID"],["SKU","SKU Name"],["Units","Net Units",n],["Estimated net sales","Estimated Net Sales",money],["Net earnings","Net Earnings",money],["Amount settled","Amount Settled",money],["Amount pending","Amount Pending",money]]} empty="No order rows in this report."/>
      </> : <div className="small-empty">Import a Flipkart Profit &amp; Loss workbook from Imports to view its SKU and order details here.</div>}
    </section>
    <section className="panel"><div className="panel-heading"><div><h2>SKU profitability</h2><p>Ranked by recorded profit · latest 100 SKUs</p></div></div><div className="products-toolbar"><input aria-label="Search SKU profitability" placeholder="Search product name or SKU…" value={skuQuery} onChange={e=>setSkuQuery(e.target.value)}/><span>{filteredSku.length} SKUs</span></div><Table rows={filteredSku} columns={[["SKU","sku"],["Product","title"],["Units","units",n],["Sales","sale_paise",money],["Product cost","cogs_paise",money],["Profit","profit_paise",money],["Margin","margin_pct",v=>v==null?"—":Number(v).toFixed(1)+"%"],["Returns","return_rate_pct",v=>v==null?"—":Number(v).toFixed(1)+"%"],["Cost","cost_missing",v=>v?"Missing":"Set"]]} empty="No SKU profitability matches this search."/></section>
  </div>;
  if(section==="Payouts & settlements")return <div className="finance-workspace">
    <div className="kpi-grid"><article className="kpi-card"><div className="kpi-top"><span>Net settlement total</span></div><strong>{money(totals.settlements)}</strong><small>Latest 12 monthly periods</small></article><article className="kpi-card"><div className="kpi-top"><span>Payment report days</span></div><strong>{n(data?.payments.length)}</strong><small>Daily payment summaries</small></article></div>
    <section className="panel reconciliation-panel">
      <div className="panel-heading"><div><h2>Settlement reconciliation</h2><p>Payment report totals compared with imported payout summaries · ₹1.00 tolerance</p></div><button className="secondary-button" type="button" onClick={()=>void loadReconciliation()}>↻ Refresh</button></div>
      {reconciliationError&&<div className="dashboard-error"><b>Reconciliation unavailable</b><span>{reconciliationError}</span><button onClick={()=>void loadReconciliation()}>Retry</button></div>}
      {reconciliationLoading&&!reconciliation&&<div className="small-empty">Checking payment and payout records…</div>}
      {reconciliation&&<>
        <div className="profit-range-kpis reconciliation-kpis">
          <article><small>Matched periods</small><b>{n(reconciliation.summary.matched)}</b></article>
          <article><small>Amount differences</small><b>{n(reconciliation.summary.differences)}</b></article>
          <article><small>Missing payout summaries</small><b>{n(reconciliation.summary.missingPayout)}</b></article>
          <article><small>Missing payment details</small><b>{n(reconciliation.summary.missingPayments)}</b></article>
        </div>
        <div className="profit-filters reconciliation-filters">
          <label>Status<select value={reconciliationStatus} onChange={e=>setReconciliationStatus(e.target.value)}>
            <option value="all">All statuses</option><option value="matched">Matched</option><option value="difference">Amount difference</option><option value="missing_payout">Missing payout</option><option value="missing_payments">Missing payment details</option><option value="missing_date">Missing due date</option>
          </select></label>
          <label>Marketplace<select value={reconciliationMarketplace} onChange={e=>setReconciliationMarketplace(e.target.value)}>
            <option value="all">All marketplaces</option><option value="amazon">Amazon</option><option value="flipkart">Flipkart</option><option value="meesho">Meesho</option>
          </select></label>
          <span className="import-footnote">{filteredReconciliation.length} payout periods · {n(reconciliation.summary.paymentRows)} payment rows · {n(reconciliation.summary.settlementRows)} payout summaries</span>
        </div>
        <div className="import-table-wrap"><table><thead><tr><th>Payout date</th><th>Marketplace</th><th>Payment rows</th><th>Payment net</th><th>Payout records</th><th>Payout net</th><th>Difference</th><th>Status</th></tr></thead><tbody>
          {filteredReconciliation.map(row=><tr key={row.key}>
            <td>{fmtDate(row.payoutDate)}</td><td>{row.marketplaceName}</td><td>{n(row.paymentRows)}</td><td>{money(row.paymentNetPaise)}</td><td>{n(row.settlementRows)}</td><td>{money(row.settlementNetPaise)}</td>
            <td>{money(row.differencePaise)}</td><td><span className={"import-history-status "+(row.status==="matched"?"history-completed":row.status==="difference"?"history-failed":"history-importing")}>{reconciliationStatusLabel(row.status)}</span></td>
          </tr>)}
          {!filteredReconciliation.length&&<tr><td colSpan={8}>No payout periods match these filters.</td></tr>}
        </tbody></table></div>
        <p className="import-footnote">A period is matched when payment rows and payout summaries exist for the same marketplace and payout date, and their net totals differ by no more than ₹1.00. Missing records are flagged for review; no records are changed automatically.</p>
      </>}
    </section>
    <section className="panel"><div className="panel-heading"><div><h2>Payout schedule &amp; status</h2><p>From the existing payout view</p></div></div><Table rows={data?.payouts||[]} columns={[["Due date","due_date",fmtDate],["Marketplace","marketplace"],["Orders","orders",n],["Payout","payout_paise",money],["Status","status"]]} empty="Payout records will appear when settlement data is available."/></section>
    <section className="panel"><div className="panel-heading"><div><h2>Daily settlement reconciliation</h2><p>Sales, deductions and net settlement · latest 90 days</p></div></div><Table rows={data?.payments||[]} columns={[["Date","day",fmtDate],["Marketplace","marketplace"],["Orders","orders",n],["Sales","sale_paise",money],["Refunds","refund_paise",money],["Commission","commission_paise",money],["Fixed fees","fixed_fee_paise",money],["Shipping","shipping_fee_paise",money],["Other fees","other_fees_paise",money],["Tax on fees","tax_on_fees_paise",money],["TCS","tcs_paise",money],["TDS","tds_paise",money],["Net settlement","net_settlement_paise",money]]} empty="Daily settlement detail will appear after payment reports are imported."/></section>
  </div>;
  return <div className="finance-workspace"><div className="kpi-grid"><article className="kpi-card"><div className="kpi-top"><span>Recorded ad spend</span></div><strong>{money(totals.ads)}</strong><small>Latest 90 days</small></article><article className="kpi-card"><div className="kpi-top"><span>Daily records</span></div><strong>{n(data?.ads.length)}</strong><small>From existing ads view</small></article></div><section className="panel"><div className="panel-heading"><div><h2>Daily advertising spend</h2><p>Marketplace totals · latest 90 days</p></div></div><Table rows={data?.ads||[]} columns={[["Date","day",fmtDate],["Marketplace","marketplace"],["Ad spend","ads_spend_paise",money]]} empty="No ad spend records found. Import supported advertising reports to populate this view."/></section><p className="import-footnote">Read-only reporting. No ad campaigns or budgets are changed here.</p></div>;
}

