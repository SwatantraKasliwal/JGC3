import { useMemo, useState } from "react";
import { Layers, ClipboardList, FileText, Boxes, Package, Calendar, X } from "lucide-react";
import {
  Card, CardHead, Btn, Seg, Field, Input, Select, Pill, Mono, DataTable, Empty, Spinner, ErrorState,
} from "../../components/ui/index.jsx";
import { useSupplyDetails, useSuppliers } from "../../api/hooks.js";
import { todayISO } from "../../lib/format.js";
import DownloadMenu from "../../components/ui/DownloadMenu.jsx";
import { useHiddenFields, useDocColumnRules } from "../../lib/columnPrefs.js";
import { downloadDocumentExcel, downloadDocumentPDF, downloadDocumentWord } from "../../lib/docs.js";
import { BALANCE_DOCS, BALANCE_NOS, balanceSpec, visibleSpec, variantOf, modeOf } from "../../lib/docs/balance.js";

/* ============================================================================
   Other Reports → Balance Order (V-7.18.0) — four tabs, one table format.

     Buyer's Balance Order           (doc 38) what is still owed, PO by PO.
                                     Consolidated: an item ordered from several
                                     suppliers is one row; Detailed: a row each.
     Supplier Balance Order          (doc 36) what has been delivered, invoice
                                     by invoice, supplier by supplier.
     Item Balance Order              (doc 37) item by item: ordered, received,
                                     still pending.
     Boxes and Volume Balance Order  (doc 39) boxes still owed, with their
                                     volume and weight. By PO: owed on each
                                     order; by invoice: delivered on each
                                     (V-7.18.1).

   Every purchase order and every invoice is read (the backend's
   /supply-details, one mode a tab). The table and its downloads come off the
   same builder as the papers of the same names (lib/docs/balance.js), so the
   columns hidden in Setup → Document columns are left off the screen, the
   Excel, the PDF and the Word copy alike, and the files carry the tab's name.
   ============================================================================ */

const TAB_ICON = { "38": ClipboardList, "36": FileText, "37": Layers, "39": Package };

/* Setup → Items → Customise columns held item fields back from these
   registers before Document columns covered them; an unticked field still
   leaves its column off. */
const FIELD_HEAD = {
  code: "CODE", gd: "GD CODE", description: "DESCRIPTION", supplier: "SUPPLIER",
  packUnit: "UNIT", packing: "PIECE BOX", volume: "VOLUME BOX M",
};

export default function BalanceOrderPanel() {
  const [no, setNo] = useState("38");
  /* The copy each tab is showing (Consolidated / Detailed, By PO / By invoice). */
  const [picked, setPicked] = useState({});
  const [sup, setSup] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const meta = BALANCE_DOCS[no];
  const variant = variantOf(meta, picked[no]);
  const setVariant = (v) => setPicked((p) => ({ ...p, [no]: v }));
  const mode = modeOf(meta, variant);

  const suppliers = useSuppliers().data || [];
  const supCode = (id) => suppliers.find((s) => s.id === id)?.code || "—";
  const hidden = useHiddenFields();
  const docRules = useDocColumnRules();
  const rules = useMemo(() => {
    const out = {};
    hidden.forEach((f) => { if (FIELD_HEAD[f]) out[FIELD_HEAD[f]] = "hide"; });
    return { ...out, ...(docRules[no] || {}) };
  }, [hidden, docRules, no]);

  const q = useSupplyDetails({ mode, supplier_id: sup, date_from: from, date_to: to });
  const data = q.data && q.data.mode === mode ? q.data : null;
  /* A paper whose copies read different figures (Boxes and Volume: by PO, by
     invoice) loads the other copy's too, so both download from one menu. */
  const otherMode = meta.modes ? modeOf(meta, meta.variants.find(([v]) => v !== variant)[0]) : mode;
  const q2 = useSupplyDetails({ mode: otherMode, supplier_id: sup, date_from: from, date_to: to }, otherMode !== mode);
  const dataOf = (v) => {
    const m = modeOf(meta, v);
    if (m === mode) return data;
    return q2.data && q2.data.mode === m ? q2.data : null;
  };
  const ranged = !!(from || to);
  const supLabel = sup ? supCode(sup) : "All suppliers";
  const subtitle = `${supLabel} · ${ranged ? `${from || "start"} to ${to || todayISO()}`
    : (mode === "invoice" || mode === "boxes_inv" ? "every invoice" : "every pending order")} · as on ${todayISO()}`;

  const specFor = (v) => balanceSpec(no, data || { cols: [], rows: [] }, { supCode, variant: v, subtitle });
  const spec = useMemo(() => visibleSpec(specFor(variant), rules),
    [no, data, variant, rules, suppliers, subtitle]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- on screen ---- */
  const columns = useMemo(() => [...spec.lead, ...spec.mid, ...spec.tail].map((c) => ({
    key: c.key,
    w: c.w,
    align: c.r ? "r" : undefined,
    strong: c.strong,
    label: c.doc ? (
      <span style={{ display: "block", lineHeight: 1.2 }}>
        {c.doc.key}
        <span style={{ display: "block", fontSize: 10, fontWeight: 400, opacity: 0.75 }}>{c.plain.slice(c.doc.key.length).trim()}</span>
      </span>
    ) : c.h,
    render: (r) => {
      if (c.key === "sup") return <Pill>{c.text(r)}</Pill>;
      if (c.mono) return <Mono>{c.text(r)}</Mono>;
      if (c.text) return <span style={{ color: "var(--ink)", whiteSpace: "pre-line" }}>{c.text(r)}</span>;
      const v = c.f(r);
      if (v === "—") return <span style={{ color: "var(--faint)" }}>—</span>;
      return c.amber && Number(c.v(r)) ? <span style={{ color: "var(--amber-ink)" }}>{v}</span> : v;
    },
  })), [spec]);

  const footer = useMemo(() => {
    if (!spec.lead.length || !spec.rows.length) return undefined;
    const fmt = (c, n) => (c.t === "int" ? Math.round(n).toLocaleString("en-IN")
      : Number(n).toLocaleString("en-IN", { minimumFractionDigits: c.t === "num3" ? 3 : 2, maximumFractionDigits: c.t === "num3" ? 3 : 2 }));
    return [
      { v: "Total", span: spec.lead.length },
      ...[...spec.mid, ...spec.tail].map((c) => ({
        v: c.sum ? fmt(c, spec.rows.reduce((a, r) => a + (Number(c.v(r)) || 0), 0)) : "", align: "r",
      })),
    ];
  }, [spec]);

  /* ---- downloads: the paper itself (lib/docs/balance.js) ---- */
  const ctxFor = (v) => ({
    autoColumns: false, colRules: { [no]: rules }, supCode, balanceVariant: v, balanceSubtitle: subtitle,
    balanceOrders: { [modeOf(meta, v)]: dataOf(v) }, supplierId: sup,
  });
  const menu = (v) => ({
    onExcel: () => downloadDocumentExcel(no, ctxFor(v)),
    onPDF: () => downloadDocumentPDF(no, ctxFor(v)),
    onWord: () => downloadDocumentWord(no, ctxFor(v)),
  });
  const nothing = !data || !spec.rows.length;

  return (
    <div className="stack">
      <Card pad>
        <div className="stack-sm">
          <div className="row wrap" style={{ gap: 10, alignItems: "center" }}>
            <Seg options={BALANCE_NOS.map((n) => [n, BALANCE_DOCS[n].name, TAB_ICON[n]])} value={no} onChange={setNo} />
            <span className="grow" />
            {/* One set of dots, top right. A paper that comes two ways has a
                section for each: Consolidated / Detailed (Buyer's), By PO /
                By invoice (Boxes and Volume). */}
            {meta.variants
              ? <DownloadMenu name={meta.name} disabled={!data && !q2.data}
                sections={meta.variants.map(([v, label]) => ({ title: label, ...menu(v) }))} />
              : <DownloadMenu name={meta.name} disabled={nothing} {...menu(null)} />}
          </div>
          <div className="row wrap" style={{ gap: 14, alignItems: "flex-end" }}>
            {meta.variants && (
              <Field label="View">
                <Seg options={meta.variants.map(([v, label]) => [v, label])} value={variant} onChange={setVariant} />
              </Field>
            )}
            <Field label="Supplier" style={{ minWidth: "min(250px, 100%)" }}>
              <Select value={sup} onChange={(e) => setSup(e.target.value)}>
                <option value="">All suppliers</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
              </Select>
            </Field>
            <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            {ranged && (
              <Btn variant="ghost" size="sm" icon={X} onClick={() => { setFrom(""); setTo(""); }}>Clear dates</Btn>
            )}
          </div>
        </div>
      </Card>

      <Card>
        <CardHead icon={TAB_ICON[no]} title={`${spec.title} · ${spec.rows.length} row${spec.rows.length === 1 ? "" : "s"} · ${spec.docs.length} ${spec.byInvoice ? "invoice" : "PO"} column${spec.docs.length === 1 ? "" : "s"}`}>
          {ranged && <Pill tone="teal"><Calendar size={11} /> {from || "start"} → {to || todayISO()}</Pill>}
          <Pill>{supLabel}</Pill>
        </CardHead>
        {q.isLoading || (!data && !q.error) ? <Spinner label={`Working out the ${meta.name}…`} />
          : q.error ? <ErrorState error={q.error} onRetry={q.refetch} />
            : spec.rows.length
              ? <DataTable serial freeze={Math.min(3, spec.lead.length)} maxHeight={540} columns={columns} rows={spec.rows}
                rowKey={(r) => r.key || r.item_id} footer={footer} section={spec.section || undefined} />
              : (
                <Empty icon={Boxes} title={spec.byInvoice ? "No invoices in this range" : "Nothing pending"}>
                  {spec.byInvoice
                    ? "Record a packing invoice, or widen the dates and the supplier filter."
                    : "Every order for this selection has been delivered. Widen the supplier filter, or set a date range to read back the cleared orders."}
                </Empty>
              )}
      </Card>
    </div>
  );
}
