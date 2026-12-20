/* ============================================================================
   36–39 · The four balance orders (V-7.18.0).

     38 · Buyer's Balance Order           pieces still owed, PO by PO — the
                                          Consolidated copy merges an item
                                          ordered from several suppliers into
                                          one row; Detailed keeps a row each
     36 · Supplier Balance Order          pieces delivered, invoice by invoice,
                                          supplier by supplier
     37 · Item Balance Order              item by item: ordered on each open
                                          order, received, still pending
     39 · Boxes and Volume Balance Order  boxes still owed, PO by PO, with
                                          their volume and weight — or, by
                                          invoice, the boxes each delivered
                                          (V-7.18.1)

   One builder for all four, read off every purchase order and every invoice
   (the backend's /api/reports/balance-orders, or one tab of /supply-details):
   Other Reports → Balance Order shows these tables on screen, and the
   documents library, Setup → Document columns and every download build the
   same table here — so a column hidden in Setup goes from all of them.

   The table is the client's supply-details sheet: Code, GD Code, Description,
   Supplier, Unit, Pcs / Box, a column per document (its number over its date,
   grouped under one heading so the group can be hidden whole), then the
   totals. The headings sit in two rows; a fixed heading's second row is left
   blank (and drawn as one cell with it) rather than spanning down, because
   the Excel converter (lib/sheet.js) lays a sheet out row by row.
   ============================================================================ */
import { colKey } from "../docColumns.js";
import { attr, esc, num } from "./common.js";

/* `variants`: the copies a paper comes in — [key, label, file word]. The
   Buyer's: Consolidated / Detailed, over the same figures. Boxes and Volume:
   by PO / by invoice (V-7.18.1), each its own figures (`modes`) and heading
   (`groups`); Setup → Document columns shows both (`setupAll`). */
export const BALANCE_DOCS = {
  "38": { mode: "po", name: "Buyer's Balance Order", file: "Buyers_Balance_Order", group: "Pending pieces by PO",
    variants: [["consolidated", "Consolidated", "Consolidated"], ["detailed", "Detailed", "Detailed"]], consolidates: true },
  "36": { mode: "invoice", name: "Supplier Balance Order", file: "Supplier_Balance_Order", group: "Pieces delivered by invoice", bySupplier: true },
  "37": { mode: "item", name: "Item Balance Order", file: "Item_Balance_Order", group: "Pieces ordered by PO" },
  "39": { mode: "boxes", name: "Boxes and Volume Balance Order", file: "Boxes_and_Volume_Balance_Order", group: "Pending boxes by PO",
    variants: [["po", "By PO", "PO"], ["invoice", "By invoice", "Invoice"]],
    modes: { po: "boxes", invoice: "boxes_inv" }, groups: { po: "Pending boxes by PO", invoice: "Boxes delivered by invoice" },
    setupAll: true },
};
/* The copy asked for, or the paper's first; null for a paper of one copy. */
export const variantOf = (meta, v) => (meta.variants ? (meta.variants.find((x) => x[0] === v) || meta.variants[0])[0] : null);
/* Which backend figures a copy reads, and the heading over its documents. */
export const modeOf = (meta, v) => meta.modes?.[variantOf(meta, v)] || meta.mode;
const groupOf = (meta, v) => meta.groups?.[variantOf(meta, v)] || meta.group;
const variantLabel = (meta, v, i) => (meta.variants ? meta.variants.find((x) => x[0] === variantOf(meta, v))[i] : "");
/* In the order Other Reports and the documents library list them. */
export const BALANCE_NOS = ["38", "36", "37", "39"];
export const isBalanceDoc = (no) => !!BALANCE_DOCS[String(no)];

const todayISO = () => new Date().toISOString().slice(0, 10);
const dmyNum = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(s || "");
};
const int = (n) => Math.round(Number(n || 0)).toLocaleString("en-IN");

/* ---- Consolidated: one row an item, whoever it is ordered from ---------- */
const SUMS = ["total", "boxes", "volume", "net", "gross", "ordered_boxes", "recd_boxes", "pending_boxes", "recd_pcs", "pending_pcs"];
function consolidate(rows) {
  const by = new Map();
  rows.forEach((r) => {
    const k = String(r.gd || r.code || r.item_id).trim().toUpperCase();
    const e = by.get(k);
    if (!e) {
      by.set(k, { ...r, key: `c|${k}`, per_col: { ...(r.per_col || {}) }, supplier_ids: [r.supplier_id] });
      return;
    }
    Object.entries(r.per_col || {}).forEach(([c, n]) => { e.per_col[c] = (e.per_col[c] || 0) + n; });
    SUMS.forEach((f) => { if (f in r) e[f] = (e[f] || 0) + (Number(r[f]) || 0); });
    if (!e.supplier_ids.includes(r.supplier_id)) e.supplier_ids.push(r.supplier_id);
    // Packed differently by two suppliers: no single "pieces a box" to divide by.
    if (Number(e.box) !== Number(r.box)) e.mixed = true;
    if (Number(e.vol_per_box) !== Number(r.vol_per_box)) e.mixedVol = true;
    if (Number(e.net_per_box) !== Number(r.net_per_box) || Number(e.gross_per_box) !== Number(r.gross_per_box)) e.mixedWt = true;
  });
  return [...by.values()];
}

/* ---- the columns -------------------------------------------------------- */
/* Each column: h (the heading — what Setup → Document columns names it by),
   key (what a formula calls it), t (number format), v (exact value), f (as
   printed), fml (an Excel formula over the keys, or a function of the row
   giving one or nothing), sum (totalled under the table), w (on-screen width). */
function leadCols(supCode) {
  const sup = (r) => (r.supplier_ids || [r.supplier_id]).map((s) => supCode(s)).join(" + ");
  return [
    { h: "Code", key: "code", f: (r) => esc(r.code || ""), text: (r) => r.code || "", w: 100, mono: true },
    { h: "GD Code", key: "gd", f: (r) => esc(r.gd || ""), text: (r) => r.gd || "", w: 96, mono: true },
    { h: "Description", key: "desc", f: (r) => esc(r.description || ""), text: (r) => r.description || "", w: 240 },
    { h: "Supplier", key: "sup", f: (r) => esc(sup(r)), text: sup, w: 90 },
    { h: "Unit", key: "unit", t: "int", r: 1, v: (r) => r.unit || 0, f: (r) => (r.unit ? int(r.unit) : "—"), w: 64 },
    { h: "Pcs / Box", key: "boxpack", t: "int", r: 1, v: (r) => r.box || 0, f: (r) => (r.box ? int(r.box) : "—"), w: 76 },
  ];
}

function docCols(docs) {
  return docs.map((c, i) => ({
    h: `${esc(c.key)}<br>(${dmyNum(c.date)})`,
    plain: `${c.key} (${dmyNum(c.date)})`,
    // As lib/docColumns.js reads the printed heading: its text, line break dropped.
    leafText: `${c.key}(${dmyNum(c.date)})`,
    doc: c, key: `d${i}`, t: "int", r: 1, sum: true,
    v: (r) => r.per_col?.[c.key] || 0,
    f: (r) => (r.per_col?.[c.key] ? int(r.per_col[c.key]) : "—"),
  }));
}

function tailCols(mode, docs) {
  const sumDocs = () => (docs.length ? `SUM(${docs.map((_, i) => `{d${i}}`).join(",")})` : "0");
  const volbox = { h: "Vol / Box m³", key: "volbox", t: "num3", r: 1, v: (r) => r.vol_per_box || 0, f: (r) => (r.mixedVol ? "—" : num(r.vol_per_box, 3)) };
  if (mode === "item") {
    return [
      { h: "Total ordered pieces", key: "total", t: "int", r: 1, sum: true, strong: true, v: (r) => r.total, fml: sumDocs, f: (r) => int(r.total) },
      { h: "Received pieces", key: "recd", t: "int", r: 1, sum: true, v: (r) => r.recd_pcs || 0, f: (r) => int(r.recd_pcs) },
      { h: "Pending pieces", key: "pend", t: "int", r: 1, sum: true, strong: true, v: (r) => r.pending_pcs || 0, f: (r) => int(r.pending_pcs), amber: true },
      { h: "Pending boxes", key: "pendbox", t: "int", r: 1, sum: true, v: (r) => r.pending_boxes || 0, f: (r) => int(r.pending_boxes) },
      volbox,
      { h: "Pending volume m³", key: "vol", t: "num3", r: 1, sum: true, v: (r) => r.volume || 0, fml: (r) => (r.mixedVol ? null : "{pendbox}*{volbox}"), f: (r) => num(r.volume, 3) },
    ];
  }
  if (mode === "boxes") {
    return [
      { h: "Total boxes", key: "total", t: "int", r: 1, sum: true, strong: true, v: (r) => r.total, fml: sumDocs, f: (r) => int(r.total) },
      volbox,
      { h: "Volume m³", key: "vol", t: "num3", r: 1, sum: true, strong: true, v: (r) => r.volume || 0, fml: (r) => (r.mixedVol ? null : "{total}*{volbox}"), f: (r) => num(r.volume, 3) },
      { h: "Net / Box kg", key: "netbox", t: "num3", r: 1, v: (r) => r.net_per_box || 0, f: (r) => (r.mixedWt ? "—" : num(r.net_per_box, 3)) },
      { h: "Net weight kg", key: "net", t: "num3", r: 1, sum: true, v: (r) => r.net || 0, fml: (r) => (r.mixedWt ? null : "{total}*{netbox}"), f: (r) => num(r.net, 3) },
      { h: "Gross / Box kg", key: "grossbox", t: "num3", r: 1, v: (r) => r.gross_per_box || 0, f: (r) => (r.mixedWt ? "—" : num(r.gross_per_box, 3)) },
      { h: "Gross weight kg", key: "gross", t: "num3", r: 1, sum: true, v: (r) => r.gross || 0, fml: (r) => (r.mixedWt ? null : "{total}*{grossbox}"), f: (r) => num(r.gross, 3) },
    ];
  }
  return [
    // TOTAL = SUM of the document columns, as =SUM(F6:K6) in their sheet.
    { h: "Total pieces", key: "total", t: "int", r: 1, sum: true, strong: true, v: (r) => r.total, fml: sumDocs, f: (r) => int(r.total) },
    // BOXES = TOTAL / BOX — their =H6/E6, left undivided on purpose.
    { h: "Boxes", key: "boxes", t: "num", r: 1, sum: true, strong: true, v: (r) => r.boxes || 0, fml: (r) => (r.mixed ? null : "IF({boxpack}=0,0,{total}/{boxpack})"), f: (r) => num(r.boxes, 2) },
    volbox,
    { h: "Volume m³", key: "vol", t: "num3", r: 1, sum: true, v: (r) => r.volume || 0, fml: (r) => (r.mixed || r.mixedVol ? null : "{boxes}*{volbox}"), f: (r) => num(r.volume, 3) },
  ];
}

/** Everything a balance order prints — on screen or on paper.
 *  `data` is one mode's { cols, rows, totals } from the backend.
 *  opts: supCode, supplierId (only that supplier's rows), variant
 *  ("consolidated" | "detailed", Buyer's Balance Order only), subtitle. */
export function balanceSpec(no, data, opts = {}) {
  const meta = BALANCE_DOCS[String(no)];
  const supCode = opts.supCode || ((id) => id || "—");
  const variant = variantOf(meta, opts.variant);
  const mode = modeOf(meta, variant);
  const group = groupOf(meta, variant);
  let rows = (data?.rows || []).filter((r) => !opts.supplierId || r.supplier_id === opts.supplierId);
  if (meta.consolidates && variant === "consolidated") rows = consolidate(rows);
  if (meta.bySupplier) {
    const code = (r) => String(supCode(r.supplier_id) || "");
    rows = rows.map((r, i) => ({ r, i })).sort((a, b) => code(a.r).localeCompare(code(b.r)) || a.i - b.i).map((x) => x.r);
  }
  // Only the documents something is still printed under.
  const docs = (data?.cols || []).filter((c) => rows.some((r) => r.per_col?.[c.key]));
  const lead = leadCols(supCode), mid = docCols(docs), tail = tailCols(mode === "boxes_inv" ? "boxes" : mode, docs);
  const variantWord = variantLabel(meta, variant, 1);
  const byInvoice = mode === "invoice" || mode === "boxes_inv";
  return {
    no: String(no), meta, mode, group, byInvoice, variant, variantWord, rows, docs, lead, mid, tail,
    title: `${meta.name}${variantWord ? ` — ${variantWord}` : ""}`,
    subtitle: opts.subtitle || `All suppliers · ${byInvoice ? "every invoice" : "every pending order"} · as on ${dmyNum(todayISO())}`,
    section: meta.bySupplier ? (r, i) => (i === 0 || rows[i - 1].supplier_id !== r.supplier_id ? supCode(r.supplier_id) : null) : null,
  };
}

/* The cell's annotations for the Excel (lib/sheet.js). */
function cellData(c, row) {
  const bits = [];
  if (c.t) bits.push(`data-t="${attr(c.t)}"`);
  const f = typeof c.fml === "function" ? c.fml(row) : c.fml;
  if (f) bits.push(`data-f="${attr(f)}"`);
  else if (c.v) {
    const n = Number(c.v(row));
    if (Number.isFinite(n)) bits.push(`data-v="${n}"`);
  }
  return bits.length ? ` ${bits.join(" ")}` : "";
}

/** The paper: a title, a line under it, and the table. */
export function balanceHtml(spec) {
  const { lead, mid, tail, rows } = spec;
  const all = [...lead, ...mid, ...tail];
  const two = mid.length > 0;
  /* A fixed heading over a blank cell in the second heading row, drawn as one. */
  const up = two ? ' style="border-bottom:none"' : "";
  const down = ' style="border-top:none"';
  const th = (c, style = "") => `<th data-k="${attr(c.key)}"${style}>${c.h}</th>`;
  const head1 = `<tr>${lead.map((c) => th(c, up)).join("")}${two ? `<th colspan="${mid.length}">${esc(spec.group)}</th>` : ""}${tail.map((c) => th(c, up)).join("")}</tr>`;
  const head2 = two ? `<tr>${lead.map(() => `<th${down}></th>`).join("")}${mid.map((c) => th(c)).join("")}${tail.map(() => `<th${down}></th>`).join("")}</tr>` : "";
  const dataRow = (r) => `<tr>${all.map((c) => `<td class="${c.r ? "r" : ""}"${cellData(c, r)}>${c.f(r)}</td>`).join("")}</tr>`;
  /* Supplier by supplier: the supplier's name over its rows. It stops one
     cell short of the table's width — a band right across would read, to
     Setup → Document columns, as the end of every heading's reach. */
  const sec = (label) => `<tr><td class="sec" colspan="${Math.max(1, all.length - 1)}" style="border-right:none">${esc(label)}</td><td class="sec" style="border-left:none"></td></tr>`;
  const body = rows.map((r, i) => {
    const s = spec.section ? spec.section(r, i) : null;
    return `${s ? sec(s) : ""}${dataRow(r)}`;
  }).join("");
  const total = (c) => rows.reduce((a, r) => a + (Number(c.v(r)) || 0), 0);
  const fmtTotal = (c, n) => (c.t === "int" ? int(n) : num(n, c.t === "num3" ? 3 : 2));
  const foot = rows.length
    ? `<tr class="tot"><td colspan="${lead.length}">TOTAL</td>${[...mid, ...tail].map((c) => (c.sum
      ? `<td class="r" data-t="${attr(c.t)}" data-sum="${attr(c.key)}">${fmtTotal(c, total(c))}</td>`
      : "<td></td>")).join("")}</tr>`
    : "";
  const empty = rows.length ? "" : `<tr><td colspan="${all.length}" class="c">Nothing pending.</td></tr>`;
  return `<div class="title">${esc(spec.title.toUpperCase())}</div><div class="sub">${esc(spec.subtitle)}</div>`
    + `<table>${head1}${head2}${body}${empty}${foot}</table>`;
}

/** The base filename (no extension) — the tab's own name. */
export function balanceFileName(no, opts = {}) {
  const meta = BALANCE_DOCS[String(no)];
  const variant = variantLabel(meta, opts.variant, 2);
  const sup = opts.supplierId && opts.supCode ? String(opts.supCode(opts.supplierId)).replace(/[^A-Za-z0-9]+/g, "") : "";
  return [meta.file, variant, sup, todayISO()].filter(Boolean).join("_");
}

/** The builder the documents library calls: ctx.balanceOrders holds every
 *  mode (or the one being shown); ctx.balanceVariant picks the copy. With
 *  ctx.balanceAllVariants (Setup → Document columns) a paper whose copies
 *  differ (`setupAll`) prints each in turn, so every column can be chosen. */
export function balanceDoc(no, ctx) {
  const meta = BALANCE_DOCS[String(no)];
  if (ctx?.balanceAllVariants && meta.setupAll && !ctx.balanceVariant) {
    const parts = meta.variants.map(([v]) => balanceDoc(no, { ...ctx, balanceAllVariants: false, balanceVariant: v }));
    return { name: meta.file, html: parts.map((p) => p.html).join('<div style="height:18px"></div>') };
  }
  const data = ctx?.balanceOrders?.[modeOf(meta, ctx?.balanceVariant)];
  const opts = {
    supCode: ctx?.supCode, supplierId: ctx?.supplierId || "", variant: ctx?.balanceVariant, subtitle: ctx?.balanceSubtitle,
  };
  if (!data) {
    return {
      name: meta.file,
      html: `<div class="title">${esc(meta.name.toUpperCase())}</div><div class="sub">Reading every purchase order and invoice… open Other Reports → Balance Order if this stays.</div>`,
    };
  }
  const spec = balanceSpec(no, data, opts);
  return { name: balanceFileName(no, opts), html: balanceHtml(spec) };
}

/* ---- on screen: which columns Setup → Document columns has taken out ---- */
/** The heading keys as lib/docColumns.js names them, for one column. */
export function columnKeys(spec, c) {
  if (!c.doc) return [colKey(c.h)];
  const g = colKey(spec.group);
  return [g, `${g} > ${colKey(c.leafText)}`];
}

/** A spec with the columns `rules` ({ key: "hide" | "delete" }) takes out. */
export function visibleSpec(spec, rules) {
  if (!rules || !Object.keys(rules).length) return spec;
  const shows = (c) => !columnKeys(spec, c).some((k) => rules[k]);
  return { ...spec, lead: spec.lead.filter(shows), mid: spec.mid.filter(shows), tail: spec.tail.filter(shows) };
}
