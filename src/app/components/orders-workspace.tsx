"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { timedApiFetch } from "@/lib/client-api-performance";

type Marketplace = { id: string; code: string; display_name: string };
type Sku = { id: string; sku_code: string; title: string };
type OrderItem = { id: string; sku_id: string | null; external_sku: string | null; quantity: number; unit_price_paise: number; total_price_paise: number; sku: Sku | null };
type Order = { id: string; marketplace_id: string | null; external_order_id: string; order_date: string | null; status: string; gross_amount_paise: number; marketplace: Marketplace | null; items: OrderItem[] };
type FormState = { marketplaceId: string; orderId: string; orderDate: string; skuId: string; skuText: string; quantity: string; unitPrice: string; status: string };
const todayIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const dateIndia = (value: string | null) => value ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value)) : "—";
const money = (paise: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(paise || 0) / 100);
const emptyForm = (): FormState => ({ marketplaceId: "", orderId: "", orderDate: todayIndia(), skuId: "", skuText: "", quantity: "1", unitPrice: "", status: "pending" });
const statusOptions = ["pending", "processing", "shipped", "delivered", "cancelled", "returned", "unknown"];

export default function OrdersWorkspace() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [marketplaces, setMarketplaces] = useState<Marketplace[]>([]);
  const [skus, setSkus] = useState<Sku[]>([]);
  const [query, setQuery] = useState("");
  const [marketplaceFilter, setMarketplaceFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (marketplaceFilter) params.set("marketplace", marketplaceFilter);
      const response = await timedApiFetch(`/api/orders?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load orders.");
      setOrders(payload.orders || []);
      setMarketplaces(payload.marketplaces || []);
      setSkus(payload.skus || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load orders.");
    } finally {
      setLoading(false);
    }
  }, [query, marketplaceFilter]);

  useEffect(() => { void loadOrders(); }, [loadOrders]);

  const totalValue = useMemo(() => orders.reduce((sum, order) => sum + Number(order.gross_amount_paise || 0), 0), [orders]);
  function openNew() {
    setEditingId(null);
    setForm({ ...emptyForm(), marketplaceId: marketplaces[0]?.id || "" });
    setFormOpen(true);
    setNotice("");
    setError("");
  }
  function openEdit(order: Order) {
    if (order.items.length > 1) {
      setError("This order has multiple SKU lines. Multi-item editing will be available in a later update; the order is unchanged.");
      return;
    }
    const item = order.items[0];
    setEditingId(order.id);
    setForm({
      marketplaceId: order.marketplace_id || "",
      orderId: order.external_order_id,
      orderDate: dateIndia(order.order_date) === "—" ? todayIndia() : dateIndia(order.order_date),
      skuId: item?.sku_id || "",
      skuText: item?.external_sku || "",
      quantity: String(item?.quantity || 1),
      unitPrice: item ? (Number(item.unit_price_paise || 0) / 100).toFixed(2) : "",
      status: order.status || "unknown",
    });
    setFormOpen(true);
    setNotice("");
    setError("");
  }
  function updateForm<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }
  async function saveOrder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const price = Number(form.unitPrice);
    const quantity = Number(form.quantity);
    if (!Number.isFinite(price) || price < 0 || !Number.isInteger(quantity) || quantity < 1) {
      setError("Enter a valid non-negative unit price and quantity.");
      return;
    }
    if (!form.skuId && !form.skuText.trim()) {
      setError("Choose a SKU or enter the marketplace SKU.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await timedApiFetch(editingId ? `/api/orders/${editingId}` : "/api/orders", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          marketplaceId: form.marketplaceId,
          orderId: form.orderId,
          orderDate: form.orderDate,
          skuId: form.skuId,
          skuText: form.skuText,
          quantity,
          unitPricePaise: Math.round(price * 100),
          status: form.status,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not save the order.");
      setNotice(editingId ? "Order updated successfully." : "Order added successfully.");
      setFormOpen(false);
      setEditingId(null);
      await loadOrders();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the order.");
    } finally {
      setSaving(false);
    }
  }
  async function deleteOrder(order: Order) {
    if (!window.confirm(`Delete order ${order.external_order_id}? Its order item rows will also be deleted.`)) return;
    setError("");
    setNotice("");
    try {
      const response = await timedApiFetch(`/api/orders/${order.id}`, { method: "DELETE" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not delete the order.");
      setNotice(`Order ${order.external_order_id} deleted.`);
      await loadOrders();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the order.");
    }
  }

  return <div className="orders-workspace">
    <section className="panel orders-summary-panel">
      <div><div className="eyebrow">SALES & OPERATIONS</div><h2>Orders management</h2><p>Search, add and maintain orders across your connected marketplaces.</p></div>
      <div className="orders-summary-value"><small>Orders in this view</small><b>{orders.length.toLocaleString("en-IN")}</b><small>{money(totalValue)} gross value</small></div>
    </section>
    {error && <div className="import-message import-message-error">{error}</div>}
    {notice && <div className="import-message import-message-success">{notice}</div>}
    <section className="panel orders-list-panel">
      <div className="panel-heading orders-toolbar-heading"><div><h2>All orders</h2><p>Latest 150 orders · filtered within your workspace</p></div><button className="primary-button" type="button" onClick={openNew}>＋ Add order</button></div>
      <div className="orders-filters">
        <input aria-label="Search order ID" placeholder="Search order ID…" value={query} onChange={(event) => setQuery(event.target.value)} />
        <select aria-label="Filter by marketplace" value={marketplaceFilter} onChange={(event) => setMarketplaceFilter(event.target.value)}>
          <option value="">All marketplaces</option>
          {marketplaces.map((marketplace) => <option key={marketplace.id} value={marketplace.id}>{marketplace.display_name}</option>)}
        </select>
        <button className="secondary-button" type="button" onClick={() => void loadOrders()}>↻ Refresh</button>
      </div>
      {loading ? <div className="small-empty">Loading orders…</div> : orders.length === 0 ? <div className="small-empty">No matching orders. Add your first order or clear the filters.</div> : <div className="orders-table-wrap">
        <table className="orders-table"><thead><tr><th>Order</th><th>Marketplace</th><th>Order date</th><th>SKU / Product</th><th>Qty</th><th>Gross amount</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{orders.map((order) => {
            const item = order.items[0];
            const skuLabel = order.items.length > 1 ? `${order.items.length} SKU lines` : item?.sku?.sku_code || item?.external_sku || "—";
            const productLabel = order.items.length > 1 ? "Multiple items" : item?.sku?.title || "Manual SKU";
            return <tr key={order.id}>
              <td><b>{order.external_order_id}</b><small>{order.items.length} item line{order.items.length === 1 ? "" : "s"}</small></td>
              <td>{order.marketplace?.display_name || "—"}</td>
              <td>{dateIndia(order.order_date)}</td>
              <td><b>{skuLabel}</b><small>{productLabel}</small></td>
              <td>{order.items.reduce((sum, line) => sum + Number(line.quantity || 0), 0)}</td>
              <td><b>{money(order.gross_amount_paise)}</b></td>
              <td><span className={`order-status order-status-${order.status}`}>{order.status.replaceAll("_", " ")}</span></td>
              <td><div className="order-actions"><button type="button" className="text-link" onClick={() => openEdit(order)} disabled={order.items.length > 1} title={order.items.length > 1 ? "Multi-item editing is not available yet" : "Edit order"}>Edit</button><button type="button" className="order-delete-button" onClick={() => void deleteOrder(order)}>Delete</button></div></td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
      <p className="orders-list-footnote">Showing up to 150 recent orders. Amounts are stored in paise and displayed in INR.</p>
    </section>
    {formOpen && <div className="order-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setFormOpen(false); }}>
      <section className="panel order-form-panel" role="dialog" aria-modal="true" aria-labelledby="order-form-title">
        <div className="panel-heading"><div><h2 id="order-form-title">{editingId ? "Edit order" : "Add new order"}</h2><p>Enter the marketplace details and one SKU line.</p></div><button className="order-modal-close" type="button" aria-label="Close form" onClick={() => setFormOpen(false)}>×</button></div>
        <form onSubmit={(event) => void saveOrder(event)}>
          <div className="order-form-grid">
            <label>Marketplace<select required value={form.marketplaceId} onChange={(event) => updateForm("marketplaceId", event.target.value)}><option value="">Select marketplace</option>{marketplaces.map((marketplace) => <option key={marketplace.id} value={marketplace.id}>{marketplace.display_name}</option>)}</select></label>
            <label>Order ID<input required value={form.orderId} onChange={(event) => updateForm("orderId", event.target.value)} placeholder="e.g. OD123456789" /></label>
            <label>Order date<input required type="date" value={form.orderDate} onChange={(event) => updateForm("orderDate", event.target.value)} /></label>
            <label>Order status<select value={form.status} onChange={(event) => updateForm("status", event.target.value)}>{Array.from(new Set([...statusOptions, form.status])).map((status) => <option key={status} value={status}>{status.charAt(0).toUpperCase() + status.slice(1)}</option>)}</select></label>
            <label className="order-form-full">SKU<select value={form.skuId} onChange={(event) => { updateForm("skuId", event.target.value); if (event.target.value) updateForm("skuText", ""); }}><option value="">Not in SKU list / enter manually</option>{skus.map((sku) => <option key={sku.id} value={sku.id}>{sku.sku_code} — {sku.title}</option>)}</select></label>
            {!form.skuId && <label className="order-form-full">Marketplace SKU / free text<input value={form.skuText} onChange={(event) => updateForm("skuText", event.target.value)} placeholder="Enter seller SKU or product reference" /></label>}
            <label>Quantity<input required type="number" min="1" step="1" value={form.quantity} onChange={(event) => updateForm("quantity", event.target.value)} /></label>
            <label>Unit price (₹)<input required type="number" min="0" step="0.01" value={form.unitPrice} onChange={(event) => updateForm("unitPrice", event.target.value)} placeholder="0.00" /></label>
          </div>
          <div className="order-form-total"><span>Order gross total</span><b>{money(Math.round(Math.max(0, Number(form.unitPrice) || 0) * 100) * Math.max(0, Number(form.quantity) || 0))}</b></div>
          <div className="order-form-actions"><button className="secondary-button" type="button" disabled={saving} onClick={() => setFormOpen(false)}>Cancel</button><button className="primary-button" type="submit" disabled={saving || marketplaces.length === 0}>{saving ? "Saving…" : editingId ? "Save changes" : "Add order"}</button></div>
        </form>
      </section>
    </div>}
  </div>;
}
