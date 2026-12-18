"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Activity, AlertTriangle, Archive, ArrowDownToLine, BarChart3, Boxes, ChevronLeft, ChevronRight, CircleDollarSign, ClipboardList, LayoutDashboard, Package, Settings, ShoppingCart, SlidersHorizontal, Wallet, X, Search, type LucideIcon } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import ImportWorkspace from "@/app/components/import-workspace";
import OrdersWorkspace from "@/app/components/orders-workspace";
import ProductsWorkspace from "@/app/components/products-workspace";
import FinanceWorkspace from "@/app/components/finance-workspace";
import OperationsWorkspace from "@/app/components/operations-workspace";
import ExpensesWorkspace from "@/app/components/expenses-workspace";
import SettingsWorkspace from "@/app/components/settings-workspace";

const groups = [
  { title: "WORKSPACE", items: ["Overview"] },
  { title: "SALES & OPERATIONS", items: ["Orders", "Products", "Inventory", "Returns"] },
  { title: "FINANCE", items: ["Profit", "Payouts & settlements", "Ads", "Expenses"] },
  { title: "TOOLS", items: ["Imports", "Settings"] },
];
const descriptions: Record<string,string> = {
  Overview:"Your daily business position across Flipkart, Meesho and Amazon.",
  Orders:"Search and manage marketplace orders.", Products:"Product details, SKU costs and packing costs.",
  Inventory:"Stock on hand, purchases and reorder planning.", Returns:"Refunds, return reasons and linked orders.",
  Profit:"Monthly profit and loss, marketplace and SKU profitability.",
  "Payouts & settlements":"Upcoming payouts, received settlements and reconciliation.",
  Ads:"Marketplace advertising spend and campaign performance.",
  Expenses:"Rent, salary, software and other operating expenses.",
  Imports:"Upload marketplace reports and review import history.", Settings:"Workspace defaults and operating preferences.",
};
const navIcons: Record<string,LucideIcon> = {
  Overview:LayoutDashboard, Orders:ShoppingCart, Products:Package, Inventory:Boxes,
  Returns:Archive, Profit:BarChart3, "Payouts & settlements":Wallet, Ads:Activity,
  Expenses:CircleDollarSign, Imports:ClipboardList, Settings:Settings,
};
type OverviewData = {
  today: string; month: string;
  pnl: null | { orders:number; returned_orders:number; sale_paise:number; refund_paise:number; fees_paise:number; net_settlement_paise:number; cogs_paise:number; packing_paise:number; order_profit_paise:number; ads_paise:number; expenses_paise:number; net_profit_paise:number };
  daily: { day:string; marketplace:string; orders:number; returned_orders:number; pending_orders:number; sale_paise:number; profit_paise:number; cost_missing:boolean }[];
  marketplaces: { marketplace:string; orders:number; sales:number; profit:number }[];
  inventory: { sku:string; title:string; on_hand:number; reorder_level:number; status:string }[];
  alerts: { severity:string; title:string; detail:string }[];
  payouts: { due_date:string; marketplace:string; orders:number; payout_paise:number; status:string }[];
  imports: { file_name:string; report_type:string; status:string; created_at:string; imported_count:number; error_count:number }[];
};
const money = (paise:number | null | undefined) => new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:0}).format(Number(paise||0)/100);
const number = (value:number | null | undefined) => new Intl.NumberFormat("en-IN").format(Number(value||0));
const shortDate = (value:string) => new Intl.DateTimeFormat("en-IN",{day:"numeric",month:"short",timeZone:"Asia/Kolkata"}).format(new Date(value+"T12:00:00+05:30"));
const monthLabel = (value:string) => new Intl.DateTimeFormat("en-IN",{month:"long",year:"numeric",timeZone:"Asia/Kolkata"}).format(new Date(value+"T12:00:00+05:30"));
const marketplaceNames: Record<string,string> = { flipkart:"Flipkart", meesho:"Meesho", amazon:"Amazon" };
const marketplaceName = (value:string) => marketplaceNames[value.toLowerCase()] || value;
const marketplaceTone = (value:string) => value.toLowerCase()==="flipkart"?"flipkart":value.toLowerCase()==="meesho"?"meesho":"amazon";

export default function Home() {
  const router = useRouter();
  const [ready,setReady] = useState(false);
  const [workspace,setWorkspace] = useState<{id:string;name?:string}|null>(null);
  const [error,setError] = useState("");
  const [data,setData] = useState<OverviewData|null>(null);
  const [dataError,setDataError] = useState("");
  const [active,setActive] = useState("Overview");
  const [mobileOpen,setMobileOpen] = useState(false);
  const [sidebarCollapsed,setSidebarCollapsed] = useState(false);
  const [navQuery,setNavQuery] = useState("");
  const loadOverview = useCallback(async () => {
    setDataError("");
    try {
      const response = await fetch("/api/overview",{cache:"no-store"});
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load overview data.");
      setData(payload as OverviewData);
    } catch(e) { setDataError(e instanceof Error?e.message:"Could not load overview data."); }
  },[]);
  useEffect(() => {
    let alive = true;
    async function start() {
      try {
        // Confirm the server-side session before rendering any dashboard UI or
        // requesting dashboard data. This prevents a signed-out visitor from
        // seeing an auth error behind the dashboard during the first load.
        const response = await fetch("/api/workspace", { cache: "no-store" });
        const payload = await response.json();
        if (!response.ok) {
          if (response.status === 401) {
            router.replace("/auth");
            return;
          }
          throw new Error(payload.error || "Could not load your workspace.");
        }
        if (!alive) return;
        setWorkspace(payload.workspace);
        await loadOverview();
        if (alive) setReady(true);
      } catch (e) {
        if (alive) {
          setError(e instanceof Error ? e.message : "Could not initialize your workspace.");
          setReady(true);
        }
      }
    }
    void start();
    const { data: listener } = createClient().auth.onAuthStateChange((event) => {
      // INITIAL_SESSION may briefly be null while persisted auth is being restored.
      if (event === "SIGNED_OUT") router.replace("/auth");
    });
    return () => { alive = false; listener.subscription.unsubscribe(); };
  },[router,loadOverview]);
  async function signOut() {
    const { error: signOutError } = await createClient().auth.signOut();
    if (signOutError) { setError(signOutError.message); return; }
    router.replace("/auth"); router.refresh();
  }
  const chart = useMemo(() => {
    const days = new Map<string,{sales:number;profit:number;orders:number}>();
    for (const row of data?.daily || []) {
      const item = days.get(row.day) || {sales:0,profit:0,orders:0};
      item.sales += Number(row.sale_paise||0); item.profit += Number(row.profit_paise||0); item.orders += Number(row.orders||0);
      days.set(row.day,item);
    }
    return Array.from(days.entries()).slice(-14).map(([day,value])=>({day,...value}));
  },[data]);
  const maxSales = Math.max(1,...chart.map(d=>d.sales));
  const pnl = data?.pnl;
  if (!ready) return <main className="auth-shell"><section className="auth-card loading-state">Loading your secure workspace…</section></main>;
  if (error) return <main className="auth-shell"><section className="auth-card"><div className="brand"><div className="brand-mark">O</div><div><strong>ONS</strong><span>HUB</span></div></div><h2>Workspace unavailable</h2><p className="error-state">{error}</p><button className="primary-button" onClick={()=>location.reload()}>Try again</button></section></main>;
  return <main className={`app-shell ${sidebarCollapsed?"app-shell-collapsed":""}`}>
    <aside className={`sidebar ${mobileOpen?"sidebar-open":""} ${sidebarCollapsed?"sidebar-collapsed":""}`} aria-label="Main navigation">
      <div className="brand sidebar-brand">
        <div className="brand-mark">O</div>
        <div className="brand-wordmark"><strong>ONS</strong><span>HUB</span></div>
        <button className="collapse-toggle" type="button" aria-label={sidebarCollapsed?"Expand sidebar":"Collapse sidebar"} title={sidebarCollapsed?"Expand sidebar":"Collapse sidebar"} onClick={()=>setSidebarCollapsed(value=>!value)}>
          {sidebarCollapsed?<ChevronRight size={17}/>:<ChevronLeft size={17}/>}
        </button>
        <button className="mobile-close" aria-label="Close menu" onClick={()=>setMobileOpen(false)}><X size={18}/></button>
      </div>
      <div className="workspace-switch">
        <div className="workspace-avatar">O</div>
        <div className="workspace-copy"><b>{workspace?.name || "ONS Workspace"}</b><small>Seller workspace</small></div>
      </div>
      <label className="sidebar-search">
        <Search size={16} aria-hidden="true"/>
        <input value={navQuery} onChange={event=>setNavQuery(event.target.value)} placeholder="Search pages..." aria-label="Search navigation"/>
        {navQuery&&<button type="button" aria-label="Clear search" onClick={()=>setNavQuery("")}>×</button>}
      </label>
      <div className="sidebar-nav-scroll">
        {groups.map(group=>{
          const filtered=group.items.filter(item=>item.toLowerCase().includes(navQuery.trim().toLowerCase()));
          if(!filtered.length)return null;
          return <div className="nav-group" key={group.title}>
            <p className="nav-group-title">{group.title}</p>
            {filtered.map(item=>{
              const Icon=navIcons[item] || Activity;
              return <button key={item} title={sidebarCollapsed?item:undefined} aria-current={active===item?"page":undefined} className={`nav-item ${active===item?"active":""}`} onClick={()=>{setActive(item);setMobileOpen(false);}}>
                <Icon className="nav-icon" size={18} strokeWidth={1.8}/><span className="nav-label">{item}</span>
                {active===item&&<span className="nav-active-indicator"/>}
              </button>;
            })}
          </div>;
        })}
        {navQuery&&!groups.some(group=>group.items.some(item=>item.toLowerCase().includes(navQuery.trim().toLowerCase())))&&<div className="nav-no-results">No matching pages</div>}
      </div>
      <div className="sidebar-bottom">
        <div className="profile">
          <div className="profile-avatar">A</div>
          <div className="profile-copy"><b>Account</b><small>Signed in</small></div>
          <button className="signout-button" onClick={()=>void signOut()} title="Sign out" aria-label="Sign out"><ArrowDownToLine size={15}/><span>Sign out</span></button>
        </div>
      </div>
    </aside>ide>
    {mobileOpen&&<button className="scrim" aria-label="Close navigation" onClick={()=>setMobileOpen(false)}/>}
    <section className="main-area">
      <header className="topbar"><div className="top-left"><button className="menu-button" aria-label="Open navigation" onClick={()=>setMobileOpen(true)}>☰</button><div className="breadcrumbs">Workspace&nbsp; / &nbsp;<b>{active}</b></div></div><div className="top-actions"><span className="top-date">{data?.today?shortDate(data.today):"Today"}</span><div className="top-avatar">A</div></div></header>
      <div className="page-content">
        <div className="welcome-row"><div><div className="eyebrow">ONS HUB · WORKSPACE</div><h1>{active==="Overview"?"Your business at a glance":active}</h1><p>{descriptions[active]}</p></div>{active==="Overview"&&<button className="refresh-button" onClick={()=>void loadOverview()}>↻ <span>Refresh</span></button>}</div>
        {active==="Overview" ? <>
          {dataError&&<div className="dashboard-error"><b>Dashboard data unavailable</b><span>{dataError}</span><button onClick={()=>void loadOverview()}>Retry</button></div>}
          <div className="section-heading"><div><h2>Performance overview</h2><p>{pnl?monthLabel(data!.month):"Current month"} · Updated just now</p></div><span className="live-dot">Live data</span></div>
          <div className="kpi-grid">
            <article className="kpi-card"><div className="kpi-top"><span>Net profit</span><span className="kpi-icon purple">₹</span></div><strong>{pnl?money(pnl.net_profit_paise):"—"}</strong><small>{pnl?"After product cost, packing, ads & expenses":"No current-month data yet"}</small></article>
            <article className="kpi-card"><div className="kpi-top"><span>Sales settled</span><span className="kpi-icon blue">↗</span></div><strong>{pnl?money(pnl.sale_paise):"—"}</strong><small>{pnl?number(pnl.orders)+" orders this month":"Awaiting order data"}</small></article>
            <article className="kpi-card"><div className="kpi-top"><span>Net settlements</span><span className="kpi-icon green">⇄</span></div><strong>{pnl?money(pnl.net_settlement_paise):"—"}</strong><small>{pnl?"After marketplace deductions":"Awaiting payment reports"}</small></article>
            <article className="kpi-card"><div className="kpi-top"><span>Pending orders</span><span className="kpi-icon amber">◷</span></div><strong>{number((data?.daily||[]).reduce((sum,row)=>sum+Number(row.pending_orders||0),0))}</strong><small>Unsettled orders · last 30 days</small></article>
          </div>
          <div className="dashboard-grid">
            <section className="panel sales-panel"><div className="panel-heading"><div><h2>Sales trend</h2><p>Daily settled sales · last 14 active days</p></div><span className="chart-total">{money(chart.reduce((sum,d)=>sum+d.sales,0))}</span></div>
              {chart.length ? <div className="bar-chart" role="img" aria-label="Daily sales bar chart">{chart.map((d,i)=><div className="bar-column" key={d.day} title={shortDate(d.day)+": "+money(d.sales)}><div className="bar-track"><div className="bar-fill" style={{height:`${Math.max(4,d.sales/maxSales*100)}%`}}/></div><span>{i%2===0?shortDate(d.day).split(" ")[0]:""}</span></div>)}</div>:<div className="chart-empty">Sales trend will appear after marketplace reports are imported.</div>}
              <div className="chart-legend"><span><i/> Sales</span><small>Values shown in INR</small></div>
            </section>
            <section className="panel marketplace-panel"><div className="panel-heading"><div><h2>Marketplace performance</h2><p>Last 30 days · by sales</p></div></div>
              {data?.marketplaces.length ? <div className="market-list">{data.marketplaces.map(m=><div className="market-row" key={m.marketplace}><div className={`market-logo ${marketplaceTone(m.marketplace)}`}>{marketplaceName(m.marketplace).slice(0,1)}</div><div className="market-info"><b>{marketplaceName(m.marketplace)}</b><small>{number(m.orders)} orders</small></div><div className="market-value"><b>{money(m.sales)}</b><small>{money(m.profit)} profit</small></div></div>)}</div>:<div className="small-empty">Marketplace totals will appear when sales are available.</div>}
            </section>
          </div>
          <div className="dashboard-grid lower-grid">
            <section className="panel"><div className="panel-heading"><div><h2>Inventory watch</h2><p>Items that need attention</p></div><button className="text-link" onClick={()=>setActive("Inventory")}>View inventory →</button></div>
              {data?.inventory.length ? <div className="simple-list">{data.inventory.map(item=><div className="simple-row" key={item.sku}><div className="simple-main"><b>{item.title||item.sku}</b><small>{item.sku}</small></div><span className={`stock-pill ${item.status==="out_of_stock"?"stock-out":"stock-low"}`}>{item.status==="out_of_stock"?"Out of stock":"Low stock"} · {number(item.on_hand)}</span></div>)}</div>:<div className="small-empty">No low-stock items. Inventory alerts will show here.</div>}
            </section>
            <section className="panel"><div className="panel-heading"><div><h2>Upcoming payouts</h2><p>Expected marketplace settlements</p></div><button className="text-link" onClick={()=>setActive("Payouts & settlements")}>View all →</button></div>
              {data?.payouts.length ? <div className="simple-list">{data.payouts.map((p,i)=><div className="simple-row" key={p.marketplace+p.due_date+i}><div className="simple-main"><b>{marketplaceName(p.marketplace)}</b><small>{shortDate(p.due_date)} · {number(p.orders)} orders</small></div><strong className="payout-value">{money(p.payout_paise)}</strong></div>)}</div>:<div className="small-empty">No upcoming payouts recorded.</div>}
            </section>
          </div>
          <div className="dashboard-grid lower-grid">
            <section className="panel"><div className="panel-heading"><div><h2>Business alerts</h2><p>Things to review</p></div></div>
              {data?.alerts.length ? <div className="simple-list">{data.alerts.map((a,i)=><div className="alert-row" key={a.title+i}><span className={`alert-mark ${(a.severity==="high"||a.severity==="critical")?"alert-critical":"alert-warning"}`}>!</span><div className="simple-main"><b>{a.title}</b><small>{a.detail}</small></div></div>)}</div>:<div className="small-empty">You’re all caught up. New alerts will appear here.</div>}
            </section>
            <section className="panel"><div className="panel-heading"><div><h2>Recent imports</h2><p>Latest marketplace files</p></div><button className="text-link" onClick={()=>setActive("Imports")}>Open imports →</button></div>
              {data?.imports.length ? <div className="simple-list">{data.imports.map((job,i)=><div className="simple-row" key={job.file_name+i}><div className="simple-main"><b>{job.file_name}</b><small>{job.report_type} · {shortDate(job.created_at.slice(0,10))}</small></div><span className={`import-status import-${job.status}`}>{job.status}</span></div>)}</div>:<div className="small-empty">No files imported yet. Upload a report to get started.</div>}
            </section>
          </div>
          <section className="panel profit-strip"><div><span className="eyebrow">THIS MONTH</span><h2>Profit breakdown</h2><p>Calculated from your existing finance views.</p></div><div className="profit-metrics"><div><small>Product cost</small><b>{pnl?money(pnl.cogs_paise):"—"}</b></div><div><small>Packing</small><b>{pnl?money(pnl.packing_paise):"—"}</b></div><div><small>Marketplace fees</small><b>{pnl?money(pnl.fees_paise):"—"}</b></div><div><small>Ads + expenses</small><b>{pnl?money(pnl.ads_paise+pnl.expenses_paise):"—"}</b></div></div></section>
        </> : active==="Imports" ? <ImportWorkspace/> : active==="Orders" ? <OrdersWorkspace/> : active==="Products" ? <ProductsWorkspace/> : ["Inventory","Returns"].includes(active) ? <OperationsWorkspace section={active as "Inventory" | "Returns"}/> : ["Profit","Payouts & settlements","Ads"].includes(active) ? <FinanceWorkspace section={active as "Profit" | "Payouts & settlements" | "Ads"}/> : active==="Expenses" ? <ExpensesWorkspace/> : active==="Settings" ? <SettingsWorkspace/> : <section className="panel empty-state"><h2>{active} workspace</h2><p>{descriptions[active]}</p><p>This module will be added in its scheduled milestone. Your existing data and database remain untouched.</p></section>}
        <footer className="footer">© 2026 ONS Hub <span>Secure workspace · Asia/Kolkata</span></footer>
      </div>
    </section>
  </main>;
}
