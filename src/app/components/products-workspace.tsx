"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { timedApiFetch } from "@/lib/client-api-performance";

type Product = { id: string; title: string; brand: string | null; category: string | null; hsn_code: string | null; gst_rate: number | null; active: boolean };
type Performance = { units: number; orders: number; settled_orders: number; returned_orders: number; return_rate_pct: number | null; profit_paise: number; margin_pct: number | null; cost_missing: boolean } | null;
type CostItem = { id: string; product_id: string | null; sku_code: string; title: string; unit_cost_paise: number; packing_cost_paise: number; opening_stock: number; reorder_level: number; stock_as_of: string | null; product: Product | null; performance: Performance };
type CostForm = { unitCost: string; packingCost: string; productTitle: string };
const money = (paise: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(paise || 0) / 100);
const rupees = (paise: number) => (Number(paise || 0) / 100).toFixed(2);

export default function ProductsWorkspace() {
  const [items, setItems] = useState<CostItem[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<CostItem | null>(null);
  const [form, setForm] = useState<CostForm>({ unitCost: "", packingCost: "", productTitle: "" });

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await timedApiFetch("/api/products", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load product costs.");
      setItems(payload.items || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load product costs.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadItems(); }, [loadItems]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return items;
    return items.filter((item) => [item.sku_code, item.title, item.product?.title, item.product?.brand].some((value) => String(value || "").toLowerCase().includes(term)));
  }, [items, query]);
  const missingCount = items.filter((item) => Number(item.unit_cost_paise || 0) <= 0).length;
  const totalUnitCost = items.reduce((sum, item) => sum + Number(item.unit_cost_paise || 0), 0);

  function openEditor(item: CostItem) {
    setEditing(item);
    setForm({ unitCost: rupees(item.unit_cost_paise), packingCost: rupees(item.packing_cost_paise), productTitle: item.product?.title || "" });
    setError("");
    setNotice("");
  }

  async function saveCosts(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || saving) return;
    const unitCost = Number(form.unitCost);
    const packingCost = Number(form.packingCost);
    if (!Number.isFinite(unitCost) || unitCost < 0 || !Number.isFinite(packingCost) || packingCost < 0 || unitCost * 100 > Number.MAX_SAFE_INTEGER || packingCost * 100 > Number.MAX_SAFE_INTEGER) {
      setError("Enter valid non-negative costs in rupees.");
      return;
    }
    if (editing.product && !form.productTitle.trim()) {
      setError("Product name cannot be empty.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await timedApiFetch("/api/products", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skuId: editing.id, unitCostPaise: Math.round(unitCost * 100), packingCostPaise: Math.round(packingCost * 100), productId: editing.product?.id || null, productTitle: editing.product ? form.productTitle.trim() : null }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not save costs.");
      setEditing(null);
      setNotice("Product name and SKU costs updated. Inventory labels now use the catalogue product name.");
      await loadItems();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save costs.");
    } finally {
      setSaving(false);
    }
  }

  return <div className="products-workspace">
    <section className="panel products-summary">
      <div><div className="eyebrow">CATALOGUE & COSTS</div><h2>Product cost management</h2><p>Maintain purchase cost and packing cost for each SKU. Values feed the existing profit calculations.</p></div>
      <button className="secondary-button" type="button" onClick={() => void loadItems()} disabled={loading}>↻ Refresh</button>
    </section>
    {error && <div className="import-message import-message-error">{error}</div>}
    {notice && <div className="import-message import-message-success">{notice}</div>}
    <section className="product-cost-stats">
      <article className="panel"><small>SKUs in catalogue</small><b>{items.length.toLocaleString("en-IN")}</b><span>Across your workspace</span></article>
      <article className="panel"><small>Costs to review</small><b className={missingCount ? "cost-warning" : ""}>{missingCount.toLocaleString("en-IN")}</b><span>Purchase cost is zero or missing</span></article>
      <article className="panel"><small>Average unit cost</small><b>{items.length ? money(Math.round(totalUnitCost / items.length)) : "—"}</b><span>Across listed SKUs</span></article>
    </section>
    <section className="panel product-cost-list">
      <div className="panel-heading"><div><h2>SKU cost list</h2><p>Edit each SKU independently, including bundle and pack variants.</p></div></div>
      <div className="products-toolbar"><input aria-label="Search products and SKUs" placeholder="Search product name or SKU…" value={query} onChange={(event) => setQuery(event.target.value)} /><span>{filtered.length} of {items.length} SKUs</span></div>
      {loading ? <div className="small-empty">Loading products and costs…</div> : filtered.length === 0 ? <div className="small-empty">{items.length ? "No products match your search." : "No SKUs found in this workspace yet."}</div> : <div className="product-cost-grid">
        {filtered.map((item) => <article className="product-cost-card" key={item.id}>
          <div className="product-cost-main"><div className="product-cost-title"><b>{item.product?.title || item.title || item.sku_code}</b><span className={Number(item.unit_cost_paise || 0) > 0 ? "cost-status cost-status-set" : "cost-status cost-status-missing"}>{Number(item.unit_cost_paise || 0) > 0 ? "Cost set" : "Cost needed"}</span></div>
            <small className="product-sku-code">{item.sku_code}</small>
            <small className="product-subtitle">{[item.product?.brand, item.product?.category].filter(Boolean).join(" · ") || "Product details not set"}</small>
          </div>
          <div className="product-cost-values"><div><small>Purchase cost / unit</small><b>{money(item.unit_cost_paise)}</b></div><div><small>Packing / unit</small><b>{money(item.packing_cost_paise)}</b></div><div><small>Sales units</small><b>{item.performance ? Number(item.performance.units || 0).toLocaleString("en-IN") : "—"}</b></div></div>
          <div className="product-cost-footer"><span>{item.performance && item.performance.margin_pct !== null ? `Margin ${Number(item.performance.margin_pct).toFixed(1)}%` : "Profit metrics appear after settlement data"}</span><button className="text-link" type="button" onClick={() => openEditor(item)}>Edit costs →</button></div>
        </article>)}
      </div>}
      <p className="orders-list-footnote">All cost amounts are entered in INR and stored in paise. Purchase cost and packing cost are maintained per SKU.</p>
    </section>
    {editing && <div className="order-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setEditing(null); }}>
      <section className="panel order-form-panel product-cost-modal" role="dialog" aria-modal="true" aria-labelledby="product-cost-title">
        <div className="panel-heading"><div><h2 id="product-cost-title">Edit product &amp; SKU</h2><p>{editing.sku_code} · {editing.product?.title || editing.title}</p></div><button className="order-modal-close" type="button" aria-label="Close form" onClick={() => setEditing(null)}>×</button></div>
        <form onSubmit={(event) => void saveCosts(event)}>
          <div className="order-form-grid">
            {editing.product && <label className="order-form-full">Product name<input required maxLength={200} value={form.productTitle} onChange={(event) => setForm((current) => ({ ...current, productTitle: event.target.value }))} placeholder="e.g. Red Jasper for Aquarium 1kg" /></label>}
            <label>Purchase cost per unit (₹)<input required type="number" min="0" step="0.01" value={form.unitCost} onChange={(event) => setForm((current) => ({ ...current, unitCost: event.target.value }))} /></label>
            <label>Packing cost per unit (₹)<input required type="number" min="0" step="0.01" value={form.packingCost} onChange={(event) => setForm((current) => ({ ...current, packingCost: event.target.value }))} /></label>
          </div>
          <p className="product-cost-hint">Product name is shared by all SKUs linked to this catalogue product. SKU codes remain unchanged. Enter the cost for one sellable unit of this SKU.</p>
          <div className="order-form-actions"><button className="secondary-button" type="button" disabled={saving} onClick={() => setEditing(null)}>Cancel</button><button className="primary-button" type="submit" disabled={saving}>{saving ? "Saving…" : "Save costs"}</button></div>
        </form>
      </section>
    </div>}
  </div>;
}
