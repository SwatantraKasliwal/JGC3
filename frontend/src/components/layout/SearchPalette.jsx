import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, ClipboardList, FileText, Globe, Layers, Package, Route, Search, SlidersHorizontal, Truck } from "lucide-react";
import { useAuth } from "../../auth/AuthProvider.jsx";
import { useBuyers, useInvoices, useItems, useOptions, usePoList, useSuppliers, useTransports } from "../../api/hooks.js";
import { VIEWS } from "../../lib/nav.js";
import { search } from "../../lib/search.js";

/* The search box — ⌘K / Ctrl+K. What it finds is lib/search.js; this draws it:
   a heading for each kind of thing, the papers two abreast, and the arrow keys
   running through all of it. An order or invoice picked from the suggestions
   completes the box, and its papers open up under it. */
const ICONS = { po: ClipboardList, inv: FileText, doc: FileText, supplier: Truck, buyer: Globe, transport: Route, item: Package, setting: SlidersHorizontal, page: Layers };
const VIEW_ICON = Object.fromEntries(VIEWS.map((v) => [v.id, v.icon]));
const SHORT = 5;      // rows of a kind before "Show all"

/* Who may read the order book and the invoices (backend permissions.py). */
const READS = ["home", "shipment.packing", "shipment.details", "orders.reports", "shipment.reports", "pre-shipment", "post-shipment", "reports.balance", "setup.items", "setup.parties"];

export default function SearchPalette({ onClose, go }) {
  const { has, isAdmin } = useAuth();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [full, setFull] = useState({});
  const box = useRef(null);
  const list = useRef(null);

  const posQ = usePoList(has([...READS, "orders.entry"]));
  const invQ = useInvoices(has(READS));
  const suppliers = useSuppliers().data;
  const buyers = useBuyers().data;
  const transports = useTransports().data;
  const items = useItems().data;
  const options = useOptions().data;
  const waiting = posQ.isLoading || invQ.isLoading || !suppliers || !buyers;
  const failed = posQ.isError || invQ.isError;

  const typed = useDeferredValue(q);
  const { sections, near } = useMemo(() => search({
    q: typed, views: VIEWS, has, isAdmin,
    data: { pos: posQ.data, invoices: invQ.data, suppliers, buyers, transports, items, options },
  }), [typed, has, isAdmin, posQ.data, invQ.data, suppliers, buyers, transports, items, options]);

  /* What is on screen, in order — each kind cut short until asked for. */
  const shown = useMemo(() => {
    let n = 0;
    return sections.map((s) => {
      const cut = !s.docs && s.k !== "pages" && !full[s.k] && s.rows.length > SHORT + 1;
      const rows = cut ? [...s.rows.slice(0, SHORT), { key: `more:${s.k}`, more: s.k, label: `Show all ${s.rows.length}` }] : s.rows;
      return { ...s, count: s.rows.length, rows: rows.map((r) => ({ ...r, at: n++ })) };
    });
  }, [sections, full]);
  const flat = useMemo(() => shown.flatMap((s) => s.rows), [shown]);

  useEffect(() => { setSel(0); setFull({}); list.current?.scrollTo(0, 0); }, [typed]);

  const pick = (r) => {
    if (!r) return;
    if (r.more) { setFull((f) => ({ ...f, [r.more]: true })); return; }
    if (r.fill) { setQ(r.fill); box.current?.focus(); return; }
    go(r.to);
    onClose();
  };
  const move = (d) => {
    const next = Math.max(0, Math.min(sel + d, flat.length - 1));
    setSel(next);
    list.current?.querySelector(`[data-at="${next}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const onKey = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
    if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
    // Not while the list is still catching up with the last key typed.
    if (e.key === "Enter") { e.preventDefault(); if (typed === q) pick(flat[sel]); }
  };
  useEffect(() => {
    const h = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);

  return (
    <div className="backdrop" style={{ alignItems: "flex-start" }} onClick={onClose}>
      <div className="palette" role="dialog" aria-label="Search" onClick={(e) => e.stopPropagation()}>
        <input ref={box} autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey}
          role="combobox" aria-expanded="true" aria-controls="search-list" aria-label="Search" autoComplete="off" spellCheck={false}
          aria-activedescendant={flat[sel] ? `search-${sel}` : undefined}
          placeholder="Supplier, PO or invoice number, document, item, setting…" />
        <div className="palette-list" id="search-list" role="listbox" ref={list}>
          {near && <div className="p-near">Nothing matches “{typed.trim()}”. Showing <b>{near}</b>.</div>}
          {shown.map((s) => (
            <div key={s.k} role="group" aria-label={s.title}>
              <div className="p-head"><span>{s.title}</span>{s.note && <span className="p-note">{s.note}</span>}
                {typed.trim() && !s.k.startsWith("subject") && <span className="p-count">{s.count}</span>}</div>
              <div className={s.docs ? "p-docs" : undefined}>
                {s.rows.map((r) => {
                  const Icon = (r.view && VIEW_ICON[r.view]) || ICONS[r.icon];
                  return (
                    <div key={r.key} id={`search-${r.at}`} data-at={r.at} role="option" aria-selected={r.at === sel}
                      className={`p-item${r.at === sel ? " on" : ""}${r.more ? " p-more" : ""}`}
                      onMouseMove={() => sel !== r.at && setSel(r.at)} onClick={() => pick(r)}>
                      {Icon && <Icon size={15} />}
                      <span className="p-label">{r.label}</span>
                      {r.sub && <span className="p-sub">{r.sub}</span>}
                      {r.tag && <span className={`p-tag${r.tone ? ` ${r.tone}` : ""}`}>{r.tag}</span>}
                      {r.at === sel && !s.docs && <CornerDownLeft size={13} className="p-enter" />}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          {waiting && <div className="p-empty">Loading orders and invoices…</div>}
          {!waiting && failed && <div className="p-empty">Orders or invoices could not be loaded, so they are not searched. Close this and try again.</div>}
          {!waiting && !shown.length && (
            <div className="p-empty">
              <Search size={18} />
              <div>Nothing matches “{typed.trim()}”.</div>
              <div>Try a supplier (Oswin), a PO or invoice number (6015), a document (VGM) or an item code.</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
