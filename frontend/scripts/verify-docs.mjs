/* Demo task — verify the export documents end to end, without a database.

     npm run verify:docs

   Builds a small demo shipment that touches every rule the papers have to get
   right, renders the documents from it with the app's own document engine, and
   checks each rule. Then, if Chrome / Chromium is installed, it opens every
   preview and every PDF in a headless browser and checks the layout: no text
   cut off in a cell, no paper wider than its content, no sheet spilling a few
   lines onto a page of its own. Every paper's Word copy is built in the same
   browser and checked against its PDF: the package opens, it says everything
   the paper says, and — with LibreOffice installed — it comes to the same
   number of pages.

   Everything it renders is written to verify-output/ — open
   verify-output/index.html to look through the previews and the PDFs
   yourself. Exit code 0 when every check passes, 1 otherwise.

   The demo shipment (invoice DEMO/2, after an earlier DEMO/1):
     · Oswin (Daman)        — pipes sized in mm and in inches ('1/2"', '1-1/4"'),
                              an 1800 mm pipe packed in BUNDLES, an M/F pipe
     · Hansa (Maharashtra)  — a PP moulded riser that has a length in the master,
                              a nylon (PA) tee, corrugated boxes in BUNDLES
     · four purchase orders; DEMO/1 already cleared part of the oldest, so DEMO/2's
       PP1509 boxes clear the rest of PO-A and part of PO-B — and never PO-D. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "verify-output");
const { createServer } = await import(path.join(ROOT, "node_modules/vite/dist/node/index.js"));

process.on("unhandledRejection", () => {});
/* The letterhead, the mark, the signature and the stamp are fetched from the
   app's own public folder, so the papers here carry them as the real ones do. */
const netFetch = globalThis.fetch;
globalThis.fetch = async (src, ...a) => {
  if (typeof src !== "string" || !src.startsWith("/")) return netFetch(src, ...a);
  return new Response(fs.readFileSync(path.join(ROOT, "public", src)));
};
const server = await createServer({
  root: ROOT, server: { middlewareMode: true }, appType: "custom", logLevel: "error",
  optimizeDeps: { noDiscovery: true, entries: [] },   // no browser bundle needed here
});
const { docCtx, poCtx } = await server.ssrLoadModule("/src/lib/docCtx.js");
const docs = await server.ssrLoadModule("/src/lib/docs.js");
const C = await server.ssrLoadModule("/src/lib/docs/common.js");
const SEQ = await server.ssrLoadModule("/src/lib/sequence.js");
const XL = await server.ssrLoadModule("/src/lib/xlsx.js");
const await_logo = await server.ssrLoadModule("/src/lib/logo.js");
await await_logo.primeLogo();
const D17 = await server.ssrLoadModule("/src/lib/docs/doc17.js");

/* ---- the demo shipment ---------------------------------------------------- */
const item = (id, o) => ({
  id, oswin: "", gl: "", pack_unit: "", barcode: `93196960${id.length}${Math.abs(id.split("").reduce((n, c) => n * 31 + c.charCodeAt(0), 7)) % 100000}`,
  hsn: "39172200", volume: 0.06, net_per_box: 10, gross_per_box: 11, bg_per_box: 0, p_per_box: 0, type_up: 0,
  sticker_mult: 1.1, sticker_round: false, sticker_rule: "pp", stickers_fixed: 0, label_spoilage: 1, uom: "PCS",
  value_mode: "piece", fob_mode: "piece", source_sheet: "", packaging_type: "Cartons", ...o,
});
const OSW = "sup-oswin", HAN = "sup-hansa";
const D = {
  suppliers: [
    { id: OSW, code: "Oswin", name: "Oswin Plastics Pvt Ltd", state: "Daman and Dadra & Nagar Haveli", gstin: "26AAACO0802H1ZY", addr: "Plot 12, Kachigam, Daman", place: "Daman", pin: "396210", gst_pct: null },
    { id: HAN, code: "Hansa", name: "Hansa Polymers", state: "Maharashtra", gstin: "27AAKFH3234K1Z8", addr: "Gala 4, Vashere, Bhiwandi", place: "Bhiwandi", pin: "421302", gst_pct: null },
  ],
  buyers: [{ id: "b1", name: "Corecomp Pty Ltd", brand: "G D Watermark", country: "Australia", curr: "USD", ship_to: "FREMANTLE", addr: "13, Tesla Link, Wangara WA 6065", order_no: "" }],
  items: [
    item("i-pp1509", { code: "PP1509", gd: "PP1509", size: "15", length: "225", packing: 400, group: '15 MM (1/2")', description: "PP 1509 P/RISER M X M\n225 X 15MM", unit_value: 9.5, unit_fob100: 0.14, supplier_id: OSW }),
    item("i-90441600", { code: "90441600", gd: "90441600", size: '1/2"', length: "600", packing: 100, group: '15 MM (1/2")', description: "90441600 P/RISER\n1/2\" X 600MM", unit_value: 21.06, unit_fob100: 0.31, supplier_id: OSW }),
    item("i-90446400", { code: "90446400", gd: "90446400", size: '1-1/4"', length: "450", packing: 100, group: '32 MM (1.1/4")', description: "90446400 P/RISER\n1-1/4\" X 450MM", unit_value: 42.48, unit_fob100: 0.63, supplier_id: OSW }),
    item("i-90448820", { code: "90448820", gd: "90448820", size: '2"', length: "1800", packing: 20, group: '50 MM (2")', description: "90448820 P/RISER\n2\" X 1800MM", unit_value: 298.8, unit_fob100: 4.17, supplier_id: OSW, packaging_type: "Bundles" }),
    item("i-pmf2524", { code: "PMF2524", gd: "PMF2524", size: "25", length: "600", packing: 50, group: "PP PIPES M/F THREADED", description: "PMF 2524 M/F RISER\n600 X 25MM", unit_value: 42.93, unit_fob100: 0.63, supplier_id: OSW }),
    item("i-pet1512", { code: "PET1512", gd: "PET1512", size: "15", length: "300", packing: 300, group: "PP Moulded", hsn: "39174000", description: "PET 1512 Full Thread Riser\n300 X 15MM", unit_value: 9.36, unit_fob100: 14.4, fob_mode: "100", supplier_id: HAN }),
    item("i-grt15", { code: "GRT15", gd: "GRT15", size: "15", length: "", packing: 540, group: "GRN Range", sticker_rule: "grn", hsn: "39174000", description: "15MM TEE", unit_value: 3.1, unit_fob100: 4.5, fob_mode: "100", supplier_id: HAN }),
    item("i-gd3", { code: "GD3", gd: "GD3", size: "570 X 368 X 178", length: "", packing: 15, group: "CORRUGATED BOXES", hsn: "48191010", description: "CORRUGATED BOX GD3", unit_value: 38, unit_fob100: 0.55, net_per_box: 8.2, gross_per_box: 8.3, supplier_id: HAN, packaging_type: "Bundles" }),
  ],
  transports: [],
};
const PO = (po, date, rows) => rows.map(([itemId, qty], i) => ({ id: `${po}-${i}`, po, date, item_id: itemId, qty, rbi: 0, buyer_id: "b1" }));
D.poLines = [
  ...PO("PO-A", "2026-01-08", [["i-pp1509", 4000], ["i-90441600", 1000]]),
  ...PO("PO-B", "2026-02-12", [["i-pp1509", 8000], ["i-90446400", 1000], ["i-pet1512", 3000]]),
  ...PO("PO-C", "2026-03-04", [["i-90448820", 200], ["i-pmf2524", 500], ["i-grt15", 5400], ["i-gd3", 300]]),
  ...PO("PO-D", "2026-04-02", [["i-pp1509", 9000]]),             // never reached by DEMO/2
];
const line = (itemId, supplierId, boxes) => ({ item_id: itemId, supplier_id: supplierId, boxes, unit_value: null, unit_fob100: null });
const ship = { exRate: "95.10", marks: "GDW", pod: "FREMANTLE", finalDest: "AUSTRALIA" };
D.invoices = [
  { id: "inv1", invoice_no: "DEMO/1", date: "2026-05-01", buyer_id: "b1", rbi: 0, serial_start: 1001, ship, vehicles: {}, step_skip: {}, packing_transports: {},
    lines: [line("i-pp1509", OSW, 5)] },                         // 2000 of PO-A's 4000 PP1509
  { id: "inv2", invoice_no: "DEMO/2", date: "2026-06-01", buyer_id: "b1", rbi: 0, serial_start: 2001, ship, vehicles: {}, step_skip: {}, packing_transports: {},
    lines: [line("i-pp1509", OSW, 10), line("i-90441600", OSW, 10), line("i-90446400", OSW, 5), line("i-90448820", OSW, 4),
      line("i-pmf2524", OSW, 4), line("i-pet1512", HAN, 10), line("i-grt15", HAN, 10), line("i-gd3", HAN, 4)] },
];

/* Which orders each invoice's boxes clear — oldest order first, invoices in
   the order they were packed. The same FIFO the server's ledger runs
   (backend/app/calc.py compute_ledger), which is what the API sends the page. */
function poLegs(invoices, poLines, items) {
  const pack = Object.fromEntries(items.map((i) => [i.id, Number(i.packing) || 1]));
  const open = {};
  [...poLines].sort((a, b) => a.date.localeCompare(b.date) || a.po.localeCompare(b.po)).forEach((r) => {
    (open[r.item_id] ||= []).push({ po: r.po, date: r.date, left: Math.ceil(r.qty / pack[r.item_id]), packaging: r.packaging || null });
  });
  [...invoices].sort((a, b) => a.date.localeCompare(b.date)).forEach((inv) => {
    inv.po_legs = {};
    inv.lines.forEach((l) => {
      let want = l.boxes;
      for (const d of open[l.item_id] || []) {
        if (want <= 0) break;
        const take = Math.min(d.left, want);
        if (take > 0) {
          d.left -= take; want -= take;
          (inv.po_legs[l.item_id] ||= []).push({ po: d.po, date: d.date, boxes: take, ...(d.packaging ? { packaging: d.packaging } : {}) });
        }
      }
    });
  });
}
poLegs(D.invoices, D.poLines, D.items);

/* The balance orders (36–39, V-7.18.0) print what /api/reports/balance-orders
   works out over every order and invoice. The demo has no API behind it, so
   the four modes are worked here the way calc.build_supply_details works them
   (oldest order first) — enough to lay the papers out and check them. */
function balanceOf(data) {
  const pack = (it) => Number(it.packing) || 0;
  const items = Object.fromEntries(data.items.map((i) => [i.id, i]));
  const supCode = (id) => data.suppliers.find((x) => x.id === id)?.code || "";
  const demands = {};
  [...data.poLines].sort((a, b) => a.date.localeCompare(b.date) || a.po.localeCompare(b.po)).forEach((r) => {
    const it = items[r.item_id]; if (!it) return;
    const ordered = Math.ceil(r.qty / (pack(it) || 1));
    (demands[r.item_id] ||= []).push({ po: r.po, date: r.date, qty: r.qty, ordered, remaining: ordered });
  });
  [...data.invoices].sort((a, b) => a.date.localeCompare(b.date)).forEach((inv) => inv.lines.forEach((l) => {
    let left = l.boxes;
    for (const d of demands[l.item_id] || []) { const t = Math.min(d.remaining, left); d.remaining -= t; left -= t; if (left <= 0) break; }
  }));
  const rank = (r) => SEQ.itemRank(items[r.item_id], supCode(r.supplier_id), undefined);
  const out = {};
  for (const mode of ["po", "invoice", "item", "boxes"]) {
    const cols = {}, rows = {};
    const put = (k, it, sup, col, date, n, d) => {
      cols[col] ||= date;
      const r = rows[k] ||= { key: k, item_id: it.id, code: it.code, gd: it.gd, description: it.description, supplier_id: sup,
        unit: Number(it.pack_unit) || 0, box: pack(it), per_col: {}, total: 0, vol_per_box: it.volume || 0,
        net_per_box: it.net_per_box || 0, gross_per_box: it.gross_per_box || 0, o: 0, rc: 0, p: 0 };
      r.per_col[col] = (r.per_col[col] || 0) + n; r.total += n;
      if (d) { r.o += d.ordered; r.rc += d.ordered - d.remaining; r.p += d.remaining; }
    };
    if (mode === "invoice") {
      data.invoices.forEach((inv) => inv.lines.forEach((l) => {
        const it = items[l.item_id]; const n = l.boxes * pack(it);
        if (it && n) put(`${l.supplier_id}|${it.id}`, it, l.supplier_id, inv.invoice_no, inv.date, n);
      }));
    } else {
      Object.entries(demands).forEach(([id, ds]) => ds.forEach((d) => {
        const it = items[id];
        if (d.remaining <= 0) return;
        const n = mode === "po" ? d.remaining * pack(it) : mode === "item" ? d.qty : d.remaining;
        put(id, it, it.supplier_id, d.po, d.date, n, d);
      }));
    }
    const list = Object.values(rows).map((r) => {
      const boxes = mode === "boxes" ? r.total : (r.box ? r.total / r.box : 0);
      const x = { ...r, boxes, volume: boxes * r.vol_per_box };
      if (mode === "boxes") Object.assign(x, { net: r.total * r.net_per_box, gross: r.total * r.gross_per_box });
      if (mode === "item") Object.assign(x, { ordered_boxes: r.o, recd_boxes: r.rc, pending_boxes: r.p, recd_pcs: r.rc * r.box, pending_pcs: r.p * r.box, volume: r.p * r.vol_per_box });
      return x;
    }).sort((a, b) => SEQ.cmpKey(rank(a), rank(b)));
    out[mode] = { mode, cols: Object.entries(cols).sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0])).map(([key, date]) => ({ key, date })), rows: list };
  }
  return out;
}

const ctxOf = (data, no = "DEMO/2") => ({
  ...docCtx({
    invoice: data.invoices.find((i) => i.invoice_no === no), items: data.items, buyers: data.buyers,
    suppliers: data.suppliers, poLines: data.poLines, transports: data.transports, invoices: data.invoices,
  }),
  balanceOrders: balanceOf(data),
});
const ctx = ctxOf(D);
const orderCtx712 = poCtx({ po: "PO-B", items: D.items, buyers: D.buyers, suppliers: D.suppliers, poLines: D.poLines, transports: D.transports });
/* Costing (35, V-7.11.0) prints what the API worked out for the invoice. The
   demo has no API behind it, so the figures are worked here the way
   calc.invoice_costing works them — enough to lay the paper out and check it. */
const COST_IN = { barcode_sheet: 20, carton_price: 56, transport: 25000, other: 50000, bank: 1500, insurance: 1200, coo: 400,
  realization_rate: 92, realization_set: true };
function costingOf(c) {
  const ls = C.L(c);
  const pcs = ls.reduce((s, r) => s + r.pieces, 0);
  const rows = ls.map((r, i) => {
    const share = pcs ? r.pieces / pcs : 0;
    const x = { line_id: `l${i}`, item_id: r.it.id, supplier_id: r.supId, supplier: r.sup?.name || "", supplier_code: r.sup?.code || "",
      gd: r.it.gd, code: r.it.code, pieces: r.pieces, boxes: r.boxes, sheets: r.sheets, purchase_rate: r.valUnit, purchase: r.valTotal,
      usd: r.fobTotal, barcode: r.sheets * COST_IN.barcode_sheet, carton: r.boxes * COST_IN.carton_price,
      commission_pct: i % 2 ? 3 : 0 };
    ["transport", "other", "bank", "insurance", "coo"].forEach((k) => { x[k] = COST_IN[k] * share; });
    x.commission = (x.purchase * x.commission_pct) / 100;
    x.total_cost = x.purchase + x.barcode + x.carton + x.transport + x.other + x.bank + x.insurance + x.coo + x.commission;
    x.sales = x.usd * COST_IN.realization_rate;
    x.profit = x.sales - x.total_cost;
    x.profit_pct = x.purchase ? (x.profit * 100) / x.purchase : 0;
    return x;
  });
  return { invoice_id: c.inv.id, container: { pieces: pcs }, inputs: COST_IN, rows };
}
ctx.costing = costingOf(ctx);

/* ---- the checks ------------------------------------------------------------ */
const results = [];
const check = (area, what, ok, detail = "") => results.push({ area, what, ok: !!ok, detail });
const text = (h) => String(h).replace(/<br\s*\/?>/g, " ").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ")
  .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/\s+/g, " ");
const html = (no, c = ctx) => docs.renderDocument(no, c);
const parts = (no, c = ctx) => docs.documentParts(no, c);
const cells = (no, c = ctx) => parts(no, c).flatMap((p) => p.sheets || (p.sheet ? [p.sheet] : []))
  .flatMap((sh) => (sh.rows || []).flat()).filter(Boolean).map((x) => (typeof x === "object" ? x.v : x)).filter((v) => v != null && v !== "");

/* Each group runs on its own: a group that throws (a rule missing outright)
   is reported as a failure and the rest still run. */
let t19 = "";
try { t19 = text(html("19")); } catch { /* reported under Renders */ }

const group = (area, fn) => {
  try { fn(); } catch (e) { check(area, "runs without error", false, e.message); }
};

// 1 · purchase orders on the supplier papers (7, 8, 9)
group("PO numbers (7, 8, 9)", () => {
const legs = ctx.inv.poLegs["i-pp1509"].map((x) => x.po);
check("PO numbers (7, 8, 9)", "PP1509's boxes clear the rest of PO-A, then PO-B", legs.join(",") === "PO-A,PO-B", legs.join(", "));
for (const no of ["7", "8", "9"]) {
  const row = text(html(no)).match(/\d+-\d+ (PO-[A-D][ ,PO\-A-D]*?) PP1509/);
  check(`PO numbers (7, 8, 9)`, `doc ${no}: PP1509 row lists PO-A, PO-B only`, row && row[1].replace(/\s/g, "") === "PO-A,PO-B", row ? row[1] : "row not found");
  check(`PO numbers (7, 8, 9)`, `doc ${no}: banner never cites PO-D`, !/PO-D/.test(text(html(no))));
}
});

// 2 · GST by the supplier's state (6, 8, 10)
/* Custom PO: the packer took PP1509 off PO-D, the newest order, instead of the
   oldest. The API's ledger sends those legs and freezes the line at PO-D's price;
   every paper must then cite PO-D for that line and bill at that price. */
group("Custom PO", () => {
const custom = JSON.parse(JSON.stringify(D));
const inv = custom.invoices[1];
inv.allocation = "custom";
const pp = inv.lines.find((l) => l.item_id === "i-pp1509");
pp.unit_value = 7.25; pp.value_mode = "piece";
pp.po_alloc = [{ po: "PO-D", boxes: 10 }];
inv.po_legs["i-pp1509"] = [{ po: "PO-D", date: "2026-04-02", boxes: 10 }];
const c = ctxOf(custom);
const row = C.L(c).find((r) => r.it.id === "i-pp1509");
check("Custom PO", "the line carries the order it was taken off", row.pos.join(",") === "PO-D", row.pos.join(", "));
check("Custom PO", "the line bills at the price that order agreed", row.valUnit === 7.25, String(row.valUnit));
check("Custom PO", "its carton serials are not disturbed", row.range === C.L(ctx).find((r) => r.it.id === "i-pp1509").range, row.range);
["7", "8", "9"].forEach((no) => {
  const t = text(html(no, c));
  const m = t.match(/\d+-\d+ (PO-[A-D][ ,PO\-A-D]*?) PP1509/);
  check("Custom PO", `doc ${no}: PP1509 row lists PO-D only`, m && m[1].replace(/\s/g, "") === "PO-D", m ? m[1] : "row not found");
  check("Custom PO", `doc ${no}: the banner cites PO-D`, /PO-D/.test(t));
});
// The orders the other lines cleared stay as they were.
check("Custom PO", "another line's order is untouched", C.L(c).find((r) => r.it.id === "i-90441600").pos.join(",") === "PO-A");
// Nothing is thrown by any paper raised from a Custom PO invoice.
Object.keys(docs.DOC_META).forEach((no) => {
  if (docs.isPoDoc?.(no)) return;
  try { html(no, c); } catch (e) { check("Custom PO", `doc ${no} renders`, false, e.message); }
});
check("Custom PO", "every invoice paper renders", true);
});

/* A plain pipe, then its PH twin — the plain one is cut to inches up to 25 MM
   and is the longer of the two, which is what used to put it second. */
group("Plain then PH", () => {
const A = "Plain then PH";
const want = [["PE2524", "25", "610"], ["PE2524PH", '1"', "600"], ["PE2548", "25", "1220"], ["PE2548PH", '1"', "1200"],
  ["PE3212", "32", "300"], ["PE3212PH", '1-1/4"', "300"]];
const set = JSON.parse(JSON.stringify(D));
const order = [3, 0, 5, 1, 4, 2];
set.items = order.map((n) => want[n]).map(([gd, size, length]) => item(`i-${gd}`, {
  code: gd.endsWith("PH") ? `9044${gd.slice(2, 6)}` : gd, gd, size, length, packing: 10, group: size.startsWith("1-") || size === "32" ? '32 MM (1.1/4")' : '25 MM (1")',
  description: `${gd} P/RISER M X M`, unit_value: 9, unit_fob100: 0.2, supplier_id: OSW,
}));
set.poLines = PO("PO-Z", "2026-01-08", set.items.map((x) => [x.id, 100]));
set.invoices = [{ ...set.invoices[1], lines: set.items.map((x) => line(x.id, OSW, 2)) }];
poLegs(set.invoices, set.poLines, set.items);
const c = ctxOf(set), o = poCtx({ po: "PO-Z", items: set.items, buyers: set.buyers, suppliers: set.suppliers, poLines: set.poLines, transports: [] });
const gds = want.map((w) => w[0]);
check(A, "invoice lines", C.L(c).map((r) => r.it.gd).join() === gds.join(), C.L(c).map((r) => r.it.gd).join());
check(A, "order lines", C.orderAgg(o).map((r) => r.it.gd).join() === gds.join(), C.orderAgg(o).map((r) => r.it.gd).join());
/* And as printed: wherever a paper lists the goods by GD code, in that order. */
let listed = 0;
Object.keys(docs.DOC_META).forEach((no) => {
  const t = text(html(no, docs.isPoDoc(no) ? o : c));
  const hits = gds.map((g) => [...t.matchAll(new RegExp(`\\b${g}\\b`, "g"))].map((m) => m.index));
  if (hits.some((x) => !x.length)) return;
  listed += 1;
  // A paper of several tabs names a plain pipe on each (its code is its GD
  // code) and a PH pipe, coded otherwise, on the last — where both are listed.
  const at = hits.map((x) => x[x.length - 1]);
  check(A, `doc ${no} prints them in order`, at.every((x, i) => !i || at[i - 1] < x), at.join(", "));
});
check(A, "the papers that list goods were all looked at", listed >= 15, String(listed));
});

/* Papers go by their names: no number heads one, names a file or a tab. */
group("No numbers", () => {
const A = "No numbers";
const o = poCtx({ po: "PO-B", items: D.items, buyers: D.buyers, suppliers: D.suppliers, poLines: D.poLines, transports: D.transports });
check(A, "the Buyers Order is gone", !docs.DOC_META["1"] && !docs.PO_DOCS.includes("1") && !docs.hasBuilder("1"));
const files = {};
Object.keys(docs.DOC_META).forEach((no) => {
  const c = docs.isPoDoc(no) ? o : ctx;
  const title = /<div class="title">([^<]*)/.exec(html(no, c))?.[1] || "";
  check(A, `doc ${no}: its heading`, !/^\s*\d/.test(title), title);
  const file = docs.documentFilename(no, c);
  check(A, `doc ${no}: its file name`, !/^Doc_|^\d/.test(file) && !new RegExp(`_${no}(_|$)`).test(file.replace(/_(PO-B|DEMO-2)$/, "")), file);
  (files[file] ||= []).push(no);
});
const shared = Object.entries(files).filter(([, nos]) => nos.length > 1);
check(A, "no two papers are saved under one name", !shared.length, JSON.stringify(shared));
const tabs = docs.DOC_GROUPS.flatMap((g) => g.docs).map(docs.docFullTitle);
check(A, "no tab is named by a number", tabs.every((t) => !/\d/.test(t)), tabs.join(", "));
});

group("Transporter", () => {
const renamed = JSON.parse(JSON.stringify(D));
const inv = renamed.invoices[1];
inv.vehicles = { [OSW]: { vehicleNo: "MH04", transportId: "t1", transportName: "OLD NAME", source: "Daman", dest: "Nhava Sheva" } };
renamed.transports = [{ id: "t1", name: "NEW NAME", transport_id: "27ABC", supplier_id: OSW, supplier_ids: [OSW] }];
const c = docCtx({ invoice: inv, items: renamed.items, buyers: renamed.buyers, suppliers: renamed.suppliers, poLines: renamed.poLines, transports: renamed.transports, invoices: renamed.invoices });
check("Transporter", "a renamed transporter prints renamed", C.transportInfo(c, OSW).name === "NEW NAME", C.transportInfo(c, OSW).name);
renamed.transports = [];
const gone = docCtx({ invoice: inv, items: renamed.items, buyers: renamed.buyers, suppliers: renamed.suppliers, poLines: renamed.poLines, transports: [], invoices: renamed.invoices });
check("Transporter", "one since removed from Setup keeps the name on the invoice", C.transportInfo(gone, OSW).name === "OLD NAME", C.transportInfo(gone, OSW).name);
});

group("GST (6, 8, 10)", () => {
const h8 = html("8");
const fig = (label) => Number((h8.match(new RegExp(`>${label.replace(/[()%]/g, "\\$&")}</td>\\s*<td[^>]*data-v="([\\d.]+)"`)) || [])[1]);
const val = (sup) => C.L(ctx).filter((r) => r.supId === sup).reduce((n, r) => n + r.valTotal, 0);
const vO = val(OSW), vH = val(HAN);
const igst = Math.round(vO * 0.18), cgst = Math.round(vH * 0.09);
check("GST (6, 8, 10)", "doc 8: CGST @ 9% and SGST @ 9% on Hansa (Maharashtra)", fig("CGST @ 9%") === cgst && fig("SGST @ 9%") === cgst, `CGST ${fig("CGST @ 9%")} / SGST ${fig("SGST @ 9%")}, expected ${cgst} each`);
check("GST (6, 8, 10)", "doc 8: IGST @ 18% on Oswin (Daman)", fig("IGST @ 18%") === igst, `IGST ${fig("IGST @ 18%")}, expected ${igst}`);
check("GST (6, 8, 10)", "doc 8: INV VALUE = goods + all three", Math.abs(fig("INV VALUE") - (vO + vH + igst + 2 * cgst)) < 1, `${fig("INV VALUE")}`);
const ew = C.ewaySupplierDocs(ctx);
const ewOf = (sid) => text(ew.find((d) => d.supplierId === sid).html);
check("GST (6, 8, 10)", "doc 10: Hansa e-way charges CGST 9 + SGST 9, no IGST", /9\.00 9\.00 0\.00 0\.00/.test(ewOf(HAN)));
check("GST (6, 8, 10)", "doc 10: Oswin e-way charges IGST 18 only", /0\.00 0\.00 18\.00 0\.00/.test(ewOf(OSW)));
check("GST (6, 8, 10)", "doc 6 rule: Hansa → CGST + SGST, Oswin → IGST",
  C.supplierTax(ctx, HAN).terms === "CGST @ 9% + SGST @ 9%" && C.supplierTax(ctx, OSW).terms === "IGST @ 18%");
});

// 3 · no length on the PLASTIC (PP) / (PA) moulded fittings (18, 19, 20, 31, 32)
group("Length column", () => {
const moulded = (bands) => bands.filter((b) => ["ppm", "grn"].includes(b.key));
check("Length column", "doc 18/31 bands: moulded fittings carry no LEN", moulded(C.invoiceBands(ctx)).every((b) => !b.len));
check("Length column", "doc 19/20/32 bands: moulded fittings carry no LEN", moulded(C.packingBands(ctx)).every((b) => !b.len));
// V-7.10.1: the PP pipes print their length on 17, 18 and 19 by sea; 31 still prints none.
check("Length column", "17, 18, 19 give the PP pipes a LEN column; the shared default does not", C.packingBands(ctx, false, { pipeLen: true }).some((b) => b.len) && C.invoiceBands(ctx, undefined, { pipeLen: true }).some((b) => b.len) && C.packingBands(ctx).every((b) => !b.len) && C.invoiceBands(ctx).every((b) => !b.len));
// V-7.13.0: the commercial invoice (31) and the buyer's packing list (32) give Oswin's pipes their length too.
check("Length column", "docs 18, 19, 31 and 32 print LEN (MM) for the pipes", ["18", "19", "31", "32"].every((no) => /LEN \(MM\)/.test(html(no))), ["18", "19", "31", "32"].filter((no) => !/LEN \(MM\)/.test(html(no))).join(", "));
check("Length column", "doc 19: PET1512 prints no 300 length", /PET1512 15 300 /.test(t19) && !/PET1512 15 300 300/.test(t19), "PET1512 → size 15, then Qty/Ctn 300");
});

// 4 · bundles in brackets (19)
group("Bundles (19)", () => {
check("Bundles (19)", "the 1800 mm pipe in bundles shows (BUNDLES) beside its length", t19.includes("1800 (BUNDLES)"));
check("Bundles (19)", "corrugated boxes show (BUNDLES) beside the size", t19.includes("570 X 368 X 178 (BUNDLES)"));
check("Bundles (19)", "Excel carries the same", cells("19").includes("1800 (BUNDLES)"));
});

// 4a · packaging by length, and a line's own packaging (V-7.10.2)
group("Packaging (V-7.10.2)", () => {
const A = "Packaging (V-7.10.2)";
/* The 1800 mm riser as cartons in the master: only the rule, a line or its
   order can put it in bundles. */
const base = JSON.parse(JSON.stringify(D));
base.items.find((i) => i.id === "i-90448820").packaging_type = "Cartons";
const ctxWith = (data, packRule) => docCtx({
  invoice: data.invoices.find((i) => i.invoice_no === "DEMO/2"), items: data.items, buyers: data.buyers,
  suppliers: data.suppliers, poLines: data.poLines, transports: data.transports, invoices: data.invoices, packRule,
});
const t = (c, no = "19") => text(html(no, c));
const RULE = [{ type: "Bundle", above_mm: 1000 }];
const plain = t(ctxWith(base, null));
check(A, "no rule, item in cartons: no (BUNDLES) by the 1800 mm riser", !plain.includes("1800 (BUNDLES)"));
check(A, "rule Bundle above 1000 mm: (BUNDLES) by the 1800 mm riser on the packing list (19)", t(ctxWith(base, RULE)).includes("1800 (BUNDLES)"));
// V-7.13.0: only the pre-shipment packing lists say so — never an invoice, nor the buyer's copy.
check(A, "…and on no invoice (17, 18, 31) nor the buyer's packing list (32)", ["17", "18", "31", "32"].every((no) => !t(ctxWith(base, RULE), no).includes("(BUNDLES)")),
  ["17", "18", "31", "32"].filter((no) => t(ctxWith(base, RULE), no).includes("(BUNDLES)")).join(", "));
check(A, "rule above 2000 mm: the 1800 mm riser stays in cartons", !t(ctxWith(base, [{ type: "Bundle", above_mm: 2000 }])).includes("1800 (BUNDLES)"));
check(A, "Cartons above 1000 mm beats the item's Bundles", !t(ctxWith(D, [{ type: "Cartons", above_mm: 1000 }])).includes("1800 (BUNDLES)") && t(ctxWith(D, null)).includes("1800 (BUNDLES)"));
const two = [{ type: "Bundle", above_mm: 1000 }, { type: "Demo pack", above_mm: 1500 }];
check(A, "two lengths: the 1800 mm riser passes both and goes in the longer one's type (Demo pack)", !t(ctxWith(base, two)).includes("1800 (BUNDLES)") && C.L(ctxWith(base, two)).find((r) => r.it.id === "i-90448820")?.it.packType === "Demo pack");
check(A, "…a type that is not a bundle counts with the cartons", C.packageCounts(C.L(ctxWith(base, two))).bundles === 4);
check(A, "two lengths: Bundle reaches it when Demo pack starts above it", t(ctxWith(base, [{ type: "Bundle", above_mm: 1000 }, { type: "Demo pack", above_mm: 2000 }])).includes("1800 (BUNDLES)"));
check(A, "pieces under the limit are untouched by the rule", t(ctxWith(base, RULE)).includes("PET1512 15 300") && !t(ctxWith(base, RULE)).includes("15 (BUNDLES)"));
const lc = C.L(ctxWith(base, RULE));
const counts = C.packageCounts(lc);
check(A, "rule: the riser's 4 boxes count as HDP bundles with the corrugated boxes", counts.bundles === 8, JSON.stringify(counts));
check(A, "package words follow the rule", C.packagesMade(lc).includes("8 HDP BUNDLES"), C.packagesMade(lc));
// A line's own choice beats the rule.
const own = JSON.parse(JSON.stringify(base));
own.invoices.find((i) => i.invoice_no === "DEMO/2").lines.find((l) => l.item_id === "i-90448820").packaging = "Demo pack";
check(A, "a line set to another type (Demo pack) prints no (BUNDLES) despite the rule", !t(ctxWith(own, RULE)).includes("1800 (BUNDLES)"));
check(A, "…and counts as a carton", C.packageCounts(C.L(ctxWith(own, RULE))).bundles === 4);
const boxLine = JSON.parse(JSON.stringify(D));
boxLine.invoices.find((i) => i.invoice_no === "DEMO/2").lines.find((l) => l.item_id === "i-gd3").packaging = "Cartons";
boxLine.items.find((i) => i.id === "i-gd3").packaging_type = "Cartons";
check(A, "corrugated boxes set to Carton on the line count as cartons", C.packageCounts(C.L(ctxWith(boxLine, null))).bundles === 4);
// The order's choice reaches the invoice that clears it.
const viaPo = JSON.parse(JSON.stringify(base));
viaPo.poLines.find((r) => r.item_id === "i-90448820").packaging = "Bundle";
poLegs(viaPo.invoices, viaPo.poLines, viaPo.items);
check(A, "a Bundle picked on the order prints on the invoice that clears it", t(ctxWith(viaPo, null)).includes("1800 (BUNDLES)"));
check(A, "…unless the invoice line says Carton", (() => {
  const x = JSON.parse(JSON.stringify(viaPo));
  x.invoices.find((i) => i.invoice_no === "DEMO/2").lines.find((l) => l.item_id === "i-90448820").packaging = "Cartons";
  return !t(ctxWith(x, null)).includes("1800 (BUNDLES)");
})());
check(A, "the Excel follows the rule too", cells("19", ctxWith(base, RULE)).includes("1800 (BUNDLES)"));
check(A, "every invoice paper still renders with a rule in force",
  ["17", "18", "19", "20", "21", "22", "26", "31", "32", "33"].every((no) => { try { return !!html(no, ctxWith(base, RULE)); } catch { return false; } }));
});

// 4b · the HS code table on the shipping instructions (26)
group("HS code table (26)", () => {
const t26 = text(html("26"));
const hs = C.siHsnTable(C.L(ctx));
check("HS code table (26)", "a line per HS code, under its heading", /HS CODE DESCRIPTION PACKAGES GROSS WEIGHT TOTAL CBM/.test(t26) && hs.length === 3, hs.map((x) => x.hsn).join(", "));
check("HS code table (26)", "packages add up to the shipment", hs.reduce((n, x) => n + x.packages, 0) === C.L(ctx).reduce((n, r) => n + r.boxes, 0));
// 616.2 kg as packed, brought to the nearest 100 kg (V-7.12.0).
check("HS code table (26)", "grand total printed", /Grand Total 57 600\.000 3\.42/.test(t26), (t26.match(/Grand Total[^A-Z]*/) || [""])[0]);
check("HS code table (26)", "Excel carries it", cells("26").includes("Grand Total"));
});

// 4c · where the goods were made, on the letter to the CHA (22)
group("Made in (22)", () => {
check("Made in (22)", "outside Maharashtra by town, Maharashtra by state, last", /Goods manufactured in Daman & Maharashtra/.test(text(html("22"))), (text(html("22")).match(/Goods manufactured in [^0-9]*/) || [""])[0]);
const only = (sid) => docCtx({ invoice: D.invoices[1], items: D.items, buyers: D.buyers, suppliers: D.suppliers, poLines: D.poLines, transports: D.transports, invoices: D.invoices, supplierId: sid });
check("Made in (22)", "one supplier's letter names its own place only", C.madeIn(only(OSW)) === "Daman" && C.madeIn(only(HAN)) === "Maharashtra", `${C.madeIn(only(OSW))} / ${C.madeIn(only(HAN))}`);
});

// 4d · figures are figures, on every paper
group("Figures", () => {
  /* A rate that does not go into the paisa evenly: what is left over is nothing,
     and prints as nothing. */
  const odd = JSON.parse(JSON.stringify(D));
  odd.invoices[1].ship.exRate = "95.17";
  odd.items.forEach((i) => { i.unit_fob100 = i.unit_fob100 * 1.0137; });
  const oc = ctxOf(odd);
  Object.keys(docs.DOC_META).forEach((no) => {
    const t = text(html(no, docs.isPoDoc(no) ? ctx : oc));
    const bad = (t.match(/-0\.0+(?![0-9])|\bNaN\b|\bundefined\b|\[object|Infinity/g) || []);
    check("Figures", `doc ${no}: no "-0.00", NaN or undefined`, !bad.length, bad.slice(0, 3).join(", "));
  });
});

// 5 · break-up of weights on every sea list (19) — V-7.18.3; before, only with corrugated boxes
group("Weight break-up (19)", () => {
const G5 = "Weight break-up (19)";
check(G5, "with corrugated boxes: break-up printed", /BREAK-UP OF WEIGHTS/.test(t19) && cells("19").includes("BREAK-UP OF WEIGHTS"));
const noBox = JSON.parse(JSON.stringify(D));
noBox.invoices[1].lines = noBox.invoices[1].lines.filter((l) => l.item_id !== "i-gd3");
const ctxNoBox = ctxOf(noBox);
const tNo = text(html("19", ctxNoBox));
check(G5, "without corrugated boxes: break-up printed too", /BREAK-UP OF WEIGHTS/.test(tNo) && cells("19", ctxNoBox).includes("BREAK-UP OF WEIGHTS"));
const foot = tNo.slice(tNo.indexOf("BREAK-UP OF WEIGHTS"));
check(G5, "a line only for the materials on the invoice", !/CORRUGATED BOXES/.test(foot), foot.slice(0, 200));
/* The lines add up to the list's TOTAL WEIGHTS, net and gross, to the gram. */
const rowsNo = C.L(ctxNoBox);
const fam = (keys) => rowsNo.filter((r) => keys.includes(C.familyOf(r.it)));
const net = C.PL_WEIGHTS.reduce((a, [, k]) => a + C.sum(fam(k), "netTotal"), 0);
const gross = C.PL_WEIGHTS.reduce((a, [, k]) => a + C.sum(fam(k), "grossTotal"), 0);
check(G5, "break-up lines add up to TOTAL WEIGHTS",
  Math.abs(net - C.sum(rowsNo, "netTotal")) < 1e-6 && Math.abs(gross - C.sum(rowsNo, "grossTotal")) < 1e-6
    && foot.includes(C.wbFixed(C.sum(rowsNo, "netTotal"), 3)), `${net} / ${C.sum(rowsNo, "netTotal")}`);
});

// 6 · BL annexure sizes (24)
group("BL annexure (24)", () => {
const bla = C.bla24Rows(ctx).filter((b) => b.kind === "tbl").flatMap((b) => b.rows.map((r) => r.map((c) => c[0]).join(" | ")));
const bores = bla.filter((l) => l.startsWith("SIZE"));
check("BL annexure (24)", "inch sizes read as their bore (1/2\" → 15MM, 1-1/4\" → 32MM)",
  bores.includes("SIZE : 15MM (1/2”) X ASSORTED LENGTHS | 5000") && bores.includes("SIZE : 32MM (1-1/4”) X 450MM | 500"), bores.join(" / "));
check("BL annexure (24)", "M/F pipes carry their inch too", bores.includes("SIZE : 25MM (1”) X 600MM | 200"));
// V-7.13.1: a size in one length names it, more than one is assorted; the inch hyphenated (1-1/4”).
check("BL annexure (24)", "one length named, several assorted", bores.includes("SIZE : 50MM (2”) X 1800MM | 80") && bores.includes("SIZE : 15MM (1/2”) X ASSORTED LENGTHS | 5000"));
check("BL annexure (24)", "no inch written with a point (1.1/2)", !bores.some((l) => /\d\.\d\/\d/.test(l)));
check("BL annexure (24)", "no made-up sizes (12MM, 114MM …)", !bores.some((l) => /SIZE : (1|2|12|34|112|114)MM/.test(l)));
const pipePcs = C.L(ctx).filter((r) => ["mxm", "mxf"].includes(C.familyOf(r.it))).reduce((n, r) => n + r.pieces, 0);
check("BL annexure (24)", "pieces by bore add up to the pipes invoiced", bores.reduce((n, l) => n + Number(l.split(" | ")[1]), 0) === pipePcs, `${pipePcs} pcs`);
check("BL annexure (24)", "descriptions on one line", !bla.some((l) => l.includes("\n")));
});

// 6b · Groups & order (V-7.12.3): group by group, sub-group by sub-group —
//      Oswin's BST pipes, then its M/F pipes, then the fittings, the nylon and
//      the boxes, each under its own heading
group("Groups & order", () => {
const G = "Groups & order";
const gds = C.L(ctx).map((r) => r.it.gd);
const at = (gd) => gds.indexOf(gd);
check(G, "PMF2524 follows every BST pipe, ahead of Hansa",
  at("PMF2524") > Math.max(at("PP1509"), at("90441600"), at("90446400"), at("90448820")) && at("PMF2524") < at("PET1512"), gds.join(", "));
check(G, "the pipes, the PP fittings, the nylon, then the boxes",
  at("PMF2524") < at("PET1512") && at("PET1512") < at("GRT15") && at("GRT15") < at("GD3"), gds.join(", "));
const heads = C.L(ctx).filter((r) => r.blockHead).map((r) => r.blockHead);
const PIPES = "PP Extruded Pipes – BST, M/F";
check(G, "each group and sub-group opens under its own heading", heads.join(" | ") === [`${PIPES} · BST`, `${PIPES} · M/F`, "PP Moulded Fittings",
  "Nylon Moulded Fittings", "Printed Paper Labels, Corrugated Boxes, Self Adhesive Tapes · Corrugated Boxes"].join(" | "), heads.join(" | "));
const t7 = text(html("7"));
check(G, "doc 7 rules a band in for the M/F block", /· M\/F \d+-\d+ PO-C PMF2524/.test(t7), (t7.match(/.{60}PMF2524/) || [""])[0]);
check(G, "the order's purchase sheet heads the M/F block too", text(html("4")).includes(`${PIPES} · M/F`));
const osw6 = C.supplierPoDocs(ctx).find((d) => d.supplierId === OSW)?.sheets.map((sh) => sh.name) || [];
check(G, "doc 6 gives the M/F pipes an annexure of their own", osw6.some((n) => /M F/.test(n)) && osw6.some((n) => /BST/.test(n)), osw6.join(" / "));
const one = JSON.parse(JSON.stringify(D));
one.invoices[1].lines = one.invoices[1].lines.filter((l) => l.item_id === "i-pp1509" || l.item_id === "i-90441600");
check(G, "a paper that is all one block prints no headings", C.L(ctxOf(one)).every((r) => !r.blockHead));
const flat = SEQ.defaultLayout(D.suppliers).map((g) => (g.name === PIPES ? { ...g, parts: [] } : g));
const merged = docCtx({ invoice: D.invoices[1], items: D.items, buyers: D.buyers, suppliers: D.suppliers, poLines: D.poLines,
  transports: D.transports, invoices: D.invoices, layout: flat });
check(G, "with the sub-groups removed, M/F sorts back in by bore", C.L(merged).filter((r) => r.blockHead).every((r) => !r.blockHead.endsWith("· M/F"))
  && C.L(merged).map((r) => r.it.gd).indexOf("PMF2524") < C.L(merged).map((r) => r.it.gd).indexOf("90446400"));
const kiranFirst = SEQ.defaultLayout(D.suppliers).map((g) => (g.name === "PP Moulded Fittings" ? { ...g, sort: "size" } : g));
check(G, "a layout handed in is the one the papers follow", C.L(docCtx({ invoice: D.invoices[1], items: D.items, buyers: D.buyers, suppliers: D.suppliers,
  poLines: D.poLines, transports: D.transports, invoices: D.invoices, layout: kiranFirst })).length === C.L(ctx).length);
});

// 6c · carton serials, once allotted, stay with their line
group("Locked serials", () => {
const locked = JSON.parse(JSON.stringify(D));
const inv = locked.invoices[1];
let next = 2001;
inv.lines.forEach((l) => { l.serial_from = next; next += l.boxes; });
const range = (c, gd) => C.L(c).find((r) => r.it.gd === gd)?.range;
const before = range(ctxOf(locked), "90446400");
inv.lines = inv.lines.filter((l) => l.item_id !== "i-90441600");     // the supplier could not send it
const c2 = ctxOf(locked);
check("Locked serials", "removing a line leaves the next line's cartons where they were", range(c2, "90446400") === before, `${before} → ${range(c2, "90446400")}`);
check("Locked serials", "PP1509 keeps 2001-2010", range(c2, "PP1509") === "2001-2010");
const m = C.ciMarks(c2, C.L(c2));
check("Locked serials", "the marks still run to the last carton allotted", m.start === 2001 && m.end === next - 1, `${m.start}-${m.end}`);
check("Locked serials", "doc 7 prints the kept range", text(html("7", c2)).includes(before));
});

// 7 · the one-page declarations are laid out as full A4 sheets (13–16)
group("A4 declarations", () => {
for (const no of ["13", "14", "15", "16"]) check("A4 declarations", `doc ${no} is set as a full A4 page`, /class="(evd|dl just) a4[ "]/.test(html(no)));
});

// 8 · by air (V-7.5.0) — Docs/JG_Air_Docs
const AIR = JSON.parse(JSON.stringify(D));
AIR.invoices[1].ship = {
  ...AIR.invoices[1].ship, mode: "air", awbNo: "232-19269504", awbDate: "2026-11-09", airline: "Malaysia Airlines",
  flights: [{ no: "MH195", date: "2026-11-11" }, { no: "MH 127", date: "2026-11-13" }], terms: "CFR PERTH", freight: "352.50",
  skids: "2", skidWt: "16.6", dims: "40 X 40 X 40 CMS", pol: "SAHAR AIR CARGO, MUMBAI (INDIA)", pod: "PERTH",
  // Left over from a sea draft of the same invoice: none of it may print by air.
  container: "OOCU0793142", seal: "SEAL-LEFTOVER", blNo: "BL-LEFTOVER", vessel: "VESSEL-LEFTOVER",
};
const airCtx = ctxOf(AIR);
const M = await server.ssrLoadModule("/src/lib/modes.js");
/* Costing (35) — Post Shipment's last entry (V-7.11.0). */
group("Costing (35)", () => {
const A = "Costing (35)";
check(A, "it closes the Post Shipment list", docs.DOC_GROUPS.find((g) => g.k === "POST").docs.slice(-1)[0] === "35");
check(A, "it is in every mode", M.docInMode("35", "air") && M.docInMode("35", "water") && M.docInMode("35", "land"));
const h = html("35");
const t = text(h);
const order = C.L(ctx).map((r) => r.it.gd);
const at = order.map((g) => t.indexOf(` ${g} `));
check(A, "every invoice line, in commercial-invoice order", at.every((x, i) => x >= 0 && (!i || at[i - 1] < x)), at.join(", "));
check(A, "the total row", /TOTAL/.test(t));
check(A, "the realisation rate, not a fixed exchange rate", /Realisation @ ₹92\.00/.test(t) && !/Rate @ Rs/.test(t));
check(A, "the working stays live in Excel", /data-f="\{sales\}-\{cost\}"/.test(h) && /data-f="\{pcs\}\*/.test(h) && /data-sum="cost"/.test(h));
check(A, "profit % on the purchase value", /data-f="IF\(\{pur\}=0,0,\{pft\}\*100\/\{pur\}\)"/.test(h));
check(A, "no NaN, undefined or -0.00", !/NaN|undefined|-0\.00(?![0-9])/.test(t));
const sup = ctx.costing.rows[0].supplier_id;
const one = text(html("35", { ...ctx, supplierId: sup }));
const others = ctx.costing.rows.filter((r) => r.supplier_id !== sup).map((r) => r.gd);
check(A, "one supplier's lines when narrowed", others.every((g) => !one.includes(` ${g} `)) && one.includes(` ${ctx.costing.rows[0].gd} `));
const elsewhere = text(html("35", { ...ctx, costing: { ...ctx.costing, invoice_id: "another" } }));
check(A, "another invoice's costing is never printed on this one", !/TOTAL/.test(elsewhere) && /Post Shipment Reports → Costing/.test(elsewhere));
});

group("Air mode", () => {
  const A = "Air mode";
  const t = (no) => text(html(no, airCtx));
  const total = C.L(airCtx).reduce((n, r) => n + r.fobTotal, 0);
  const gross = C.L(airCtx).reduce((n, r) => n + r.grossTotal, 0);
  const per = "MALAYSIA AIRLINES MH195 DT 11.11.2026, MH 127 DT 13.11.2026";
  const leftovers = (x) => !/OOCU0793142|SEAL-LEFTOVER|BL-LEFTOVER|VESSEL-LEFTOVER/.test(x);
  const t18 = t("18"), t31 = t("31"), t19 = t("19"), t21 = t("21"), t30 = t("30");
  check(A, "18: AWB No. with its date", t18.includes("AWB No. 232-19269504 DT 09.11.2026") && !t18.includes("BL. NO."));
  check(A, "18: shipped per the airline and every flight", t18.includes(per));
  check(A, "18: priced on the terms sold (CFR PERTH), totals named so", t18.includes("CFR PERTH IN US$") && t18.includes("CFR PERTH IN INR") && t18.includes("Total CFR PERTH Value"));
  check(A, "18: skids on the packages line", t18.includes("(02 SKIDS) CONTAINING"));
  check(A, "18: skid and total weights in the margin", t18.includes("Skid Wt") && t18.includes("16.600") && t18.includes((gross + 16.6).toFixed(3)), (gross + 16.6).toFixed(3));
  check(A, "18: approx freight and FOB = CFR − freight", t18.includes("Approx Freight $352.50") && t18.includes(`Approx FOB Value $${(total - 352.5).toFixed(2)}`), `${total}`);
  check(A, "18: no container, seal, BL or vessel", leftovers(t18) && !t18.includes("Container No.") && !t18.includes("Seal No."));
  const x18 = cells("18", airCtx);
  check(A, "18 Excel: AWB No. and the CFR total", x18.includes("AWB No.") && x18.includes("Total CFR PERTH Value :") && x18.includes("Approx Freight") && !x18.includes("Container No."));
  check(A, "18 annexure: CFR per piece", t18.includes("CFR / PC US$") || t18.includes("CFR / 100 PCS US$"));
  check(A, "31: AWB, flights, CFR, freight and no container", t31.includes("AWB No. 232-19269504") && t31.includes(per) && t31.includes("CFR PERTH IN US$") && t31.includes("Approx FOB Value") && leftovers(t31) && !t31.includes("Container No."));
  check(A, "19: AWB NO and shipped per", t19.includes("AWB NO : 232-19269504 DT 09.11.2026") && t19.includes(`Shipped per : ${per}`));
  check(A, "19: no container or seal box", !t19.includes("CONTAINER NO") && !t19.includes("SEAL NO") && leftovers(t19));
  check(A, "19: weight of the skids and the total weight", t19.includes("WEIGHT OF 2 SKIDS") && t19.includes(`TOTAL WEIGHT….. ${(gross + 16.6).toFixed(3)}`));
  const x19 = cells("19", airCtx);
  check(A, "19 Excel: the skid rows", x19.includes("WEIGHT OF 2 SKIDS") && x19.includes("TOTAL WEIGHT….."));
  check(A, "21: airline, flights, AWB and its date", t21.includes(`Air Lines MALAYSIA AIRLINES Flight Number MH195 DT 11.11.2026, MH 127 DT 13.11.2026`) && t21.includes("AWB Number 232-19269504 Date 09.11.2026"));
  check(A, "21: skids are timber, ISPM 15 YES", /Yes Timber X/.test(t21) && /ISPM 15\? YES/.test(t21) && !t21.includes("Vessel Name") && leftovers(t21));
  check(A, "33: the buyer's copy follows", text(html("33", airCtx)).includes("AWB Number 232-19269504"));
  check(A, "30: per the airline, its flights; AWB; freight certificate", t30.includes("per Malaysia Airlines Flight No MH195 DT 11.11.2026") && t30.includes("AWB No. 232-19269504 Dt 09.11.2026") && t30.includes("Freight Certificate") && !t30.includes("Container Weight Declaration"));
  check(A, "30: FOB + freight = CFR", t30.includes(`US$ 352.50 FREIGHT CHARGES = US$ ${C.usd(total).slice(1)} TOTAL CFR PERTH VALUE`));
  check(A, "14: SCOMET to customs at the air cargo complex", t("14").includes("Export Department, Air Cargo Complex") && t("14").includes("Scomet Declaration"));
  check(A, "11: delivered to the air forwarder at Saki Naka", t("11").includes("Saki Naka (Door Delivery)") && t("11").includes("Modern Cargo Services") && t("11").includes("DESPATCH DATE: Immediate"));
  check(A, "10: e-way ships to the air forwarder", t("10").includes("Modern Cargo Services") && !t("10").includes("ALL CARGO TERMINALS"));
  check(A, "17: air freight prepaid", t("17").includes("AIR FREIGHT PREPAID"));
  check(A, "22: the letter goes to the air forwarder, airline in place of the vessel", t("22").includes("Modern Cargo Services") && t("22").includes("Airline / Flight") && !t("22").includes("Velji"));
  check(A, "40: the AWB in the transport document details", t("40").includes("232-19269504"));
  check(A, "by sea, 22 still goes to Velji Dosabhai", text(html("22")).includes("Velji Dosabhai"));
  const t26a = t("26A");
  check(A, "26A: airline and flights, dimensions, skids, freight prepaid", t26a.includes(`AIRLINE NAME AND FLIGHT NUMBER PLACE OF RECEIPT : ${per}`) && t26a.includes("40 X 40 X 40 CMS") && t26a.includes("DIMENSION OF CTN") && t26a.includes("MUMBAI, INDIA") && /PREPAID/.test(t26a));
  check(A, "26A: the HS code table", /HS CODE DESCRIPTION PACKAGES GROSS WEIGHT TOTAL CBM/.test(t26a) && cells("26A", airCtx).includes("Grand Total"));
  check(A, "16A: origin declared against the invoice", t("16A").includes("Invoice No. DEMO/2 DATED 01-JUNE-2026 are wholly obtained Indian origin"));
  Object.keys(docs.DOC_META).forEach((no) => {
    if (docs.isPoDoc(no)) return;
    try { const h = html(no, airCtx); if (/Preview unavailable/.test(h)) throw new Error(text(h)); parts(no, airCtx); }
    catch (e) { check(A, `doc ${no} renders by air`, false, e.message); }
  });
  check(A, "every invoice paper renders by air", true);
  // The sea papers are untouched by any of it.
  const s18 = text(html("18"));
  check(A, "by sea, 18 still reads BL / vessel / container / FOB MUMBAI", s18.includes("BL. NO.") && s18.includes("FOB MUMBAI IN US$") && s18.includes("Container No.") && s18.includes("Total FOB Mumbai Value"));
  check(A, "by sea, 19 and 21 keep the container", text(html("19")).includes("CONTAINER NO") && text(html("21")).includes("Vessel Name"));
  check(A, "by sea, 30 lists the CWD and asks for the remittance date", text(html("30")).includes("Container Weight Declaration") && text(html("30")).includes("Kindly arrange the remittance"));
  check(A, "an air invoice sold FOB keeps the FOB value box", (() => {
    const fob = JSON.parse(JSON.stringify(AIR)); fob.invoices[1].ship.terms = "FOB MUMBAI";
    const f = text(html("18", ctxOf(fob)));
    return f.includes("FOB VALUE") && f.includes("Payable at") && !f.includes("Approx Freight");
  })());
  // Security: whatever is typed on the air shipment prints as text, never as markup.
  const XSS = JSON.parse(JSON.stringify(AIR));
  const bad = '<img src=x onerror="alert(1)">';
  Object.assign(XSS.invoices[1].ship, { airline: bad, awbNo: bad, terms: `CFR ${bad}`, pol: bad, pod: bad, dims: bad, awbType: bad,
    notify2: bad, deliveryPlace: bad, flights: [{ no: bad, date: "2026-11-11" }], freight: "1e9", skids: "<b>2</b>", skidWt: "x" });
  const xc = ctxOf(XSS);
  const leaks = Object.keys(docs.DOC_META).filter((no) => !docs.isPoDoc(no)).filter((no) => {
    try { return /<img src=x/i.test(html(no, xc)); } catch { return false; }
  });
  check(A, "typed markup is escaped on every air paper", leaks.length === 0, leaks.join(", "));
  check(A, "nonsense numbers do not break the papers", ["18", "19", "26A", "30", "31"].every((no) => !/NaN|undefined/.test(text(html(no, xc)))),
    ["18", "19", "26A", "30", "31"].filter((no) => /NaN|undefined/.test(text(html(no, xc)))).join(", "));
  check(A, "the air set leaves out the container papers", M.docsForMode(Object.keys(docs.DOC_META), "air").every((no) => !["24", "26", "27", "34"].includes(no)));
  check(A, "the air set has the AWB instructions and the origin declaration", ["16A", "26A"].every((no) => docs.DOC_META[no] && M.docInMode(no, "air") && !M.docInMode(no, "water")));
});

/* 9 · the air papers laid out as Docs/JG_Air_Docs lays them out:
   one page where the goods fit, the pipes' length, the air foot. */
group("Air layout", () => {
  const A = "Air layout";
  const tabs = (no, c) => parts(no, c).flatMap((p) => p.sheets || [p.sheet]).filter(Boolean).map((sh) => sh.name);
  check(A, "18: one page and the annexure by air, two pages and the annexure by sea",
    tabs("18", airCtx).join(",") === "Page1,Annx" && tabs("18", ctx).join(",") === "Page1,Page2,Annx", `${tabs("18", airCtx)} / ${tabs("18", ctx)}`);
  check(A, "31: one page by air, two by sea", tabs("31", airCtx).join(",") === "Page1" && tabs("31", ctx).join(",") === "Page1,Page2");
  // Corrugated boxes need the break-up of weights, which keeps the second page.
  const NOBOX = JSON.parse(JSON.stringify(AIR));
  NOBOX.invoices[1].lines = NOBOX.invoices[1].lines.filter((l) => l.item_id !== "i-gd3");
  check(A, "19: one page by air, two by sea or with corrugated boxes",
    tabs("19", ctxOf(NOBOX)).join(",") === "Page1" && tabs("19", airCtx).join(",") === "Page1,Page2" && tabs("19", ctx).join(",") === "Page1,Page2");
  const t18 = text(html("18", airCtx));
  check(A, "18: the pipes print LEN (MM) by air", t18.includes("LEN (MM)"));
  check(A, "18 / 19 by sea print LEN for the pipes", text(html("18")).includes("LEN (MM)") && t19.includes("LEN (MM)"));
  check(A, "18: no RoDTEP claim by air, and the GSTIN dated", !t18.includes("RoDTEP") && t18.includes("w.e.f 20.01.2021"));
  check(A, "18: the marks put the count under the run (NOS : start - end)", /NOS : \d+ - \d+/.test(t18) && !/GDW NOS :/.test(t18));
  check(A, "19: the pipes are counted in boxes by air", text(html("19", airCtx)).includes("Qty/Box-Pcs"));
  check(A, "17: SHIPMENT and the C&F total by air", /SHIPMENT/.test(text(html("17", airCtx))) && /TOTAL C&F PERTH VALUE/.test(text(html("17", airCtx))));
  check(A, "11: the air letter leaves its reference and date to be written in", !/JG\/\d{4}\//.test(text(html("11", airCtx))));
  const t26 = text(html("26A", airCtx));
  check(A, "26A: the gross weight stands over the net", t26.includes("NET WEIGHT") && t26.indexOf("GROSS WEIGHT") < t26.indexOf("NET WEIGHT"));
  check(A, "13: the air declaration is valued FOB MUMBAI", text(html("13", airCtx)).includes(": FOB MUMBAI"));
  check(A, "10: the e-way tax is to the whole rupee", /IGST Amount[\s\S]*?\d+\.00/.test(text(html("10", airCtx))));
});

// 9 · V-7.12.0 — the weights worked out and rounded, the PO's boxes & volume,
// the suppliers' own invoices, the CWD's tare and commodity
group("V-7.12.0", () => {
  const A = "V-7.12.0";
  const ls = C.L(ctx);
  const gross = ls.reduce((n, r) => n + r.grossTotal, 0);
  const moved = ls.filter((r) => r.grossAdj);
  check(A, "the gross comes to the nearest 100 kg", Math.abs(gross - 600) < 1e-6, gross.toFixed(3));
  check(A, "the difference is spread over at most five lines", moved.length > 0 && moved.length <= 5, String(moved.length));
  check(A, "the heaviest lines took it", moved.every((r) => ls.filter((x) => !x.grossAdj).every((x) => x.grossTotal - x.grossAdj <= r.grossTotal - r.grossAdj + 1e-9)));
  check(A, "typed weights are not read any more", Math.abs(C.L(ctxOf({ ...D, invoices: D.invoices.map((i) => ({ ...i, ship: { ...i.ship, grossWt: "9999", netWt: "1" } })) })).reduce((n, r) => n + r.grossTotal, 0) - 600) < 1e-6);
  check(A, "18 prints the rounded gross", text(html("18")).includes("600.000"));
  check(A, "19 highlights the lines that moved", (html("19").match(/wtadj/g) || []).length === moved.length);
  check(A, "19's Excel keeps the share on the formula", parts("19").flatMap((p) => p.sheets || [p.sheet]).flatMap((sh) => sh.rows.flat())
    .some((x) => x && /^F\d+\*[\d.]+[+-][\d.]+$/.test(String(x.f || ""))));
  const airLs = C.L(airCtx);
  check(A, "by air the gross stays as packed", airLs.every((r) => !r.grossAdj));
  // 12P — the order's own boxes & volume, ending at Taxable Sales (USD)
  const t12 = text(html("12P", orderCtx712));
  check(A, "12P opens the PO Reports", docs.PO_DOCS[0] === "12P");
  check(A, "12P runs to Taxable Sales (USD) and stops", t12.includes("Taxable Sales (USD)") && !t12.includes("Taxable Sales (INR)") && !/\bDIFF\b/.test(t12));
  const sh12 = parts("12P", orderCtx712)[0].sheet;
  check(A, "12P's Excel has eleven columns", sh12.rows.every((r) => r.length <= 11) && sh12.widths.length === 11);
  check(A, "12's pre-shipment copy keeps all sixteen", text(html("12")).includes("DIFF"));
  // 23 / 28 — the supplier's own invoice from step 1
  const withInv = ctxOf({ ...D, invoices: D.invoices.map((i) => ({ ...i, vehicles: { [OSW]: { invNo: "OSW/26/0412", invDate: "2026-05-28" } } })) });
  const t23 = text(html("23", withInv));
  check(A, "23 prints the supplier's invoice and its date", t23.includes("OSW/26/0412") && t23.includes("28-MAY-26"));
  check(A, "28 prints it as the BE / invoice No & Date", text(html("28", withInv)).includes("OSW/26/0412 DT 28.05.2026"));
  // Until step 1 is saved, a supplier reads this invoice's own number and date (V-7.12.1)
  const ownCtx = ctxOf({ ...D, invoices: D.invoices.map((i) => ({ ...i, vehicles: {} })) });
  const ownSup = ownCtx.inv.lines[0].supplierId;
  check(A, "a supplier with no invoice of its own reads this invoice's", C.supInvoiceOf(ownCtx, ownSup).no === ownCtx.inv.invoiceNo && C.supInvoiceOf(ownCtx, ownSup).date !== "", JSON.stringify(C.supInvoiceOf(ownCtx, ownSup)));
  const cleared = ctxOf({ ...D, invoices: D.invoices.map((i) => ({ ...i, vehicles: { [ownSup]: { invNo: "", invDate: "" } } })) });
  check(A, "one cleared on step 1 stays blank", C.supInvoiceOf(cleared, ownSup).no === "" && C.supInvoiceOf(cleared, ownSup).date === "");
  check(A, "a supplier not on the invoice reads nothing", C.supInvoiceOf(ownCtx, "nobody").no === "");
  // 34 — the tare typed on step 2, the commodity in the commercial invoice's words
  const tared = ctxOf({ ...D, invoices: D.invoices.map((i) => ({ ...i, ship: { ...i.ship, tareWt: "2230", blDate: "2026-06-12" } })) });
  const t34 = text(html("34", tared));
  check(A, "34 declares the typed tare", t34.includes("2230.000") && t34.includes("2830.000"));
  check(A, "34 is dated on the BL", t34.includes("12 / 06 / 2026"));
  const inv31 = text(html("31"));
  const goods = C.buyerGoods(C.invoiceBands(ctx, C.CI_BUYER_BANDS));
  check(A, "34's commodity is the commercial invoice's", !!goods && t34.includes(goods) && inv31.includes(goods.split(" ")[0]), goods);
  // Statutory details reach the papers
  const st = docCtx({ invoice: D.invoices[1], items: D.items, buyers: D.buyers, suppliers: D.suppliers, poLines: D.poLines,
    transports: D.transports, invoices: D.invoices, statutory: { pan: "ABCDE1234F", gstin: "27ABCDE1234F1Z5", iec: "ABCDE1234F", lut_no: "AD27X", lut_date: "2026-04-01" } });
  const t18 = text(html("18", st));
  check(A, "18 prints the PAN and IEC from Setup", t18.includes("PAN No: ABCDE1234F") && t18.includes("IEC ABCDE1234F"));
  check(A, "an empty Setup keeps the numbers the papers had", text(html("18")).includes("AVIPS4808H"));
  check(A, "the LUT prints once given", C.statutoryLine(st.EXPORTER).includes("LUT No. AD27X DT 01.04.2026"));
});

// V-7.17.0 — the container size reaches the letter to the CHA, the VGM and
// the CWD, in every copy; the CWD's ring in Word is a ring.
group("V-7.17.0", () => {
  const A = "V-7.17.0";
  const sized = (size) => ctxOf({ ...D, invoices: D.invoices.map((i) => ({ ...i, ship: { ...i.ship, containerSize: size } })) });
  const c40 = sized("40"), cHc = sized("40HC"), cLcl = sized("LCL");
  check(A, "22 keeps 1 x 20' where no size was chosen", text(html("22")).includes("This is a nominated 1 x 20' FCL shipment"));
  check(A, "22 reads 1 x 40' for a 40-foot box", text(html("22", c40)).includes("This is a nominated 1 x 40' FCL shipment"));
  check(A, "22 reads 1 x 40' HC for a high cube", text(html("22", cHc)).includes("This is a nominated 1 x 40' HC FCL shipment"));
  check(A, "22 reads an LCL shipment, not nominated", text(html("22", cLcl)).includes("This is an LCL shipment") && !text(html("22", cLcl)).includes("nominated"));
  check(A, "22's Excel says the same", cells("22", c40).map(String).some((v) => v.includes("1 x 40' FCL")));
  check(A, "27's item 7 follows the size", text(html("27")).includes("1x20’FCL") && text(html("27", c40)).includes("1x40’FCL")
    && text(html("27", cHc)).includes("1x40’HC FCL") && !text(html("27", cLcl)).includes("FCL"));
  const ringed = (h) => [...h.matchAll(/class="opt on"><span>([^<]*)</g)].map((m) => m[1]);
  check(A, "34 rings 20ft where no size was chosen", ringed(html("34")).includes("20ft"));
  check(A, "34 rings 40ft for a 40-foot box", ringed(html("34", c40)).includes("40ft") && !ringed(html("34", c40)).includes("20ft"));
  check(A, "34 rings 40HC for a high cube", ringed(html("34", cHc)).includes("40HC"));
  check(A, "34 rings no container type for LCL", !ringed(html("34", cLcl)).some((v) => /ft|HC/.test(v)));
  check(A, "34's cargo type is General", ringed(html("34", c40)).includes("General"));
  // V-7.18.6: the form's own tare is a 20-foot box's, so no other size borrows it.
  const tared = (size, tareWt) => C.cwd34(ctxOf({ ...D, invoices: D.invoices.map((i) => ({ ...i, ship: { ...i.ship, containerSize: size, tareWt } })) }));
  check(A, "34: 20-foot keeps the form's tare, 40-foot and LCL leave tare and gross blank", tared("20").tare === "2185.000"
    && ["40", "40HC", "LCL"].every((z) => tared(z).tare === "" && tared(z).gross === "" && Number(tared(z).cargo) > 0));
  check(A, "34: a tare typed prints whatever the size", tared("40", "3750").tare === "3750.000" && Number(tared("40", "3750").gross) > 3750);
  check(A, "12: capacity 66 for 40 feet, 29 for 20", C.containerCbm(c40) === 66 && C.containerCbm(sized("20")) === 29
    && text(html("12", c40)).includes("66") );
  const w34 = JSON.stringify(parts("34", c40)[0].docx);
  check(A, "34 in Word rings its choices, not in brackets", w34.includes('"oval"') && !w34.includes("( 40ft )") && !w34.includes("( General )"));
  check(A, "34 is listed by its full name", docs.DOC_META["34"] === "Container Weight Declaration");
});

// 10 · V-7.13.0 — the supplier PO without its blank column, the shipment
// details on the custom invoice and the packing lists, the declaration signed
group("V-7.13.0", () => {
  const A = "V-7.13.0";
  // 6 · only the print area (A:G) is drawn: no blank column H down the right.
  const letter = (html("6", orderCtx712).match(/<div class="xlsheet letter-xl"[\s\S]*?<\/colgroup>/) || [""])[0];
  // A:G, and A:H for Oswin, whose description is split into SIZE and LENGTH.
  const area = String(C.supplierPoDocs(orderCtx712)[0].sheets?.[0]?.printArea || "");
  const want = (area.match(/:([A-Z])\d+$/) || [, "G"])[1].charCodeAt(0) - 64;
  check(A, "6 draws the columns of its print area and no more", (letter.match(/<col /g) || []).length === want,
    `${(letter.match(/<col /g) || []).length} drawn, print area ${area}`);
  check(A, "6's grid is the width of the sheet", /<table class="xl"[^>]*width:718px/.test(html("6", orderCtx712)));

  // The shipment details as typed on Pre-Shipment Reports → Shipment details.
  // `vessel` is the line saved before V-7.13.0, without the word VOYAGE.
  const typed = (extra = {}) => ctxOf({ ...D, invoices: D.invoices.map((i) => (i.invoice_no === "DEMO/2" ? { ...i, ship: { ...i.ship,
    blNo: "SFPM2605165498", blDate: "2026-05-19", shipName: "CAPE SYROS", voyage: "092E", vessel: "CAPE SYROS 092E", ...extra } } : i)) });
  const sc = typed({ otherRef: "S/O 4471" });
  const t18 = text(html("18", sc)), t19s = text(html("19", sc)), t20 = text(html("20", sc));
  check(A, "18: Shipped Per CAPE SYROS VOYAGE 092E", t18.includes("CAPE SYROS VOYAGE 092E"), (t18.match(/Shipped Per[^:]{0,40}/) || [""])[0]);
  check(A, "18: BL. NO. SFPM2605165498 DT. 19.05.2026", t18.includes("SFPM2605165498 DT. 19.05.2026"));
  check(A, "18: Other Reference(s) as typed", /Other Reference\(s\): S\/O 4471/.test(t18), (t18.match(/Other Reference\(s\):.{0,20}/) || [""])[0]);
  [["19", t19s], ["20", t20]].forEach(([no, t]) => {
    check(A, `${no}: BL : SFPM2605165498 DT. 19.05.2026`, t.includes("BL : SFPM2605165498 DT. 19.05.2026"));
    check(A, `${no}: Shipped per: CAPE SYROS VOYAGE 092E`, t.includes("Shipped per: CAPE SYROS VOYAGE 092E"), (t.match(/Shipped per:.{0,30}/) || [""])[0]);
    check(A, `${no}: Other Reference(s) as typed`, /Other Reference\(s\): S\/O 4471/.test(t), (t.match(/Other Reference\(s\):.{0,20}/) || [""])[0]);
  });
  const x20 = cells("20", sc).map(String);
  check(A, "20's Excel carries the BL, the ship and the reference",
    x20.some((v) => v.includes("SFPM2605165498")) && x20.some((v) => v.includes("CAPE SYROS VOYAGE 092E")) && x20.includes("S/O 4471"));
  check(A, "20 without another reference gives the whole box to its orders", !text(html("20", typed())).includes("Other Reference(s)"));
  check(A, "a voyage typed with the word is not doubled", text(html("18", typed({ voyage: "VOYAGE 092E" }))).includes("CAPE SYROS VOYAGE 092E")
    && !text(html("18", typed({ voyage: "VOYAGE 092E" }))).includes("VOYAGE VOYAGE"));

  // 21 · 33 · signed and stamped, the date still typed under them.
  ["21", "33"].forEach((no) => {
    const h = html(no), t = text(h);
    check(A, `${no}: the signature and the stamp are on the page`, /class="pkdsign"/.test(h) && /class="pkdstamp"/.test(h));
    const pics = parts(no).flatMap((p) => p.sheets || [p.sheet]).flatMap((sh) => sh.images || []).map((i) => i.name);
    check(A, `${no}: and on the Excel`, pics.includes("Signature") && pics.includes("Stamp"), pics.join(", "));
    check(A, `${no}: the scan says who signs — the typed lines give way`, !t.includes("PROPRIETOR") && !t.includes("FOR JAIKVIN GLOBAL"));
    check(A, `${no}: the date is still typed`, /Date: 01\.06\.2026/.test(t));
  });

  /* 18 · every column of the goods frame ruled straight down, as their sheet
     (Numbering/18) and our own Excel copy rule it. */
  ["18", "air-18"].forEach((key) => {
    // The invoice's own pages — not the annexure after them, ruled as a list.
    const h = (key === "18" ? html("18") : html("18", airCtx)).split('class="wb ci annx"')[0];
    const rowsOf = (cls) => h.match(new RegExp(`<tr class="${cls}">[\\s\\S]*?</tr>`, "g")) || [];
    const under = (h.match(/<tr>(?:(?!<tr)[\s\S])*?CONTAINING[\s\S]*?<\/tr>\s*<tr>[\s\S]*?<\/tr>\s*<tr>[\s\S]*?<\/tr>/) || [""])[0];
    const tds = under.match(/<td[^>]*>/g) || [];
    check(A, `${key}: the three lines under the headings are ruled down every column`,
      tds.length === 6 + 7 + 8 && tds.every((t) => /class="[^"]*\blr\b/.test(t)), `${tds.length} cells`);
    check(A, `${key}: no family heading or CODE row merges the columns beside it`,
      ![...rowsOf("gd"), ...rowsOf("ln")].some((r) => /<td colspan="\d+">&nbsp;<\/td>/.test(r)));
    check(A, `${key}: the marks column is never ruled across`,
      [...rowsOf("gd"), ...rowsOf("ln")].every((r) => /^<tr class="(?:gd|ln)"><td class="[^"]*\bv\b/.test(r)));
    check(A, `${key}: nothing ruled down the left of the goods' description`, /<td colspan="4" class="lt0">PLASTIC/.test(h));
  });
  /* 18 · 31 · the frame closed over the letterhead: the block carries its own
     top rule, and the rule under INVOICE is not taken off by the title's nb. */
  [["18", html("18")], ["air-18", html("18", airCtx)], ["31", html("31")]].forEach(([key, h]) => {
    check(A, `${key}: the letterhead is ruled across its top`, /<td class="lhead lt" rowspan="6" colspan="5">/.test(h));
  });
  check(A, "the rule under a title over the frame survives its nb", /table\.ci \.nb\.bb \{ border-bottom: 1px solid #000 !important; \}/.test(fs.readFileSync(path.join(ROOT, "src/lib/download.js"), "utf8")));

  /* 10 · the entry form on their sheet's grid: one table of thirteen columns,
     every box on the same edges, the state after the pincode with a bar. */
  const h10 = html("10"), t10 = text(h10);
  check(A, "10: each bill is one grid of thirteen columns", (h10.match(/<div class="ew"><table><colgroup>(?:<col [^>]*>){13}<\/colgroup>/g) || []).length === 2);
  check(A, "10: the pincode and its state in one box, a bar between", /396210 \| DAMAN AND DADRA &amp; NAGAR HAVELI/.test(h10) && /410206 \| MAHARASHTRA/.test(h10));
  check(A, "10: the figures typed without separators, as their format keys them", /112790\.00/.test(t10) && /20302\.00/.test(t10) && /133092\.00/.test(t10));
  // 29 · a bill for each supplier, each from its own gate.
  const h29 = html("29");
  check(A, "29: a bill for each supplier", (h29.match(/e-Way Bill/g) || []).length === 2 && (h29.match(/class="pgbrk"/g) || []).length === 1);
  check(A, "29: each bill's despatch point is its own factory", /OSWIN PLASTICS PVT LTD/i.test(text(h29)) && /HANSA POLYMERS/i.test(text(h29)));
  check(A, "29: the Excel has a sheet for each", parts("29").flatMap((p) => p.sheets || [p.sheet]).length === 2);
  // 25 · IGST to the rupee line by line, so its total is the customs invoice's.
  const gst18 = C.L(ctx).reduce((n, r) => n + Math.round(r.fobTotal * C.exRate(ctx) * C.gstFor(ctx, r.it, r.supId)), 0);
  const t25 = text(html("25"));
  check(A, "25: IGST totals what 18 charges", t25.includes(C.num(gst18)), `expected ${C.num(gst18)}`);
  check(A, "25: no made-up IRN or Ack No", !/5049ef43|122632432448548/.test(t25));
  // 30 · the line after the packages left blank; the amount ruled alone and the terms after it.
  const h30 = html("30"), t30s = text(h30);
  check(A, "30: nothing typed after Packages", />Packages<\/td><td class="eb" colspan="9">&nbsp;<\/td>/.test(h30));
  check(A, "30: for US$ <amount> FOB MUMBAI, the terms not underlined", />for US\$<\/td><td class="eb fl">[\d,.]+<\/td><td colspan="4">FOB MUMBAI<\/td>/.test(h30));
  check(A, "30: more than one order — the orders get a second ruled line", (h30.match(/<td class="eb" colspan="13">/g) || []).length === 2 && t30s.includes("Your PO Nos"));
  // 24 · their Word table's rules, not the grid's box (V-7.13.1).
  check(A, "24: the grid rule no longer boxes the annexure's cells", !/\.bla td\.c \{ border: 1px solid/.test(fs.readFileSync(path.join(ROOT, "src/lib/download.js"), "utf8")));
  // 18 · 31 · the Date row ruled under, closing the Exporter's Ref. box (V-7.13.1).
  [["18", html("18")], ["31", html("31")]].forEach(([no, h]) => check(A, `${no}: a line under Date and the IEC, closing Exporter's Ref.`,
    /<td class="k lf bb">Date:<\/td><td colspan="4" class="rt0 bb">&nbsp;<\/td><td class="k rt0 bb">IEC /.test(h)));
  // 4 · each line numbered; GST and the amount with it under the TOTAL (V-7.13.1).
  const h4 = html("4"), t4 = text(h4);
  check(A, "4: a No. column, the lines numbered from 1", /<th>No\.<\/th>/.test(h4) && /<td class="c" data-t="int" data-v="1">1<\/td>/.test(h4));
  check(A, "4: GST and AMOUNT under the TOTAL", /GST/.test(t4) && /AMOUNT/.test(t4));
  const sh4 = parts("4").flatMap((p) => p.sheets || [p.sheet]);
  check(A, "4: the Excel's GST is a live formula, the amount the two together",
    sh4.every((sh) => { const r = sh.rows; const g = r[r.length - 2], a = r[r.length - 1]; return /^ROUND\(/.test(g[g.length - 1]?.f || "") && /\+/.test(a[a.length - 1]?.f || ""); }));
  // No grey on any paper, in any of its forms (12, 26, 28 had it).
  const css = fs.readFileSync(path.join(ROOT, "src/lib/download.js"), "utf8") + docs.PREVIEW_CSS;
  check(A, "no grey ground or band in the print or preview styles", !/background:\s*#(?:bfbfbf|c0c0c0)/i.test(css));
  const greyCells = Object.keys(docs.DOC_META).filter((no) => M.docInMode(no, "water")).filter((no) => {
    try { return parts(no).flatMap((p) => p.sheets || (p.sheet ? [p.sheet] : [])).some((sh) => (sh.rows || []).some((r) => (r || []).some((c) => c && c.s && c.s.fill === "grey"))); } catch { return false; }
  });
  check(A, "no Excel copy fills a cell grey", !greyCells.length, greyCells.join(", "));
  // 23 · the answers over the list typed plain, each on its own line.
  const h23 = html("23");
  check(A, "23: invoice, packages and port typed plain and underlined",
    /<td class="eb fv">DEMO\/2 DT 01\.06\.2026<\/td>/.test(h23) && /<td class="eb fc fv">57 Pkgs<\/td>/.test(h23)
    && /<td class="eb fv" colspan="2">FREMANTLE<\/td>/.test(h23), (h23.match(/<td[^>]*>DEMO\/2 DT[^<]*<\/td>/) || [""])[0]);
});

// 11 · V-7.14.0 — export under LUT: purchases at 0.1 %, the custom invoice at
// 18 % with nothing charged, the purchase order raised off the invoice, the GST
// letters to the factories and the bank's request letter.
const lutData = JSON.parse(JSON.stringify(D));
lutData.invoices[1].ship = { ...ship, lut: true, sbNo: "8390273", sbDate: "2026-06-04", blNo: "110024001582", blDate: "2026-06-09",
  gstDocRef: "JG/2026/1063", gstDocDate: "2026-05-22", bank: "HDFC BANK LTD, GHATKOPAR (E) BRANCH" };
lutData.suppliers[0].gst_office = "The Asst Commissioner of UTGST & CGST\nUdyog Bhavan, 3rd Floor,\nDAMAN";
const lutCtx = docCtx({
  invoice: lutData.invoices[1], items: lutData.items, buyers: lutData.buyers, suppliers: lutData.suppliers,
  poLines: lutData.poLines, transports: [], invoices: lutData.invoices,
  statutory: { lut_no: "AD270326012345X", lut_date: "2026-04-01", rcmc_no: "WR/331/2021-2022", rcmc_date: "2025-02-26" },
});
group("V-7.14.0 · LUT", () => {
  const A = "V-7.14.0 · LUT";
  check(A, "a shipment is under LUT only when ticked, and never at the PO stage",
    C.lutOn(lutCtx) && !C.lutOn(ctx) && !C.lutOn(orderCtx712));
  // 8 · Oswin (Daman) at IGST 0.10 %, Hansa (Maharashtra) at CGST + SGST 0.05 % each.
  const t8 = text(html("8", lutCtx));
  check(A, "8: IGST @ 0.10% and CGST / SGST @ 0.05%", /IGST @ 0\.10%/.test(t8) && /CGST @ 0\.05%/.test(t8) && /SGST @ 0\.05%/.test(t8));
  check(A, "8: not under LUT, still 18%", /IGST @ 18%/.test(text(html("8"))));
  const f8 = parts("8", lutCtx)[0].sheet.rows.flat().filter((x) => x && x.f).map((x) => x.f).join(" ");
  check(A, "8: the Excel takes 0.10% by formula", /\*0\.10%/.test(f8) && /\*0\.05%/.test(f8), f8.slice(-160));
  check(A, "10: the inward e-way bill at 0.10", /0\.10/.test(text(html("10", lutCtx))));
  check(A, "6: the PO-stage supplier PO keeps 18%", /IGST @ 18% TO BE CHARGED/.test(text(html("6", orderCtx712))));
  // 8A · the PO with the most of the factory's boxes, ten days before the invoice, no annexure.
  const p8a = parts("8A", lutCtx);
  const t8a = text(html("8A", lutCtx));
  check(A, "8A: one purchase order per supplier, without an annexure", p8a.length === 2 && p8a.every((p) => p.sheets.length === 1));
  check(A, "8A: numbered by the order with the most boxes, dated ten days before the invoice",
    /PO-A-Oswin DT 22\.05\.2026/.test(t8a) && /PO-C-Hansa DT 22\.05\.2026/.test(t8a), (t8a.match(/PO-[A-D]-\w+ DT [\d.]+/g) || []).join(", "));
  check(A, "8A: IGST @ 0.10% to be charged", /IGST @ 0\.10% TO BE CHARGED/.test(t8a));
  // 18 · 18 % stated, nothing charged, under the LUT's number and date.
  const t18 = text(html("18", lutCtx));
  const s18 = parts("18", lutCtx)[0].sheets[0];
  const jk = s18.rows.slice(22, 25).map((r) => r[9]?.v);
  check(A, "18: the GST columns headed UNDER LUT NO : / the number / DT the date",
    JSON.stringify(jk) === JSON.stringify(["UNDER LUT NO :", "AD270326012345X", "DT 01.04.2026"]) && /UNDER LUT NO :/.test(t18) && /DT 01\.04\.2026/.test(t18), JSON.stringify(jk));
  const goods18 = s18.rows.filter((r) => typeof r[9]?.v === "number" && r[9].v > 0);
  check(A, "18: every line at its rate, nothing charged", /18%/.test(t18) && /Total FOB Mumbai Value : \$[\d.,]+ ₹ [\d.,]+ ₹ 0\.00/.test(t18)
    && goods18.length > 0 && goods18.every((r) => r[10]?.v === 0 && !r[10]?.f), `${goods18.length} lines`);
  check(A, "18 / 31: supplied without payment of integrated tax",
    /WITHOUT PAYMENT OF INTEGRATED TAX/.test(t18) && /WITHOUT PAYMENT OF INTEGRATED TAX/.test(text(html("31", lutCtx)))
    && /WITH PAYMENT OF INTEGRATED TAX/.test(text(html("18"))) && !/UNDER LUT/.test(text(html("18"))));
  check(A, "25 / 29: no IGST charged", /IGST ₹/.test(text(html("25", lutCtx))) && /TOTAL 2,23,732\.26 0\.00 2,23,732\.26/.test(text(html("25", lutCtx)))
    && /IGST Amt CESS Amt CESS Non\.Advol Amt Other Amt Total Inv\.Amt [\d,.]+ 0\.00 0\.00 0\.00/.test(text(html("29", lutCtx))));
  // 8B, 8C, 30A · the GST letters, one per factory.
  const t8b = text(html("8B", lutCtx));
  check(A, "8B: addressed to the GST office, under 41/2017 (Daman) and 40/2017 (Maharashtra)",
    /The Asst Commissioner of UTGST & CGST Udyog Bhavan/.test(t8b) && /41\/2017-Integrated Tax \(Rate\)/.test(t8b) && /40\/2017-Central Tax \(Rate\)/.test(t8b));
  check(A, "8B: cites the purchase order and the RCMC", /PO No PO-A-Oswin Dt\. 22\.05\.2026/.test(t8b) && /RCMC No WR\/331\/2021-2022 Dt 26\.02\.2025/.test(t8b));
  const t8c = text(html("8C", lutCtx));
  check(A, "8C: the letter number, the LUT and the order", /JG\/2026\/1063/.test(t8c) && /LUT - ARN No : AD270326012345X Dt 01\.04\.2026/.test(t8c)
    && /Purchase Order No PO-A-OSWIN/.test(t8c));
  const t30a = text(html("30A", lutCtx));
  check(A, "30A: shipping bill, BL and the factory's invoice value with its GST",
    /Shipping Bill No 8390273 Dt\. 04\.06\.2026/.test(t30a) && /BL No 110024001582 Dt\. 09\.06\.2026/.test(t30a)
    && /For Rs\. 1,12,903/.test(t30a) && /our Letter No JG\/2026\/1063 Dt\. 22\.05\.2026/.test(t30a));
  ["8B", "8C", "30A"].forEach((no) => check(A, `${no}: a letter per supplier`, parts(no, lutCtx).length === 2));
  // 40A · the bank's request letter, beside the BRC letter (40).
  const t40a = text(html("40A", lutCtx));
  check(A, "40A: invoice, dollars, buyer, shipping bill, port code and shipment date",
    /Invoice No: DEMO\/2 Dated 01-JUN-2026/.test(t40a) && /USD 2352\.60/.test(t40a) && /MESSRS CORECOMP PTY LTD/.test(t40a)
    && /8390273 04-JUN-2026 INNSA1 0510001 09-JUN-2026/.test(t40a));
  check(A, "40 and 40A are both in Post Shipment Reports", ["40", "40A"].every((n) => docs.DOC_GROUPS.find((g) => g.k === "POST").docs.includes(n)));
  check(A, "the LUT papers are offered by sea and by air", ["8A", "8B", "8C", "30A", "40A"].every((n) => M.docInMode(n, "air") && M.docInMode(n, "water")));
});

// 12 · V-7.16.0 — the PO's boxes & volume has no CAPACITY / BALANCE and no
// "GST 18%" in its heading; the pre-shipment copy keeps all three.
group("V-7.16.0", () => {
  const A = "V-7.16.0";
  const t12p = text(html("12P", orderCtx712));
  check(A, "12P: no CAPACITY or BALANCE", !/CAPACITY|BALANCE/.test(t12p));
  check(A, "12P: no GST in the heading", !/GST\s*\d/.test(t12p) && !/as per supplier/.test(t12p));
  check(A, "12P: the rate still heads its GST column", /Taxable Purchase 18% Total Pur value/.test(t12p), t12p.slice(0, 300));
  const sh12p = parts("12P", orderCtx712)[0].sheet.rows.map((r) => String(r[0]?.v ?? ""));
  check(A, "12P's Excel: no CAPACITY or BALANCE row", !sh12p.includes("CAPACITY") && !sh12p.includes("BALANCE"));
  const t12 = text(html("12"));
  check(A, "12 keeps CAPACITY, BALANCE and its GST line", /CAPACITY/.test(t12) && /BALANCE/.test(t12) && /GST 18%/.test(t12));
  const sh12 = parts("12")[0].sheet.rows.map((r) => String(r[0]?.v ?? ""));
  check(A, "12's Excel keeps both rows", sh12.includes("CAPACITY") && sh12.includes("BALANCE"));
  // Export under LUT is chosen on record packing; its letters follow it.
  check(A, "the GST letters only for an invoice under LUT",
    ["8A", "8B", "8C", "30A"].every((n) => M.docForLut(n, { lut: true }) && !M.docForLut(n, { lut: false }) && !M.docForLut(n, {})));
  check(A, "the bank's letter either way", ["40A", "8", "18"].every((n) => M.docForLut(n, {}) && M.docForLut(n, { lut: true })));
});

/* ---- write the papers out ---------------------------------------------------- */
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const { PRINT_CSS: PRINT } = await server.ssrLoadModule("/src/lib/download.js");
const PAPER = fs.readFileSync(path.join(ROOT, "src/index.css"), "utf8").match(/\.docprev-paper[^{]*\{[\s\S]*?\n\}/g).join("\n");
const FIT = `<script>${fs.readFileSync(path.join(ROOT, "src/lib/fitCells.js"), "utf8").replace(/export /g, "")}</script>`;
const AUDIT = `<script>addEventListener("load", () => setTimeout(() => {
  const preview = !!document.querySelector(".docprev-paper");
  fitCells(document.body); if (!preview) { fitWidths(document); fitPages(document, window.__orient); }
  const out = [];
  document.querySelectorAll("td, th").forEach((el) => {
    const cs = getComputedStyle(el);
    if (el.textContent.trim() && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2
      && (cs.whiteSpace === "nowrap" || cs.overflow === "hidden")) out.push("cut: " + el.textContent.trim().slice(0, 60));
  });
  // On paper: nothing past the margin (a hair is allowed for a rule's own width).
  document.querySelectorAll(".jg-doc").forEach((jd) => {
    const edge = jd.getBoundingClientRect().right - Math.min(6, parseFloat(getComputedStyle(jd).paddingRight) || 0);
    jd.querySelectorAll("table").forEach((t) => { const r = t.getBoundingClientRect(); if (r.right > edge + 2) out.push("runs off the paper: a table " + Math.round(r.right - edge) + "px past the margin"); });
    /* Not stood against the left margin with the room left over down the
       right (V-7.13.0): the outer tables are as far in from the right as from
       the left, give or take 12 mm. */
    if (!preview) {
      const cs = getComputedStyle(jd), box = jd.getBoundingClientRect();
      const inL = box.left + (parseFloat(cs.paddingLeft) || 0), inR = box.right - (parseFloat(cs.paddingRight) || 0);
      const outer = [...jd.querySelectorAll("table")].filter((t) => !t.parentElement.closest("table") && t.getBoundingClientRect().width > 0);
      if (outer.length) {
        const l = Math.min(...outer.map((t) => t.getBoundingClientRect().left)), r = Math.max(...outer.map((t) => t.getBoundingClientRect().right));
        if ((inR - r) - (l - inL) > 45) out.push("off centre: " + Math.round(inR - r) + "px clear on the right against " + Math.round(l - inL) + "px on the left");
      }
    }
  });
  const p = document.querySelector(".docprev-paper");
  if (p) { let r = 0; const l = p.getBoundingClientRect().left;
    p.querySelectorAll("table, .ew, .dl, .evd, .bla").forEach((t) => { r = Math.max(r, t.getBoundingClientRect().right - l); });
    if (p.getBoundingClientRect().width - r > 60) out.push("empty band on the right: paper " + Math.round(p.getBoundingClientRect().width) + "px, content " + Math.round(r) + "px"); }
  const pre = document.createElement("pre"); pre.id = "audit"; pre.style.display = "none"; pre.textContent = out.join("\\n"); document.body.appendChild(pre);
}, 300));</script>`;

// Every paper of a sea shipment, and the purchase-order papers off an order.
const NOS = Object.keys(docs.DOC_META).filter((no) => M.docInMode(no, "water"));
const orderCtx = poCtx({ po: "PO-B", items: D.items, buyers: D.buyers, suppliers: D.suppliers, poLines: D.poLines, transports: D.transports });
// The air papers, laid out from the air demo (V-7.5.0).
const AIR_NOS = ["10", "11", "14", "16A", "17", "18", "19", "21", "22", "26A", "30", "31", "33"];
// The papers that change under LUT, laid out from the LUT demo (V-7.14.0).
const LUT_NOS = ["8", "8A", "18"];
// The proforma signed and stamped as Corecomp sign theirs, off the seed (V-7.18.4).
const SEED_BUYER = JSON.parse(fs.readFileSync(path.join(ROOT, "../backend/app/data/masters_seed.json"), "utf8")).buyers[0] || {};
const signedCtx = { ...ctx, buyer: { ...ctx.buyer, signature: SEED_BUYER.signature || "", stamp: SEED_BUYER.stamp || "" } };
const written = [];
for (const [no, c, tag] of [...NOS.map((n) => [n, docs.isPoDoc(n) ? orderCtx : ctx, ""]), ...AIR_NOS.map((n) => [n, airCtx, "air-"]), ...LUT_NOS.map((n) => [n, lutCtx, "lut-"]),
  ["17", signedCtx, "signed-"]]) {
  const key = `${tag}${no}`;
  // ONLY=10,air-18 lays out just those papers, for a quick look while working on them.
  if (process.env.ONLY && !process.env.ONLY.split(",").includes(key)) continue;
  let ps;
  try { ps = parts(no, c); } catch (e) { check("Renders", `doc ${key} renders`, false, e.message); continue; }
  check("Renders", `doc ${key} renders`, ps.length && ps.every((p) => p.html && p.html.length > 200));
  const orient = ps.every((p) => p.page === "portrait") ? "portrait" : "landscape";
  fs.writeFileSync(path.join(OUT, `preview-${key}.html`), `<!doctype html><html><head><meta charset="utf-8"><title>${key} · ${docs.DOC_META[no]} — preview</title>
    <style>body{margin:0;padding:18px;background:#e8edf2} ${docs.PREVIEW_CSS} ${PAPER}</style></head>
    <body><div class="docprev docprev-paper">${html(no, c)}</div>${FIT}${AUDIT}</body></html>`);
  fs.writeFileSync(path.join(OUT, `print-${key}.html`), `<!doctype html><html><head><meta charset="utf-8"><title>${key} · ${docs.DOC_META[no]} — PDF</title>
    <style>@page { size: A4 ${orient}; margin: 0; }${PRINT}</style></head>
    <body>${ps.map((p) => `<div class="jg-doc">${p.html}</div>`).join("")}<script>window.__orient="${orient}"</script>${FIT}${AUDIT}</body></html>`);
  // The Excel copy beside them, to open or convert alongside the PDF.
  const books = ps.flatMap((p) => p.sheets || (p.sheet ? [p.sheet] : []));
  if (books.length) fs.writeFileSync(path.join(OUT, `sheet-${key}.xlsx`), Buffer.from(await XL.buildXLSX({ sheets: books }).arrayBuffer()));
  written.push({ no: key, doc: no, orient, c });
}

/* ---- the layout, in a real browser, if there is one --------------------------- */
const chrome = ["google-chrome", "chromium", "chromium-browser", "google-chrome-stable"].find((b) => {
  try { execFileSync("which", [b], { stdio: "ignore" }); return true; } catch { return false; }
});
const pdfPages = (file) => (fs.readFileSync(file, "latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;
if (!chrome) {
  check("Layout", "Chrome / Chromium found for the layout checks", false, "install Chrome to run them; the rule checks above still ran");
} else {
  const run = (args) => { try { return execFileSync(chrome, ["--headless=new", "--disable-gpu", "--no-sandbox", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60000 }); } catch (e) { return e.stdout || ""; } };
  const audit = (dom) => ((dom.match(/<pre id="audit"[^>]*>([\s\S]*?)<\/pre>/) || [])[1] || "").trim();
  for (const { no, orient } of written) {
    const w = orient === "portrait" ? 794 : 1123;
    const pv = audit(run(["--window-size=1400,1000", "--virtual-time-budget=3000", "--dump-dom", `file://${OUT}/preview-${no}.html`]));
    check("Layout · preview", `doc ${no}: nothing cut off, no empty band`, !pv, pv.split("\n").slice(0, 3).join("; "));
    const pr = audit(run([`--window-size=${w},1200`, "--virtual-time-budget=3000", "--dump-dom", `file://${OUT}/print-${no}.html`]));
    check("Layout · PDF", `doc ${no}: nothing cut off`, !pr, pr.split("\n").slice(0, 3).join("; "));
    const pdf = path.join(OUT, `doc-${no}.pdf`);
    run([`--window-size=${w},1200`, "--virtual-time-budget=3000", "--no-pdf-header-footer", `--print-to-pdf=${pdf}`, `file://${OUT}/print-${no}.html`]);
    if (fs.existsSync(pdf)) {
      const n = pdfPages(pdf);
      written.find((x) => x.no === no).pages = n;
      if (["13", "14", "15", "16", "21", "22", "23", "24", "26", "27", "air-14", "air-16A", "air-21", "air-22", "air-26A"].includes(no)) check("Layout · PDF", `doc ${no}: one A4 page`, n === 1, `${n} page(s)`);
      // 10 and 29 · a bill for each supplier, each on a page of its own (V-7.13.0).
      if (["10", "29"].includes(no)) {
        const sups = new Set(C.L(written.find((x) => x.no === no).c).map((r) => r.supId)).size;
        check("Layout · PDF", `doc ${no}: one page for each of the ${sups} suppliers`, n === sups, `${n} page(s)`);
      }
    }
  }
}

/* ---- the Word copies -------------------------------------------------------- */
if (chrome) await wordChecks();

/* ---- the PDF the app saves itself (V-7.9.0) ------------------------------------
   Every paper drawn by lib/pdfDirect.js in a real browser, as the download
   button does it: the file opens, it comes to the same number of pages as the
   browser's own print of it, and its text can be searched. A long report runs
   over several pages with its heading row on each. */
if (chrome) await directPdfChecks();

async function directPdfChecks() {
  const A = "PDF · saved directly";
  const { withChrome } = await import("./cdp.mjs");
  const { buildSync } = await import(path.join(ROOT, "node_modules/esbuild/lib/main.js"));
  const bundle = path.join(OUT, "pdf-engine.js");
  fs.writeFileSync(path.join(OUT, "pdf-entry.js"), `export { pdfBlob, PRINT_CSS } from ${JSON.stringify(path.join(ROOT, "src/lib/download.js"))};
export { gridToHtml } from ${JSON.stringify(path.join(ROOT, "src/lib/sheet.js"))};`);
  buildSync({ entryPoints: [path.join(OUT, "pdf-entry.js")], bundle: true, format: "iife", globalName: "JGPDF", outfile: bundle, logLevel: "error" });
  fs.writeFileSync(path.join(OUT, "pdf-host.html"), `<!doctype html><html><head><meta charset="utf-8"></head><body><script src="pdf-engine.js"></script></body></html>`);
  const pdftext = (() => { try { execFileSync("which", ["pdftotext"], { stdio: "ignore" }); return true; } catch { return false; } })();
  const pagesOf = (f) => Number((execFileSync("pdfinfo", [f], { encoding: "utf8" }).match(/Pages:\s*(\d+)/) || [])[1]);
  const squash = (t) => String(t).replace(/₹/g, "Rs.").replace(/[\s\u00a0]+/g, "").toUpperCase();
  const run = (cr, partsJson, orient) => cr.eval(`(async () => {
    const b = await JGPDF.pdfBlob(${partsJson}, { orientation: "${orient}", title: "check" });
    const u = new Uint8Array(await b.arrayBuffer()); let t = "";
    for (let i = 0; i < u.length; i += 8192) t += String.fromCharCode(...u.subarray(i, i + 8192));
    return btoa(t);
  })()`);
  try {
    await withChrome(async (cr) => {
      await cr.open(`file://${path.join(OUT, "pdf-host.html")}`);
      for (const w of written) {
        let ps = [];
        try { ps = parts(w.doc, w.c).filter((p) => p.html).map((p) => ({ html: p.html })); } catch { /* reported under Renders */ }
        if (!ps.length) continue;
        let b64;
        try { b64 = await run(cr, JSON.stringify(ps), w.orient); } catch (e) { check(A, `doc ${w.no}: builds`, false, e.message.slice(0, 200)); continue; }
        const file = path.join(OUT, `direct-${w.no}.pdf`);
        fs.writeFileSync(file, Buffer.from(b64, "base64"));
        let n = 0;
        try { n = pagesOf(file); } catch (e) { check(A, `doc ${w.no}: the file opens`, false, e.message); continue; }
        check(A, `doc ${w.no}: the file opens`, n > 0);
        if (w.pages) check(A, `doc ${w.no}: as many pages as the browser's print`, n === w.pages, `${n} saved, ${w.pages} printed`);
        if (pdftext) {
          // -layout: the plain mode joins a line ending in "-" to the next.
          const said = squash(execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8" }));
          // Whole words only: a cell may break "Gross/Box" over two lines, on paper as here.
          const words = [...new Set(text(ps.map((p) => p.html).join(" ")).split(/[^A-Za-z0-9]+/).filter((x) => /[A-Za-z]{3}/.test(x) && x.length >= 5))]
            .sort((a, b) => b.length - a.length).slice(0, 8);
          // Measured against the browser's own print: a header the layout sets a
          // few letters to a line ("Stic" / "kers") reads the same in both.
          const printPdf = path.join(OUT, `doc-${w.no}.pdf`);
          const printed = fs.existsSync(printPdf) ? squash(execFileSync("pdftotext", ["-layout", printPdf, "-"], { encoding: "utf8" })) : null;
          const lost = words.filter((x) => (!printed || printed.includes(squash(x))) && !said.includes(squash(x)));
          check(A, `doc ${w.no}: its text can be searched, as in the browser's print`, !lost.length, lost.join(", "));
        }
      }
      for (const [rowsN, orient] of [[260, "landscape"], [260, "portrait"]]) {
        const b64 = await cr.eval(`(async () => {
          const cols = [{ h: "GD code", key: "gd", f: (r) => r.gd }, { h: "Description", key: "d", f: (r) => r.d, w: 34 },
            { h: "Qty", key: "q", t: "int", v: (r) => r.q, sum: true }, { h: "FOB $", key: "f", t: "usd4", v: (r) => r.f }];
          const rows = Array.from({ length: ${rowsN} }, (_, i) => ({ gd: "PP" + (1500 + i), d: i % 9 ? "PP riser " + i : "A long description that runs on over two lines of its cell, as the master's often do", q: i * 10, f: 0.036 * i }));
          const b = await JGPDF.pdfBlob([{ html: JGPDF.gridToHtml(cols, rows, { title: "Long report" }) }], { orientation: "${orient}", title: "long" });
          const u = new Uint8Array(await b.arrayBuffer()); let t = "";
          for (let i = 0; i < u.length; i += 8192) t += String.fromCharCode(...u.subarray(i, i + 8192));
          return btoa(t);
        })()`);
        const file = path.join(OUT, `direct-long-${orient}.pdf`);
        fs.writeFileSync(file, Buffer.from(b64, "base64"));
        const n = pagesOf(file);
        check(A, `a long report (${orient}) runs over several pages`, n > 3, `${n} pages`);
        if (pdftext) {
          const missing = [];
          const seen = new Set();
          for (let pg = 1; pg <= n; pg++) {
            const t = execFileSync("pdftotext", ["-f", String(pg), "-l", String(pg), file, "-"], { encoding: "utf8" });
            if (!/GD\s*code/.test(t)) missing.push(pg);
            (t.match(/PP1[5-7]\d\d/g) || []).forEach((c) => seen.add(c));
          }
          check(A, `a long report (${orient}): the heading row on every page`, !missing.length, `missing on page ${missing.join(", ")}`);
          check(A, `a long report (${orient}): every row is on a page`, seen.size === rowsN, `${seen.size} of ${rowsN} rows found`);
        }
      }
    });
  } catch (e) {
    check(A, "Chrome draws the PDFs", false, e.message);
  }
}

async function wordChecks() {
  const A = "Word";
  const { buildSync } = await import(path.join(ROOT, "node_modules/esbuild/lib/main.js"));
  const { readZip, xmlErrors } = await import("./docx-check.mjs");
  const bundle = path.join(OUT, "word-engine.js");
  buildSync({ entryPoints: [path.join(ROOT, "src/lib/download.js")], bundle: true, format: "iife", globalName: "JG", outfile: bundle, logLevel: "error" });
  // Every document in the library, not only the ones laid out above.
  const all = [...Object.keys(docs.DOC_META).map((n) => [n, docs.isPoDoc(n) ? orderCtx : ctx, ""]), ...AIR_NOS.map((n) => [n, airCtx, "air-"])];
  const jobs = [];
  for (const [no, c, tag] of all) {
    let ps = [];
    try { ps = parts(no, c); } catch { /* reported under Renders */ }
    if (ps.length) jobs.push({ key: `${tag}${no}`, no, parts: ps.map(({ html: h, page, docx }) => ({ html: h, page, docx: docx || undefined })) });
  }
  const sup = C.supplierPoDocs(orderCtx)[0], bundleOf = (nos, c) => nos.flatMap((n) => parts(n, c)).map(({ html: h, page, docx }) => ({ html: h, page, docx: docx || undefined }));
  jobs.push({ key: "one-supplier-6", no: "6", parts: [{ html: sup.html, page: sup.page }] });
  jobs.push({ key: "stage-PRE", parts: bundleOf(["12", "13", "16", "18", "19", "24", "27"], ctx) });
  /* Pictures are bytes in a typed document (34): carried over as base64. */
  const enc = (k, v) => (v instanceof Uint8Array ? { __bytes: Buffer.from(v).toString("base64") } : v);
  for (const job of jobs) {
    const page = path.join(OUT, `word-${job.key}.html`);
    fs.writeFileSync(page, `<!doctype html><html><head><meta charset="utf-8"></head><body><script src="word-engine.js"></script><script>
      const parts = JSON.parse(${JSON.stringify(JSON.stringify(job.parts, enc)).replace(/</g, "\\u003c")}, (k, v) => v && v.__bytes ? Uint8Array.from(atob(v.__bytes), (c) => c.charCodeAt(0)) : v);
      JG.wordBlob(parts).then((b) => b.arrayBuffer()).then((buf) => {
        const u = new Uint8Array(buf); let t = "";
        for (let i = 0; i < u.length; i += 8192) t += String.fromCharCode(...u.subarray(i, i + 8192));
        const p = document.createElement("pre"); p.id = "out"; p.textContent = btoa(t); document.body.replaceChildren(p);
      }).catch((e) => { const p = document.createElement("pre"); p.id = "err"; p.textContent = e.stack; document.body.replaceChildren(p); });
    </script></body></html>`);
    let dom = "";
    try {
      dom = execFileSync(chrome, ["--headless=new", "--disable-gpu", "--no-sandbox", "--virtual-time-budget=8000", "--window-size=1400,1000", "--dump-dom", `file://${page}`],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60000, maxBuffer: 1 << 28 });
    } catch (e) { dom = String(e.stdout || ""); }
    fs.rmSync(page, { force: true });
    const b64 = (dom.match(/<pre id="out">([^<]*)<\/pre>/) || [])[1];
    const err = (dom.match(/<pre id="err">([\s\S]*?)<\/pre>/) || [])[1];
    check(A, `${job.key}: builds`, !!b64, err || "no file came back");
    if (!b64) continue;
    job.file = path.join(OUT, `word-${job.key}.docx`);
    fs.writeFileSync(job.file, Buffer.from(b64, "base64"));
    let files;
    try { files = readZip(fs.readFileSync(job.file)); } catch (e) { check(A, `${job.key}: the package opens`, false, e.message); continue; }
    const doc = files["word/document.xml"]?.toString("utf8") || "";
    const bad = Object.entries(files).filter(([n]) => /\.(xml|rels)$/.test(n)).flatMap(([n, d]) => xmlErrors(d.toString("utf8"), n));
    check(A, `${job.key}: the package is well formed`, !bad.length, bad.slice(0, 3).join("; "));
    const rels = files["word/_rels/document.xml.rels"]?.toString("utf8") || "";
    const missing = [...doc.matchAll(/r:embed="([^"]+)"/g)].map((m) => m[1])
      .filter((id) => { const t = (rels.match(new RegExp(`Id="${id}"[^>]*Target="([^"]+)"`)) || [])[1]; return !t || !files[`word/${t}`]; });
    check(A, `${job.key}: every picture is carried`, !missing.length, missing.join(", "));
    /* Every word the paper prints is in the Word copy, in the same order the
       letters come — spaces aside, which the two break lines at differently. */
    const said = [...doc.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/[\s\u00a0]+/g, "").toUpperCase();
    const asked = job.parts.filter((p) => !p.docx).map((p) => p.html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(style|script|svg)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/[\s\u00a0]+/g, "").toUpperCase());
    const lost = asked.filter((t) => !said.includes(t));
    const at = (t) => { let i = 0; while (i < t.length && said.includes(t.slice(0, i + 1))) i += 1; return t.slice(Math.max(0, i - 25), i + 25); };
    check(A, `${job.key}: says everything the paper says`, !lost.length, lost.map(at).join(" | "));
  }
  /* The same number of pages as the PDF, laid out by a word processor. */
  const office = ["soffice", "libreoffice"].find((b) => { try { execFileSync("which", [b], { stdio: "ignore" }); return true; } catch { return false; } });
  const built = jobs.filter((j) => j.file);
  const counter = (() => { try { execFileSync("which", ["pdfinfo"], { stdio: "ignore" }); return true; } catch { return false; } })();
  if (!office) { console.log("LibreOffice is not installed — the Word copies' page counts were not checked."); return; }
  try {
    execFileSync(office, [`-env:UserInstallation=file://${OUT}/office`, "--headless", "--convert-to", "pdf", "--outdir", path.join(OUT, "word-pdf"), ...built.map((j) => j.file)],
      { stdio: "ignore", timeout: 300000 });
  } catch (e) { check(A, "LibreOffice opens the Word copies", false, e.message); return; }
  for (const j of built) {
    const pdf = path.join(OUT, "word-pdf", `word-${j.key}.pdf`);
    check(A, `${j.key}: opens in a word processor`, fs.existsSync(pdf));
    const same = written.find((w) => w.no === j.key);
    if (counter && same?.pages && fs.existsSync(pdf)) {
      const n = Number((execFileSync("pdfinfo", [pdf], { encoding: "utf8" }).match(/Pages:\s*(\d+)/) || [])[1]);
      check(A, `${j.key}: as many pages as the PDF`, n === same.pages, `${n} in Word, ${same.pages} in the PDF`);
    }
  }
}

/* V-7.18.5 · the invoices' margin figures reach every format, Page 2 prints no
   stray 0, and the cost sheet keeps its frames and its summary box. */
group("Invoice margin & cost sheet (V-7.18.5)", () => {
  const A = "Invoice margin & cost sheet (V-7.18.5)";
  ["18", "31"].forEach((no) => {
    const h = html(no);
    const page = h.slice(h.lastIndexOf("Page 2"));
    const gross = /Gross Wt[\s\S]*?>(\d+\.\d{3})</.exec(page);
    check(A, `${no}: gross weight in the margin`, !!gross && Number(gross[1]) > 0, gross?.[1]);
    check(A, `${no}: freight payable at destination`, /Freight[\s\S]*Payable at[\s\S]*Destination/.test(page));
    const fob = /FOB VALUE[\s\S]*?>\$([\d,.]+)</.exec(page);
    check(A, `${no}: FOB VALUE with its dollars under it`, !!fob && Number(fob[1].replace(/,/g, "")) > 0, fob?.[1]);
    const rows = [...page.matchAll(/<tr class="([^"]*)">((?:(?!<\/tr>)[\s\S])*)<\/tr>/g)]
      .filter((m) => /Gross Wt|Payable at|FOB VALUE/.test(m[2]));
    check(A, `${no}: the preview does not hide those lines`, rows.length >= 3 && rows.every((m) => !/\bfl\b/.test(m[1]) || /\bmg\b/.test(m[1])),
      rows.map((m) => m[1]).join(" | "));
    const [g1, g2] = parts(no)[0].sheets;
    const flat = g2.rows.flat().filter(Boolean);
    check(A, `${no}: the workbook's Page 2 carries them too`, ["Gross Wt", "Freight", "FOB VALUE"].every((t) => flat.some((c) => c.v === t)));
    const dead = flat.filter((c) => {
      const m = /^Page1!([A-Z])(\d+)$/.exec(c.f || "");
      const src = m && g1.rows[m[2] - 1]?.[m[1].charCodeAt(0) - 65];
      return src && !src.f && (src.v === "" || src.v == null);
    });
    check(A, `${no}: no link to an empty cell (it would print 0)`, dead.length === 0, dead.map((c) => c.f).join(", "));
  });
  const css = fs.readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
  check(A, "the preview's rule spares the margin's lines", css.includes(".docprev-paper tr.fl:not(.mg)"));
  const h28 = html("28");
  check(A, "28: the address and the mark each in a frame", (h28.match(/class="lhbx"/g) || []).length % 2 === 0 && /class="lhbx"/.test(h28));
  check(A, "28: the heading is centred over the box, A to J", /colspan="10"[^>]*>COST SHEET</.test(h28));
  check(A, "28: the workbook draws both frames", parts("28").every((p) => (p.sheets || [p.sheet]).every((sh) => sh.frames?.length === 2)));
});

/* V-7.18.4 · the proforma (17): the buyer's signature and stamp on every page of
   the PDF and nowhere in Excel or Word, and a sheet in its workbook for every
   page the PDF prints. Our own scans (13, 19, 21, 27, 30) likewise. */
group("Signatures & proforma sheets (V-7.18.4)", () => {
  const A = "Signatures & proforma sheets (V-7.18.4)";
  const LG = await_logo;
  const DOT = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const sc = { ...ctx, buyer: { ...ctx.buyer, signature: DOT, stamp: DOT } };
  const signed = html("17", sc);
  const pagesN = (signed.match(/class="bpo-page"/g) || []).length;
  check(A, "17: signature and stamp on every page of the PDF", (signed.match(/class="bpo-sig"/g) || []).length === pagesN
    && (signed.match(/class="bpo-stamp"/g) || []).length === pagesN, `${pagesN} pages`);
  const plain = LG.unsigned(() => parts("17", sc));
  check(A, "17: neither in the Excel or Word build", !/bpo-sig|bpo-stamp/.test(plain.map((p) => p.html).join("")));
  check(A, "17: a buyer without them prints none", !/bpo-sig/.test(html("17")));
  check(A, "17: one sheet for one page", (parts("17", sc)[0].sheets || []).length === pagesN);
  // V-7.18.6: the goods are ruled down the columns only, as on their own order.
  const goods = parts("17", sc)[0].sheets.flatMap((sh) => sh.rows).filter((r) => r?.some((c) => /^E\d+\*F\d+/.test(c?.f || ""))).flat().filter(Boolean);
  check(A, "17: no line across between the items in the Excel", goods.length > 0 && goods.every((c) => c.s.border === false || /^[lr]+$/.test(c.s.border)));
  // Thirty times the goods run to several pages: a sheet each, carried forward by formula.
  const bands = D17.proformaBands(sc).map((b) => ({ ...b, rows: Array.from({ length: 30 }, () => b.rows).flat() }));
  const many = D17.proforma17Sheets(sc, bands);
  const flat = (sh) => sh.rows.flat().filter(Boolean);
  check(A, "17: a long order is a sheet per page, Page1…", many.length > 1 && many.every((sh, i) => sh.name === `Page${i + 1}`), many.map((sh) => sh.name).join(", "));
  check(A, "…each closing on Balance c/f but the last", many.slice(0, -1).every((sh) => flat(sh).some((c) => c.v === "Balance c/f....")) && flat(many[many.length - 1]).some((c) => c.v === "Total"));
  check(A, "…and each after the first bringing the last one's figure in", many.slice(1).every((sh, i) => flat(sh).some((c) => typeof c.f === "string" && c.f.startsWith(`Page${i + 1}!H`))));
  check(A, "…with no picture but the buyer's mark", many.every((sh) => !(sh.images || []).length));
  // Our own pair: in the PDF build, gone from the Excel and Word one.
  for (const no of ["30"]) {
    const on = parts(no), off = LG.unsigned(() => parts(no));
    const pics = (ps) => ps.flatMap((p) => p.sheets || [p.sheet]).filter(Boolean).flatMap((sh) => [...(sh.images || []), sh.image]).filter(Boolean).map((i) => i.name);
    check(A, `${no}: signature in the PDF build`, /data:image\/png/.test(on.map((p) => p.html).join("")) && pics(on).includes("Signature"));
    check(A, `${no}: no signature or stamp in the Excel / Word build`, !pics(off).includes("Signature") && !pics(off).includes("Stamp")
      && off.map((p) => p.html).join("").length < on.map((p) => p.html).join("").length);
  }
});

/* ---- the report ------------------------------------------------------------------ */
const failed = results.filter((r) => !r.ok);
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
fs.writeFileSync(path.join(OUT, "index.html"), `<!doctype html><html><head><meta charset="utf-8"><title>Document check</title>
<style>body{font:14px/1.5 system-ui,sans-serif;margin:24px;color:#1d2b3a;background:#f6f8fa}h1{margin:0 0 4px}
.sum{margin:0 0 18px;color:#52606d}table{border-collapse:collapse;background:#fff;width:100%;max-width:1100px}
td,th{border:1px solid #d9e1ea;padding:6px 10px;text-align:left;vertical-align:top}th{background:#eef2f6}
.ok{color:#137333;font-weight:700}.no{color:#b3261e;font-weight:700}.d{color:#52606d;font-size:12.5px}
.docs{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px;max-width:1100px;margin-top:10px}
.docs a{display:block;background:#fff;border:1px solid #d9e1ea;border-radius:6px;padding:8px 10px;color:#0b57d0;text-decoration:none}</style></head>
<body><h1>Export documents — demo check</h1>
<p class="sum">Demo invoice DEMO/2 · ${results.length - failed.length} of ${results.length} checks passed${failed.length ? ` · <b class="no">${failed.length} failed</b>` : " · <b class=\"ok\">all passed</b>"}</p>
<table><tr><th>Area</th><th>Check</th><th>Result</th></tr>
${[...results].sort((a, b) => [...new Set(results.map((r) => r.area))].indexOf(a.area) - [...new Set(results.map((r) => r.area))].indexOf(b.area)).map((r) => `<tr><td>${esc(r.area)}</td><td>${esc(r.what)}${r.detail ? `<div class="d">${esc(r.detail)}</div>` : ""}</td><td class="${r.ok ? "ok" : "no"}">${r.ok ? "PASS" : "FAIL"}</td></tr>`).join("")}</table>
<h2>Look through them yourself</h2><div class="docs">
${written.map((w) => `<a href="preview-${w.no}.html">${w.no} · ${esc(docs.DOC_META[w.doc] || "")} — preview</a>
  ${fs.existsSync(path.join(OUT, `doc-${w.no}.pdf`)) ? `<a href="doc-${w.no}.pdf">${w.no} · PDF (${w.pages} page${w.pages === 1 ? "" : "s"})</a>` : `<a href="print-${w.no}.html">${w.no} · print layout</a>`}`).join("")}
</div></body></html>`);

for (const area of [...new Set(results.map((r) => r.area))]) {
  console.log(`\n${area}`);
  results.filter((r) => r.area === area).forEach((r) =>
    console.log(`  ${r.ok ? "PASS" : "FAIL"}  ${r.what}${!r.ok && r.detail ? `  — ${r.detail}` : ""}`));
}
console.log(`\n${results.length - failed.length}/${results.length} checks passed.  Open ${path.relative(process.cwd(), path.join(OUT, "index.html"))} to look through the papers.`);
await server.close();
process.exit(failed.length ? 1 : 0);
