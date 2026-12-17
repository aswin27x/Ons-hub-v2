"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Preview = {
  fileName: string;
  fileSha256: string;
  marketplace: string;
  reportType: string;
  rowCount: number;
  validRows: number;
  errorCount: number;
  uniqueOrders: number;
  paymentRows: number;
  settlementCount: number;
  duplicateTransactions: number;
  existingTransactions: number;
  importInProgress: boolean;
  totals: { salePaise: number; refundPaise: number; feesPaise: number; netPaise: number };
  settlementNetPaise: number;
  controlDifferencePaise: number;
  errors: string[];
  warnings: string[];
  sample: { orderId: string; date: string; product: string; amountPaise: number; status: string }[];
  alreadyImported: boolean;
  existingJob: { id: string; status: string; imported_count: number; created_at: string } | null;
  canImport: boolean;
  flipkartPnl?: { periodStart: string | null; periodEnd: string | null; skuRows: number; orderRows: number } | null;
};
type ImportError = string | { message?: string; partial?: { ordersUpserted?: number; orderItemsUpserted?: number; paymentRowsUpserted?: number; settlementsUpserted?: number } };
type ImportJob = {
  id: string; file_name: string; report_type: string; status: string; row_count: number;
  imported_count: number; error_count: number; created_at: string;
  marketplaces?: { display_name: string; code: string } | null;
  error_summary?: ImportError[];
};
const money = (paise: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(paise || 0) / 100);
const dateTime = (value: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(value));
const marketplaceNames: Record<string, string> = { flipkart: "Flipkart", meesho: "Meesho", amazon: "Amazon" };
const marketplaceLabel = (value: string) => marketplaceNames[value] || value;
const reportLabel = (value: string) => value === "orders" ? "Orders report" : value === "listings" ? "Product listings" : value === "flipkart_pnl" ? "Flipkart P&L" : "Payments / settlement";
const statusLabel = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const failureSummary = (job: ImportJob) => {
  if (job.status !== "failed") return "";
  const entry = job.error_summary?.find((item): item is Exclude<ImportError, string> => typeof item !== "string" && Boolean(item.message));
  if (!entry) return "Import failed. Review the report and retry.";
  const partial = entry.partial;
  const saved = partial ? [partial.ordersUpserted, partial.orderItemsUpserted, partial.paymentRowsUpserted, partial.settlementsUpserted].reduce<number>((sum, value) => sum + Number(value || 0), 0) : 0;
  return saved > 0 ? `${entry.message} · Partial writes: ${partial?.ordersUpserted || 0} orders, ${partial?.orderItemsUpserted || 0} items, ${partial?.paymentRowsUpserted || 0} payment rows, ${partial?.settlementsUpserted || 0} settlements. Retry only after checking that another import of this file is not still running; review item and settlement rows for duplicates.` : entry.message || "Import failed.";
};

export default function ImportWorkspace() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [history, setHistory] = useState<ImportJob[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [previewing, setPreviewing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyStatus, setHistoryStatus] = useState("all");
  const [historyMarketplace, setHistoryMarketplace] = useState("all");

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const response = await fetch("/api/imports", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load import history.");
      setHistory(payload.imports || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load import history.");
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => { void loadHistory(); }, [loadHistory]);

  const filteredHistory = history.filter((job) => {
    const query = historyQuery.trim().toLowerCase();
    const matchesQuery = !query || job.file_name.toLowerCase().includes(query);
    const matchesStatus = historyStatus === "all" || job.status === historyStatus;
    const matchesMarketplace = historyMarketplace === "all" || job.marketplaces?.code === historyMarketplace;
    return matchesQuery && matchesStatus && matchesMarketplace;
  });

  async function chooseFile(nextFile: File | null) {
    setFile(nextFile);
    setPreview(null);
    setError("");
    setNotice("");
    if (!nextFile) return;
    setPreviewing(true);
    try {
      const form = new FormData();
      form.append("file", nextFile);
      const response = await fetch("/api/imports/preview", { method: "POST", body: form });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not preview this report.");
      setPreview(payload as Preview);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not preview this report.");
    } finally {
      setPreviewing(false);
    }
  }

  async function commitImport() {
    if (!file || !preview?.canImport || importing) return;
    setImporting(true);
    setError("");
    setNotice("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("fileSha256", preview.fileSha256);
      const response = await fetch("/api/imports/commit", { method: "POST", body: form });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Import failed.");
      setNotice(payload.alreadyImported ? payload.message : payload.reportType === "flipkart_pnl" ? `Flipkart P&L saved: ${payload.skuRows} SKU rows and ${payload.orderRows} order rows. Existing order and payout totals were not changed.` : `${payload.importedRows} report rows imported. ${payload.paymentRows} payment rows saved and ${payload.settlements} payout summaries updated.`);
      setPreview((current) => current ? { ...current, alreadyImported: true, canImport: false } : current);
      await loadHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setImporting(false);
    }
  }

  return <div className="imports-workspace">
    <section className="panel import-intro">
      <div>
        <div className="eyebrow">MARKETPLACE DATA</div>
        <h2>Import reports</h2>
        <p>Upload a marketplace report, review the detected rows and totals, then confirm before anything is saved.</p>
      </div>
      <div className="import-security"><span className="import-security-icon">✓</span><span><b>Duplicate file detection</b><small>Completed files are blocked. Check failed imports before retrying.</small></span></div>
    </section>

    <section className="panel import-upload-panel">
      <div className="panel-heading">
        <div><h2>Choose a report</h2><p>One file at a time · maximum 12 MB</p></div>
        <span className="import-file-types">CSV · XLSX · TXT · TSV</span>
      </div>
      <input ref={inputRef} className="import-file-input" type="file" accept=".csv,.xlsx,.xls,.txt,.tsv" onChange={(event) => void chooseFile(event.target.files?.[0] || null)} />
      <button className="import-dropzone" type="button" onClick={() => inputRef.current?.click()} disabled={previewing || importing}>
        <span className="import-upload-icon">↑</span>
        <b>{file ? file.name : "Tap to select a report"}</b>
        <small>{file ? `${(file.size / 1024).toFixed(0)} KB · tap to replace` : "Choose from your phone or computer"}</small>
      </button>
      <div className="supported-reports">
        <div><b>Flipkart</b><span>Orders CSV, payment XLSX and Profit &amp; Loss XLSX</span></div>
        <div><b>Meesho</b><span>Order Payments XLSX</span></div>
        <div><b>Amazon</b><span>Settlement TXT / TSV</span></div>
      </div>
      {previewing && <div className="import-progress">Reading the report and checking its columns…</div>}
      {error && <div className="import-message import-message-error">{error}</div>}
      {notice && <div className="import-message import-message-success">{notice}</div>}
    </section>

    {preview && <section className="panel import-preview-panel">
      <div className="panel-heading">
        <div><h2>Import preview</h2><p>{preview.fileName}</p></div>
        <span className={`import-detected ${preview.alreadyImported ? "is-duplicate" : ""}`}>{preview.alreadyImported ? "Already imported" : `${marketplaceLabel(preview.marketplace)} detected`}</span>
      </div>
      {preview.alreadyImported && <div className="import-message import-message-warning">This exact file is already marked completed. No duplicate rows will be created.</div>}
      {preview.importInProgress && <div className="import-message import-message-warning">An import of this exact file is already running. Refresh import history before retrying.</div>}
      {preview.existingTransactions > 0 && <div className="import-message import-message-warning">Some orders or payment transactions already exist. Matching records will be updated, not inserted as new copies.</div>}
      {preview.duplicateTransactions > 0 && <div className="import-message import-message-warning">Repeated order or payment keys were found inside this file. Import is blocked to prevent one transaction from overwriting another. Correct the source report and upload it again.</div>}
      <div className="import-stat-grid">
        <div><small>Report rows</small><b>{preview.rowCount.toLocaleString("en-IN")}</b></div>
        <div><small>Valid rows</small><b>{preview.validRows.toLocaleString("en-IN")}</b></div>
        <div><small>Unique orders</small><b>{preview.uniqueOrders.toLocaleString("en-IN")}</b></div>
        <div><small>Validation issues</small><b className={preview.errorCount ? "import-number-warning" : ""}>{preview.errorCount.toLocaleString("en-IN")}</b></div>
        <div><small>Duplicate rows</small><b className={preview.duplicateTransactions ? "import-number-warning" : ""}>{preview.duplicateTransactions.toLocaleString("en-IN")}</b></div>
        <div><small>Existing records</small><b>{preview.existingTransactions.toLocaleString("en-IN")}</b></div>
      </div>
      {preview.reportType === "flipkart_pnl" && preview.flipkartPnl && <div className="import-message import-message-warning">Flipkart P&amp;L report · {preview.flipkartPnl.periodStart || "start date unavailable"} to {preview.flipkartPnl.periodEnd || "end date unavailable"} · {preview.flipkartPnl.skuRows} SKU rows · {preview.flipkartPnl.orderRows} order rows. These figures will be saved in a separate report and will not alter order, payment or payout totals.</div>}
      {preview.reportType === "payments" && <div className="import-totals">
        <h3>Payment control totals</h3>
        <div className="import-total-grid">
          <div><small>Sale amount</small><b>{money(preview.totals.salePaise)}</b></div>
          <div><small>Refund amount</small><b>{money(preview.totals.refundPaise)}</b></div>
          <div><small>Fees & tax</small><b>{money(preview.totals.feesPaise)}</b></div>
          <div><small>Net settlement</small><b>{money(preview.totals.netPaise)}</b></div>
        </div>
        <div className={`import-control-check ${preview.controlDifferencePaise > 100 ? "control-failed" : "control-ok"}`}>
          <span>{preview.controlDifferencePaise > 100 ? "Control total mismatch" : "Settlement control check"}</span>
          <b>{money(preview.controlDifferencePaise)} difference</b>
          <small>{preview.controlDifferencePaise <= 100 ? "Within the ₹1.00 tolerance." : "Import is blocked until the totals reconcile."}</small>
        </div>
      </div>}
      {preview.warnings.length > 0 && <div className="import-warning-list">{preview.warnings.map((warning, index) => <p key={index}>⚠ {warning}</p>)}</div>}
      {preview.errors.length > 0 && <div className="import-error-list"><b>Rows to review</b>{preview.errors.map((item, index) => <p key={index}>{item}</p>)}</div>}
      {preview.sample.length > 0 && <div className="import-sample">
        <h3>Sample rows (first {preview.sample.length})</h3>
        <div className="import-table-wrap"><table><thead><tr><th>Order ID</th><th>Date</th><th>Product / SKU</th><th>Amount</th><th>Status</th></tr></thead><tbody>
          {preview.sample.map((row, index) => <tr key={row.orderId + index}><td>{row.orderId}</td><td>{row.date || "—"}</td><td>{row.product || "—"}</td><td>{money(row.amountPaise)}</td><td>{statusLabel(row.status)}</td></tr>)}
        </tbody></table></div>
      </div>}
      <div className="import-preview-actions">
        <button className="secondary-button" type="button" onClick={() => { setFile(null); setPreview(null); setError(""); setNotice(""); if (inputRef.current) inputRef.current.value = ""; }}>Clear preview</button>
        <button className="primary-button" type="button" onClick={() => void commitImport()} disabled={!preview.canImport || importing || previewing}>{importing ? "Importing…" : preview.alreadyImported ? "Already imported" : "Confirm & import"}</button>
      </div>
    </section>}

    <section className="panel import-history-panel">
      <div className="panel-heading"><div><h2>Import history</h2><p>Latest 30 files processed in this workspace</p></div><button className="text-link" onClick={() => void loadHistory()}>↻ Refresh</button></div>
      <div className="import-history-filters">
        <input aria-label="Search import files" placeholder="Search file name…" value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)} />
        <select aria-label="Filter import status" value={historyStatus} onChange={(event) => setHistoryStatus(event.target.value)}><option value="all">All statuses</option><option value="completed">Completed</option><option value="failed">Failed</option><option value="importing">Importing</option><option value="validating">Validating</option></select>
        <select aria-label="Filter marketplace" value={historyMarketplace} onChange={(event) => setHistoryMarketplace(event.target.value)}><option value="all">All marketplaces</option><option value="amazon">Amazon</option><option value="flipkart">Flipkart</option><option value="meesho">Meesho</option></select>
      </div>
      {loadingHistory ? <div className="small-empty">Loading import history…</div> : history.length === 0 ? <div className="small-empty">No imports yet. Your first report will appear here.</div> : filteredHistory.length === 0 ? <div className="small-empty">No import files match these filters.</div> : <div className="import-table-wrap"><table><thead><tr><th>File</th><th>Marketplace</th><th>Type</th><th>Rows</th><th>Issues</th><th>Status</th><th>Imported</th></tr></thead><tbody>
        {filteredHistory.map((job) => <tr key={job.id}><td><b>{job.file_name}</b><small>{dateTime(job.created_at)}</small>{job.status === "failed" && <small className="error-state">{failureSummary(job)}</small>}</td><td>{job.marketplaces?.display_name || "—"}</td><td>{reportLabel(job.report_type)}</td><td>{job.row_count.toLocaleString("en-IN")}</td><td>{job.error_count}</td><td><span className={`import-history-status history-${job.status}`}>{statusLabel(job.status)}</span></td><td>{job.imported_count.toLocaleString("en-IN")}</td></tr>)}
      </tbody></table></div>}
    </section>
    <p className="import-footnote">Amounts are converted to paise row by row. Original source columns are retained in raw_data. Your existing database structure and RLS policies are used as-is.</p>
  </div>;
}

