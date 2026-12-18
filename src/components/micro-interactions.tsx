"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, CheckCircle2, Command, Info, Search, X } from "lucide-react";

type ToastKind = "success" | "error" | "info";
type ToastInput = { title: string; description?: string; kind?: ToastKind };
type ToastItem = ToastInput & { id: number };
type ToastContextValue = { notify: (toast: ToastInput) => void };

const ToastContext = createContext<ToastContextValue | null>(null);
let nextToastId = 1;

export function useOnsToast() {
  const value = useContext(ToastContext);
  if (!value) throw new Error("useOnsToast must be used inside MicroInteractionsProvider");
  return value;
}

type CommandItem = { label: string; hint: string; run: () => void; key: string };

export default function MicroInteractionsProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [mounted, setMounted] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const notify = useCallback((toast: ToastInput) => {
    const id = nextToastId++;
    setToasts((current) => [...current, { ...toast, kind: toast.kind ?? "info", id }].slice(-4));
    window.setTimeout(() => setToasts((current) => current.filter((item) => item.id !== id)), 4600);
  }, []);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      } else if (event.key === "Escape") {
        setPaletteOpen(false);
      } else if (event.key === "/" && !typing) {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!paletteOpen) { setQuery(""); return; }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [paletteOpen]);

  const items = useMemo<CommandItem[]>(() => {
    if (!mounted) return [];
    const elements = Array.from(document.querySelectorAll<HTMLElement>(".nav-item, a[href]"));
    const seen = new Set<string>();
    return elements.flatMap((element, index) => {
      const label = (element.getAttribute("aria-label") || element.innerText || element.textContent || "").replace(/\s+/g, " ").trim();
      if (!label || element.closest("[data-command-palette]") || element.getAttribute("aria-disabled") === "true") return [];
      const href = element instanceof HTMLAnchorElement ? element.href : "";
      const key = href || label.toLowerCase();
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ label, hint: element instanceof HTMLAnchorElement ? "Open page" : "Navigate", key: String(index), run: () => {
        if (element instanceof HTMLAnchorElement) window.location.assign(element.href);
        else element.click();
      }}];
    });
  }, [mounted, paletteOpen]);

  const filteredItems = items.filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 8);

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      {mounted && createPortal(
        <>
          <div className="ons-toast-region" aria-live="polite" aria-relevant="additions">
            {toasts.map((toast) => {
              const Icon = toast.kind === "success" ? CheckCircle2 : toast.kind === "error" ? AlertCircle : Info;
              return (
                <div className={`ons-toast ons-toast-${toast.kind}`} key={toast.id} role={toast.kind === "error" ? "alert" : "status"}>
                  <Icon size={18} aria-hidden="true" />
                  <div className="ons-toast-copy"><b>{toast.title}</b>{toast.description && <span>{toast.description}</span>}</div>
                  <button className="ons-toast-close" aria-label="Dismiss notification" onClick={() => setToasts((current) => current.filter((item) => item.id !== toast.id))}><X size={15} /></button>
                </div>
              );
            })}
          </div>
          {paletteOpen && (
            <div className="ons-command-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPaletteOpen(false); }}>
              <section className="ons-command-panel" role="dialog" aria-modal="true" aria-label="Quick navigation" data-command-palette>
                <div className="ons-command-search"><Search size={18} /><input ref={inputRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search pages and navigation…" aria-label="Search navigation" /><kbd>ESC</kbd><button onClick={() => setPaletteOpen(false)} aria-label="Close command palette"><X size={17} /></button></div>
                <div className="ons-command-results">
                  <p className="ons-command-label">QUICK NAVIGATION</p>
                  {filteredItems.length ? filteredItems.map((item) => <button className="ons-command-item" key={item.key} onClick={() => { setPaletteOpen(false); item.run(); }}><span>{item.label}</span><small>{item.hint}</small><span className="ons-command-enter">↵</span></button>) : <div className="ons-command-empty">No matching pages found.</div>}
                </div>
                <footer><span><Command size={12} /> K</span> to open <span>ENTER</span> select <span>ESC</span> close</footer>
              </section>
            </div>
          )}
        </>,
        document.body
      )}
    </ToastContext.Provider>
  );
}
