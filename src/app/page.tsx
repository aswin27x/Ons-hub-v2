"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

const groups = [
  { title: "WORKSPACE", items: ["Overview"] },
  { title: "SALES & OPERATIONS", items: ["Orders", "Products", "Inventory", "Returns"] },
  { title: "FINANCE", items: ["Profit", "Payouts & settlements", "Ads", "Expenses"] },
  { title: "TOOLS", items: ["Imports", "Settings"] },
];
const descriptions: Record<string,string> = {
  Overview:"Your daily business position across Flipkart, Meesho and Amazon.",
  Orders:"Search and manage marketplace orders.",
  Products:"Product details, SKU costs and packing costs.",
  Inventory:"Stock on hand, purchases and reorder planning.",
  Returns:"Refunds, return reasons and linked orders.",
  Profit:"Monthly profit and loss, marketplace and SKU profitability.",
  "Payouts & settlements":"Upcoming payouts, received settlements and reconciliation.",
  Ads:"Marketplace advertising spend and campaign performance.",
  Expenses:"Rent, salary, software and other operating expenses.",
  Imports:"Upload marketplace reports and review import history.",
  Settings:"Workspace defaults and operating preferences.",
};
type Workspace = { id:string; name?:string };
export default function Home() {
  const router = useRouter();
  const [ready,setReady] = useState(false);
  const [workspace,setWorkspace] = useState<Workspace|null>(null);
  const [error,setError] = useState("");
  const [active,setActive] = useState("Overview");
  const [mobileOpen,setMobileOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    const supabase = createClient();
    async function start() {
      try {
        const { data, error: authError } = await supabase.auth.getUser();
        if (authError) throw authError;
        if (!data.user) { router.replace("/auth"); return; }
        const response = await fetch("/api/workspace");
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Could not load your workspace.");
        if (alive) setWorkspace(payload.workspace);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "Could not initialize your workspace.");
      } finally { if (alive) setReady(true); }
    }
    void start();
    const { data: listener } = supabase.auth.onAuthStateChange((_event,session) => {
      if (!session) router.replace("/auth");
    });
    return () => { alive = false; listener.subscription.unsubscribe(); };
  },[router]);
  async function signOut() {
    const { error: signOutError } = await createClient().auth.signOut();
    if (signOutError) { setError(signOutError.message); return; }
    router.replace("/auth");
    router.refresh();
  }
  if (!ready) return <main className="auth-shell"><section className="auth-card loading-state">Loading your secure workspace…</section></main>;
  if (error) return <main className="auth-shell"><section className="auth-card"><div className="brand"><div className="brand-mark">O</div><div><strong>ONS</strong><span>BUSINESS HUB</span></div></div><h2>Workspace unavailable</h2><p className="error-state">{error}</p><button className="primary-button" onClick={()=>location.reload()}>Try again</button></section></main>;
  return <main className="app-shell">
    <aside className={`sidebar ${mobileOpen?"sidebar-open":""}`}>
      <div className="brand"><div className="brand-mark">O</div><div><strong>ONS</strong><span>BUSINESS HUB V2</span></div><button className="mobile-close" aria-label="Close menu" onClick={()=>setMobileOpen(false)}>×</button></div>
      <div className="workspace-switch"><div className="workspace-avatar">O</div><div className="workspace-copy"><b>{workspace?.name || "ONS Workspace"}</b><small>Seller workspace</small></div></div>
      {groups.map(group=><div className="nav-group" key={group.title}><p>{group.title}</p>{group.items.map(item=><button key={item} className={`nav-item ${active===item?"active":""}`} onClick={()=>{setActive(item);setMobileOpen(false);}}><span>{item}</span></button>)}</div>)}
      <div className="sidebar-bottom"><div className="profile"><div className="profile-avatar">A</div><div><b>Account</b><small>Signed in</small></div><button onClick={()=>void signOut()}>Sign out</button></div></div>
    </aside>
    {mobileOpen&&<button className="scrim" aria-label="Close navigation" onClick={()=>setMobileOpen(false)}/>}
    <section className="main-area">
      <header className="topbar"><div className="top-left"><button className="menu-button" aria-label="Open navigation" onClick={()=>setMobileOpen(true)}>☰</button><div className="breadcrumbs">Workspace&nbsp; / &nbsp;<b>{active}</b></div></div><div className="top-actions"><div className="top-avatar">A</div></div></header>
      <div className="page-content">
        <div className="welcome-row"><div><div className="eyebrow">ONS BUSINESS HUB · WORKSPACE</div><h1>{active==="Overview"?"Your business at a glance":active}</h1><p>{descriptions[active]}</p></div></div>
        {active==="Overview"?<section className="panel"><h2>Welcome to ONS Business Hub V2</h2><p>Your workspace is connected. The overview dashboard will appear here in Milestone 2.</p><div className="module-grid">{["Flipkart","Meesho","Amazon"].map(name=><article className="module-card" key={name}><strong>{name}</strong><span>Marketplace workspace · ready for reports</span></article>)}</div></section>:<section className="panel empty-state"><h2>{active} workspace</h2><p>{descriptions[active]}</p><p>This module will be added in its scheduled milestone. Your existing data and database remain untouched.</p></section>}
        <footer className="footer">© 2026 ONS Business Hub V2 <span>Secure workspace · Asia/Kolkata</span></footer>
      </div>
    </section>
  </main>;
}
