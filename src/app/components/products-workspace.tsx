"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { timedApiFetch } from "@/lib/client-api-performance";

type Product = { id: string; title: string; brand: string | null; category: string | null; hsn_code: string | null; gst_rate: number | null; active: boolean };
type Performance = { units: number; orders: number; settled_orders: number; returned_orders: number; return_rate_pct: number | null; profit_paise: number; margin_pct: number | null; cost_missing: boolean } | null;
type CostItem = { id: string; product_id: string | null; sku_code: string; title: string; unit_cost_paise: number; packing_cost_paise: number; opening_stock: number; reorder_level: number; stock_as_of: string | null; product: Product | null; performance: Performance };
type CostForm = { unitCost: string; packingCost: string; productTitle: string };
type ListingPreview = {
  fileName: string; fileSha256: string; marketplace: string; rowCount: number; validRows: number;
  newSkus: number; existingSkus: number; productNamesToFix: number; errors: string[]; warnings: string[];
  sample: { productName: string; sku: string }[]; alreadyImported: boolean; importInProgress: boolean;
  canImport: boolean; marketplaceConfigured: boolean;
};
const money = (paise: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(paise || 0) / 100);
const rupees = (paise: number) => (Number(paise || 0) / 100).toFixed(2);

export default function ProductsWorkspace() {
  const listingInputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<CostItem[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<CostItem | null>(null);
  const [form, setForm] = useState<CostForm>({ unitCost: "", packingCost: "", productTitle: "" });
  const [listingFile, setListingFile] = useState<File | null>(null);
  const [listingPreview, setListingPreview] = useState<ListingPreview | null>(null);
  const [previewingListings, setPreviewingListings] = useState(false);
  const [importingListings, setImportingListings] = useState(false);
  const [listingError, setListingError] = useState("");
  const [listingNotice, setListingNotice] = useState("");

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

  async function chooseListing(file: File | null) {
    setListingFile(file);
    setListingPreview(null);
    setListingError("");
    setListingNotice("");
    if (!file) return;
    setPreviewingListings(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await timedApiFetch("/api/products/import/preview", { method: "POST", body: form });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not preview this listing file.");
      setListingPreview(payload as ListingPreview);
    } catch (e) {
      setListingError(e instanceof Error ? e.message : "Could not preview this listing file.");
    } finally {
      setPreviewingListings(false);
    }
  }

  async function importListings() {
    if (!listingFile || !listingPreview?.canImport || importingListings) return;
    setImportingListings(true);
    setListingError("");
    setListingNotice("");
    try {
      const form = new FormData();
      form.append("file", listingFile);
      form.append("fileSha256", listingPreview.fileSha256);
      const response = await timedApiFetch("/api/products/import", { method: "POST", body: form });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Product listing import failed.");
      setListingNotice(payload.alreadyImported ? payload.message : `Imported ${payload.importedRows} ${payload.marketplace} listings: ${payload.skusCreated} new SKUs, ${payload.skusUpdated} updated, ${payload.productsRenamed} product names corrected. Costs and existing stock were left unchanged.`);
      setListingPreview((current) => current ? { ...current, alreadyImported: true, canImport: false } : current);
      await loadItems();
    } catch (e) {
      setListingError(e instanceof Error ? e.message : "Product listing import failed.");
    } finally {
      setImportingListings(false);
    }
  }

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
    <section className="panel products-listing-import">
      <div className="panel-heading"><div><h2>Import marketplace listings</h2><p>Add product names and seller SKUs from your platform exports.</p></div><span className="import-file-types">CSV · XLS · XLSX</span></div>
      <input ref={listingInputRef} className="import-file-input" type="file" accept=".csv,.xls,.xlsx" onChange={(event) => void chooseListing(event.target.files?.[0] || null)} />
      <button className="import-dropzone" type="button" onClick={() => listingInputRef.current?.click()} disabled={previewingListings || importingListings}>
        <span className="import-upload-icon">↑</span>
        <b>{listingFile ? listingFile.name : "Choose a listings export"}</b>
        <small>{listingFile ? `${(listingFile.size / 1024).toFixed(0)} KB · select another file` : "Amazon Active Listings, Flipkart listing export, or Meesho inventory update file · one file at a time · 12 MB maximum"}</small>
      </button>
      <div className="supported-reports">
        <div><b>Amazon</b><span>Product name and seller SKU</span></div>
        <div><b>Flipkart</b><span>Listing title and seller SKU</span></div>
        <div><b>Meesho</b><span>Product name and style/variation ID</span></div>
      </div>
      <p className="orders-list-footnote">The listing name is saved as the product name and the marketplace identifier stays in the SKU field. Existing matching SKU names are corrected when they currently repeat the SKU. Costs and existing stock are not changed.</p>
      {previewingListings && <div className="import-progress">Reading listing rows and matching existing products…</div>}
      {listingError && <div className="import-message import-message-error">{listingError}</div>}
      {listingNotice && <div className="import-message import-message-success">{listingNotice}</div>}
      {listingPreview && <div className="products-listing-preview">
        <div className="panel-heading"><div><h3>Preview · {listingPreview.marketplace}</h3><p>{listingPreview.fileName}</p></div><span>{listingPreview.alreadyImported ? "Already imported" : `${listingPreview.validRows} listings`}</span></div>
        <div className="import-stat-grid">
          <div><small>New SKUs</small><b>{listingPreview.newSkus}</b></div>
          <div><small>Existing SKUs</small><b>{listingPreview.existingSkus}</b></div>
          <div><small>Product names to correct</small><b>{listingPreview.productNamesToFix}</b></div>
          <div><small>Rows to review</small><b className={listingPreview.errors.length ? "import-number-warning" : ""}>{listingPreview.errors.length}</b></div>
        </div>
        {!listingPreview.marketplaceConfigured && <div className="import-message import-message-error">This marketplace is not configured for the current workspace.</div>}
        {listingPreview.alreadyImported && <div className="import-message import-message-warning">This exact file is already imported. No duplicate rows will be created.</div>}
        {listingPreview.importInProgress && <div className="import-message import-message-warning">This exact file is already being imported. Refresh import history before retrying.</div>}
        {listingPreview.warnings.map((warning, index) => <p className="import-message import-message-warning" key={index}>{warning}</p>)}
        {listingPreview.errors.length > 0 && <div className="import-error-list"><b>Rows to review</b>{listingPreview.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}
        {listingPreview.sample.length > 0 && <div className="import-table-wrap"><table><thead><tr><th>Product name</th><th>SKU</th></tr></thead><tbody>{listingPreview.sample.map((row, index) => <tr key={`${row.sku}-${index}`}><td>{row.productName}</td><td>{row.sku}</td></tr>)}</tbody></table></div>}
        <div className="order-form-actions">
          <button className="secondary-button" type="button" onClick={() => { setListingFile(null); setListingPreview(null); setListingError(""); setListingNotice(""); if (listingInputRef.current) listingInputRef.current.value = ""; }}>Clear preview</button>
          <button className="primary-button" type="button" onClick={() => void importListings()} disabled={!listingPreview.canImport || importingListings || previewingListings}>{importingListings ? "Importing…" : "Import products"}</button>
        </div>
      </div>}
    </section>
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
            {editing.product && <label className="order-form-full">Product name<input required maxLength={500} value={form.productTitle} onChange={(event) => setForm((current) => ({ ...current, productTitle: event.target.value }))} placeholder="e.g. Red Jasper for Aquarium 1kg" /></label>}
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

