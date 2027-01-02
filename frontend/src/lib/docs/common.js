/* The export document engine — everything the forty documents are built out
   of, and nothing that belongs to any one of them.

   Every builder pulls live data from ONE selected invoice + the order masters,
   so each document cross-references the same PO / invoice / shipment figures
   (the "enter once, generate everything" story).

   ctx = { inv, buyer, items, buyerMaster, invoices, SUPPLIERS, BUYERS, EXPORTER, supCode }

   `docCtx()` in lib/docCtx.js adapts the API's records into this shape. The
   documents themselves live one to a file beside this one; lib/docs/index.js
   gathers them into the registry the app asks by number. */

import { ADDR_ASPECT, HEAD27_ASPECT, HEAD27_SRC, LOGO_SRC, SIGN_ASPECT, SIGN_SRC, STAMP_ASPECT, STAMP_SRC, head27Image, imgTag, logoImage, primeLogo, signImage, stampImage } from "../logo.js";
import { colLetter, fontCss } from "../xlsx.js";
import { calibriLines, calibriRunLines } from "../calibri.js";
import { boreMm } from "../sequence.js";
import { shipMode, flightLegs, lutYes, containerSize } from "../modes.js";
import { cleanPack, fromOrders, packKind } from "../packaging.js";
import { groupFamily } from "../productGroups.js";
import { roundGross, roundsGross } from "../weights.js";

// The supplier order prints on the letterhead, so the mark is fetched up front.
primeLogo();

/* ---- formatting (self-contained, matches App.jsx conventions) ---- */
export const inr = (n) => "₹" + Math.round(Number(n || 0)).toLocaleString("en-IN");

export const inr2 = (n) => "₹" + Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const usd = (n) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const usdp = (n) => "$" + Number(n || 0).toFixed(4);

export const num = (n, d = 2) => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });

export const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const ddmm = (s) => { if (!s) return ""; const d = new Date(s); return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`; };

export const dmy = (s) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—");

export const gstRate = (hsn) => (String(hsn).startsWith("4819") ? 0.05 : 0.18);

/* A supplier's own GST (Setup → Suppliers → GST %), as a fraction — or null
   when none is set. */
export function supplierGst(ctx, supId) {
  const p = (ctx.SUPPLIERS || []).find((s) => s.id === supId)?.gstPct;
  return p === null || p === undefined || p === "" || !Number.isFinite(Number(p)) ? null : Number(p) / 100;
}

/* Whether a supplier sits in the exporter's own state (Maharashtra, GST state
   code 27). A purchase inside the state is taxed half CGST, half SGST; one
   from anywhere else (Oswin, VP — Daman) is all IGST. Read from the state
   Setup → Suppliers holds, or the GSTIN's state code when that is blank. */
export const HOME_STATE = { name: "maharashtra", code: "27", label: "Maharashtra" };
export function intraState(ctx, supId) {
  const s = supFor(ctx, supId);
  const st = String(s.state || "").trim().toLowerCase();
  if (st) return st.includes(HOME_STATE.name);
  return String(s.gstin || "").trim().startsWith(HOME_STATE.code);
}

/* A rate under 1 % keeps both its places — the LUT's "0.10%", "0.05%". */
export const pctText = (x) => (x > 0 && x < 0.01 ? `${(x * 100).toFixed(2)}%` : `${Number((x * 100).toFixed(2))}%`);

/* ---- export under LUT (V-7.14.0) -------------------------------------------
   A shipment ticked "Export under LUT" (on record packing, V-7.16.0 — on the
   shipment details before) is exported without
   payment of IGST, under the Letter of Undertaking in Setup → Statutory
   details. Its goods are bought from the factories at the merchant exporter's
   concessional 0.1 % (Notification 40/2017 & 41/2017): IGST @ 0.10 % from a
   factory outside Maharashtra, CGST 0.05 % + SGST 0.05 % from one inside it.
   The custom invoice still states 18 % on each line, with nothing charged.
   Only an invoice can be under LUT — the PO-stage papers never are. */
export const LUT_RATE = 0.001;
export const lutOn = (ctx) => {
  if (!ctx || ctx.po) return false;
  return lutYes(ctx.inv?.ship?.lut);
};

/* The LUT as the papers name it — its number and date from Setup → Statutory
   details, a rule left to write them in while they are blank. */
export const lutRef = (ctx) => {
  const E = ctx.EXPORTER || {};
  return { no: E.lut || "______________", date: E.lutDate || "__________" };
};

/* The invoice's declaration of how it is supplied (18, 31). */
export const supplyLine = (ctx) => (lutOn(ctx)
  ? "SUPPLY MEANT FOR EXPORT WITHOUT PAYMENT OF INTEGRATED TAX"
  : "SUPPLY MEANT FOR EXPORT WITH PAYMENT OF INTEGRATED TAX");

/* How one supplier's goods are taxed: its rate (18 % unless Setup gives it
   one) and the heads it falls under — CGST + SGST at half the rate each
   inside Maharashtra, IGST at the full rate outside it. Under LUT, 0.1 %. */
export function supplierTax(ctx, supId) {
  const rate = lutOn(ctx) ? LUT_RATE : supplierGst(ctx, supId) ?? 0.18;
  const intra = intraState(ctx, supId);
  const heads = intra
    ? [{ name: "CGST", rate: rate / 2 }, { name: "SGST", rate: rate / 2 }]
    : [{ name: "IGST", rate }];
  return {
    rate, intra, heads,
    terms: heads.map((h) => `${h.name} @ ${pctText(h.rate)}`).join(" + "),
  };
}

/* The GST an item is taxed at: its supplier's rate when one is set — that is
   what Setup → Suppliers → GST % is for — and otherwise the rate its HSN code
   implies, exactly as before the setting existed. */
export const gstFor = (ctx, it, supId) => supplierGst(ctx, supId ?? it?.supplierId) ?? gstRate(it?.hsn);

/* Barcode stickers per box — the item's own rule, mirroring calc.stickers_per_box:
   a typed-in total wins, otherwise (bag + piece) x multiplier, rounded on the
   GRN range. Labels then carry the item's allowance (1.05 on Oswin). */
export function stickersPerBox(it) {
  const fixed = Number(it.stickersFixed) || 0;
  if (fixed) return fixed;
  const base = (Number(it.bgPerBox) || 0) + (Number(it.pPerBox) || 0);
  const total = base * (it.stickerMult == null ? 1.1 : Number(it.stickerMult));
  return it.stickerRound ? Math.floor(total + 0.5) : total;
}

export function labelsFor(it, boxes) {
  return boxes * stickersPerBox(it) * (Number(it.labelSpoilage) || 1);
}

export function sheetsFor(it, boxes) {
  const up = Number(it.typeUp) || 0;
  const labels = labelsFor(it, boxes);
  return up && labels ? Math.ceil(labels / up) : 0;
}

/* FOB per piece — Oswin quotes per piece, the PP/GRN ranges per 100. */
export function fobPerPiece(it) {
  const unit = Number(it.unitFob100) || 0;
  return (it.fobMode || "100") === "100" ? unit / 100 : unit;
}

/* ---- output ----------------------------------------------------------------
   Downloads go through lib/download.js: Excel is a real .xlsx with the
   arithmetic still live (lib/xlsx.js), PDF is the same HTML through the
   browser's print engine. The builders below annotate the cells that carry a
   calculation — see `tableOf` — and lib/sheet.js reads those annotations back
   out when it converts a document into a worksheet.                        */

/* ---- shared derived data ---- */
/* The invoice's ₹/$ rate: one figure, as it was entered (V-7.18.3). The
   shipment details' rate when one is typed there, else the rate given on
   record packing / Edit invoice (`rbi`) — the server keeps the two in step on
   every save, so they differ only on an invoice untouched since before that,
   whose papers keep the rate they were printed at. Nothing entered → 0, never
   a made-up figure: the rupee columns then read 0 and the heading says the
   rate is not entered (`rateNote`). */
export function rateOf(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
export function exRate(ctx) { return rateOf(ctx.inv.ship?.exRate) || rateOf(ctx.inv.rbi); }
/* A heading's rate words, or "Rate not entered" when the invoice has none. */
export function rateNote(ex, words) { return ex ? words : "Rate not entered"; }

/* ---- by air ----------------------------------------------------------------
   An air consignment (ship.mode "air", Docs/JG_Air_Docs) prints on the same
   papers as a sea one, with the air waybill where the bill of lading was, the
   airline and its flights where the vessel was, no container or seal, the skids
   it is strapped to, and — when it is sold CFR rather than FOB — the freight
   that comes off the invoice value to leave the FOB. `airOf` is null for a sea
   (or land) shipment, so every paper keeps its sea wording untouched there. */
export function airOf(ctx) {
  const s = ctx?.inv?.ship || {};
  if (shipMode(s) !== "air") return null;
  const legs = flightLegs(s).map((f) => ({ no: String(f.no).trim().toUpperCase(), date: f.date || "" }));
  const flights = legs.map((f) => `${f.no}${f.date ? ` DT ${ddmm(f.date)}` : ""}`).join(", ");
  const airline = String(s.airline || "").trim().toUpperCase();
  const terms = String(s.terms || "").trim().toUpperCase() || "FOB MUMBAI";
  const skids = Math.max(0, Math.round(Number(s.skids) || 0));
  return {
    awbNo: String(s.awbNo || "").trim(), awbDate: s.awbDate || "",
    awb: s.awbNo ? `${String(s.awbNo).trim()}${s.awbDate ? ` DT ${ddmm(s.awbDate)}` : ""}` : "",
    airline, legs, flights,
    flightNos: legs.map((f) => f.no).join(", "),
    // "MALAYSIA AIRLINES MH195 DT 11.11.2026, MH 127 DT 13.11.2026"
    shippedPer: [airline, flights].filter(Boolean).join(" "),
    terms,
    incoterm: terms.split(/\s+/)[0] || "FOB",
    fob: /^FOB\b/.test(terms),
    skids,
    skidsText: skids ? `(${String(skids).padStart(2, "0")} SKID${skids === 1 ? "" : "S"})` : "",
    skidWt: Number(s.skidWt) || 0,
    freight: Number(s.freight) || 0,
    freightTerms: String(s.freightTerms || "PREPAID").toUpperCase(),
    dims: String(s.dims || "").toUpperCase(),
    deliveryPlace: String(s.deliveryPlace || "").toUpperCase(),
  };
}

/* What an air invoice states down its left margin (18, 31), each as [line of
   the frame, value, kind]: the weights with the skids added, then either the
   approximate freight and the FOB that leaves (CFR / CIF terms) or the sea
   copy's "freight payable at destination" (FOB terms). `inr` adds the rupee
   figures under the dollars, as the customs copy prints them. `at` is where
   each of the six blocks starts down the frame: spaced out over Page 2 of a
   two-page invoice, closer together on the one-page air form, where their
   file sets them every fourth line from row 40 (Docs/JG_Air_Docs). */
export const AIR_MARGIN_TWO = [5, 12, 19, 26, 33, 40];
export const AIR_MARGIN_ONE = [14, 18, 22, 26, 30, 35];
export function airMargin(ctx, rows, totalUsd, { inr: withInr = true, at = AIR_MARGIN_TWO } = {}) {
  const a = airOf(ctx);
  if (!a) return [];
  const s = ctx.inv.ship || {};
  // Worked out from the packing list since V-7.12.0 — never typed.
  const net = sum(rows, "netTotal");
  const gross = sum(rows, "grossTotal");
  const [nt, gr, sk, tw, fr, fb] = at;
  const out = [
    [nt, "Nett Wt.", "lbl"], [nt + 1, net, "wt"], [nt + 2, "KGS", "txt"],
    [gr, "Gross Wt", "lbl"], [gr + 1, gross, "wt"], [gr + 2, "KGS", "txt"],
  ];
  if (a.skidWt) {
    out.push([sk, "Skid Wt", "lbl"], [sk + 1, a.skidWt, "wt"], [sk + 2, "KGS", "txt"],
      [tw, "Total Wt", "lbl"], [tw + 1, gross + a.skidWt, "wt"], [tw + 2, "KGS", "txt"]);
  }
  if (a.fob) {
    out.push([fr, "Freight", "lbl"], [fr + 1, "Payable at", "lbl"], [fr + 2, "Destination", "lbl"]);
  } else if (a.freight) {
    const ex = exRate(ctx);
    out.push([fr, "Approx Freight", "lbl"], [fr + 1, a.freight, "usd"]);
    if (withInr) out.push([fr + 2, a.freight * ex, "inr"]);
    out.push([fb, "Approx FOB Value", "lbl"], [fb + 1, totalUsd - a.freight, "usd"]);
    if (withInr) out.push([fb + 2, (totalUsd - a.freight) * ex, "inr"]);
  }
  return out;
}

/* The air invoices (18, 31) and packing list (19) are one page whenever the
   goods fit on it, as every paper in Docs/JG_Air_Docs is: the frame runs from
   row 26 to row 79, with the margin, the totals and the declaration all on the
   same sheet. A consignment longer than that takes the two pages a sea one
   does. */
export const CI_ONE_BODY = 54;
export const fitsOnePage = (lines, room) => lines <= room;

/* A sheet that runs only a little past one page — a strip of its last rows
   over the edge — is set to print on one, a shade smaller, as the page the
   preview prints on does. Anything longer is left to run on to the pages it
   needs. Measured in points: the rows' heights against the paper inside its
   margins, once the width has been fitted across. */
export function oneIfClose(sheet, slack = 1.15) {
  const p = sheet.page || {};
  const m = p.margins || { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5 };
  const [pw, ph] = p.orientation === "landscape" ? [842, 595] : [595, 842];
  const width = (sheet.widths || []).reduce((n, w) => n + w * 7 * 0.75, 0);
  const across = Math.min(1, (pw - (m.left + m.right) * 72) / (width || 1));
  const tall = (sheet.rows || []).reduce((n, _, i) => n + (Number(sheet.heights?.[i]) || sheet.defaultRowHeight || 15), 0) * across;
  const room = ph - (m.top + m.bottom) * 72;
  return tall > room && tall <= room * slack ? { ...sheet, page: { ...p, fitW: 1, fitH: 1 } } : sheet;
}

/* The marks down the first three lines of the marks column. By sea their form
   reads "GDW NOS :" / "2001 - 2421" / "2421"; the air form puts the place on
   the mark itself and the count under the run — "GDW / PERTH" / "NOS : 1 - 10"
   / "/ 10". */
export const marksLines = (ctx, marks) => (airOf(ctx)
  ? [marks.prefix, `NOS : ${marks.start} - ${marks.end}`, `/ ${marks.end}`]
  : [[marks.prefix, "NOS :"].filter(Boolean).join(" "), `${marks.start} - ${marks.end}`, String(marks.end)]);

/* The exporter's GSTIN at the foot of an invoice. The air invoices state the
   date it runs from, as their file does. */
export const gstinLine = (ctx) => {
  const E = ctx.EXPORTER;
  if (!E.gstin) return "";
  return airOf(ctx) && E.gstinSince ? `GSTIN : ${E.gstin} w.e.f ${E.gstinSince}` : `GSTIN : ${E.gstin}`;
};

/* The families that print a LEN (MM) column by air: the pipes, as the air
   invoices and packing list do (2" | 300). Sea papers follow LEN_FAMILIES. */
export const AIR_LEN_FAMILIES = ["mxm", "mxf"];
export const lenFamilies = (ctx, pipes = false) => (airOf(ctx) ? AIR_LEN_FAMILIES : pipes ? PIPE_LEN_FAMILIES : LEN_FAMILIES);

export function marksStart(ctx) { const m = (ctx.inv.ship?.marks || "").match(/(\d{3,})/); return m ? Number(m[1]) : 2001; }

export function supFor(ctx, id) { return ctx.SUPPLIERS.find((s) => s.id === id) || {}; }

/* Cartons-and-bundles break-up on a supplier's packing (V-7.18.4). */
export { supplierBundles } from "../constants.js";

/* The order reference a buyer-stage document prints. A PO-stage context
   (Documents → PO Reports) is built around one purchase order, so that number
   is the reference; the invoice-stage contexts fall back to the buyer's own
   standing order number, as before. */
export function orderRefOf(ctx) { return ctx.po || ctx.buyer.orderNo || "—"; }

/* Shipment lines (from the selected invoice) with every derived figure a document may need.

   The carton serials are worked out down the invoice's own lines, in the
   order the invoice numbered them — before anything is narrowed or re-sorted,
   so a line keeps its real carton numbers whichever way it is listed. Then:
   with a supplier chosen (ctx.supplierId) only that supplier's lines are
   kept, and the list is put in the item order (ctx.cmpItems — Setup →
   Additional settings → Groups & order). An invoice raised in that
   order comes out unchanged; an older one is listed in it with each line's
   cartons as they were printed. */
export function L(ctx) {
  const rows = invoiceLines(ctx);
  const kept = ctx.supplierId ? rows.filter((r) => r.supId === ctx.supplierId) : rows;
  if (!ctx.cmpItems) return kept;
  return withBlocks(ctx, kept.map((r, i) => [r, i]).sort((a, b) => ctx.cmpItems(a[0].it, b[0].it) || a[1] - b[1]).map(([r]) => r));
}

/* What a line's share of the rounding to 100 kg (lib/weights.js) adds to its
   gross formula on a worksheet — "+12.345", "-3.2" or nothing — so the sheet
   totals to the round figure the papers state. */
export const grossAdjF = (a) => (a ? `${a > 0 ? "+" : "-"}${Math.abs(Math.round(a * 1000) / 1000)}` : "");

/* Each row told which block — group and sub-group, Setup → Additional
   settings → Groups & order — it sits in, and the first row of every block given the
   heading it opens: `blockHead`. A list that is all one block gets no
   headings, so it prints exactly as it always did. */
export function withBlocks(ctx, rows) {
  if (!ctx.blockOf) return rows;
  rows.forEach((r) => { r.block = ctx.blockOf(r.it); r.blockHead = null; });
  if (new Set(rows.map((r) => r.block.key)).size < 2) return rows;
  rows.forEach((r, i) => { if (i === 0 || rows[i - 1].block.key !== r.block.key) r.blockHead = r.block.label; });
  return rows;
}

/* The supplier sheets (7, 8, 9) rule a band in above a row where a block of
   the range opens (withBlocks) and head it with the block's name ("… · M/F").
   The old size bands (15 MM (1/2"), 20 MM (3/4") …) are no longer printed
   (V-7.13.0). Returns the band's label for a row, or null when the row carries
   straight on. The first row's block is named in the sheet's own header. */
export function bandOpener() {
  return (r, i) => (r.blockHead && i > 0 ? r.blockHead : null);
}

/* The same heading on a hand-built worksheet: the label boxed across the
   sheet's `width` columns. `merges` collects the merge it needs. */
export function blockSheetRow(label, width, rowNo, merges) {
  merges.push(`A${rowNo}:${String.fromCharCode(64 + width)}${rowNo}`);
  return [{ v: label, s: WB.poL }, ...Array.from({ length: width - 2 }, () => ({ v: "", s: WB.poM })), { v: "", s: WB.poR }];
}

/* The heading row a hand-built table opens a block with — the same band the
   tableOf() tables get, spanning `cols` columns. */
export const blockRow = (r, cols) => (r.blockHead
  ? `<tr><td class="sec" colspan="${cols}">${esc(r.blockHead)}</td></tr>` : "");

function invoiceLines(ctx) {
  const ex = exRate(ctx);
  /* A line's cartons start where they were allotted (`serialFrom`, kept for
     good). A line without one — an API that predates it — takes the next
     number down the invoice, as every line once did. */
  let sr = Number(ctx.inv.serialStart) || marksStart(ctx);
  const out = ctx.inv.lines.map((l) => {
    const master = ctx.items.find((x) => x.id === l.itemId) || l.item || {};
    /* Priced as invoiced, not as the master reads today. Everything else —
       packing, volume, weights, stickers — is a physical fact of the item and
       still comes from the master. */
    const priced = l.unitValue == null && l.unitFob100 == null ? master : {
      ...master,
      unitValue: l.unitValue == null ? master.unitValue : Number(l.unitValue),
      valueMode: l.valueMode || master.valueMode,
      unitFob100: l.unitFob100 == null ? master.unitFob100 : Number(l.unitFob100),
      fobMode: l.fobMode || master.fobMode,
    };
    /* Cartons or bundles, as this line says — or as the orders it cleared
       all say (V-7.10.2). Neither, and the item's own (docItem) stands. */
    const chosen = cleanPack(l.packaging) || fromOrders(ctx.inv.poLegs?.[l.itemId]);
    const it = chosen ? { ...priced, pack: packKind(chosen), packType: chosen, packSet: true } : priced;
    const boxes = Number(l.boxes) || 0, packing = Number(it.packing) || 0;
    const pieces = boxes * packing;
    const volTotal = boxes * (Number(it.volume) || 0);
    const netTotal = boxes * (Number(it.netPerBox) || 0);
    const grossTotal = boxes * (Number(it.grossPerBox) || 0);
    const fobPc = fobPerPiece(it), fobTotal = pieces * fobPc;
    const valUnit = Number(it.unitValue) || 0, valTotal = pieces * valUnit;
    const rbiTotal = fobTotal * ex, rateKg = netTotal ? fobTotal / netTotal : 0;
    const bg = Number(it.bgPerBox) || 0, pc = Number(it.pPerBox) || 0, ttl = stickersPerBox(it);
    const stickers = Math.ceil(labelsFor(it, boxes)), sheets = sheetsFor(it, boxes);
    const from = l.serialFrom != null ? Number(l.serialFrom) : sr, to = from + boxes - 1;
    sr = Math.max(sr, from + boxes);
    const range = boxes ? `${from}-${to}` : "—";
    /* The orders these boxes cleared — not every order the item has ever
       been on, which put the same full list against every line. */
    const legs = ctx.inv.poLegs;
    const pos = legs
      ? [...new Set((legs[it.id] || []).map((x) => x.po))]
      : [...new Set(ctx.buyerMaster.filter((r) => r.itemId === it.id).map((r) => r.po))].sort();
    // Stickers a single box consumes, allowance included — inlined into the
    // Excel formulas so the sticker and sheet counts follow the box count.
    const stkPerBox = ttl * (Number(it.labelSpoilage) || 1);
    const typeUp = Number(it.typeUp) || 0;
    return { it, sup: supFor(ctx, l.supplierId), supId: l.supplierId, boxes, packing, pieces, volTotal, netTotal, grossTotal, fobPc, fobTotal, valUnit, valTotal, rbiTotal, rateKg, bg, pc, ttl, stkPerBox, typeUp, stickers, sheets, range, pos, grossAdj: 0 };
  });
  /* The gross brought to the nearest 100 kg over the five heaviest lines
     (lib/weights.js, V-7.12.0) — worked out over the whole invoice, before
     anything is narrowed to one supplier, so a line weighs the same on every
     paper. By air it stays as packed. */
  if (roundsGross(ctx.inv.ship)) {
    const { adj } = roundGross(out.map((r) => r.grossTotal));
    out.forEach((r, i) => {
      if (!adj[i]) return;
      r.grossAdj = adj[i];
      r.grossTotal = Math.round((r.grossTotal + adj[i]) * 1000) / 1000;
    });
  }
  return out;
}

// Buyer-order-stage rows — aggregate the whole order book by item (docs 2A–6)
export function orderAgg(ctx) {
  const ex = exRate(ctx), g = {};
  ctx.buyerMaster.forEach((r) => {
    const master = ctx.items.find((x) => x.id === r.itemId) || r.item;
    if (!master) return;
    /* Priced as the order was agreed — the line's own prices (docOrderLines),
       not the master's today — so a price revised later never restates an
       order already placed (V-7.9.0). The physical facts are the master's. */
    const p = r.item || master;
    const it = { ...master, unitValue: p.unitValue, valueMode: p.valueMode, unitFob100: p.unitFob100, fobMode: p.fobMode };
    if (!g[it.id]) g[it.id] = { it, qty: 0, val: 0, fob: 0, mixed: false, pos: new Set(), rbi: r.rbi };
    const q = Number(r.qty) || 0, x = g[it.id];
    x.qty += q; x.pos.add(r.po); x.rbi = r.rbi;
    x.val += q * (Number(p.unitValue) || 0);
    x.fob += q * fobPerPiece(p);
    if ((Number(p.unitValue) || 0) !== (Number(x.it.unitValue) || 0) || fobPerPiece(p) !== fobPerPiece(x.it)) x.mixed = true;
  });
  const rows = Object.values(g).map((x) => {
    const it = x.it, qty = x.qty, packing = Number(it.packing) || 0;
    const boxes = Math.ceil(qty / packing) || 0;
    const volTotal = boxes * (Number(it.volume) || 0);
    const netTotal = boxes * (Number(it.netPerBox) || 0), grossTotal = boxes * (Number(it.grossPerBox) || 0);
    /* Orders agreed at different prices: the unit is their weighted mean, so
       unit × quantity is still the total. */
    const fobPc = x.mixed && qty ? x.fob / qty : fobPerPiece(it), fobTotal = x.mixed ? x.fob : qty * fobPc;
    const valUnit = x.mixed && qty ? x.val / qty : (Number(it.unitValue) || 0), valTotal = x.mixed ? x.val : qty * valUnit;
    const rbiTotal = fobTotal * ex;
    const bg = Number(it.bgPerBox) || 0, pc = Number(it.pPerBox) || 0, ttl = stickersPerBox(it);
    const stickers = Math.ceil(labelsFor(it, boxes)), sheets = sheetsFor(it, boxes);
    const typeUp = Number(it.typeUp) || 0;
    const stkPerBox = ttl * (Number(it.labelSpoilage) || 1);
    return { it, pos: [...x.pos].sort(), qty, packing, boxes, volTotal, netTotal, grossTotal, fobPc, fobTotal, valUnit, valTotal, rbiTotal, bg, pc, ttl, stkPerBox, stickers, sheets, typeUp };
  }).sort((a, b) => (ctx.cmpItems ? ctx.cmpItems(a.it, b.it) : 0)
    || String(a.it.gd || "").localeCompare(String(b.it.gd || "")));
  return withBlocks(ctx, rows);
}

/* The order book seen the way the supplier PO needs it — one row per item,
   tagged with the factory that makes it. Ordered pieces, not packed boxes:
   the supplier's order exists the moment the buyer's does, long before
   anything has been invoiced. */
export function orderRows(ctx) {
  return orderAgg(ctx).map((r) => ({
    ...r, pieces: r.qty, supId: r.it.supplierId, sup: supFor(ctx, r.it.supplierId),
  }));
}

/* PO → date for the orders a paper cites. An invoice cites the orders its
   boxes cleared (narrowed to the chosen supplier's lines); the PO-stage
   papers, and an invoice from an API without the ledger, the order book. */
function citedOrders(ctx) {
  const seen = {};
  const legs = ctx.inv?.poLegs;
  if (legs && !ctx.po) {
    const mine = new Set(ctx.inv.lines
      .filter((l) => !ctx.supplierId || l.supplierId === ctx.supplierId).map((l) => l.itemId));
    Object.entries(legs).forEach(([itemId, xs]) => {
      if (!mine.has(itemId)) return;
      xs.forEach((x) => { if (!seen[x.po] || x.date < seen[x.po]) seen[x.po] = x.date; });
    });
    return seen;
  }
  ctx.buyerMaster.forEach((r) => { if (!seen[r.po]) seen[r.po] = r.date; });
  return seen;
}

/* The order's number and date as the head of docs 17-19 prints them: the
   proforma's own when the shipment carries one, else the buyer's order number
   against the invoice date, else the run of purchase orders. */
export const proformaNoOf = (ctx) => ctx.inv.ship?.proformaNo || ctx.buyer.orderNo || "";
export const proformaDateOf = (ctx) => ctx.inv.ship?.proformaDate || ctx.inv.date;
/* The letter to the CHA's "Order Copy" number and date — the same order the
   custom invoice gives as "Buyers Order No:" (proformaRefOf). */
export function chaOrderCopy(ctx) {
  const no = proformaNoOf(ctx);
  if (no) return { po: no, date: proformaDateOf(ctx) || "" };
  const orders = Object.entries(citedOrders(ctx)).sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  if (!orders.length) return null;
  return { po: orders.map(([n]) => n).join(", "), date: orders[0][1], dates: orders.map(([, d]) => d) };
}

export function proformaRefOf(ctx) {
  const no = proformaNoOf(ctx), d = proformaDateOf(ctx);
  return no ? `${no}${d ? ` DT ${ddmm(d)}` : ""}` : poHeaderList(ctx);
}

export function poHeaderList(ctx) {
  const seen = citedOrders(ctx);
  return Object.entries(seen).sort((a, b) => a[1].localeCompare(b[1])).map(([po, d]) => `${po} DT ${ddmm(d)}`).join(", ");
}

/* ---- reusable HTML fragments ---- */
export function exporterBlock(ctx) {
  const E = ctx.EXPORTER;
  return `<div class="lg">${esc(E.name)}</div><div class="sub">${esc(E.sub)}</div>
    <div class="sub">${esc(E.addr)}</div>
    <div class="sub">Tel: ${esc(E.tel)} &nbsp;E-Mail: ${esc(E.email)}</div>
    <div class="sub">IEC ${esc(E.iec)} &nbsp;GSTIN ${esc(E.gstin)} &nbsp;PAN ${esc(E.pan)}</div>${statutoryLine(E) ? `
    <div class="sub">${esc(statutoryLine(E))}</div>` : ""}`;
}

/* The exporter's other registrations, as Setup → Statutory details keeps them
   (V-7.12.0) — "LUT No. AD270326012345X DT 01.04.2026 · RCMC No. … · MSME
   No. …", each only once it is filled in. */
export const statutoryLine = (E) => [
  E?.lut && `LUT No. ${E.lut}${E.lutDate ? ` DT ${E.lutDate}` : ""}`,
  E?.rcmc && `RCMC No. ${E.rcmc}${E.rcmcDate ? ` DT ${E.rcmcDate}` : ""}`,
  E?.msme && `MSME No. ${E.msme}`,
].filter(Boolean).join("  ·  ");

// Two-column masthead: exporter identity (left) + invoice / shipment meta (right)
export function masthead(ctx, docTitle, opts = {}) {
  const inv = ctx.inv, s = inv.ship || {}, b = ctx.buyer;
  const meta = [
    ["Invoice No.", `${inv.invoiceNo} DT ${ddmm(inv.date)}`],
    ["Buyer's Order No.", `${b.orderNo || "—"}`],
    opts.po ? ["PO No(s).", poHeaderList(ctx)] : null,
    ["IEC", ctx.EXPORTER.iec],
    ...(airOf(ctx) ? [
      airOf(ctx).awb ? ["AWB No.", airOf(ctx).awb] : null,
      s.sbNo ? ["S/B No.", `${s.sbNo} DT ${ddmm(s.sbDate)}`] : null,
      airOf(ctx).shippedPer ? ["Shipped per", airOf(ctx).shippedPer] : null,
    ] : [
      s.blNo ? ["BL No.", `${s.blNo} DT ${ddmm(s.blDate)}`] : null,
      s.sbNo ? ["S/B No.", `${s.sbNo} DT ${ddmm(s.sbDate)}`] : null,
      s.vessel ? ["Shipped per", s.vessel] : null,
    ]),
    ["Country of Origin", ctx.EXPORTER.origin],
    ["Final Destination", s.finalDest || b.country],
  ].filter(Boolean);
  const metaRows = meta.map(([k, v]) => `<tr><td class="k">${esc(k)}</td><td class="b">${esc(v)}</td></tr>`).join("");
  const consignee = `<tr><td class="k">On Account &amp; Risk of</td><td class="b">Messrs ${esc(b.name)} &nbsp;T/A ${esc(b.brand)}<br>${esc(b.addr || "")}</td></tr>`;
  return `<div class="title">${esc(docTitle)}</div>
    <table style="width:100%"><tr>
      <td style="width:52%">${exporterBlock(ctx)}</td>
      <td><table style="width:100%">${metaRows}</table></td>
    </tr>
    <tr><td colspan="2"><table style="width:100%">${consignee}</table></td></tr></table>`;
}

/* Generic data table.

   cols = [{ h, r?, c?, f(row) -> cell html,
             key?, t?, v?(row) -> number, fml? }]

   The last four are what make the Excel download live rather than a picture
   of one. `key` names the column; `t` is the number format; `v` gives the
   exact value (no ₹, no thousands separator, no rounding); `fml` is a formula
   written in terms of other columns' names — "{qty}*{rate}" — which
   lib/sheet.js resolves to real cell references at conversion time. Anything
   a row genuinely holds as a constant is inlined into the formula, so the
   figures that depend on it still move when a quantity is edited.

   foot = [{ v, r?, span?, sum?, t? }] — `sum` names the column to total.  */
export const attr = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function cellData(c, row) {
  const bits = [];
  if (c.t) bits.push(`data-t="${attr(c.t)}"`);
  if (c.fml) {
    const f = typeof c.fml === "function" ? c.fml(row) : c.fml;
    if (f) bits.push(`data-f="${attr(f)}"`);
  } else if (c.v) {
    const n = Number(c.v(row));
    if (Number.isFinite(n)) bits.push(`data-v="${n}"`);
  }
  return bits.length ? " " + bits.join(" ") : "";
}

export function tableOf(cols, rows, foot, sectionRows) {
  const head = `<tr>${cols.map((c) => `<th${c.key ? ` data-k="${attr(c.key)}"` : ""}>${c.h}</th>`).join("")}</tr>`;
  const dataRow = (row) => `<tr>${cols.map((c) => `<td class="${c.r ? "r" : c.c ? "c" : ""}"${cellData(c, row)}>${c.f(row)}</td>`).join("")}</tr>`;
  // Rows that open a block of their range (withBlocks) head it, unless the
  // caller sections the table itself.
  if (!sectionRows && rows.some((r) => r && r.blockHead)) sectionRows = rows.map((r) => r.blockHead || null);
  const body = rows.map((row, i) => (sectionRows && sectionRows[i]
    ? `<tr><td class="sec" colspan="${cols.length}">${esc(sectionRows[i])}</td></tr>${dataRow(row)}`
    : dataRow(row))).join("");
  const f = foot
    ? `<tr class="tot">${foot.map((cell) => {
      const bits = [];
      if (cell.t) bits.push(`data-t="${attr(cell.t)}"`);
      if (cell.sum) bits.push(`data-sum="${attr(cell.sum)}"`);
      return `<td class="${cell.r ? "r" : ""}"${cell.span ? ` colspan="${cell.span}"` : ""}${bits.length ? " " + bits.join(" ") : ""}>${cell.v}</td>`;
    }).join("")}</tr>`
    : "";
  return `<table>${head}${body}${f}</table>`;
}

/* RoundUp that survives a zero divisor — Excel would show #DIV/0! and the
   client's sheets never do. */
export const upDiv = (a, b) => `IF(${b}=0,0,ROUNDUP(${a}/${b},0))`;

export const sum = (a, k) => a.reduce((s, x) => s + (Number(x[k]) || 0), 0);

/* Who signs the export papers, and where they are signed. */
export const SIGNATORY = "Mr Aalok M Shah";

export const declBlock = (ctx) => { const E = ctx.EXPORTER; return `<table style="width:100%"><tr><td class="k" style="width:20%">Place</td><td>Mumbai</td><td class="k" style="width:20%">Date</td><td>${ddmm(ctx.inv.date)}</td></tr>
  <tr><td class="k">Signature</td><td colspan="3">For ${esc(E.name)} &nbsp;— &nbsp;${SIGNATORY}, Proprietor</td></tr></table>`; };

/* ---------- The client's own workbooks, rebuilt cell for cell ---------------
   Docs 2 and 3 are the sheets the client reads as files rather than as
   reports — 2 goes to the label printer, 3 to the packer — so both are
   reproduced against the workbooks in Docs/Jaikvin Process/Numbering:
   2-Barcode.xlsx and 3-Packing.xlsx. Same columns, same two-line header, the
   PO banner merged across the top, Arial 10 on a black hairline grid, codes in
   their green, and the derived columns still worked out by formula. They write
   the worksheet directly instead of going through htmlToSheet — the layout is
   theirs, not the app's — and the preview and PDF use the same grid.

   The description prints as they print it, with the size dropped to a second
   line where the master already ends on it.                                */
export function bcDescription(it) {
  const d = String(it.description || "").trim();
  const size = String(it.size || "").trim();
  const length = String(it.length || "").trim();
  if (!size) return d;
  /* Their second line is the size as the master spells it — "15MM" on a plain
     item, "80 x 15MM" where there is a length — so the longest of those the
     description actually ends on is where it breaks. */
  const endings = [size, `${size}MM`, `${size} MM`];
  if (length) endings.push(`${length} x ${size}MM`, `${length} x ${size} MM`);
  const low = d.toLowerCase();
  const at = endings
    .map((e) => (low.endsWith(e.toLowerCase()) ? d.length - e.length : -1))
    .reduce((best, i) => (i > 0 && (best < 0 || i < best) ? i : best), -1);
  return at > 0 ? `${d.slice(0, at).trim()}\n${d.slice(at)}` : d;
}

/* Their packing sheet writes the HSN the customs way — 39174000 as 3917.4000
   — so an 8-digit code is printed on that scale. Anything else stays as typed. */
export function hsnValue(it) {
  const raw = String(it.hsn || "").trim();
  return /^\d{8}$/.test(raw) ? Number(raw) / 10000 : null;
}

/* A size or a length typed as digits is a number in their books (15, 225) —
   text there flags every cell with Excel's "number stored as text". Anything
   else (1/2", 20*15) stays as typed. */
export const numCell = (v, s) => {
  const t = String(v ?? "").trim();
  return /^\d+(\.\d+)?$/.test(t) ? { v: Number(t), t: "n", s } : { v: t, s };
};

export const hsnText = (it) => { const n = hsnValue(it); return n == null ? String(it.hsn || "") : n.toFixed(4); };

/* Their purchase sheet writes money as "₹ 1,234.00" — the rupee sign, a space,
   then the figure — and heads the price columns with the date the price list
   was agreed on, in red. */
export const RUPEE = '"₹"\\ #,##0.00';

export const RS = '"Rs."\\ #,##0.00';

export const USD = '"$"#,##0.00';

export const ddmmyy = (s) => { if (!s) return ""; const d = new Date(s); return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getFullYear()).slice(2)}`; };

/* The date heading Purchase's value columns: the supplier's price list the
   order was priced from (Other Reports → Price list) — `field` "fobFrom" for
   our own list, the FOB Sales is headed with — the latest where the
   lines come from more than one. An order whose items were never repriced
   has no price-list date and keeps the order's own date.

   V-7.18.4: a row that names the orders it came from (`pos`) reads only those
   orders' lines — the supplier Purchase sheet (8) is headed with the price
   list of the orders its invoice cleared, not of every order for the item. */
export function priceListDateOf(ctx, rows, field = "priceFrom") {
  const want = new Map();
  (rows || []).forEach((r) => {
    const id = r.it?.id;
    if (id == null) return;
    const pos = Array.isArray(r.pos) && r.pos.length ? r.pos.map(String) : null;
    const had = want.get(id);
    // One row for the item with no orders named reads all of them.
    want.set(id, had === null || !pos ? null : new Set([...(had || []), ...pos]));
  });
  const d = (ctx.buyerMaster || []).filter((l) => want.has(l.itemId)
    && (want.get(l.itemId) === null || want.get(l.itemId).has(String(l.po))))
    .map((l) => l.item?.[field] || "").reduce((a, b) => (b > a ? b : a), "");
  return d || ctx.inv.date;
}

/* On screen a figure has to read exactly as the cell it copies: "0.000" carries
   no separators at all, and their rupee format groups in thousands, not lakhs. */
export const wbFixed = (n, d) => Number(n || 0).toFixed(d);

export const wbRupee = (n) => `₹ ${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/* Their column widths and row heights are the design, and they fit their own
   data — a five-digit order number, a two-line description. Ours is not always
   that short: a line can carry half a dozen purchase orders, and a description
   can run past the column. So the sheet is measured after it is built. A column
   may widen to what is actually in it (never past a point where the layout
   stops looking like theirs), and a row grows to as many lines as its wrapped
   cells need. Nothing is ever cut off, and a sheet whose data is as short as
   theirs comes out at exactly their sizes. */
export const LINE_PT = 12.75;

export function fitSheet(sheet, opts = {}) {
  /* linePt and charScale are for type larger than the 10.5pt the line count
     is reckoned for: fewer characters to a line, and taller lines. */
  const { widen = true, maxGrow = 2, maxWidth = 46, linePt = LINE_PT, charScale = 1 } = opts;
  const widths = (sheet.widths || []).slice();
  const heights = (sheet.heights || []).slice();
  const rows = sheet.rows || [];

  /* A run of merged cells is one cell on the page: its text says nothing about
     how wide any single column should be, and it has all of their widths to
     wrap into. */
  const covered = new Set();
  const spanOf = new Map();
  (sheet.merges || []).forEach((ref) => {
    const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(String(ref));
    if (!m) return;
    const col = (s) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
    const [c1, r1, c2, r2] = [col(m[1]), +m[2], col(m[3]), +m[4]];
    spanOf.set(`${r1}:${c1}`, [c1, c2]);
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) covered.add(`${r}:${c}`);
  });
  const roomAt = (r, i) => {
    const span = spanOf.get(`${r}:${i + 1}`);
    if (!span) return widths[i] ?? 9.14;
    let w = 0;
    for (let c = span[0]; c <= span[1]; c++) w += widths[c - 1] ?? 9.14;
    return w;
  };

  if (widen) {
    rows.forEach((row, ri) => (row || []).forEach((cell, i) => {
      if (!cell || cell.f || widths[i] == null || covered.has(`${ri + 1}:${i + 1}`)) return;
      const text = String(cell.v ?? "");
      if (!text) return;
      /* Text left in a cell whose neighbour is empty simply runs on across it —
         that is how a section label sits over the columns beside it, and it
         needs no more room. A figure has nowhere to run to, so it always does. */
      const s = cell.s || {};
      const flows = !s.align || s.align === "left";
      const next = (row || [])[i + 1];
      const nextHasText = next && String(next.v ?? "") !== "";
      if (cell.t !== "n" && !s.fmt && flows && !nextHasText) return;
      const wrap = !!s.wrap;
      const longest = text.split("\n").reduce((m, s2) => Math.max(m, s2.length), 0);
      // A column's width is in characters, plus what Excel keeps for padding.
      const want = longest + 0.7;
      // A wrapped column grows only so far; past that the row takes the lines.
      const grown = Math.min(want, wrap ? 24 : maxWidth, widths[i] * maxGrow);
      if (grown > widths[i] + 0.1) widths[i] = grown;
    }));
  }

  rows.forEach((row, ri) => {
    let lines = 1;
    (row || []).forEach((cell, i) => {
      if (!cell || !cell.s || !cell.s.wrap) return;
      const text = String(cell.v ?? "");
      if (!text || (covered.has(`${ri + 1}:${i + 1}`) && !spanOf.has(`${ri + 1}:${i + 1}`))) return;
      const per = Math.max(4, Math.floor((roomAt(ri + 1, i) - 1) * charScale));
      lines = Math.max(lines, text.split("\n")
        .reduce((n, seg) => n + Math.max(1, Math.ceil(seg.length / per)), 0));
    });
    const need = lines * linePt;
    if (lines > 1 && need > (heights[ri] || 0)) heights[ri] = need;
  });

  return { ...sheet, widths, heights };
}

/* ---- printed forms ---------------------------------------------------------
   The e-way bill and the despatch instruction are not tables. They are runs of
   merged cells laid across one fixed grid — a label two columns wide, the box
   beside it five — and that is what makes the boxes on the sheet line up the
   way they line up on the form.

   A row is written as [span, cell] pairs whose spans add up to the grid, and
   the builder does the two things that are easy to get wrong by hand: it
   merges the run, and it gives the cells the run covers only the edges the run
   itself owns. Leave them their own left and right and Excel rules a line down
   every column the run crosses — the box comes out striped.               */
export const trimEdges = (edges, first, last) =>
  [...edges].filter((c) => (c !== "l" || first) && (c !== "r" || last)).join("");

export function formGrid(width) {
  const rows = [];
  const merges = [];
  const heights = [];

  const edgesOf = (s, first, last) => {
    const b = s ? s.border : undefined;
    // A border ruling its edges in different weights trims the same way: the
    // run's left edge stays on the first cell, its right edge on the last.
    if (b && typeof b === "object") {
      return { ...s, border: { ...b, l: first ? b.l : "", r: last ? b.r : "" } };
    }
    if (typeof b !== "string") return s;                 // false / undefined pass through
    const [raw, rgb] = b.split("#");
    const kept = trimEdges(raw === "box" ? "lrtb" : raw, first, last);
    return { ...s, border: kept ? (rgb ? `${kept}#${rgb}` : kept) : false };
  };

  /* `cells` is [[span, cell], …]; a cell is the workbook writer's own
     { v | f, t?, s? }. A trailing gap in the grid is left blank. A third
     element carries the run down that many further rows, for the few boxes on
     a form that are taller than the line they start on — the exporter's name on
     the customs invoice, set at 18pt across two of them, or on the letter to
     the CHA the tick that answers for the two lines beside it.

     The rows under such a run still give a cell for every column it covers:
     they are inside the merge, so nothing of them is printed, but the grid is
     laid straight and every later run on those rows lands where it was meant
     to. Leave them out and the row shifts left by the width of the run. */
  const row = (cells = [], height) => {
    const out = [];
    (cells || []).forEach(([span, cell, down = 0]) => {
      const room = width - out.length;
      if (room < 1) return;                              // the grid is full
      const n = Math.max(1, Math.min(span, room));
      const at = out.length + 1;
      for (let k = 0; k < n; k++) {
        const s = edgesOf(cell.s, k === 0, k === n - 1);
        out.push(k === 0 ? { ...cell, s } : { v: "", s });
      }
      const r0 = rows.length + 1;
      if (n > 1 || down) merges.push(`${colLetter(at)}${r0}:${colLetter(at + n - 1)}${r0 + down}`);
    });
    rows.push(out);
    if (height) heights[rows.length - 1] = height;
    return rows.length;
  };
  /* A gap carries one blank styled cell: a row with nothing in it at all is
     left out of the file, and its height would go with it. */
  const gap = (height) => row([[1, { v: "", s: { border: false } }]], height);

  return { rows, merges, heights, row, gap, width, at: () => rows.length };
}

export const WB = {
  poL: { font: "refb", border: "ltb", valign: "center" },
  poM: { font: "refb", border: "tb", valign: "center" },
  poR: { font: "refb", border: "rtb", valign: "center" },
  poB: { font: "refb", border: "b", valign: "center" },
  poBox: { font: "refb", border: "box", valign: "center" },
  head: { font: "refb", border: "box", align: "center", valign: "center" },
  headRed: { font: "refr", border: "box", align: "center", valign: "center" },
  money: { font: "ref", border: "box", valign: "center", fmt: RUPEE },
  totMoney: { font: "refb", border: "box", valign: "center", fmt: RUPEE },
  usd: { font: "ref", border: "box", valign: "center", fmt: USD },
  totUsd: { font: "refb", border: "box", valign: "center", fmt: USD },
  rs: { font: "ref", border: "box", valign: "center", fmt: RS },
  totRs: { font: "refb", border: false, valign: "center", fmt: RS },
  rate: { font: "refb", border: "box", valign: "center", fmt: RUPEE },
  plain: { font: "ref", border: "box", valign: "center" },
  headW: { font: "refb", border: "box", align: "center", valign: "center", wrap: true },
  headL: { font: "refb", border: "ltb", align: "center", valign: "center" },
  headR: { font: "refb", border: "rtb", align: "center", valign: "center" },
  gd: { font: "refg", border: "box", align: "left", valign: "center" },
  gdC: { font: "refg", border: "box", align: "center", valign: "center" },
  desc: { font: "ref", border: "box", valign: "center", wrap: true },
  code: { font: "refb", border: "box", align: "center", valign: "center", quote: true },
  hsn: { font: "ref", border: "box", align: "center", valign: "center", fmt: "0.0000", quote: true },
  textL: { font: "ref", border: "box", align: "left", valign: "center" },
  barNum: { font: "ref", border: "box", align: "center", valign: "center", fmt: "0" },
  numC: { font: "ref", border: "box", align: "center", valign: "center" },
  num: { font: "ref", border: "box", valign: "center" },
  num2: { font: "ref", border: "box", valign: "center", fmt: "0.00" },
  num3: { font: "ref", border: "box", valign: "center", fmt: "0.000" },
  endGd: { font: "refg", border: "tb", align: "left", valign: "center" },
  endB: { font: "refb", border: "tb", align: "left", valign: "center" },
  end: { font: "ref", border: "tb", align: "left", valign: "center" },
  endDesc: { font: "ref", border: "tb", valign: "center", wrap: true },
  tot: { font: "refb", border: "box", valign: "center" },
  totC: { font: "refb", border: "box", align: "center", valign: "center" },
  tot2: { font: "refb", border: "box", valign: "center", fmt: "0.00" },
  tot3: { font: "refb", border: "box", valign: "center", fmt: "0.000" },
};

/* ---------- Doc 6 · Suppliers' PO ------------------------------------------
   Rebuilt against 6-Suppliers' PO.xlsx, which is not a report but a letter:
   a printed order form on the exporter's letterhead, then an annexure sheet of
   the items per range. Each factory still receives its own paper — that split
   is what the whole document is for — so a supplier's workbook is the letter
   followed by its annexures, and the downloads stay supplier by supplier.

   Their letter groups the goods the way their master does, PP mouldings first
   and nylon (GRN) after, each under its own sub-heading, with one annexure
   sheet per range. `stickerRule` on the item is what says which range it is.  */
export const RANGES = [
  { key: "pp", head: "PP MOULDED FITTINGS", tab: "PP", tabColor: "FFC00000", scale: 78, is: (r) => (r.it.stickerRule || "pp") !== "grn" },
  { key: "grn", head: "NYLON MOULDED FITTINGS", tab: "GRN", tabColor: "FFFFFF00", scale: 88, is: (r) => r.it.stickerRule === "grn" },
];

/* A range whose goods fall in more than one group or sub-group (Setup →
   Additional settings → Groups & order — Oswin's BST and M/F pipes and its
   hydro tubes, say) gets an annexure per block, each headed with its name. */
export const rangesOf = (arr) => RANGES.flatMap((g) => {
  const rows = arr.filter(g.is);
  if (!rows.length) return [];
  const parts = [];
  rows.forEach((r) => {
    const key = r.block?.key || "";
    let part = parts.find((p) => p.key === key);
    if (!part) parts.push(part = { key, block: r.block, rows: [] });
    part.rows.push(r);
  });
  if (parts.length < 2) return [{ ...g, rows }];
  const used = new Set();
  const groupsIn = new Set(parts.map((p) => p.block?.group || ""));
  return parts.map((p) => {
    // A sub-group by its own name; a group's "everything else" by the group's
    // when the range spans more than one group.
    const name = p.block?.name || (groupsIn.size > 1 ? p.block?.group || "" : "");
    // A sheet tab: 31 characters at most, none of []:*?/\, never repeated.
    let tab = (name ? `${g.tab} ${name}` : g.tab).replace(/[[\]:*?/\\]/g, " ").slice(0, 31).trim();
    while (used.has(tab)) tab = `${tab.slice(0, 28)} ${used.size}`;
    used.add(tab);
    return { ...g, rows: p.rows, tab, head: name ? `${g.head} — ${String(name).toUpperCase()}` : g.head };
  });
});

export const perUnitOf = (it) => (it.uom === "MTR" ? "Per Metre" : "Per Piece");

/* The addressee of the supplier PO as their letter types it: "Messrs." run
   straight into the name with a comma after it, then each line of the
   address on a row of its own. */
export const supplierParty = (s) => [`Messrs.${String(s.name || "").replace(/,\s*$/, "")},`,
  ...String(s.addr || "").split(/\r?\n/).map((x) => x.trim()), s.place || "",
  s.gstin ? `GSTIN : ${s.gstin}` : ""].filter(Boolean);

export const poRefOf = (ctx, s) => `${orderRefOf(ctx)}-${s.code || ""} DT ${ddmm(ctx.inv.date)}`;

/* An ISO date `days` before another, as an ISO date again. */
export const daysBefore = (iso, days) => {
  if (!iso) return "";
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return "";
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};

/* The purchase order an invoice's goods are bought from a factory under
   (Suppliers' Reports → Purchase order, V-7.14.0) — what the GST declaration
   and the GST documents cite. Its number is the buyer's order that cleared
   the most of that factory's boxes on the invoice (the older order on a
   tie), with the factory's code after it ("2036486-OS"); it is dated ten days
   before the invoice. Without the clearing ledger, the first order on the
   factory's lines. */
export function lutPoOf(ctx, sid) {
  const s = supFor(ctx, sid);
  const lines = (ctx.inv?.lines || []).filter((l) => l.supplierId === sid);
  const legs = ctx.inv?.poLegs;
  const tally = new Map();                       // po → { boxes, date }
  if (legs) {
    lines.forEach((l) => (legs[l.itemId] || []).forEach((x) => {
      const t = tally.get(x.po) || { boxes: 0, date: x.date || "" };
      t.boxes += Number(x.boxes) || 0;
      if (x.date && (!t.date || x.date < t.date)) t.date = x.date;
      tally.set(x.po, t);
    }));
  }
  let po = [...tally.entries()]
    .sort((a, b) => b[1].boxes - a[1].boxes || String(a[1].date).localeCompare(String(b[1].date)) || String(a[0]).localeCompare(String(b[0])))[0]?.[0];
  if (!po) {
    const mine = new Set(lines.map((l) => l.itemId));
    po = (ctx.buyerMaster || []).filter((r) => mine.has(r.itemId)).map((r) => r.po).sort()[0] || ctx.buyer?.orderNo || "";
  }
  const date = daysBefore(ctx.inv?.date, 10);
  const no = `${po}${s.code ? `-${s.code}` : ""}`;
  return { po, no, date, ref: `${no} DT ${ddmm(date)}` };
}

/* The exporter's own lines, as the letterhead prints them. */
export const addrLines = (E) => String(E.addr || "").split(",").reduce((out, part) => {
  const line = out[out.length - 1];
  if (line && (line + "," + part).length <= 52) out[out.length - 1] = `${line},${part}`;
  else out.push(part.trim());
  return out;
}, []);

/* --- the letter (their "Page1") ---------------------------------------------
   Rebuilt cell for cell against 6-Suppliers' PO.xlsx (V-7.10.0): every border
   weight (thin frame, hairlines between the goods, a double rule under the
   nett value), every face and ink, the merges — the name across two rows,
   our GSTIN boxed over three — and the cells their book leaves bottom-aligned
   or shrunk to fit. The workbook's own face is Times New Roman 10. */
const TXT = "0;\\-0;;@";                 // their text cells' format: zero prints blank
const RUPEE_T = '"₹"\\ #,##0.00;"₹"\\ \\-#,##0.00';

/* Our address as the letterhead types it: each line but the last ends in its
   comma. */
export const letterAddr = (E) => {
  const lines = addrLines(E);
  return lines.map((l, i) => (i < lines.length - 1 && !/,$/.test(l) ? `${l},` : l));
};
// The PAN as their letter writes it: AVIPS-4808-H.
export const panText = (p) => String(p || "").replace(/^([A-Z]{5})(\d{4})([A-Z])$/i, "$1-$2-$3");

/* Their "Your Ref" runs over two lines of the box. A line break typed in the
   supplier's reference is kept; a long one-liner breaks at a word. */
export function yourRefLines(t) {
  const s = String(t || "").trim();
  if (!s) return ["", ""];
  if (/\n/.test(s)) { const [a, ...b] = s.split(/\r?\n/); return [a.trim(), b.join(" ").trim()]; }
  if (s.length <= 40) return [s, ""];
  const at = s.lastIndexOf(" ", 40);
  return at > 0 ? [s.slice(0, at), s.slice(at + 1)] : [s, ""];
}

/* `opts.ref` gives the order's own number and date in place of the PO-stage
   one — the purchase order raised off an invoice (8A, V-7.14.0). */
export function supplierLetterSheet(ctx, s, arr, opts = {}) {
  const E = ctx.EXPORTER;
  const addr = letterAddr(E);
  const groups = rangesOf(arr);
  const marks = ctx.inv.ship?.marks || ctx.buyer?.brand || "";
  const tax = supplierTax(ctx, s.id);
  const [ref1, ref2] = yourRefLines(s.yourReference);
  const value = (arr || []).reduce((n, x) => n + x.pieces * x.valUnit, 0);
  const logo = logoImage();

  // A cell: value, then its style. `b` is the edges, `h` its hairlines.
  const B = (spec = "", hair = "", dbl = "") => {
    const o = {};
    for (const e of "lrtb") {
      if (dbl.includes(e)) o[e] = "double";
      else if (hair.includes(e)) o[e] = "hair";
      else if (spec.includes(e)) o[e] = "thin";
    }
    return Object.keys(o).length ? o : false;
  };
  const st = (font, b, more = {}) => ({ font, border: b, valign: "bottom", ...more });
  const c = (v, s) => (typeof v === "object" && v !== null && v.f ? { ...v, s } : { v, s });
  const E0 = (b) => ({ v: "", s: st("normTnr", b) });       // an empty cell of their frame

  const out = [];
  const heights = [];
  const merges = [];
  const row = (cells, h) => { out.push(cells); heights[out.length - 1] = h; return out.length; };
  const M = (a, b) => merges.push(`${a}:${b}`);

  // 1 · title
  let r = row([c("EXPORT PURCHASE ORDER", st("refr", B("lrtb"), { align: "center", fmt: TXT })),
    E0(B("tb")), E0(B("tb")), E0(B("tb")), E0(B("tb")), E0(B("tb")), E0(B("rtb"))]);
  M(`A${r}`, `G${r}`);

  // 2-7 · letterhead on the left, the order's particulars boxed on the right
  r = row([c(E.name, st("brand", B("lrt"), { align: "right", fmt: TXT })), E0(B("t")), E0(B("rt")),
    c("Purchase Order", st("refbb", B("lt"), { shrink: true, fmt: TXT })),
    c(opts.ref || poRefOf(ctx, s), st("ref", B("rt"), { fmt: TXT })), E0(B("t")), E0(B("rt"))], 12.75);
  M(`A${r}`, `C${r + 1}`); M(`E${r}`, `G${r}`);
  r = row([E0(B("l")), E0(B("")), E0(B("r")),
    c("No and Date :", st("refbb", B("lb"), { fmt: TXT })),
    c("", st("ref", B("rb"), { fmt: TXT })), E0(B("b")), E0(B("rb"))], 12.75);
  M(`E${r}`, `G${r}`);
  r = row([c(E.sub || "Merchant Exporters", st("refmn", B("lr"), { align: "right", fmt: TXT })), E0(B("")), E0(B("r")),
    c("Your Ref:", st("refbb", B("lt"), { fmt: TXT })),
    c(ref1, st("ref", B("rt"), { fmt: TXT })), E0(B("t")), E0(B("rt"))]);
  M(`A${r}`, `C${r}`); M(`E${r}`, `G${r}`);
  r = row([c(addr[0] || "", st("refbl", B("lr"), { align: "right", fmt: TXT })), E0(B("")), E0(B("r")),
    c("", st("ref", B("lb"), { fmt: TXT })),
    c(ref2, st("ref", B("rb"), { fmt: TXT })), E0(B("b")), E0(B("rb"))]);
  M(`A${r}`, `C${r}`); M(`E${r}`, `G${r}`);
  r = row([c(addr[1] || "", st("refbl", B("lr"), { align: "right", fmt: TXT })), E0(B("")), E0(B("r")),
    c("Order of:", st("refbb", B("lt"), { fmt: TXT })),
    c("PP & NYLON MOULDED FITTINGS", st("ref", B("rt"), { fmt: TXT })), E0(B("t")), E0(B("rt"))]);
  M(`A${r}`, `C${r}`); M(`E${r}`, `G${r}`);
  r = row([c(`Tel: ${E.tel} E-Mail: ${E.email}`, st("refbl", B("lrb"), { align: "right", fmt: TXT })), E0(B("b")), E0(B("rb")),
    c("", st("refbl", B("lb"), { fmt: TXT })),
    c("", st("ref", B("rb"), { fmt: TXT })), E0(B("b")), E0(B("rb"))]);
  M(`A${r}`, `C${r}`); M(`E${r}`, `G${r}`);

  /* 8-13 · the addressee on the left; our GSTIN boxed over three rows on the
     right, then the buyer's marks. Their form has five lines for the
     addressee; a longer address takes more rows and the marks box grows. */
  const party = supplierParty(s);
  const n = Math.max(5, party.length);
  const top = out.length + 1;
  r = row([c("To,", st("refbb", B("lt"), { fmt: TXT })), c("", st("ref", B("rt"), { fmt: TXT })), E0(B("rt")),
    c(`GSTIN : ${E.gstin}\nPAN No: ${panText(E.pan)}`, st("refbb", B("lrtb"), { align: "center", valign: "center", wrap: true, fmt: TXT })),
    E0(B("t")), E0(B("t")), E0(B("rt"))], 12.75);
  M(`B${r}`, `C${r}`); M(`D${r}`, `G${r + 2}`);
  for (let i = 0; i < n; i++) {
    const last = i === n - 1;
    const rr = top + 1 + i;                 // this row's number
    const left = [c(party[i] || "", st("ref", B(last ? "lrb" : "lr"), { align: "left", fmt: TXT })),
      E0(B(last ? "b" : "")), E0(B(last ? "rb" : "r"))];
    let right;
    if (rr <= top + 2) {                   // under the GSTIN box
      const end = rr === top + 2;
      right = [E0(B(end ? "lb" : "l")), E0(B(end ? "b" : "")), E0(B(end ? "b" : "")), E0(B(end ? "rb" : "r"))];
    } else if (rr === top + 3) {
      right = [c("Shipping Marks", st("refbb", B("lrt"), { align: "center", fmt: TXT })), E0(B("t")), E0(B("t")), E0(B("rt"))];
    } else {
      const v = rr === top + 4 ? marks : "";
      right = [c(v, st(rr === top + 4 ? "refbb" : "ref", B(last ? "lrb" : "lr"), { align: "center", fmt: TXT })),
        E0(B(last ? "b" : "")), E0(B(last ? "b" : "")), E0(B(last ? "rb" : "r"))];
    }
    row([...left, ...right]);
    M(`A${rr}`, `C${rr}`);
    if (rr >= top + 3) M(`D${rr}`, `G${rr}`);
  }

  // 14-17 · the goods table's heading
  const HB = (v, b, more = {}) => c(v, st("refb", b, { align: "center", fmt: TXT, ...more }));
  r = row([c("DESCRIPTION OF GOODS.", st("refbb", B("lrtb"), { fmt: TXT })), E0(B("tb")), E0(B("rtb")),
    ...["QUANTITY", "Unit Price.", "Per Unit", "Total Value."].map((h) => c(h, st("refbb", B("lrtb"), { align: "center", fmt: TXT })))]);
  M(`A${r}`, `C${r}`);
  r = row([c("PP & NYLON MOULDED FITTINGS", st("refb", B("lrt", "b"), { valign: "center" })), E0(B("t", "b")), E0(B("rt", "b")),
    HB("PIECES", B("lr")), HB("Rs.", B("lr")), c("", st("refbu", B("t"), { align: "center" })),
    c("Ex-Works.", st("refbu", B("lrt"), { align: "center", shrink: true, fmt: TXT }))]);
  M(`A${r}`, `C${r}`);

  const IT = (b, more) => st("ref", b, { valign: "center", ...more });
  const goods = [];                                // [row index, line]
  let codeRow = -1;
  let first = 0;
  let last = 0;
  groups.forEach((g, gi) => {
    if (gi === 0) {
      r = row([c(g.head, st("refb", B("lrb", "t"), { fmt: TXT })), E0(B("b", "t")), E0(B("rb", "t")),
        HB("", B("lr")), HB("", B("lr")), c("", st("refb", B("lr"), { align: "center" })), HB("Rs.", B("lr"))]);
      M(`A${r}`, `C${r}`);
      codeRow = out.length;
      row([c("CODE ", st("refb", B("ltb"), { fmt: TXT })), c("DESCRIPTION", st("refb", B("tb"), { fmt: TXT })),
        c("HSN CODE", st("refb", B("lrtb"))),
        HB("", B("lrb")), HB("", B("lrb")), c("", st("refb", B("lrb"), { align: "center" })), HB("", B("lrb"))]);
    } else {
      // A later range opens on a ruled band across the description columns.
      r = row([c(g.head, st("refb", B("ltb"), { valign: "center", shrink: true })), E0(B("tb")), E0(B("tb")),
        c("", IT(B("rtb"), { shrink: true })), c("", IT(B("lrtb"), { align: "center", fmt: "#,##0.00" })),
        c("", IT(B("lrtb"), { align: "center" })), c("", IT(B("lrtb"), { align: "right", fmt: "0.00;\\-0.00;;@" }))]);
      M(`A${r}`, `C${r}`);
    }
    g.rows.forEach((x, i) => {
      const line = out.length + 1;
      // Thin above the range's first line and below its last, hairlines between.
      const tb = (i === 0 ? "t" : "") + (i === g.rows.length - 1 ? "b" : "");
      const hair = (i === 0 ? "" : "t") + (i === g.rows.length - 1 ? "" : "b");
      const bd = B(`lr${tb}`, hair);
      const hsn = hsnValue(x.it);
      row([
        c(x.it.code || "", IT(bd, { align: "left", shrink: true })),
        c(bcDescription(x.it), IT(bd, { wrap: true })),
        hsn == null ? c(String(x.it.hsn || ""), IT(bd, { align: "left", wrap: true, fmt: "0.0000" }))
          : { v: hsn, t: "n", s: IT(bd, { align: "left", wrap: true, fmt: "0.0000" }) },
        { v: x.pieces, t: "n", s: IT(bd, { align: "center", fmt: "0" }) },
        { v: x.valUnit, t: "n", s: IT(bd, { align: "center", fmt: RUPEE }) },
        c(perUnitOf(x.it), IT(bd, { align: "center" })),
        { f: `E${line}*D${line}`, v: x.pieces * x.valUnit, s: IT(bd, { align: "right", fmt: RUPEE }) },
      // Two lines of description get the double row; a one-liner keeps Excel's own.
      ], /\n/.test(bcDescription(x.it)) ? 25.5 : undefined);
      goods.push([line - 1, x, bd]);
      if (!first) first = line;
      last = line;
    });
  });

  // 18 · totals: a blank line, the value, the tax, the nett value double-ruled.
  const TL = (b, more) => st("ref", b, { valign: "center", ...more });
  const sideCols = (bE = "lr", bF = "lr", va = "center") => [
    c("", st("ref", B("lr"), { align: "center", valign: va, fmt: "0" })),
    c("", st("ref", B(bE), { align: "center", valign: va, fmt: "#,##0.00" })),
    c("", st("ref", B(bF), { align: "center", valign: va }))];
  r = row([c("", TL(B("l"), { align: "left", shrink: true })), E0(B("")), c("", TL(B("r"), { align: "left", wrap: true, fmt: "0.0000" })),
    ...sideCols(), c("", TL(B("lrb"), { align: "right", fmt: "0.00;\\-0.00;;@" }))]);
  r = row([c("TOTAL VALUE….", TL(B("lr"), { align: "right", shrink: true })), E0(B("")), E0(B("r")),
    ...sideCols(), { f: first ? `SUM(G${first}:G${last})` : "0", v: value, s: TL(B("lr"), { align: "right", fmt: RUPEE_T }) }]);
  M(`A${r}`, `C${r}`);
  const valueRow = r;
  tax.heads.forEach((h) => {
    r = row([c(`ADD : ${h.name} @ ${pctText(h.rate)}`, TL(B("lr"), { font: "refun", align: "left", shrink: true })), E0(B("")), E0(B("r")),
      ...sideCols(), { f: `ROUND(G${valueRow}*${pctText(h.rate)},0)`, v: Math.round(value * h.rate), s: TL(B("lr"), { align: "right", fmt: RUPEE_T }) }]);
    M(`A${r}`, `C${r}`);
  });
  const gstRow = r;
  r = row([c(`${" ".repeat(55)}TOTAL  NETT VALUE…………………`, st("ref", B("lr"))), E0(B("")), E0(B("r")),
    ...sideCols("lrb", "lrb", "bottom"),
    { f: `SUM(G${valueRow}:G${gstRow})`, v: value + tax.heads.reduce((n, h) => n + Math.round(value * h.rate), 0),
      s: st("ref", B("lrt", "", "b"), { align: "right", fmt: RUPEE_T }) }], 13.5);
  M(`A${r}`, `C${r}`);

  // 19 · terms on the left, the documents wanted on the right.
  const TB = (v, b) => c(v, st("refbb", b, { fmt: TXT }));
  const TV = (v, b, more = {}) => c(v, st("ref", b, { fmt: TXT, ...more }));
  r = row([TB("Delivery", B("lt")), TB("", B("rt")), E0(B("rt")), TB("Documents:", B("t")),
    TV("1. Invoice", B("r"), { align: "left" }), E0(B("")), E0(B("r"))], 13.5);
  M(`B${r}`, `C${r}`); M(`E${r}`, `G${r}`);
  r = row([TB("Payment", B("l")), TB("Against Delivery as usual", B("r")), E0(B("r")), E0(B("")),
    TV("2. Packing cum weight List", B("r")), E0(B("")), E0(B("r"))]);
  M(`B${r}`, `C${r}`); M(`E${r}`, `G${r}`);
  r = row([TB("Packing", B("l")), TB("As per attached Sheet", B("r")), E0(B("r")), E0(B("")),
    TV("", B("r")), E0(B("")), E0(B("r"))]);
  M(`B${r}`, `C${r}`); M(`E${r}`, `G${r}`);
  r = row([TB("GST", B("lb")), TB(`${tax.terms} TO BE CHARGED`, B("rb")), E0(B("rb")), TV("", B("b")),
    TV("", B("rb")), E0(B("b")), E0(B("rb"))]);
  M(`B${r}`, `C${r}`); M(`E${r}`, `G${r}`);

  // 20 · confirmation and signature, the note, the jurisdiction under the frame.
  r = row([TB("SELLER'S CONFIRMATION", B("lrt")), E0(B("t")), E0(B("rt")),
    c(`For ${E.name}`, st("refblu", B("lrt"), { align: "right", fmt: TXT })), E0(B("t")), E0(B("t")), E0(B("rt"))]);
  M(`A${r}`, `C${r}`); M(`D${r}`, `G${r}`);
  const sign = out.length + 1;
  for (let i = 0; i < 3; i++) {
    r = row([TV("", B("lr"), i === 2 ? { font: "refb" } : {}), E0(B("")), E0(B("r")),
      c("", st(i === 0 ? "refb" : "normTnr", B(i === 0 ? "lr" : "l"), i === 0 ? { align: "right" } : {})), E0(B("")), E0(B("")), E0(B("r"))]);
    M(`A${r}`, `C${r}`);
  }
  M(`D${sign}`, `G${sign + 2}`);
  r = row([c("(Please send us one copy duly signed & stamped as confirmation)", st("refb", B("lb"), { fmt: TXT })),
    E0(B("b")), E0(B("b")), E0(B("b")), E0(B("b")),
    c("BUYER.", st("refur", B("rb"), { align: "right", fmt: TXT })), E0(B("rb"))]);
  M(`A${r}`, `E${r}`); M(`F${r}`, `G${r}`);
  r = row([c("Subject to Mumbai Jurisdiction", st("refb", B("t"))), E0(B("t")), E0(B("t"))]);
  M(`A${r}`, `C${r}`);

  const sheet = {
    name: "Page1",
    rows: out,
    heights,
    merges,
    image: logo && { ...logo, src: LOGO_SRC },
    widths: [11.6640625, 32.5, 22.5, 16.6640625, 16.6640625, 16.6640625, 16.6640625, 11.33203125],
    hiddenCols: [8],
    defaultRowHeight: 12.75,
    baseFont: "normTnr",
    printArea: `A1:G${out.length}`,
    colStyle: { font: "normTnr", border: false, valign: "bottom" },
    page: {
      paper: 9, orientation: "portrait", scale: 76, fit: true,
      margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0, footer: 0 },
    },
  };
  if (!isOswinSupplier(s)) return sheet;
  /* Oswin: SIZE and LENGTH where the description stands, the column split in
     two of the same width. */
  const half = sheet.widths[1] / 2;
  const os = splitColumn(sheet, 1, [half, half]);
  const H2 = (v) => ({ v, s: st("refb", B("lrtb"), { align: "center", fmt: TXT }) });
  if (codeRow >= 0) { os.rows[codeRow][1] = H2("SIZE"); os.rows[codeRow][2] = H2("LENGTH"); }
  goods.forEach(([ri, x, bd]) => {
    os.rows[ri][1] = numCell(x.it.size, IT(bd, { align: "center" }));
    os.rows[ri][2] = numCell(x.it.length, IT(bd, { align: "center" }));
  });
  return os;
}

/* --- the annexure (their "PP" / "GRN" tabs): the items, no prices ---------
   The two tabs are not the same sheet. The PP range carries a works code and a
   length; the nylon range has neither, and its descriptions run to one line, so
   that tab is nine columns of shorter rows. Both are reproduced as they are. */
export const ANNEX = {
  pp: {
    widths: [15.6640625, 13.1640625, 6, 10, 7, 7.33203125, 38.1640625, 16.5, 16.5, 8.1640625, 8.5],
    span: "K", packCol: "F", qtyCol: "J", totalAt: 8, headHt: 19.5, rowHt: 25.5,
    merges: ["A1:K1", "E2:F2", "J2:K2"],
    head: [
      ["CODE", "GD CODE ", "SIZE", "LENGTH", ["PACKING"], "DESCRIPTION", "Bar Codes", "HSN CODES", ["Quantity"]],
      ["", "", "MM", "MM", "UNIT ", "BOX", "", "", "", "Pcs", "Box"],
    ],
    cells: (x, hsn, line) => [
      { v: x.it.code || "", s: WB.gd },
      { v: x.it.gd || "", s: WB.gd },
      numCell(x.it.size, WB.head),
      numCell(x.it.length, WB.head),
      { v: x.it.packUnit || "", s: WB.numC },
      { v: x.packing, t: "n", s: WB.numC },
      { v: bcDescription(x.it), s: WB.desc },
      { v: String(x.it.barcode || ""), t: "s", s: WB.code },
      hsn == null ? { v: String(x.it.hsn || ""), t: "s", s: WB.numC } : { v: hsn, t: "n", s: WB.hsn },
      { v: x.pieces, t: "n", s: WB.num },
      { f: upDiv(`J${line}`, `F${line}`), v: x.boxes, s: WB.num },
    ],
    tail: [WB.endGd, WB.endGd, WB.endB, WB.endB, WB.end, WB.end, WB.endDesc],
    html: (x) => [["gd", esc(x.it.code)], ["gd", esc(x.it.gd)], ["bh", esc(x.it.size)], ["bh", esc(x.it.length)],
      ["c", esc(x.it.packUnit || "")], ["c", x.packing, "int"], ["desc", esc(bcDescription(x.it)).replace(/\n/g, "<br>")],
      ["code", esc(x.it.barcode)], ["c", esc(hsnText(x.it))], ["r", x.pieces, "int"], ["r", x.boxes, "fml"]],
    htmlHead: [
      ["CODE", 1], ["GD CODE", 1], ["SIZE", 1], ["LENGTH", 1], ["PACKING", 2],
      ["DESCRIPTION", 1], ["Bar Codes", 1], ["HSN CODES", 1], ["Quantity", 2]],
    htmlSub: ["", "", "MM", "MM", "UNIT", "BOX", "", "", "", "Pcs", "Box"],
  },
  /* The nylon tab is plainer than the PP one in their book: codes in black
     rather than the green, sizes unbolded, and the bar code held as a number
     rather than as text. Reproduced as it stands. */
  grn: {
    widths: [13.1640625, 6, 7, 7.33203125, 38.1640625, 16.5, 16.5, 10.6640625, 10.83203125],
    span: "I", packCol: "D", qtyCol: "H", totalAt: 6, headHt: 20.25, rowHt: undefined,
    merges: ["A1:I1", "C2:D2", "H2:I2"],
    banner: "box", pairs: { Quantity: "box" },
    margins: { left: 0.51181102362204722, right: 0.51181102362204722, top: 0.51181102362204722, bottom: 0.51181102362204722, header: 0, footer: 0 },
    head: [
      ["GD CODE ", "SIZE", ["PACKING"], "DESCRIPTION", "Bar Codes", "HSN CODES", ["Quantity"]],
      ["", "MM", "UNIT ", "BOX", "", "", "", "Pcs", "Box"],
    ],
    cells: (x, hsn, line) => {
      const bar = String(x.it.barcode || "");
      return [
        { v: x.it.gd || "", s: WB.textL },
        numCell(x.it.size, WB.numC),
        { v: x.it.packUnit || "", s: WB.numC },
        { v: x.packing, t: "n", s: WB.numC },
        { v: bcDescription(x.it), s: WB.desc },
        /^\d+$/.test(bar) ? { v: Number(bar), t: "n", s: WB.barNum } : { v: bar, t: "s", s: WB.numC },
        hsn == null ? { v: String(x.it.hsn || ""), t: "s", s: WB.numC } : { v: hsn, t: "n", s: WB.hsn },
        { v: x.pieces, t: "n", s: WB.num },
        { f: upDiv(`H${line}`, `D${line}`), v: x.boxes, s: WB.num },
      ];
    },
    tail: [WB.endGd, WB.endB, WB.end, WB.end, WB.endDesc],
    html: (x) => [["", esc(x.it.gd)], ["c", esc(x.it.size)], ["c", esc(x.it.packUnit || "")],
      ["c", x.packing, "int"], ["desc", esc(bcDescription(x.it)).replace(/\n/g, "<br>")],
      ["c", esc(x.it.barcode)], ["c", esc(hsnText(x.it))], ["r", x.pieces, "int"], ["r", x.boxes, "fml"]],
    htmlHead: [["GD CODE", 1], ["SIZE", 1], ["PACKING", 2], ["DESCRIPTION", 1], ["Bar Codes", 1], ["HSN CODES", 1], ["Quantity", 2]],
    htmlSub: ["", "MM", "UNIT", "BOX", "", "", "", "Pcs", "Box"],
  },
};

export function supplierAnnexSheet(ctx, group, sp) {
  const A = ANNEX[group.key];
  const n = A.widths.length;
  const H = (v) => ({ v, s: WB.head });
  /* A pair under one heading is normally open between its two cells; on the
     nylon tab their book boxes both, and boxes the banner too. */
  const headRow = A.head[0].flatMap((h) => (Array.isArray(h)
    ? (A.pairs?.[h[0]] === "box" ? [H(h[0]), H("")] : [{ v: h[0], s: WB.headL }, { v: "", s: WB.headR }])
    : [H(h)]));
  const banner = A.banner === "box"
    ? Array(n).fill(null).map(() => ({ v: "", s: WB.poBox }))
    : [...Array(n - 1).fill({ v: "", s: WB.poM }), { v: "", s: WB.poM }];
  banner[0] = { v: `PO NO : ${poHeaderList(ctx)}`, s: A.banner === "box" ? WB.poBox : WB.poL };
  const out = [banner, headRow, A.head[1].map(H)];
  const heights = [undefined, A.headHt, A.headHt];

  const first = out.length + 1;
  group.rows.forEach((x) => {
    const line = out.length + 1;
    out.push(A.cells(x, hsnValue(x.it), line));
    heights.push(A.rowHt);
  });
  const last = out.length;
  const st = (col, v) => ({ f: `SUBTOTAL(9,${col}${first}:${col}${last})`, v, s: WB.tot });
  const boxCol = String.fromCharCode(A.qtyCol.charCodeAt(0) + 1);

  out.push(group.rows.length ? [
    ...A.tail.map((s) => ({ v: "", s })),
    { v: "TOTAL", s: WB.tot }, { v: "", s: WB.tot }, st(A.qtyCol, sum(group.rows, "pieces")), st(boxCol, sum(group.rows, "boxes")),
  ] : []);

  const sheet = fitSheet({
    name: group.tab,
    rows: out,
    heights,
    merges: A.merges,
    widths: A.widths,
    // Same book as the letter: its Normal face is Times New Roman 10.
    baseFont: "normTnr",
    defaultColWidth: 10.6640625,
    defaultRowHeight: 12.75,
    colStyle: { font: "ref", border: false, valign: "center" },
    tabColor: group.tabColor,
    page: {
      paper: 9, orientation: "landscape", scale: group.scale, fit: true,
      margins: A.margins || { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0, footer: 0 },
    },
  });
  /* Oswin is ordered by size and length, so its tab drops DESCRIPTION; every
     other factory by description, so theirs drop SIZE and LENGTH. */
  const drop = group.key === "pp"
    ? (isOswinSupplier(sp) ? [6] : [2, 3])
    : (isOswinSupplier(sp) ? [] : [1]);
  return drop.length ? dropColumns(sheet, drop) : sheet;
}

/* The same letter on screen and on paper. */
export function supplierPoBlock(ctx, sid, arr) {
  /* Drawn from the very sheet the Excel writes, so screen, PDF and workbook
     match cell for cell (V-7.10.0). Laid out at an A4 page's printable width
     — the page less .jg-doc's 10mm each side — as Excel fits Page1 to it. */
  return sheetHtml(supplierLetterSheet(ctx, supFor(ctx, sid), arr), { width: 718, cls: "letter-xl" });
}

/* The annexure as it reads on screen — the same columns as its tab. */
export function supplierAnnexBlock(ctx, group, sp) {
  // Drawn from its own tab, as the letter is, so the columns can never differ.
  return `<div class="sub">ANNEXURE · ${esc(group.tab)} — PO NO : ${esc(poHeaderList(ctx))}</div>
    ${sheetHtml(supplierAnnexSheet(ctx, group, sp), { width: 718, cls: "annex-xl" })}`;
}

/* One supplier purchase order per supplier — for the split download. Each
   carries its own workbook: the letter, then an annexure per range. */
export function supplierPoDocs(ctx) {
  const rows = orderRows(ctx);
  const bySup = {};
  rows.forEach((x) => { (bySup[x.supId] = bySup[x.supId] || []).push(x); });
  return Object.entries(bySup).map(([sid, arr]) => {
    const sp = supFor(ctx, sid);
    const groups = rangesOf(arr);
    return {
      supplierId: sid, code: sp.code || sid, name: sp.name || sid,
      docName: `Suppliers_PO_${(sp.code || sid).replace(/[^A-Za-z0-9]+/g, "_")}`,
      html: supplierPoBlock(ctx, sid, arr)
        + groups.map((g) => `<div class="pgbrk">${supplierAnnexBlock(ctx, g, sp)}</div>`).join(""),
      sheets: [supplierLetterSheet(ctx, sp, arr), ...groups.map((g) => supplierAnnexSheet(ctx, g, sp))],
      page: "portrait",
    };
  });
}

/* On the supplier sheets the boxes are the packed fact and the pieces follow
   from them, so the formulas run the other way round to the buyer sheets:
   Qty = Box × Packing. */
export const QTY_FROM_BOX = "{box}*{pack}";

/* Doc 7 · Packing (Supplier) — against 7-Packing.xlsx.

   The packer's own sheet: eighteen columns under a two-line header, the goods
   broken into the size bands their master keeps them in ("15 MM (1/2\")",
   "25mm(1\")", "PP PIPES M/F THREADED" …), which is the item's Group. A band is
   ruled in wherever the group changes — the rows are left in the order they
   were packed, never re-sorted, because the serial numbers run down the sheet.

   Its arithmetic, kept as theirs: Box = Pcs ÷ pack, Volume = Box × per-box, and
   the weights follow the box count too. Pieces, quantities and volumes total
   with SUBTOTAL so a filtered sheet re-totals itself; the weights with SUM. */
export const P7 = {
  banner: { font: "refb", border: "b", valign: "center" },
  head: { font: "refb", border: "box", align: "center", valign: "center" },
  headW: { font: "refb", border: "box", align: "center", valign: "center", wrap: true },
  headV: { font: "refb", border: "box", valign: "center" },
  headL: { font: "refb", border: "ltb", align: "center", valign: "center" },
  headR: { font: "refb", border: "rtb", align: "center", valign: "center" },
  headT: { font: "refb", border: "lrt", align: "center", valign: "center" },
  headTL: { font: "refb", border: "lrt", valign: "center" },
  headB: { font: "refb", border: "lrb", align: "center", valign: "center" },
  headRT: { font: "refb", border: "rt", valign: "center" },
  bandC: { font: "refb", border: "tb", align: "left", valign: "center" },
  bandD: { font: "refb", border: "ltb", align: "left", valign: "center" },
  bandFill: { font: "ref", border: "box", valign: "center" },
  sr: { font: "ref", border: "box", valign: "center" },
  po: { font: "ref", border: "box", align: "center", valign: "center", wrap: true, quote: true },
  codeC: { font: "refgd", border: "rtb", align: "left", valign: "center" },
  code: { font: "refgd", border: "box", align: "left", valign: "center" },
  mid: { font: "ref", border: "box", align: "center", valign: "center" },
  desc: { font: "refb", border: "box", align: "left", valign: "center", wrap: true },
  bar: { font: "refb", border: "box", align: "center", valign: "center", quote: true },
  hsn: { font: "refb", border: "box", align: "center", valign: "center", fmt: "0.0000" },
  num: { font: "ref", border: "box", valign: "center" },
  num2: { font: "ref", border: "box", valign: "center", fmt: "0.00" },
  num3: { font: "ref", border: "box", valign: "center", fmt: "0.000" },
  endGd: { font: "refgd", border: "t", valign: "center" },
  end: { font: "ref", border: "t", valign: "center" },
  endL: { font: "ref", border: "t", align: "left", valign: "center" },
  endR: { font: "ref", border: "rt", valign: "center" },
  tot: { font: "refb", border: "box", align: "center", valign: "center" },
  totV: { font: "refb", border: "box", valign: "center" },
  tot2: { font: "refb", border: "box", valign: "center", fmt: "0.00" },
  tot3: { font: "refb", border: "box", valign: "center", fmt: "0.000" },
};

/* Their PO column stacks the orders a line each, rather than running them
   together and letting the column decide where to break. */
export const poStack = (pos) => (pos || []).join(",\n");

/* Their banner writes the order list with a stop after DT. */
export const poBannerList = (ctx) => {
  const seen = citedOrders(ctx);
  return Object.entries(seen).sort((a, b) => a[1].localeCompare(b[1]))
    .map(([po, d]) => `${po} DT.${ddmm(d)}`).join(", ");
};

// Resolve the transport (transporter name + vehicle no) for a supplier on this
// invoice — from the shipment vehicle details, falling back to the packing pick.
export function transportInfo(ctx, sid) {
  const v = (ctx.inv.vehicles || {})[sid] || {};
  const veh = v.vehicleNo || "";
  /* Until the shipment's vehicles are saved, the transporter Setup has against
     the supplier stands in — the one the shipment form itself starts on — so
     the letter to the CHA names who brings the goods ("Through") rather than
     printing a dash (V-7.11.1). */
  const serving = (ctx.transports || []).find((x) => (x.supplierIds?.length
    ? x.supplierIds.includes(sid) : x.supplierId === sid));
  const tid = v.transportId || (ctx.inv.packingTransports || {})[sid] || (v.transportName ? "" : serving?.id);
  const t = (ctx.transports || []).find((x) => x.id === tid);
  // Setup's name wins, as for suppliers and buyers: a renamed transporter prints
  // renamed. The name kept on the invoice is for one since removed from Setup.
  const name = t?.name || v.transportName || "";
  // The transporter's own GST/enrolment id — the e-way form asks for it.
  return { name: name || "—", veh: veh || "—", transportId: t?.transportId || "" };
}

/* Doc 10 · E-way bill (inward) — laid out as the portal's own entry form
   (Docs/Jaikvin Process/Numbering/10-E Way Bill - Format.pdf), so whoever keys
   it in reads the boxes in the order the site asks for them. What the form
   leaves for the operator to type — the supplier's own tax invoice number and
   date, the distance, the truck number, the LR — prints as grey prompts, the
   way their format sheet does.

   The consignment is one line, as the portal takes it: the range's name, the
   four-digit HSN chapter heading, total pieces, and the taxable value. A
   factory in Maharashtra charges CGST + SGST, half the rate each; one from
   outside the state (Daman) charges it all as IGST — see supplierTax.      */
export const EW_SHIP_TO = {
  name: "ALL CARGO TERMINALS LTD", addr: "NEXT TO AMEYA CFS, JNPT AREA",
  place: "Village Khopta", pin: "410206", state: "MAHARASHTRA",
};

/* By air the goods go to the air forwarder's warehouse at Andheri instead of
   the CFS at JNPT (Docs/JG_Air_Docs/E Way Bill - Format.pdf). */
export const AIR_EW_SHIP_TO = {
  name: "M/s. Modern Cargo Services Pvt Ltd", addr: "Bapa House, 14, Samhita Warehousing Complex",
  place: "Andheri Kurla Road, Andheri East, Mumbai", pin: "400 072", state: "MAHARASHTRA",
};
export const ewShipTo = (ctx) => (airOf(ctx) ? AIR_EW_SHIP_TO : EW_SHIP_TO);

/* The value that turns up most often in a set of lines — what a paper that
   describes a whole consignment in one line has to print for it. */
export const commonOf = (arr, pick) => {
  const seen = {};
  arr.forEach((x) => { const k = String(pick(x) || "").trim(); if (k) seen[k] = (seen[k] || 0) + 1; });
  return Object.entries(seen).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
};

/* The form gives the street two lines and the town its own field, so an
   address held as one string is broken at a comma near the middle.

   V-7.18.4: at the comma that leaves the two lines nearest the same length —
   the 24-character cap it had left "5 - 1," alone on the first line and
   crowded the rest onto the second. `tail` is what the caller sets after the
   second line (the letters add the town and the PIN), so the balance counts it. */
export const ewAddr = (addr, tail = "") => {
  const parts = String(addr || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) return [parts[0] || "", ""];
  const extra = String(tail || "").trim().length;
  let best = 1, gap = Infinity;
  for (let n = 1; n < parts.length; n += 1) {
    const a = parts.slice(0, n).join(", ").length + 1;
    const b = parts.slice(n).join(", ").length + (extra ? extra + 1 : 0);
    // On a tie the first line takes the longer share.
    if (Math.abs(a - b) < gap || (Math.abs(a - b) === gap && a > b)) { best = n; gap = Math.abs(a - b); }
  }
  return [`${parts.slice(0, best).join(", ")},`, parts.slice(best).join(", ")];
};

/* What the consignment is called on the bill — every range of the factory's
   that is on it, not only the commonest (V-7.10.1): Hansa sending both its PP
   and its nylon groups is "PP & NYLON MOULDED FITTINGS". A line's range comes
   off its Group (Groups & order), else its range, else its sticker rule. */
export const ewGoods = (arr) => {
  const kind = (x) => {
    // The item's Group says it first (V-7.12.3); the labels / boxes / tapes
    // group goes as its supplier's range, as before.
    const fam = groupFamily(x.it?.productGroup);
    if (fam === "pipe") return "pipe";
    if (fam === "grn") return "grn";
    if (fam === "ppm") return "pp";
    const range = String(x.block?.range || "").toLowerCase();
    if (range === "oswin" || x.it.stickerRule === "oswin") return "pipe";
    if (range ? /-grn$/.test(range) : x.it.stickerRule === "grn") return "grn";
    return "pp";
  };
  const has = new Set(arr.map(kind));
  const names = [];
  if (has.has("pipe")) names.push("PP EXTRUDED PIPES");
  if (has.has("pp") && has.has("grn")) names.push("PP & NYLON MOULDED FITTINGS");
  else if (has.has("grn")) names.push("NYLON MOULDED FITTINGS");
  else if (has.has("pp")) names.push("PP MOULDED FITTINGS");
  return names.join(", ") || "PP MOULDED FITTINGS";
};

/* The bill's item lines (V-7.10.1): one per kind of goods on it — the pipes,
   the PP and the nylon moulded fittings, the corrugated boxes — each with its
   own HSN, quantity and value, so a box under 4819 is never counted in with
   fittings under 3917. The totals beneath are the bill's. */
export function ewItems(arr) {
  const ORDER = ["PP EXTRUDED PIPES", "PP MOULDED FITTINGS", "NYLON MOULDED FITTINGS", "CORRUGATED BOXES"];
  const by = new Map();
  arr.forEach((r) => {
    const name = familyOf(r.it) === "box" ? "CORRUGATED BOXES" : ewGoods([r]);
    if (!by.has(name)) by.set(name, []);
    by.get(name).push(r);
  });
  return [...by.entries()]
    .sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]))
    .map(([name, rows]) => ({
      name, hsn: (commonOf(rows, (x) => x.it.hsn) || "").slice(0, 4),
      qty: sum(rows, "pieces"), value: sum(rows, "valTotal"),
    }));
}

/* The form on their own sheet's grid (Numbering/10-E Way Bill - Format, V-7.13.0).
   Every box on it lines up under the thirteen options of the transaction band:
   the document boxes, the parties, the items, the totals, the transport and
   part B all start and end on those same column edges. So the form is one
   description here, a run at a time, and the page, the print and the worksheet
   are all laid out from it. Before, the page drew each band as a table of its
   own, and the boxes found their own widths and stopped lining up.

   A spec is the edges to rule ("lrtb", or "-" for none), then what the run is
   set in: "b" bold, "i" italic, "g" grey (what the operator still keys in),
   "c" / "r" where it is not set left, "w" wrapped. A fourth element carries the
   cell's figure for the sheet: { n: value, fmt } or { f: formula }. */
export const EW10_W = [17.1, 9.5, 7.7, 14.6, 8.4, 7.2, 10, 8, 9.2, 9.2, 9.2, 6, 9.6];

const EW10_ALIGN = { c: "center", r: "right", l: "left" };

export function ew10Style(spec) {
  const [edges, ...flags] = String(spec).split(" ");
  const align = flags.map((f) => EW10_ALIGN[f]).find(Boolean);
  const font = flags.includes("b") ? "calb" : flags.includes("i") ? "cali" : flags.includes("g") ? "calgy" : "cal";
  return {
    font, border: edges === "-" ? false : edges, valign: "center",
    ...(flags.includes("w") ? { wrap: true } : {}),
    ...(align ? { align } : {}),
  };
}

export function ew10Class(spec) {
  const [edges, ...flags] = String(spec).split(" ");
  return [...(edges === "-" ? [] : [...edges].map((e) => `e${e}`)), ...flags.map((f) => `f${f}`)].join(" ");
}

export function ew10Rows(ctx, sid, arr) {
  const sp = supFor(ctx, sid);
  const tr = transportInfo(ctx, sid);
  const tax = supplierTax(ctx, sid);
  const rate = (name) => tax.heads.find((h) => h.name === name)?.rate || 0;
  const items = ewItems(arr);
  const taxable = items.reduce((a, g) => a + g.value, 0);
  /* The tax is keyed in to the whole rupee, as both their e-way formats round
     it (₹169883.00 on ₹943795.30 at 18%). */
  const cut = (name) => Math.round(taxable * rate(name));
  const cgst = cut("CGST"), sgst = cut("SGST"), igst = cut("IGST");
  const [sAddr1, sAddr2] = ewAddr(sp.addr);
  const to = ewShipTo(ctx);
  const up = (v) => String(v || "").toUpperCase();
  const R = (h, ...cells) => ({ h, cells });
  const GAP = R(15, [13, "", "-"]);
  const box = "lrtb";
  const fig = (n, fmt = "dec2") => ({ n: Number(n) || 0, fmt });

  /* Bill From / Bill To on the left, Despatch From / Ship To on the right; the
     pincode and its state share one box, the state after a bar (V-7.13.0). */
  const party = (title, right, p) => [
    R(15, [6, title, "-"], [7, right, "-"]),
    R(15, [1, "Name", "-"], [5, p.name, box], [2, "Address", "- r"], [5, p.addr1, box]),
    R(15, [1, "GSTIN", "-"], [5, p.gstin, box], [2, "", "-"], [5, p.addr2, box]),
    R(15, [1, "State", "-"], [5, up(p.state), box], [2, "Place", "- r"], [5, p.place, box]),
    R(15, [6, "", "-"], [2, "Pincode", "- r"], [5, [p.pin, up(p.state)].filter(Boolean).join(" | "), box]),
  ];
  // The band: the transaction type in one box, the sub type in the other.
  const band = (v, at, on) => {
    const edge = at === 0 || at === 3 ? "ltb" : at === 2 || at === 12 ? "rtb" : "tb";
    return [1, v, `${edge} ${at === 0 ? "b" : at === 3 ? "b c" : on ? "b c w" : "i c w"}`];
  };
  const opts = [["Transaction  Type"], ["Outward"], ["Inward", 1], ["Sub Type"], ["Supply", 1], ["Export"],
    ["Job Work"], ["SKD / CKD"], ["Recipient Not Known"], ["For Own Use"], ["Exhibition Or Fairs"],
    ["Line Sales"], ["Others"]];
  const veh = tr.veh && tr.veh !== "—";

  return [
    R(15, [4, "EWAY BILL FORMAT", "- b"], [1, "", "-"], [5, "E - WAY BILL SYSTEM", "- c"]),
    R(15, [5, "", "-"], [5, "e - WayBill Entry Form", "- c"]),
    R(15, [4, "Transaction details", "-"]),
    R(48, ...opts.map(([v, on], i) => band(v, i, on))),
    R(12, [13, "", "-"]),
    R(18, [1, "Document Type", "-"], [2, "Tax Invoice", `${box} g c`], [1, "Document No", "-"],
      [3, "Your Tax Invoice No", `${box} g c`], [2, "Document Date", "-"],
      [4, "Your Tax Invoice Date", `${box} g c`]),
    R(12, [13, "", "-"]),
    ...party("Bill From", "Despatch From", {
      name: sp.name || "", gstin: sp.gstin || "", state: sp.state || "DAMAN AND DIU",
      addr1: sAddr1, addr2: sAddr2, place: sp.place || "", pin: sp.pin || "",
    }),
    GAP,
    ...party("Bill To", "Ship To", {
      name: ctx.EXPORTER.name, gstin: ctx.EXPORTER.gstin, state: "MAHARASHTRA",
      addr1: to.name, addr2: to.addr, place: to.place, pin: to.pin,
    }),
    GAP,
    R(15, [4, "Item Details", "-"]),
    R(32, [1, "Product Name", "-"], [2, "Descripton", "- c"], [1, "HSN", "- c"], [2, "Quantity", "- c"],
      [1, "Unit", "- c"], [2, "Value/Taxable Value(RS)", "- c w"], [4, "Tax Rate (C+S+I+C)", "- c"]),
    ...items.map((g) => R(g.name.length > 14 ? 30 : 16, [1, g.name, `${box} w`], [2, g.name, `${box} w`],
      [1, g.hsn, `${box} c`], [2, String(g.qty), `${box} c`, fig(g.qty, "int0")], [1, "PCS", `${box} c`],
      [2, g.value.toFixed(2), `${box} c`, fig(g.value)],
      ...["CGST", "SGST", "IGST"].map((h) => [1, (rate(h) * 100).toFixed(2), `${box} c`, fig(rate(h) * 100)]),
      [1, "0.00", `${box} c`, fig(0)])),
    GAP,
    R(15, [3, "Total Amt / Taxable Amt", "- c"], [2, "CGST Amount", "- c"], [2, "SGST Amount", "- c"],
      [2, "IGST Amount", "- c"], [2, "CESS Amount", "- c"], [2, "Total Inv . Value", "- c"]),
    R(16, [3, taxable.toFixed(2), `${box} c`, { tot: "val" }], [2, cgst.toFixed(2), `${box} c`, { tot: "CGST" }],
      [2, sgst.toFixed(2), `${box} c`, { tot: "SGST" }], [2, igst.toFixed(2), `${box} c`, { tot: "IGST" }],
      [2, "0.00", `${box} c`, fig(0)], [2, (taxable + cgst + sgst + igst).toFixed(2), `${box} c`, { tot: "inv" }]),
    GAP,
    R(15, [4, "Transportation Details", "-"]),
    R(18, [2, "Transpoter Name", "-"], [2, tr.name === "—" ? "" : tr.name || "", `${box} c w`],
      [2, "Transpoter ID", "- c"], [2, tr.transportId || "", `${box} c`],
      [3, "Approximate Distance (inKM)", "- c"], [2, "", `${box} c`]),
    GAP,
    R(15, [4, "PART - B", "-"]),
    R(16, [2, "", "-"], [2, "Mode", "-"], [1, "Road", `${box} c b`], [1, "Rail", `${box} c`],
      [1, "Air", `${box} c`], [1, "Ship", `${box} c`]),
    R(16, [2, "", "-"], [2, "Vehicle Type", "-"], [1, "Regular", `${box} c b`],
      [3, "Over Dimensional Cargo", `${box} c`]),
    R(16, [2, "", "-"], [2, "Vehicle No", "-"],
      [4, veh ? tr.veh : "Please give the Truck Number Here", `${box} c${veh ? "" : " g"}`]),
    R(16, [2, "", "-"], [2, "Transpoter Doc. No & Date", "-"], [2, "LR Number", `${box} c g`],
      [2, "LR Date", `${box} c g`]),
  ];
}

export function eway10Block(ctx, sid, arr) {
  const total = EW10_W.reduce((a, x) => a + x, 0);
  const colg = EW10_W.map((x) => `<col style="width:${((x / total) * 100).toFixed(3)}%">`).join("");
  const body = ew10Rows(ctx, sid, arr).map((r) => `<tr style="height:calc(var(--ewpt) * ${r.h})">${r.cells.map(([span, v, spec]) => {
    const cls = ew10Class(spec);
    return `<td${cls ? ` class="${cls}"` : ""}${span > 1 ? ` colspan="${span}"` : ""}>${esc(v) || "&nbsp;"}</td>`;
  }).join("")}</tr>`).join("");
  return `<div class="ew"><table><colgroup>${colg}</colgroup>${body}</table></div>`;
}

/* The same form as a worksheet, from the same rows. The figures are live: the
   items' taxable value drives the tax and the invoice total, so an operator who
   corrects a quantity or a value before keying it in sees the tax follow. */
export function eway10Sheet(ctx, sid, arr) {
  const G = formGrid(13);
  const rows = ew10Rows(ctx, sid, arr);
  // Where the item lines sit, for the totals' formulas: the value is column H,
  // the CGST / SGST / IGST rates J, K and L.
  const first = rows.findIndex((r) => r.cells[0][1] === "Product Name") + 2;
  const last = rows.findIndex((r) => r.cells[0][1] === "Total Amt / Taxable Amt") - 1;
  const val = `SUM(H${first}:H${last})`;
  const tot = rows.findIndex((r) => r.cells[0][3]?.tot) + 1;
  const formula = { val, CGST: `ROUND(${val}*J${first}/100,0)`, SGST: `ROUND(${val}*K${first}/100,0)`,
    IGST: `ROUND(${val}*L${first}/100,0)`, inv: `A${tot}+D${tot}+F${tot}+H${tot}+J${tot}` };
  rows.forEach((r) => G.row(r.cells.map(([span, v, spec, x]) => {
    const s = ew10Style(spec);
    if (x?.tot) return [span, { f: formula[x.tot], s: { ...s, fmt: "dec2" } }];
    if (x && "n" in x) return [span, { v: x.n, t: "n", s: { ...s, fmt: x.fmt } }];
    return [span, { v, s, ...(/^\d+$/.test(v) ? { t: "s" } : {}) }];
  }), r.h));

  // One supplier's bill is one page, as the preview prints it.
  return oneIfClose(fitSheet({
    name: "E-way",
    rows: G.rows,
    merges: G.merges,
    heights: G.heights,
    widths: EW10_W,
    defaultRowHeight: 15,
    colStyle: { font: "cal", border: false, valign: "center" },
    page: {
      // A bill to a page, as their format prints.
      paper: 9, orientation: "landscape", fit: true, fitW: 1, fitH: 1,
      margins: { left: 0.7, right: 0.7, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 },
    },
  }, { widen: false }));
}

// Supplier-wise e-way documents (one per supplier) — for the split download.
export function ewaySupplierDocs(ctx) {
  const lines = L(ctx), bySup = {}; lines.forEach((x) => { (bySup[x.supId] = bySup[x.supId] || []).push(x); });
  return Object.entries(bySup).map(([sid, arr]) => {
    const sp = supFor(ctx, sid);
    return {
      supplierId: sid, code: sp.code || sid, name: sp.name || sid,
      docName: `Eway_Purchase_${(sp.code || sid).replace(/[^A-Za-z0-9]+/g, "_")}`,
      html: eway10Block(ctx, sid, arr),
      sheets: [eway10Sheet(ctx, sid, arr)],
    };
  });
}

/* Doc 11 · Despatch Instructions — the letter each factory receives telling it
   how to send the goods (Docs/Jaikvin Process/Numbering/11-Despatch
   Instructions.pdf). On the letterhead, and addressed to one supplier, so it is
   raised supplier by supplier like the supplier order and the e-way bill.

   Everything the client highlights on their copy is what changes per despatch —
   the reference and date, the export orders, the despatch day, and the marks
   and package count — and every one of those is filled from the invoice here.
   The five instructions themselves are their standing terms, printed as they
   stand.                                                                    */
export const CFS = {
  agent: "Velji Dosabhai & Sons Pvt. Ltd.",
  lines: ["All Cargo Terminals Ltd (Transindia Logistics Pvt Ltd),",
    "Next To Ameya CFS, Village Khopta, JNPT Area, Raigad-410 206."],
  contacts: "Mr Ganpat Shinde Mobile: 9867873029 / Mr Gorakh Mobile: 9321349118 / Mr. Khandu Mobile : 7498802940",
};

/* By air (Docs/JG_Air_Docs/Despatch Instruction.pdf) the goods go to the air
   forwarder's warehouse at Andheri, booked door to door with the transporter
   named for the supplier, freight to pay, the original invoice to us. */
export const AIR_CFS = {
  agent: "Modern Cargo Services Pvt Ltd",
  delivery: "Saki Naka",
  lines: ["Bapa House,", "14, Samhita Warehousing Complex,", "Andheri Kurla Road, Andheri East,",
    "Mumbai-400 072", "State : Maharashtra", "Tel : 09869879138", "Contact Person : Mr Borhade"],
};

export function airDespatchSteps(ctx, sid) {
  const E = ctx.EXPORTER;
  const named = String(transportInfo(ctx, sid)?.name || "").trim();
  const carrier = named === "—" ? "" : named;
  return [
    `Cargo to be booked through ${carrier || "the transporter advised by us"} only`,
    `Book the consignment for delivery at ${AIR_CFS.delivery} (Door Delivery)`,
    "Freight will be on TO PAY BASIS (PLEASE SEND US COPY OF LR SHOWING THE TOTAL FREIGHT BY E-MAIL ENABLING US TO ARRANGE THE PAYMENT TO TRANSPORT)",
    `Lorry receipt to be made In the name of ${E.name} a/c. M/s. ${AIR_CFS.agent} Mumbai.`,
    "L/R to show goods for export",
    ["Goods to be delivered at:", `Messrs ${AIR_CFS.agent},`, ...AIR_CFS.lines],
    "ORIGINAL INVOICE TO BE FORWARDED TO US. DUPLICATE INVOICE TO BE SENT WITH THE TRANSPORTER.",
  ];
}
export const AIR_DESPATCH_CLOSE = "We hope the matter is clear and awaiting your early response. Upon dispatch of the goods send us your Invoice; Packing List & Lorry receipt photo copy to us through courier.";

export const LETTER_DAY = (s) => {
  if (!s) return "";
  const d = new Date(s);
  return `${d.toLocaleDateString("en-GB", { weekday: "long" }).toUpperCase()}, ${ddmm(s)}`;
};

export const LETTER_DATE = (s) => (s ? new Date(s).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "");

/* The marking table (V-7.10.3), in place of the one marking line of 7.10.1:
   a row for each group of this supplier's goods as its Packing (doc 7) numbers
   them — the sub-group's name from Groups & order, its packages, and the mark
   with its carton numbers, runs that follow on merged into one — then the
   total. Nothing of the rest of the shipment: the factory marks only its own
   boxes.
     Item                                    | No of Packages / Cartons | Shipping Marks
     PP EXTRUDED PIPES : BOTH SIDE THREADED  | 184                      | GDW Nos.: 12001-12184
     Total                                   | 194                      |                      */
/* V-7.18.4: each group's gross weight and volume beside its marks, for every
   supplier — as the pickup letter (11A) has them. */
export const DESPATCH_HEAD = ["Item", "No of Packages / Cartons", "Shipping Marks", "Gross Weight (kgs)", "Volume (M3)"];
export function despatchTable(ctx, arr) {
  const mark = shipMark(ctx);
  const runsOf = (rows) => {
    const spans = rows.filter((r) => r.boxes > 0).map((r) => String(r.range || "").split("-").map(Number))
      .filter((p) => p.length === 2 && p.every(Number.isFinite)).sort((x, y) => x[0] - y[0]);
    const runs = [];
    spans.forEach(([f, t]) => {
      const last = runs[runs.length - 1];
      if (last && f <= last[1] + 1) last[1] = Math.max(last[1], t); else runs.push([f, t]);
    });
    return runs.map(([f, t]) => `${f}-${t}`).join(" / ");
  };
  const groups = [];
  arr.forEach((r) => {
    const key = r.block?.key || "";
    let g = groups.find((x) => x.key === key);
    // A sub-group by its name (M/F, Corrugated Boxes); a group's "everything
    // else" — Oswin's BST pipes too — by the kind of goods it is.
    if (!g) groups.push(g = { key, rows: [], name: r.block?.rest ? "" : String(r.block?.name || "").trim() });
    g.rows.push(r);
  });
  /* Each group's own figures as well, for the pickup letter (11A): its
     gross weight and its volume beside the packages and the numbers. */
  const kept = groups.map((g) => ({
    item: g.name || ewGoods(g.rows), boxes: sum(g.rows, "boxes"), mark, nos: runsOf(g.rows),
    gross: sum(g.rows, "grossTotal"), vol: sum(g.rows, "volTotal"),
  })).filter((g) => g.boxes || g.nos);
  const rows = kept.map((g) => [g.item, String(g.boxes), g.nos ? [mark, `Nos.: ${g.nos}`].filter(Boolean).join(" ") : "",
    num(g.gross, 3), num(g.vol, 2)]);
  return {
    rows, groups: kept,
    total: ["Total", String(sum(arr, "boxes")), "", num(sum(arr, "grossTotal"), 3), num(sum(arr, "volTotal"), 2)],
  };
}

/* The letterhead itself — the name in Centaur maroon with the mark against the
   right margin, the rule in the house red, and the contact strip along the
   foot. Both letters in the library are printed on it. */
export const letterheadBlock = (E) => (HEAD27_SRC
  /* Their own printed letterhead (V-7.13.0) — the scan every letter of theirs
     is headed with (Docs/Jaikvin Process/Numbering/11, 14, 15, 16, 27), the
     name in red capitals over MERCHANT EXPORTERS, the mark against the right
     margin — across the width of the text, then the red rule. */
  ? `<div class="vghead">${imgTag(HEAD27_SRC, "vghimg lhimg")}</div><div class="rule"></div>`
  : `<table class="dlhead"><tr>
      <td><div class="brand">${esc(E.name)}</div><div class="sub">${esc(E.sub || "Merchant Exporters")}</div></td>
      <td class="lg">${imgTag(LOGO_SRC)}</td></tr></table>
    <div class="rule"></div>`);

/* Their contact strip, line for line as the printed letterhead sets it
   (Numbering/11, 14–16): the telephone against the right margin, the IEC a
   line down on the left, the mail a line further on the right, the GSTIN
   under the IEC, and the address the last line, right. */
export const letterFootBlock = (E) => `<div class="dlfootwrap"><div class="rule"></div>
    <table class="dlfoot">
      <tr><td></td><td class="r">+91-${esc(E.tel)}</td></tr>
      <tr><td>${esc(E.iec)}</td><td></td></tr>
      <tr><td></td><td class="r b">${esc(E.email)}</td></tr>
      <tr><td class="b">${esc(E.gstin)}</td><td></td></tr>
      <tr><td colspan="2" class="r">${esc(E.footAddr || E.addr)}</td></tr>
    </table></div>`;

/* Where the signature block and the stamp stand on each kind of letter,
   measured off the client's own copies: [mm from the left of the text, mm
   across]. The block reads "For M/s. … Proprietor- …" itself, so it takes the
   place of the typed lines.
     std    — the block at the left, the stamp to its right, over the date
              (Numbering/14 SCOMET; also 16A and the despatch letter, 11).
     sdf    — the stamp after the date and the block after "Signature :",
              both on the date line (Numbering/15).
     rodtep — the same two, standing over the date line (Numbering/16). */
export const SIGN_LAYOUTS = {
  std: { sign: [3.5, 52], stamp: [86.6, 24] },
  sdf: { stamp: [53, 24], sign: [121, 62], inline: true },
  rodtep: { stamp: [54, 24.7], sign: [112.7, 62] },
};
const layOf = (lay) => SIGN_LAYOUTS[lay] || SIGN_LAYOUTS.std;
const sgHigh = (k, w) => w / (k === "sign" ? SIGN_ASPECT : STAMP_ASPECT);
const sgTall = (L) => Math.max(...Object.entries(L).filter(([k]) => k !== "inline").map(([k, [, w]]) => sgHigh(k, w)));

/* The date line under a declaration (15, 16): "Date", its colon and the
   date, then "Signature :", at the stops their copies type them at. */
const SG_STOPS_MM = [13.4, 12, 63.6, 26];
export const signDateHtml = (ctx) => `<p class="sgdate">${["Date", ":", ddmm(ctx.inv.date), "Signature"]
  .map((t, i) => `<span style="width:${SG_STOPS_MM[i]}mm">${esc(t)}</span>`).join("")}<span>:</span></p>`;

/* Both letters that end this way — the undertaking, then the signature over
   the printed name, then the date and the space for the signature itself. */
export function letterSignRows(G, ctx, E, { dated = true, signed = false, lay = "std" } = {}) {
  const L = layOf(lay);
  const sg = signed ? letterSignImages(G, { lay }) : null;
  if (!sg) {
    G.gap(DL_SIGN_GAP);
    G.row([[6, { v: `For M/s. ${E.name}`, s: DL.body }]]);
    G.row([[6, { v: `Proprietor- ${SIGNATORY}`, s: DL.body }]]);
    G.gap();
  }
  // A letter dated at its head (16A) is signed without the date line.
  if (dated) {
    signDateRow(G, ctx);
    if (!(sg && L.inline)) G.gap();
  }
  return sg;
}

/* The date line on the worksheet: "Date" in the narrow first column, the
   colon at the head of the next with the date a stop further on, and
   "Signature :" set in from the fourth, as near the page's stops as the
   grid allows. */
function signDateRow(G, ctx) {
  const pt = G.t12 || !G.a4 ? 12 : 11;
  const spacePx = 0.226 * pt * (96 / 72);
  const pad = " ".repeat(Math.max(1, Math.round((SG_STOPS_MM[1] * 96 / 25.4 - 6) / spacePx)));
  G.row([[1, { v: "Date", s: DL.body }], [2, { v: `:${pad}${ddmm(ctx.inv.date)}`, s: DL.body }],
    [3, { v: "Signature   :", s: { ...DL.body, indent: 2 } }]]);
}

/* The space the page leaves over the typed signature lines. */
export const DL_SIGN_GAP = 12 + 48;

/* The block and the stamp at the size their air copies carry them, for the
   forms that are not letters (13). EMU, 914400 to the inch. */
export const DL_SIGN_CX = 1600200;
export const DL_STAMP_CX = 685800;
const EMU_PX = 9525;
const MM_EMU = 914400 / 25.4;

/* Leaves rows clear for the two scans and returns them placed in them as the
   page sets them (signedHtml). Each carries `x`, its distance in pixels from
   the left of the text, which letterSheet turns into a column and an offset;
   a scan the page lets run into the right margin is drawn back inside the
   last column, a worksheet printing nothing beyond it. Null while the scans
   have not arrived, and the caller types the lines instead. For a layout on
   the date line (sdf) the scans stand on the row the caller adds next. */
export function letterSignImages(G, { lay = "std" } = {}) {
  const L = layOf(lay);
  if (!signImage(1)) return null;
  const textMm = 172;
  const tallPt = sgTall(L) * 72 / 25.4;
  const line = G.t12 || !G.a4 ? DL_LINE_PT : A4_LINE_PT;
  G.gap(DL_LINE_PT);                              // a blank line under the text
  const row = G.rows.length;
  const tallEmu = Math.round(tallPt * 12700);
  if (L.inline) G.gap(Math.max(1, tallPt - line));
  else { G.gap(tallPt); G.gap(4); }
  return Object.entries(L).filter(([k]) => k !== "inline").map(([k, [xMm, wMm]]) => {
    const cx = Math.round(wMm * MM_EMU);
    const p = k === "sign" ? signImage(cx) : stampImage(cx);
    if (!p) return null;
    const x = Math.min(xMm, textMm - wMm) * 96 / 25.4;
    // On the date line the scans stand on its foot; over it, centred on each other.
    const rowOff = L.inline ? tallEmu - p.cy : Math.round((tallEmu - p.cy) / 2);
    return { ...p, x, row, rowOff: Math.max(0, rowOff) };
  }).filter(Boolean);
}

/* The same pair on the page, placed as the layout says; for one on the date
   line (sdf) the date line itself is given, and set at the foot of the scans.
   Empty while the scans are still loading. */
export const signedHtml = (lay = "std", line = "") => {
  if (!SIGN_SRC) return "";
  const L = layOf(lay);
  const tall = sgTall(L);
  const pics = Object.entries(L).filter(([k]) => k !== "inline").map(([k, [x, w]]) => {
    const pos = L.inline ? "bottom:0" : `top:${((tall - sgHigh(k, w)) / 2).toFixed(2)}mm`;
    return imgTag(k === "sign" ? SIGN_SRC : STAMP_SRC, k === "sign" ? "sgsig" : "sgstp", `left:${x}mm;width:${w}mm;${pos}`);
  }).join("");
  return L.inline
    /* The date line follows the box and is drawn up onto its foot (download.js
       · .sgon), so a word processor keeps it as text under the pictures. */
    ? `<div class="sgbox inline" style="height:${tall.toFixed(2)}mm">${pics}</div><div class="sgon">${line}</div>`
    : `<div class="sgbox" style="height:${tall.toFixed(2)}mm">${pics}</div>${line}`;
};

/* A letter's close: "Yours faithfully," then the signature and the stamp —
   or, while the scans have not arrived, the typed lines with room to sign. */
export const signedLetterClose = (E, who = "Proprietor") => {
  const sg = signedHtml("std");
  return sg ? `<p class="yf">Yours faithfully,</p>${sg}`
    : `<p>Yours faithfully,<br>For ${esc(E.name)},</p><p class="sign">${esc(who)}</p>`;
};

/* The same on the worksheet: the scans placed, or the typed lines. */
export function signedLetterRows(G, E, who = "Proprietor") {
  G.row([[6, { v: "Yours faithfully,", s: DL.body }]]);
  const sg = letterSignImages(G, { lay: "std" });
  if (sg) return sg;
  G.row([[6, { v: `For ${E.name},`, s: DL.body }]]);
  G.gap(28.5);
  G.row([[6, { v: who, s: DL.body }]]);
  return undefined;
}

const despatchTableHtml = (ctx, arr) => {
  const { rows, total } = despatchTable(ctx, arr);
  // The figures stand right, the heading over them centred.
  const cls = (i, b) => (i === 0 ? "" : i >= 3 && !b ? "r" : "mid");
  const tr = (cells, b, head) => `<tr>${cells.map((v, i) => `<td class="${[cls(i, head), b ? "b" : ""].filter(Boolean).join(" ")}">${esc(v) || "&nbsp;"}</td>`).join("")}</tr>`;
  return `<table class="bx mk">${tr(DESPATCH_HEAD, true, true)}${rows.map((r) => tr(r)).join("")}${tr(total, true)}</table>`;
};

export function despatch11Block(ctx, sid, arr) {
  if (airOf(ctx)) return despatch11AirBlock(ctx, sid);
  const sp = supFor(ctx, sid);
  const E = ctx.EXPORTER;
  const to = despatchTo(sp).map(esc).join("<br>");

  const step = (n, body) => `<tr><td class="n">${n})</td><td>${body}</td></tr>`;
  /* A whole page, the contact strip at its foot as on the declarations: the
     letter itself in a block of its own, so its paragraphs keep their spacing. */
  return `<div class="dl pg"><div class="pgbody">
    ${letterheadBlock(E)}

    <!-- The client's letter number and date (Numbering/11), as typed on the
         shipment; left clear to be written in when they have not been. -->
    <div class="ref">${esc(airLetterHead(ctx, "di")[0]) || "&nbsp;"}<br>${esc(airLetterHead(ctx, "di")[1]) || "&nbsp;"}</div>
    <p class="to">${to}</p>
    <p class="refline"><span class="k">Ref</span>&nbsp;&nbsp;&nbsp;Our Export Order ${esc(poBannerList(ctx))}</p>
    <p class="b">DESPATCH DATE: ${esc(LETTER_DAY(ctx.inv.date))}</p>
    <p>With reference to the above, we give hereunder the dispatch instructions:</p>

    <table class="ins">
      ${step(1, `All Packages to be marked as under:${despatchTableHtml(ctx, arr)}`)}
      ${step(2, "Book the consignment for delivery at JNPT/Dhronagiri (Door Delivery)")}
      ${step(3, `Lorry receipt to be made in our name a/c. M/s. ${esc(CFS.agent)} Mumbai, on freight to pay.`)}
      ${step(4, "L/R to show goods for export")}
      ${step(5, `Goods to be delivered at:<br>Messrs ${esc(CFS.agent)},<br>${CFS.lines.map(esc).join("<br>")}`
    + `<br>Person to contact: ${esc(CFS.contacts)}`
    + `<br>They will assist them to off-load the cargo. All the contacts are of the representative of M/s. ${esc(CFS.agent)}`)}
    </table>

    <p>We hope the matter is clear and awaiting your early response.&nbsp; Upon dispatch of the goods send us your Invoice.</p>
    <p>Thanking you,</p>
    <!-- Signed and stamped (V-7.13.0): the scanned block reads "For M/s. …
         Proprietor- …", so it stands in for the typed lines. -->
    ${signedLetterClose(E)}

    </div>
    ${letterFootBlock(E)}
  </div>`;
}

/* The same letter as a worksheet — six columns: a narrow one for the numbers
   of the instructions, four for the body, and the last for what the footer
   sets against the right margin. Nothing here is a table, so the sheet is the
   letter's own blocks laid on that grid, the mark anchored top right and the
   two rules drawn in the letterhead's red. */
export const DL = {
  brand: { font: "brandL", border: false, valign: "bottom" },
  // Set in 48px from the name, as the page sets it.
  sub: { font: "brandsL", border: false, valign: "center", align: "left", indent: 5 },
  rule: { font: "base", border: "b#C00000", valign: "center" },
  body: { font: "base", border: false, valign: "top", wrap: true },
  b: { font: "letb", border: false, valign: "top", wrap: true },
  key: { font: "base", border: false, valign: "top" },
  n: { font: "base", border: false, align: "left", valign: "top" },
  // An instruction's number, 22px into its 50px column (.dl .ins .n).
  step: { font: "base", border: false, align: "left", valign: "top", indent: 2 },
  // A bullet or number at the head of its 50px column, as the A4 page sets it.
  dot: { font: "base", border: false, align: "left", valign: "top" },
  mid: { font: "base", border: false, align: "center", valign: "top", wrap: true },
  midB: { font: "letb", border: false, align: "center", valign: "top" },
  midBU: { font: "letbu", border: false, align: "center", valign: "top" },
  bx: { font: "base", border: "box", valign: "center", wrap: true },
  bxB: { font: "letb", border: "box", valign: "center", wrap: true },
  u: { font: "letu", border: false, valign: "top" },
  // The declarations are typed to both margins, as their copies are.
  just: { font: "base", border: false, valign: "top", wrap: true, align: "justify" },
  // The contact strip sits on the foot of each of its lines, so the space the
  // page leaves between them falls above each one, as it does there.
  foot: { font: "letmn", border: false, valign: "bottom" },
  footB: { font: "letmnb", border: false, valign: "bottom" },
  footR: { font: "letmn", border: false, align: "right", valign: "bottom" },
  footRB: { font: "letmnb", border: false, align: "right", valign: "bottom" },
};

/* The same letterhead on the worksheet side, measured off the page
   (download.js · .dl): the name at 34pt with the line under it at 13pt, set in
   from the left, the mark 86px across against the right margin, the red rule
   under the mark, and 12px clear before the letter starts.

   `a4` says the letter is one of the whole-page declarations (14–16A), which
   the page sets at 12pt on a 1.6 line; the rest are 10.5pt on 1.45. The grid
   remembers it, so the foot and the sheet are laid the same way. */
const PX_PT = 0.75;
const LOGO_PX = 86;
const LOGO_ASPECT = 172 / 165;

export function letterheadRows(G, E, { a4 = false, flow = a4, pin = a4, t12 = false } = {}) {
  G.a4 = a4;
  // A declaration typed at 12pt (15, 16) rather than 11 (14, 16A).
  G.t12 = t12;
  // The contact strip pinned to the foot of the page.
  G.pin = pin;
  // A letter laid line by line, as the page lays it (layLetter).
  G.flow = flow;
  const w = G.width || 6;
  /* Their scanned letterhead across the text (V-7.13.0), as the page has it
     (letterheadBlock); letterSheet anchors it. The typeset head stands in
     while the scan has not arrived. */
  const textPx = a4 ? A4_TEXT_PX : DL_TEXT_PX;
  const head = head27Image(Math.round(textPx * EMU_PX));
  if (head) {
    G.headImg = { ...head, row: G.rows.length, rowOff: 0, x: 0, cropR: 0.32 };
    G.row([[w, { v: "", s: DL.rule }]], (textPx / HEAD27_ASPECT + 5) * PX_PT);
    G.gap(9);
    return;
  }
  G.row([[w - 2, { v: E.name, s: DL.brand }], [2, { v: "", s: DL.brand }]], 36);
  G.row([[w - 2, { v: E.sub || "Merchant Exporters", s: DL.sub }], [2, { v: "", s: DL.sub }]], 19);
  /* The rule is drawn 6px under the mark's line — the mark stands on the
     line's baseline, so the line runs a descender's depth (6px) below it. */
  const rule = (LOGO_PX / LOGO_ASPECT + 6 + 6) * PX_PT - 36 - 19;
  G.row([[w, { v: "", s: DL.rule }]], Math.max(4, rule));
  G.gap(9);
}

/* The contact strip: 10mm under the letter, the rule, 12px clear, then the
   lines 6px apart at the page's line height for 9pt type. */
export function letterFootRows(G, E) {
  // The page's line for 9pt type; a sheet set closer (27) says its own.
  // Their strip runs 13.4pt a line (11pt type on Calibri's own line).
  const line = 11 * (G.footLh || 1.22);
  const w = G.width || 6, half = Math.ceil(w / 2);
  // Where the foot starts, so an A4 letter can push it down to the page's end.
  G.footAt = G.rows.length;
  // The A4 page's 10mm over the strip — more, once the foot is pinned; on the
  // other letters the last paragraph's 10px.
  G.gap(G.a4 ? 28 : 3);
  G.row([[w, { v: "", s: DL.rule }]], 4.5);
  // Line for line as the page sets it (letterFootBlock).
  G.row([[half, { v: "", s: DL.foot }], [w - half, { v: `+91-${E.tel}`, s: DL.footR }]], 6 + line);
  G.row([[half, { v: E.iec, s: DL.foot }], [w - half, { v: "", s: DL.footR }]], line);
  G.row([[half, { v: "", s: DL.foot }], [w - half, { v: E.email, s: DL.footRB }]], line);
  G.row([[half, { v: E.gstin, s: DL.footB }], [w - half, { v: "", s: DL.footR }]], line);
  G.row([[w, { v: E.footAddr || E.addr, s: DL.footR }]], line);
}

/* The declarations (14, 15, 16, 16A) are whole A4 pages on screen
   (download.js · .a4 / .dl.a4): 14mm above, 10mm below, 16mm either side,
   12pt type on a 1.6 line, 16px between paragraphs, and the contact strip at
   the foot of the page however short the letter is. The sheet is set to the
   same measure, so what Excel prints is the page the preview shows.

   A worksheet cannot space the lines of a wrapped cell, so a paragraph is
   broken into the lines the page gives it (Calibri's own widths, lib/
   calibri.js) and each line takes a row at the page's spacing — set to both
   margins, as the page sets them, all but the last. */
const A4_FONT = { base: "a4", letb: "a4b", letu: "a4u", letbu: "a4bu" };
/* Their copies are typed 11pt, 14.5pt a line, a blank line between
   paragraphs (Numbering/14) — or 12pt on Calibri's own 14.65pt line (15, 16). */
const A4_LINE_PT = 14.5;
const A4_GAP_PT = 14.5;
/* How each kind of letter sets its type: the A4 declarations as above, the
   rest (11) at the library's 10.5pt on a 1.45 line, 10px between paragraphs. */
const A4_SET = { pt: 11, line: A4_LINE_PT, gap: A4_GAP_PT, fonts: A4_FONT, bold: "a4b" };
/* The despatch instruction (11) is typed at 12pt on Calibri's own line, a
   blank line's worth between paragraphs, as Numbering/11 is (V-7.13.0). */
const DL_FONT = { base: "d12", letb: "d12b", letu: "d12u", letbu: "d12bu" };
const DL_LINE_PT = 14.65;
export const DL_SET = { pt: 12, line: DL_LINE_PT, gap: DL_LINE_PT, fonts: DL_FONT, bold: "d12b" };
const A4_SET12 = { ...DL_SET };
const setOf = (G) => (G.a4 ? (G.t12 ? A4_SET12 : A4_SET) : DL_SET);
const MAX_ROW_PT = 409;
const MM_IN = 1 / 25.4;
// Typed 19mm in from either side, as their letters are (V-7.13.0).
const A4_MARGINS = { left: 19 * MM_IN, right: 19 * MM_IN, top: 8 * MM_IN, bottom: 10 * MM_IN, header: 0, footer: 0 };
// The page's height inside those margins, a few points short so the foot can
// never be pushed over onto a second sheet.
const A4_BODY_PT = (297 - 8 - 10) * 72 * MM_IN - 2;
/* The column widths, in Excel's units of 7px: the instructions' number column
   at the page's 50px, the text over the rest of the 178mm. */
const A4_TEXT_PX = 172 * 96 * MM_IN;
const A4_W = [50 / 7, ...Array(5).fill((A4_TEXT_PX - 50) / 5 / 7)];
// The other letters print inside .jg-doc's 10mm all round.
const DL_TEXT_PX = A4_TEXT_PX;
const DL_W = [48 / 7, ...Array(5).fill((DL_TEXT_PX - 48) / 5 / 7)];
// The page inside them, for a letter pinned to it (11), a little short.
const DL_BODY_PT = (297 - 18) * 72 * MM_IN - 4;
const DL_MARGINS = A4_MARGINS;

// The masthead keeps its own faces and rows.
const DL_HEAD = new Set(["brandL", "brandsL"]);
const blankRow = (r) => (r || []).every((c) => !c || String(c.v ?? "") === "");
const mergeRe = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/;
const colNo = (s) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

function layLetter(G, widths, T) {
  const spans = new Map();          // "row:col" (1-based) → last column of its run
  G.merges.forEach((ref) => {
    const m = mergeRe.exec(ref);
    if (m && m[2] === m[4]) spans.set(`${m[2]}:${colNo(m[1])}`, colNo(m[3]));
  });
  const rows = [], heights = [], map = [];
  G.rows.forEach((r, i) => {
    const inFoot = G.footAt != null && i >= G.footAt;
    /* The body type at 12pt, each line centred in its 1.6 line as the page
       centres it — not hung from the top of the row. */
    r = (r || []).map((c) => {
      if (!c || !c.s || inFoot || DL_HEAD.has(c.s.font)) return c;
      return { ...c, s: { ...c.s, font: T.fonts[c.s.font] || c.s.font, valign: c.s.border ? c.s.valign : "center" } };
    });
    // The one wrapped run of text on the row, if it needs more than a line.
    let split = null;
    if (!inFoot) r.forEach((c, k) => {
      if (split || !c || !c.s || !c.s.wrap || c.f) return;
      const text = Array.isArray(c.rt) ? c.rt.map((x) => x.t).join("") : String(c.v ?? "");
      if (!text) return;
      const last = spans.get(`${i + 1}:${k + 1}`) || k + 1;
      let px = 0;
      for (let j = k; j < last; j++) px += widths[j] * 7;
      /* Excel keeps a couple of pixels clear at each side of a cell, and sets
         type without the kerning a browser applies — so the odd line the page
         just fits breaks a word sooner here, rather than overrunning. */
      const room = (px - 4) * PX_PT * 0.99;
      /* A line typed in runs (part of it bold) is broken with its runs, each
         line keeping the weight of the words on it. */
      const lines = Array.isArray(c.rt)
        ? calibriRunLines(c.rt.map((x) => ({ t: x.t, bold: x.font === T.bold || x.font === "letb" })), T.pt, room)
          .map((rs) => rs.map((x) => ({ t: x.t, font: x.bold ? T.bold : T.fonts.base || "base" })))
        : calibriLines(text, T.pt, room, c.s.font === T.bold);
      // A ruled box keeps its text whole in the cell, wrapped there if it must.
      if (c.s.border) {
        if (lines.length === 1) r[k] = { ...c, s: { ...c.s, wrap: false } };
        return;
      }
      if (lines.length > 1) split = { k, lines };
      // A line that fits is left to stand as it is, not reckoned again by width.
      else r[k] = { ...c, s: { ...c.s, wrap: false, align: c.s.align === "justify" ? "left" : c.s.align } };
    });
    map[i] = rows.length;
    if (!split) {
      rows.push(r);
      heights.push(G.heights[i] > 0 ? G.heights[i] : blankRow(r) ? T.gap : T.line);
      return;
    }
    const { k, lines } = split;
    const justify = r[k].s.align === "justify";
    lines.forEach((t, n) => {
      const align = justify && n < lines.length - 1 ? "distributed" : r[k].s.align === "justify" ? "left" : r[k].s.align;
      rows.push(r.map((c, j) => {
        if (!c) return c;
        if (j === k) {
          const s2 = { ...c.s, wrap: false, align, valign: "center" };
          return Array.isArray(t) ? { rt: t, s: s2 } : { ...c, v: t, s: s2 };
        }
        // What stands beside the paragraph (a bullet, a label) stays on its first line.
        return n === 0 ? { ...c, s: { ...c.s, valign: "center" } } : { v: "", s: c.s };
      }));
      heights.push(T.line);
    });
    map[i] = [map[i], rows.length - 1];
  });
  const first = (i) => (Array.isArray(map[i]) ? map[i][0] : map[i]);
  const lastOf = (i) => (Array.isArray(map[i]) ? map[i][1] : map[i]);
  const merges = G.merges.flatMap((ref) => {
    const m = mergeRe.exec(ref);
    if (!m) return [ref];
    const r1 = +m[2] - 1, r2 = +m[4] - 1;
    if (r1 === r2 && Array.isArray(map[r1])) {
      const out = [];
      for (let n = map[r1][0]; n <= map[r1][1]; n++) out.push(`${m[1]}${n + 1}:${m[3]}${n + 1}`);
      return out;
    }
    return [`${m[1]}${first(r1) + 1}:${m[3]}${lastOf(r2) + 1}`];
  });
  return { rows, heights, merges, footAt: G.footAt == null ? null : first(G.footAt), rowOf: first };
}

/* Once the rows have their heights, the blank rows just above the foot take
   up whatever the page has left, so the foot sits at its bottom. */
function a4PinFoot(heights, rows, footAt, from = 0, body = A4_BODY_PT) {
  if (footAt == null) return heights;
  const out = heights.slice();
  const used = rows.reduce((n, _, i) => n + (Number(out[i]) || A4_LINE_PT), 0);
  let left = body - used;
  for (let i = footAt; i >= from && left > 0; i--) {
    if (!blankRow(rows[i])) break;
    const h = Number(out[i]) || A4_GAP_PT;
    const add = Math.min(left, MAX_ROW_PT - h);
    out[i] = h + add;
    left -= add;
  }
  return out;
}

/* A picture placed `x` pixels from the left of the text, as a column and an
   offset into it. */
function placeX(im, widths) {
  if (im.x == null) return im;
  let col = 0, left = im.x;
  while (col < widths.length - 1 && left >= widths[col] * 7) { left -= widths[col] * 7; col += 1; }
  const { x, ...rest } = im;
  return { ...rest, col, colOff: Math.round(left * EMU_PX) };
}

export function letterSheet(name, G, widths, images, { mark: withMark = true, linePt, charScale } = {}) {
  const a4 = !!G.a4;
  /* Six columns of their letter paper. A document ruled into columns of its
     own — the gross-mass declaration's three (27) — says how it wants them
     divided, scaled to the paper's width; the letterhead and the foot sit
     across them either way. */
  const textPx = a4 ? A4_TEXT_PX : DL_TEXT_PX;
  const W = widths
    ? widths.map((w) => (w * textPx) / widths.reduce((a, b) => a + b, 0) / 7)
    : a4 ? A4_W : DL_W;
  const T = setOf(G);
  const laid = G.flow ? layLetter(G, W, T)
    : { rows: G.rows, heights: G.heights, merges: G.merges, footAt: G.footAt, rowOf: (i) => i };
  const pics = [...(G.headImg ? [G.headImg] : []), ...(images || [])]
    .map((im) => placeX({ ...im, row: laid.rowOf(im.row) }, W));

  // The mark against the right margin, level with the top of the name — part
  // of the scanned letterhead when that heads the letter.
  const mark = withMark && !G.headImg ? logoImage() : null;
  let off = LOGO_PX, col = W.length - 1;
  while (col > 0 && off > W[col] * 7) { off -= W[col] * 7; col -= 1; }
  const logo = mark ? {
    ...mark, col, colOff: Math.round((W[col] * 7 - off) * EMU_PX), row: 0, rowOff: 0,
    cx: LOGO_PX * EMU_PX, cy: Math.round((LOGO_PX / LOGO_ASPECT) * EMU_PX),
  } : null;

  const sheet = fitSheet({
    name,
    rows: laid.rows,
    merges: laid.merges,
    heights: laid.heights,
    widths: W,
    defaultRowHeight: a4 || G.flow ? T.line : 14.25,
    colStyle: { font: a4 || G.flow ? T.fonts.base : "base", border: false, valign: "top" },
    image: logo,
    images: pics,
    page: {
      // A letter is one page across, and an A4 declaration one page in all:
      // should Excel's type run a shade larger than reckoned, the page shrinks
      // to fit rather than spilling the foot over.
      // A letter pinned to its page (11, 11A) is kept to it as well.
      paper: 9, orientation: "portrait", fit: true, fitW: 1, fitH: a4 || G.pin ? 1 : 0,
      margins: a4 ? A4_MARGINS : DL_MARGINS,
    },
  }, a4 ? { widen: false, linePt: T.line, charScale: 10.5 / T.pt }
    : { widen: false, linePt: linePt || DL_SET.line, charScale: charScale || 1 });
  // The scans sit in the rows under the sign-off; the space is found below them.
  const below = Math.max(0, ...pics.map((im) => im.row + 2));
  if (a4) return { ...sheet, heights: a4PinFoot(sheet.heights, sheet.rows, laid.footAt, below) };
  // A whole-page letter (11) has its contact strip at the page's foot too.
  if (G.pin) return { ...sheet, heights: a4PinFoot(sheet.heights, sheet.rows, laid.footAt, below, DL_BODY_PT) };
  return sheet;
}

/* The addressee block both forms of the letter open with. */
export function despatchTo(sp) {
  // The town is only added if the street lines have not already named it; it
  // and the PIN follow the second line, so the split counts them (V-7.18.4).
  const place = String(sp.place || "");
  const named = place && String(sp.addr || "").toLowerCase().includes(place.toLowerCase());
  const tail = [named ? "" : place, sp.pin].filter(Boolean).join(" ");
  const [addr1, addr2] = ewAddr(sp.addr, tail);
  return [`Messrs. ${sp.name || ""},`, addr1,
    [addr2, tail].filter(Boolean).join(" ").replace(/\s+/g, " ")].filter(Boolean);
}

/* What their air letter sets in bold among the instructions: the transporter,
   the request for the LR, and the closing instruction on the invoices. */
const airStepHtml = (ctx, sid, t, i) => {
  if (Array.isArray(t)) return t.map(esc).join("<br>");
  const named = String(transportInfo(ctx, sid)?.name || "").trim();
  let h = esc(t);
  if (i === 0 && named && named !== "—") h = h.replace(esc(named), `<b>${esc(named)}</b>`);
  h = h.replace(/(\(PLEASE SEND[^)]*\))/, "<b>$1</b>");
  return i === 6 ? `<b>${h}</b>` : h;
};

/* The same instruction as a worksheet cell: the bold of the page as bold runs. */
function airStepCell(ctx, sid, t, i) {
  if (Array.isArray(t)) return { v: t.join("\n"), s: DL.body };
  if (i === 6) return { v: t, s: DL.b };
  const named = String(transportInfo(ctx, sid)?.name || "").trim();
  const bold = [];
  if (i === 0 && named && named !== "—") bold.push(named);
  const m = /\(PLEASE SEND[^)]*\)/.exec(t);
  if (m) bold.push(m[0]);
  if (!bold.length) return { v: t, s: DL.body };
  const rt = [];
  let rest = t;
  bold.forEach((b) => {
    const at = rest.indexOf(b);
    if (at < 0) return;
    if (at) rt.push({ t: rest.slice(0, at), font: "base" });
    rt.push({ t: b, font: "letb" });
    rest = rest.slice(at + b.length);
  });
  if (rest) rt.push({ t: rest, font: "base" });
  return { rt, v: t, s: DL.body };
}

/* A letter's own number and date, as typed on the shipment — `di` the despatch
   instructions (11), `ltb` the letter to the buyer (30). Blank lines when they
   have not been, for the client to write in. */
export const airLetterHead = (ctx, key) => {
  const s = ctx.inv.ship || {};
  return [String(s[`${key}Ref`] || "").trim(), s[`${key}Date`] ? LETTER_DATE(s[`${key}Date`]) : ""];
};

export function despatch11AirBlock(ctx, sid) {
  const E = ctx.EXPORTER;
  const step = (n, body) => `<tr><td class="n">${n}.</td><td>${body}</td></tr>`;
  /* A whole page, the contact strip at its foot as on the declarations: the
     letter itself in a block of its own, so its paragraphs keep their spacing. */
  return `<div class="dl pg"><div class="pgbody">
    ${letterheadBlock(E)}
    <!-- The client's letter number and date (Docs/JG_Air_Docs/Despatch Instruction.pdf);
         left clear to be written in when they have not been typed on the shipment. -->
    <div class="ref">${esc(airLetterHead(ctx, "di")[0]) || "&nbsp;"}<br>${esc(airLetterHead(ctx, "di")[1]) || "&nbsp;"}</div>
    <p class="to">${despatchTo(supFor(ctx, sid)).map(esc).join("<br>")}</p>
    <p class="refline"><span class="k">Ref:</span>&nbsp;&nbsp;&nbsp;Urgent Requirement PO NO. ${esc(poBannerList(ctx))}</p>
    <p>Dear Sir,</p>
    <p class="b">DESPATCH DATE: Immediate</p>
    <p>With reference to the above, we give hereunder the dispatch instructions:</p>
    <table class="ins">
      ${airDespatchSteps(ctx, sid).map((t, i) => step(i + 1, airStepHtml(ctx, sid, t, i))).join("")}
    </table>
    <p>${esc(AIR_DESPATCH_CLOSE)}</p>
    <p>Thanking you,</p>
    ${signedLetterClose(E, SIGNATORY.replace(/^Mr\s+/, "").replace(/\s+M\s+/, " "))}
    </div>
    ${letterFootBlock(E)}
  </div>`;
}

export function despatch11AirSheet(ctx, sid) {
  const E = ctx.EXPORTER;
  const G = formGrid(6);
  const { row, gap } = G;
  const line = (text, st = DL.body) => row([[6, { v: text, s: st }]]);
  letterheadRows(G, E, { flow: true, pin: true });
  // Spaced as the page spaces it (download.js · .dl): 10px under a paragraph,
  // 14px under the reference and the address, 3px under each instruction, and
  // the name 38px under the sign-off. A blank line keeps a line's height.
  const blank = () => row([[6, { v: "", s: DL.body }]], DL_SET.line);
  // The client's letter number and date, or room to write them in.
  airLetterHead(ctx, "di").forEach((l) => (l ? line(l) : blank()));
  gap(10.5);
  despatchTo(supFor(ctx, sid)).forEach((l) => line(l));
  gap(10.5);
  row([[1, { v: "Ref:", s: DL.key }], [5, { v: `Urgent Requirement PO NO. ${poBannerList(ctx)}`, s: DL.body }]]);
  gap();
  line("Dear Sir,");
  gap();
  line("DESPATCH DATE: Immediate", DL.b);
  gap();
  line("With reference to the above, we give hereunder the dispatch instructions:");
  gap();
  airDespatchSteps(ctx, sid).forEach((t, i) => {
    row([[1, { v: `${i + 1}.`, s: DL.step }], [5, airStepCell(ctx, sid, t, i)]]);
    gap(2.25);
  });
  gap();
  line(AIR_DESPATCH_CLOSE);
  gap();
  line("Thanking you,");
  gap();
  const sg = signedLetterRows(G, E, SIGNATORY.replace(/^Mr\s+/, "").replace(/\s+M\s+/, " "));
  letterFootRows(G, E);
  return letterSheet("Despatch", G, undefined, sg);
}

export function despatch11Sheet(ctx, sid, arr) {
  if (airOf(ctx)) return despatch11AirSheet(ctx, sid);
  const sp = supFor(ctx, sid);
  const E = ctx.EXPORTER;
  const to = despatchTo(sp);

  const G = formGrid(6);
  const { row, gap } = G;
  const line = (text, s = DL.body) => row([[6, { v: text, s }]]);
  const step = (n, text) => { row([[1, { v: `${n})`, s: DL.step }], [5, { v: text, s: DL.body }]]); gap(2.25); };

  letterheadRows(G, E, { flow: true, pin: true });
  // Spaced as the page spaces it (download.js · .dl), as the air letter is.
  const blank = () => row([[6, { v: "", s: DL.body }]], DL_SET.line);

  // The client's letter number and date, or room to write them in.
  airLetterHead(ctx, "di").forEach((l) => (l ? line(l) : blank()));
  gap(10.5);
  to.forEach((l) => line(l));
  gap(10.5);
  row([[1, { v: "Ref", s: DL.key }], [5, { v: `Our Export Order ${poBannerList(ctx)}`, s: DL.body }]]);
  gap();
  line(`DESPATCH DATE: ${LETTER_DAY(ctx.inv.date)}`, DL.b);
  gap();
  line("With reference to the above, we give hereunder the dispatch instructions:");
  gap();

  /* The marks as a table under the instruction, a column each: the item, the
     packages, the marks, the gross weight and the volume (V-7.18.4). */
  row([[1, { v: "1)", s: DL.step }], [5, { v: "All Packages to be marked as under:", s: DL.body }]]);
  gap(2.25);
  const { rows: mk, total } = despatchTable(ctx, arr);
  const mid = { ...DL.bx, align: "center" }, midB = { ...DL.bxB, align: "center" };
  const rt = { ...DL.bx, align: "right" }, rtB = { ...DL.bxB, align: "right" };
  [[DESPATCH_HEAD, true, true], ...mk.map((r) => [r, false]), [total, true]].forEach(([[item, pk, nos, gross, vol], b, head]) => {
    const fig = head ? midB : b ? rtB : rt;
    row([[1, { v: "", s: DL.body }], [1, { v: item, s: b ? DL.bxB : DL.bx }], [1, { v: pk, s: b ? midB : mid }],
      [1, { v: nos, s: b ? midB : mid }], [1, { v: gross, s: fig }], [1, { v: vol, s: fig }]]);
  });
  gap(6);
  step(2, "Book the consignment for delivery at JNPT/Dhronagiri (Door Delivery)");
  step(3, `Lorry receipt to be made in our name a/c. M/s. ${CFS.agent} Mumbai, on freight to pay.`);
  step(4, "L/R to show goods for export");
  step(5, [`Goods to be delivered at:`, `Messrs ${CFS.agent},`, ...CFS.lines,
    `Person to contact: ${CFS.contacts}`,
    `They will assist them to off-load the cargo. All the contacts are of the representative of M/s. ${CFS.agent}`].join("\n"));
  gap();

  line("We hope the matter is clear and awaiting your early response.  Upon dispatch of the goods send us your Invoice.");
  gap();
  line("Thanking you,");
  gap();
  const sg = signedLetterRows(G, E);

  letterFootRows(G, E);
  return letterSheet("Despatch", G, undefined, sg);
}

/* One despatch instruction per supplier — for the split download. */
export function despatchSupplierDocs(ctx) {
  const lines = L(ctx), bySup = {};
  lines.forEach((x) => { (bySup[x.supId] = bySup[x.supId] || []).push(x); });
  return Object.entries(bySup).map(([sid, arr]) => {
    const sp = supFor(ctx, sid);
    return {
      supplierId: sid, code: sp.code || sid, name: sp.name || sid,
      docName: `Despatch_Instructions_${(sp.code || sid).replace(/[^A-Za-z0-9]+/g, "_")}`,
      html: despatch11Block(ctx, sid, arr),
      sheets: [despatch11Sheet(ctx, sid, arr)],
      page: "portrait",
    };
  });
}

/* ---------- Stage C · Pre-shipment (12–29) ---------- */

/* Doc 12 · Shipment boxes & volume — against 12-Shipment Boxes & volume.xlsx.

   Their sheet is the container weighed and valued: a line for every range a
   factory sent, that factory's lines totalled under them, and the whole
   shipment totalled at the foot — then the container's capacity in cubic
   metres and what is still free.

   Three cells drive the arithmetic and they sit in the heading, exactly where
   their sheet keeps them: the GST rate on the purchase (I1), the GST rate on
   the sale (M1) and the day's exchange rate (O1). Every line points at those,
   so correcting one re-values the sheet — which is the whole reason the client
   works in this file rather than reading a printout.

   The last two columns are the check the sheet exists for: O is the sales
   value converted at that rate and P is what it differs from the rupee figure
   the papers were raised at.                                              */

/* Their accounting format — figures aligned on the decimal, a dash for nil. */
export const ACC = '_ * #,##0.00_ ;_ * \\-#,##0.00_ ;_ * "-"??_ ;_ @_ ';

/* A 20ft container's usable volume. Their sheet types it in and takes the
   balance off it, so it stays a cell the client can overwrite for a 40ft. */
export const CONTAINER_CBM = 29;
/* V-7.18.4: the capacity follows Record packing → Container size — 20 feet 29,
   40 feet 66 (a 40 HC 76) — and LCL cargo, which shares a box, has none: the
   CAPACITY and BALANCE rows are left off. */
export const CONTAINER_CBM_BY = { 20: 29, 40: 66, "40HC": 76 };
export const containerCbm = (ctx) => {
  const k = containerSize(ctx?.inv?.ship);
  return k === "LCL" ? null : CONTAINER_CBM_BY[k] ?? CONTAINER_CBM;
};

/* No grey ground on any paper (V-7.13.0): the bands are bold on white, and the
   "g" a 26 or 28 spec still carries marks where their sheets had one. */
export const BV = {                                     // 12 · their sheet's styles
  hd: { font: "calb", border: "box", valign: "center" },
  hdC: { font: "calb", border: "box", align: "center", valign: "center", wrap: true },
  hdPct: { font: "calb", border: "box", align: "center", valign: "center", fmt: "0%" },
  hdRate: { font: "calb", border: "box", align: "center", valign: "center", fmt: "0.00" },
  lbl: { font: "calb", border: "box" },
  hsn: { font: "calb", border: "box", fmt: "0.0000" },
  band: { font: "calb", border: "box" },
  int: { font: "cal", border: "box", fmt: "0" },
  vol: { font: "cal", border: "box", fmt: "0.00" },
  wt: { font: "cal", border: "box", fmt: "0.000" },
  acc: { font: "cal", border: "box", fmt: ACC },
  tInt: { font: "calb", border: "box", fmt: "0" },
  tVol: { font: "calb", border: "box", fmt: "0.00" },
  tWt: { font: "calb", border: "box", fmt: "0.000" },
  tAcc: { font: "calb", border: "box", fmt: ACC },
};

/* Doc 13 · Export value declaration — against 13-Export Value Declaration.pdf.

   The customs Annexure-A: a typed form, ticked box by ticked box, not a table
   of answers. What changes per shipment is what their copy highlights — the
   shipping bill and invoice, the terms of payment and delivery, and the date
   under the signature; the rest is the form as printed.

   Their own copy carries boxes after only some of the options on lines 3 and
   4, so the X for a plain sale ended up in the first box there was. Every
   option is given its own box here and the one that applies is the one
   ticked — a declaration that reads "sale on consignment basis" against an
   FOB sale is worse than a form that does not match theirs box for box.

   The form is described once, as runs across a 24-column grid, and the page
   and the worksheet are both laid out from that description, so the paper the
   CHA signs and the sheet the office keeps cannot drift apart.            */
export const EV = {
  t: { font: "tnr", border: false, align: "center", valign: "center" },
  n: { font: "tnr", border: false, valign: "center" },
  nt: { font: "tnr", border: false, valign: "top" },
  w: { font: "tnr", border: false, valign: "top", wrap: true },
  u: { font: "tnru", border: false, valign: "center" },
  x: { font: "tnr", border: "box", align: "center", valign: "center" },
  c: { font: "tnr", border: false, align: "center", valign: "center" },
};

export function evd13Rows(ctx) {
  const s = ctx.inv.ship || {};
  const E = ctx.EXPORTER;
  // The bill is numbered when the CHA files it, which is after this is signed;
  // until then the line prints blank, as their copy does.
  const sb = s.sbNo ? `: ${s.sbNo} Dt. ${s.sbDate ? ddmm(s.sbDate) : ""}`.trim() : "";
  const R = (...cells) => ({ cells });
  const GAP = { gap: true };
  const tick = (on) => [1, on ? "X" : "", "x"];
  // Stamped and signed on every copy, sea as well as air (V-7.13.0).
  const signedEvd = !!SIGN_SRC;

  return [
    R([24, "ANNEXURE-A", "t"]),
    R([24, "EXPORT VALUE DECLARATION", "t"]),
    R([24, "(See Rule of customs Valuation (Determination of Value of export goods) Rules 2007)", "t"]),
    GAP,
    R([12, "1.  Shipping Bill No. & Date.", "n"], [12, sb, "n"]),
    GAP,
    R([12, "2.  Invoice No. & Date.", "n"], [12, `: ${ctx.inv.invoiceNo} Dt. ${ddmm(ctx.inv.date)}`, "n"]),
    GAP,
    R([24, "3.  Nature of Transaction.", "n"]),
    /* V-7.10.3: the X goes in the box after "Sale on consignment basis", and
       the method of valuation is left for customs — no rule ticked. */
    R([3, "Sale", "n"], tick(false), [9, "Sale on consignment basis", "n"], tick(true),
      [3, "Gift", "n"], tick(false), [6, "", "n"]),
    R([3, "Sample", "n"], tick(false), [3, "Other", "n"], tick(false), [16, "", "n"]),
    GAP,
    R([10, "4.  Method of Valuation", "n"], [2, "Rule 3", "n"], tick(false), [2, "Rule 4", "n"], tick(false),
      [2, "Rule 5", "n"], tick(false), [2, "Rule 6", "n"], tick(false), [2, "", "n"]),
    R([10, "", "n"], [14, "(See Export Valuation Rules)", "n"]),
    GAP,
    R([13, "5.  Whether seller and buyer are related", "n"], [2, "Yes", "n"], tick(false),
      [2, "No", "n"], tick(true), [5, "", "n"]),
    GAP,
    R([13, "6.  If yes, whether relationship", "n"], [2, "Yes", "n"], tick(false),
      [2, "No", "n"], tick(false), [5, "", "n"]),
    GAP,
    R([12, "7.  Terms of Payment", "n"], [12, `: ${s.payment || "D.P. SIGHT DRAFT"}`, "n"]),
    GAP,
    /* Customs values an export at FOB, and the air declaration says so even
       when the goods were sold CFR (Docs/JG_Air_Docs/Export Value Declaration.pdf). */
    R([12, "8.  Terms of Delivery", "n"], [12, `: ${airOf(ctx) ? "FOB MUMBAI" : s.terms || "FOB MUMBAI"}`, "n"]),
    GAP,
    R([24, "9.  Previous exports of identical/similar goods if any", "n"]),
    R([12, "Shipping Bill No. & date.", "n"], [12, ": No.", "n"]),
    GAP,
    R([19, "10.  Any other relevant information (Attach separate sheet, if necessary)", "n"], [5, ":NIL", "n"]),
    GAP,
    R([24, "DECLARATION:", "u"]),
    R([1, "1.", "nt"], [23, "We hereby declare that the information furnished above is true, complete and correct in every respect.", "w"]),
    GAP,
    R([1, "2.", "nt"], [23, "We also undertake to bring to the notice of proper officer any particulars, which subsequently come to our knowledge, which will have bearing on a valuation.", "w"]),
    GAP,
    /* By air it goes out stamped and signed (Docs/JG_Air_Docs/Export Value
       Declaration.pdf): the scanned block carries the "For M/s." and the
       proprietor's name, so the typed lines give way to it. */
    R([10, "Place: Mumbai", "n"], [14, signedEvd ? "" : `For M/s. ${E.name}`, "c"]),
    R([10, `Date: ${ddmm(ctx.inv.date)}`, "n"], [14, "", "c"]),
    { gap: true, h: signedEvd ? 52 : 40, sg: signedEvd },   // the stamp and the signature go here
    ...(signedEvd ? [] : [R([10, "", "n"], [14, `Proprietor- ${SIGNATORY}`, "c"])]),
    R([10, "", "n"], [14, "Signature of the Exporter", "c"]),
    R([10, "", "n"], [14, "Name of the Signatory.", "c"]),
  ];
}

/* Doc 14 · SCOMET declaration — against 14-Scomet Declaration.pdf. The four
   undertakings the DGFT wants from an exporter, on the same letterhead as the
   despatch instruction. Only the invoice and the date change with the
   shipment; the undertakings are their standing text and are printed word for
   word, including the two slips their copy carries ("contravene the contravene
   the", "do not confirm to unclear transfer") — this is a declaration that has
   been filed in this wording for years, and editing it is the client's call,
   not ours. */
export const SCOMET_TERMS = [
  "Our products do not fall under restricted or negative list of items under FTP 2009-2014 nor these are categorized under SCOMET (Special Chemicals, Organisms, Materials, Equipment & Technologies) list.",
  "Export of our products are neither covered under EU Registration 423/2007 nor the Customer is listed under OFAC (Office of the Foreign Asset Control under U.S. Department of Treasury) SDN list.",
  "Supplier stated in the export invoice(s) are not meant for any military/nuclear activities or development. The Goods stated in the invoice do not confirm to unclear transfer or proliferation activities.",
  "These supplies do not contravene the contravene the Resolution 1929(2010) of United Nations Security Council or Provisions of INECIRC/254/Rev-9/Part2(IAEA Document)",
];

export const scometRef = (ctx) => `${ctx.inv.invoiceNo} Dt ${ddmm(ctx.inv.date)}`;

/* By air the declaration is a letter to customs at the air cargo complex
   (Docs/JG_Air_Docs/Scomet Declaration.pdf) rather than the undertaking. */
export const AIR_CUSTOMS = ["The Deputy Commissioner of Customs,", "Export Department, Air Cargo Complex",
  "Andheri, Mumbai–400099."];
export function scometAirText(ctx) {
  const E = ctx.EXPORTER, b = ctx.buyer;
  const goods = packingGoods(packingBands(ctx)) || "the goods";
  const use = String(b.tagline || "").trim() || "Plumbing & Irrigation";
  const who = [b.name, b.brand && `T/A ${b.brand}`].filter(Boolean).join(" ");
  return {
    lead: `We ${E.name} are exporting ${goods} against Invoice No ${scometRef(ctx)} which is going to be used in ${use}${b.country ? ` in ${b.country}` : ""} to our customer M/s ${who}.`,
    declare: "We hereby declare that these contents do not fall under Scomet List (SPECIAL CHEMICALS, ORGANISMS, MATERIALS, EQUIPMENT AND TECHNOLOGIES).",
    endUse: "The product is part of Plastic Industry for Irrigation & Construction use.",
  };
}

/* 16A · Declaration of origin — what an Australian buyer's customs asks of an
   Indian-origin consignment (Docs/JG_Air_Docs/Australia Declaration.pdf). */
export const ORIGIN_TERMS = [
  "There Are no imported / undetermined origin raw material / non – originating materials used in the production of the good used in the manufacture of the product.",
  "All costs shall be recorded and maintained in accordance with the generally Accepted Accounting Principles applicable in the party where the goods are produced.",
  "We undertake to make available any supporting documents to The DGFT to confirm the origin status of the product whenever required.",
];
const MONTHS = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];
export const longDate = (v) => {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : `${String(d.getDate()).padStart(2, "0")}-${MONTHS[d.getMonth()]}-${d.getFullYear()}`;
};
export const originLead = (ctx) => `We hereby declare that goods covered under our Invoice No. ${ctx.inv.invoiceNo || ""} DATED ${longDate(ctx.inv.date)} are wholly obtained Indian origin manufactured using indigenous raw material / components only.`;

/* Doc 15 · SDF declaration — against 15-SDF Declaration.pdf. The customs SDF,
   on the letterhead: what is declared, what is enclosed and against which of
   the four heads, the particulars of the exporter, and the undertaking under
   FEMA. The customs broker's half of the particulars is left empty — the CHA
   fills it in when the shipping bill is filed. */
export const SDF_ENCLOSURES = [
  // The first head runs to three lines on their form, with its answer against
  // the middle one; the rest are a line each.
  [["Duty Exemption Entitlement Certificate /", "Advance Authorisation /", "Duty Free Import Authorisation Declaration"], "NOT APPLICABLE", 1],
  [["Invoice cum Packing-List"], "APPLICABLE", 0],
  [["Quota / Inspection Certificates"], "NOT APPLICABLE", 0],
  [["Others (Specify)"], "NOT APPLICABLE", 0],
];

export const SDF_FEMA = "I/We undertake to abide by the provisions of Foreign Exchange Management Act, 1999, as amended from time to time, including realization or repatriation of foreign exchange to or from India.";

/* The particulars box: ours on the left, the customs broker's on the right. */
export const sdfParticulars = (ctx) => [
  ["Invoice No", ctx.inv.invoiceNo, "Date", ddmm(ctx.inv.date)],
  ["Name of the Exporter", SIGNATORY, "Name of Customs Broker", ""],
  ["Designation", "Proprietor", "Designation", ""],
  ["", "", "Identity Card Number", ""],
];

/* Doc 16 · RoDTEP declaration — against 16-RoDTEP Declaration.pdf. The
   annexure the shipping bill is filed with when the shipment claims RoDTEP,
   on the letterhead. The three undertakings are the scheme's own wording and
   are printed as they stand; only the invoice and the date change. */
export const RODTEP_TITLE = "DECLARATION TO BE FILED AS PART OF SHIPPING BILL OR BILL OF EXPORT FOR EXPORT OF GOODS UNDER RoDTEP SCHEME";

export const RODTEP_LEAD = "“I/We, in regard to my/our claim under RoDTEP scheme made in this Shipping Bill or Bill of Export, hereby declare that:";

export const RODTEP_TERMS = [
  "1. I/ We undertake to abide by the provisions, including conditions, restrictions, exclusions and time-limits as provided under RoDTEP scheme, and relevant notifications, regulations, etc., as amended from time to time.",
  "2. Any claim made in this shipping bill or bill of export is not with respect to any duties or taxes or levies which are exempted or remitted or credited under any other mechanism outside RoDTEP.",
  "3. I/We undertake to preserve and make available relevant documents relating to the exported goods for the purposes of audit in the manner and for the time period prescribed in the Customs Audit Regulations, 2018.”",
];

/* Doc 17 · Proforma invoice — against 17-Proforma Invoice of Buyer.pdf, which
   is the buyer's own purchase order form: their name and tagline over the
   words PURCHASE ORDER, the order number and date, us in the TO box and their
   warehouse in the DELIVER TO box, the account code they file us under, then
   the goods banded by range — a band per item group, as their form bands them
   — priced per piece or per hundred, and the freight and delivery terms under
   it with their contact strip along the foot.

   Their letterhead is the buyer's, not ours, so it is held on the buyer master
   (Setup → Buyers) and prints from there — including the mark above their
   name, uploaded once as `logo` and carried as a data: URL. A buyer whose form
   we do not reproduce simply leaves those fields blank and the boxes print
   empty, which is what a blank form does.

   One thing about their paper this cannot follow: their grid is a fixed frame
   that carries its running value to the next page as "Balance c/f" and totals
   on the last; ours is one flow, so it rules the frame out to a full page and
   totals once. */
export const fobModeOf = (it) => it?.fobMode || "100";

export const perLabel = (it) => (fobModeOf(it) === "piece" ? "Per Piece" : "Per 100 Pieces");

/* Their purchase order bands the goods by product family, in the order the
   form runs — not by the size band the master groups them under. A pipe is a
   pipe to the buyer whether it is 15MM or 50MM; what separates the bands is
   what the thing IS: extruded pipe threaded male-to-male, the same male-to-
   female, moulded fittings, nylon fittings, and the cartons they travel in.
   The master's own group is what says which: the size bands and the plain
   pipe/tube groups are the MxM pipes, "PP PIPES M/F THREADED" the MxF ones. */
export const PROFORMA_FAMILIES = [
  ["mxm", "PP EXTRUDED PIPES : MxM THREADED"],
  ["mxf", "PP EXTRUDED PIPES : MxF THREADED"],
  ["ppm", "PP MOULDED FITTINGS"],
  ["grn", "NYLON MOULDED FITTINGS"],
  ["box", "CORRUGATED BOXES"],
];

export function familyOf(it) {
  const g = String(it.group || "").trim().toLowerCase();
  const code = String(it.code || it.gd || "").toUpperCase();
  /* The item's Group (Setup → Items → Group, V-7.12.2) speaks first: moved to
     another Group, an item prints in that Group's table. A pipe is MxF when its
     size band says M/F (or, with no size band, its description: "M X F"), MxM
     otherwise. A Group whose name says none of these leaves it to the size
     band, as before. */
  const pg = groupFamily(it.productGroup);
  if (pg === "box" || pg === "grn" || pg === "ppm") return pg;
  if (pg === "pipe") {
    const mf = g ? g.includes("m/f") || g.includes("mxf") : /\bM\s*[X/]\s*F\b/i.test(String(it.description || ""));
    return mf ? "mxf" : "mxm";
  }
  if (g.includes("corrugated") || g.includes("carton") || /^GD\d/.test(code)) return "box";
  if ((it.stickerRule || "pp") === "grn" || g.includes("grn") || g.includes("nylon")) return "grn";
  if (g.includes("m/f") || g.includes("mxf")) return "mxf";
  if (g.includes("moulded")) return "ppm";
  if (/\d\s*mm|pipe|tube/.test(g)) return "mxm";
  return "ppm";
}

/* The families that carry a length column. None does: the client's papers
   leave LEN out for every range — the PP pipes as well as the moulded
   fittings, though the master holds a length for them — and give its width
   to the size. (The cartons give the column to their three dimensions.) */
export const LEN_FAMILIES = [];
/* The papers that print the PP extruded pipes' length by sea as well — the
   proforma (17), customs invoice (18) and packing list (19), as the client
   asked (V-7.10.1). The moulded fittings, nylon and boxes never have one. */
export const PIPE_LEN_FAMILIES = ["mxm", "mxf"];
/* … and the commercial invoice (31) and the buyer's packing list (32), Oswin's
   size and length side by side (V-7.13.0). */

/* Goods that travel in bundles rather than cartons. Their packing list says
   so beside the length — "1800 (BUNDLES)" — or, for the cartons, which have no
   length, beside the size. `it.pack` is what lib/packaging.js decided
   (V-7.10.2): the line's own choice or its orders', else Setup → Additional
   settings → Packaging by length, else Setup → Items → Packaging. An item
   built without it reads its packaging type as before. */
export const inBundles = (it) => (it?.pack === "bundle" || it?.pack === "carton"
  ? it.pack === "bundle"
  : /bundle|bdl/i.test(String(it?.packagingType || "")));
export const bundled = (v, it) => {
  const t = String(v ?? "").trim();
  return inBundles(it) ? `${t}${t ? " " : ""}(BUNDLES)` : v;
};

export const bandOf = (it) => PROFORMA_FAMILIES.find(([k]) => k === familyOf(it))[1];

/* Their form is a ruled frame, not a table that stops with the goods. */
export const PROFORMA_ROWS = 22;

/* The room their paper leaves between the line the order is signed for and the
   contact strip, for the stamp and the signature to be put in once it is
   printed — about five-eighths of an inch, in points. */
export const SIGN_PT = 44;

/* The contact strip is set small and close, not on the row the rest of the
   sheet is ruled to. */
export const FOOT_PT = 11;

/* Who the order is signed for, as their form sets it — in capitals, above the
   space their stamp and signature go in. */
export const forLine = (b) => `FOR ${b.name || ""}${b.brand ? ` T/A ${b.brand}` : ""}`.toUpperCase();

/* The month the goods are due — their form names it, in capitals. It is the
   month the invoice is raised in (V-7.17.0): 21.12.2026 is DECEMBER 2026.
   (From V-7.13.0 it was the proforma's date, rolled to the next month after
   the 20th.) */
export function deliveryMonthOf(date) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(date || ""));
  if (!m) return "";
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[1])}`;
}
export const deliveryMonth = (ctx) => deliveryMonthOf(ctx.inv.date);

/* What one line is priced at: per piece as quoted, or per hundred. */
export const proformaRate = (r) => (fobModeOf(r.it) === "piece" ? r.fobPc : r.fobPc * 100);

/* The buyer's own contact strip, as the four centred lines their form ends on:
   who they are, where they are and how to call them set close together, then
   their web and email a line below — `spaced` is that line's own break, which
   their paper leaves. A line with nothing in it is left out rather than
   printed empty. */
export function proformaFooter(b) {
  const join = (parts, sep) => parts.filter(Boolean).join(sep);
  return [
    { text: join([b.name, b.abn && `ABN ${b.abn}`, b.acn && `ACN ${b.acn}`], " - ") },
    { text: join([b.addr, b.poBox], " * ") },
    { text: join([b.tel && `Tel : ${b.tel}`, b.fax && `Fax : ${b.fax}`], " * ") },
    { text: join([b.web && `Web : ${b.web}`, b.email && `Email : ${b.email}`], " * "), spaced: true },
  ].filter((l) => l.text);
}

/* Setup's upload keeps the buyer's mark as a data: URL — decoded here into the
   raw bytes a oneCellAnchor picture wants, the same shape logo.js builds for
   the exporter's own mark. It is anchored to sit above their name, roughly
   centred on the four columns the name is centred on, and stands about the
   five-eighths of an inch it stands on their own paper. */
export const LOGO_CY = 553000;              // EMU, 914400 to the inch
export const PROFORMA_COL_EMU = 766762;     // one column of the eight, at 11.5 characters

/* A PNG carries its pixel size in the IHDR chunk, at a fixed offset; a JPEG
   does not, so one is taken as square and the sheet shows it a shade wide
   rather than refusing to place it. */
export function pngAspect(data) {
  const be = (o) => (data[o] << 24 | data[o + 1] << 16 | data[o + 2] << 8 | data[o + 3]) >>> 0;
  if (data.length < 24 || data[0] !== 0x89 || data[1] !== 0x50) return 1;
  const w = be(16), h = be(20);
  return w && h ? w / h : 1;
}

export function buyerLogoImage(b) {
  const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(b.logo || "");
  if (!m) return null;
  const ext = m[1].toLowerCase() === "jpg" ? "jpeg" : m[1].toLowerCase();
  const bin = atob(m[2]);
  const data = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
  const cx = Math.round(LOGO_CY * pngAspect(data));
  // Centred on columns A–D, which is where their name sits under it.
  const left = Math.round((PROFORMA_COL_EMU * 4 - cx) / 2);
  return {
    data,
    ext,
    col: Math.floor(left / PROFORMA_COL_EMU),
    colOff: left % PROFORMA_COL_EMU,
    row: 0,
    rowOff: 20000,
    cy: LOGO_CY,
    cx,
  };
}

/* Doc 18 · Custom invoice — against 18-Custom Invoice.xlsx, the copy of the
   invoice that travels to customs with the shipping bill.

   Their file is three sheets. Page1 and Page2 are the printed form, one A4
   each at 72% and centred across the paper; Annx is the annexure customs asks
   for, every line's FOB against its net weight so the rate per kilo can be
   checked. The form is eleven columns wide and ruled as one continuous frame:
   solid down the columns, hairline between the goods, so a band of items reads
   as one block rather than a row of boxes.

   The goods are banded by what they are, priced on the band's own basis — per
   piece for the pipes and the cartons, per hundred for the moulded fittings —
   with the HSN code in the band heading, because the GST breakup at the foot
   of Page2 is totalled by code. Page1 carries its running value down as
   "Total C/F Page :2" and Page2 brings it back as "BAL B/F", which is how
   their book adds up; the grand totals, the breakup and the amount in words
   all sit on Page2.

   Everything on it stays live. Only the pieces and the rate are typed: the
   amount, the taxable value, the rupee rate and the GST are formulas off them,
   so a corrected quantity re-totals both pages and the breakup with them. The
   head of Page2 is a reference back to Page1, cell for cell, as their own
   sheet has it — the two pages cannot then drift apart. The one thing not
   copied is their taxable column, which is pasted in as constants; written as
   `amount x exchange rate` it prints the same figures and keeps the chain
   whole. */

/* Their number formats, off the reference file: dollars and rupees that print
   nothing at all in an empty cell (the ";;@" tail), and a whole-number percent
   for the GST rate. */
export const CI_USD = '"$"0.00;\\-0.00;;@';

export const CI_USDT = '"$"0.00;\\-"$"0.00;;@';

export const CI_PCT = "0%";

export const CI_PLAIN = "0.00;\\-0.00;;@";

/* The form's own frame. Page1 holds this many lines of goods between the head
   of the invoice and the carried-forward total, Page2 this many between the
   brought-forward line and the totals; a band's heading and its column header
   each take one of them, as they do on their sheet. */
export const CI_P1_BODY = 56;

/* The buyer's copy (31) draws one line fewer on Page1 than the customs copy
   does, so its carried-forward total and the declaration under it stand a row
   higher. Take the customs figure for both and the whole foot of the buyer's
   invoice sits a line low. */
export const CI_P1_BODY_BUYER = 55;

export const CI_P2_BODY = 49;

export const CI_P1_TOP = 26;                  // first row of Page1's goods frame
export const CI_P2_TOP = 26;                  // and of Page2's
/* The breakup at the foot of Page2 has a line per HSN code, and their form
   leaves room for the three they ship under. Fewer than that still takes the
   three lines — blank, but ruled — so the total, the two lines of words and
   the declaration stay on the rows the form prints them on. More than three
   and the block has to grow, which is better than leaving a code off it. */
export const CI_HSN_ROWS = 3;

/* The bands their invoice prints, in its order — the same five families the
   buyer's own purchase order (17) bands by, headed as customs wants them and
   with the HSN code the breakup totals by. */
export const CI_BANDS = [
  ["mxm", "PLASTIC (PP) EXTRUDED PIPES : BOTH SIDE THREADED PIPES"],
  ["mxf", "PLASTIC (PP) EXTRUDED PIPES : M / F THREADED PIPES"],
  ["ppm", "PLASTIC (PP) MOULDED FITTINGS"],
  ["grn", "PLASTIC (PA) MOULDED FITTINGS"],
  ["box", "CORRUGATED BOXES"],
];

/* The buyer's own invoice (31) bands by the same five families under the trade
   names its papers use, and heads them without the HSN code — that is customs'
   business, not the buyer's. */
export const CI_BUYER_BANDS = [
  ["mxm", "PP EXTRUDED PIPES : BOTH SIDE THREADED PIPES"],
  ["mxf", "PP EXTRUDED PIPES : M / F THREADED PIPES"],
  ["ppm", "PP MOULDED FITTINGS"],
  ["grn", "NYLON MOULDED FITTINGS"],
  ["box", "CORRUGATED BOXES"],
];

export function invoiceBands(ctx, labels = CI_BANDS, { pipeLen = false } = {}) {
  const by = new Map();
  L(ctx).forEach((r) => {
    const k = familyOf(r.it);
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(r);
  });
  const named = labels !== CI_BANDS;
  return labels.filter(([k]) => by.has(k)).map(([k, label]) => {
    const rows = by.get(k);
    const per100 = commonOf(rows, (r) => fobModeOf(r.it)) !== "piece";
    const hsn = hsnText(rows[0].it);
    return {
      key: k, rows, hsn, per100, label,
      head: hsn && !named ? `${label} (HSN CODE : ${hsn})` : label,
      // The pipes carry a length; the fittings do not, and the cartons give
      // the size that column as well — their size is three dimensions.
      len: lenFamilies(ctx, pipeLen).includes(k) && rows.some((r) => String(r.it.length || "").trim()),
      wide: k === "box",
      rate: per100 ? "PER 100 PCS" : "PER PC",
      size: k === "box" ? "SIZE ( MM)" : "SIZE (IN / MM)",
    };
  });
}

/* One line of the frame per heading, per column header and per item, split
   over the two pages. A band cut by the page break picks its heading and its
   columns back up at the top of the next one, as their form does; a band whose
   columns match the band above it does not repeat them. */
export function invoiceLayout(bands, body = CI_P1_BODY) {
  const all = [];
  let shape = null;
  bands.forEach((band) => {
    const sig = `${band.len}|${band.wide}|${band.rate}`;
    all.push({ kind: "head", band });
    if (sig !== shape) { all.push({ kind: "cols", band }); shape = sig; }
    band.rows.forEach((r) => all.push({ kind: "item", band, r }));
  });
  const p1 = all.slice(0, body);
  let p2 = all.slice(body);
  if (p2.length) {
    const band = p2[0].band;
    if (p2[0].kind === "item") p2 = [{ kind: "head", band }, { kind: "cols", band }, ...p2];
    else if (p2[0].kind === "cols") p2 = [{ kind: "head", band }, ...p2];
    else if (p2[1]?.kind !== "cols") p2 = [p2[0], { kind: "cols", band }, ...p2.slice(1)];
  }
  return { p1, p2 };
}

/* Page2's frame is as deep as their form draws it, or deeper if the goods need
   it. A consignment longer than the two pages hold runs the second one on and
   pushes its totals down rather than losing the lines off the end — the paper
   grows, the invoice stays whole. */
/* Page 2 repeats Page 1's cells by formula. A link to an empty cell reads "0"
   in Excel, so a cell Page 1 leaves blank is left blank here too (V-7.18.5). */
export function dropBlankLinks(g2, g1) {
  g2.rows.forEach((row) => (row || []).forEach((c, i) => {
    const m = /^Page1!([A-Z])(\d+)$/.exec(c?.f || "");
    const src = m && g1.rows[m[2] - 1]?.[m[1].charCodeAt(0) - 65];
    if (src && !src.f && (src.v === "" || src.v == null)) row[i] = { v: "", s: c.s };
  }));
}

/* A page whose margin carries the weights, the freight terms and the FOB value
   is shown whole: the preview hides a form's empty ruled lines, and the
   margin's figures stand on those (V-7.18.5). */
export const keepLines = (html) => html.replace(/^<tr class="([^"]*\bfl)"/, '<tr class="$1 mg"');

export const ciP2Body = (p2) => Math.max(CI_P2_BODY, p2.length);

/* Where a given HSN's goods sit, as the few contiguous runs of rows a SUM can
   name — a code can be split over two bands and both pages, which is why the
   breakup's formulas are built rather than written. */
export function lineRuns(lines, top, ok) {
  const runs = [];
  lines.forEach((l, i) => {
    if (l.kind !== "item" || !ok(l)) return;
    const at = top + i, last = runs[runs.length - 1];
    if (last && at === last[1] + 1) last[1] = at; else runs.push([at, at]);
  });
  return runs;
}

export const hsnRuns = (lines, top, hsn) => lineRuns(lines, top, (l) => l.band.hsn === hsn);

export const rangeRefs = (runs, col, sheet) =>
  runs.map(([a, b]) => `${sheet ? `${sheet}!` : ""}${col}${a}:${col}${b}`).join(",");

/* The amount in words, as the invoice states it twice — the dollars in
   international scale, the rupees in lakh and crore. */
export const W_ONES = ["", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE", "TEN",
  "ELEVEN", "TWELVE", "THIRTEEN", "FOURTEEN", "FIFTEEN", "SIXTEEN", "SEVENTEEN", "EIGHTEEN", "NINETEEN"];

export const W_TENS = ["", "", "TWENTY", "THIRTY", "FORTY", "FIFTY", "SIXTY", "SEVENTY", "EIGHTY", "NINETY"];

export const words99 = (n) => (n < 20 ? W_ONES[n]
  : [W_TENS[Math.floor(n / 10)], W_ONES[n % 10]].filter(Boolean).join(" "));

export const words999 = (n) => [Math.floor(n / 100) ? `${W_ONES[Math.floor(n / 100)]} HUNDRED` : "", words99(n % 100)]
  .filter(Boolean).join(" ");

export function wordsBy(n, scales) {
  n = Math.floor(Math.abs(Number(n) || 0));
  if (!n) return "ZERO";
  const out = [];
  scales.forEach(([v, name]) => {
    const q = Math.floor(n / v);
    if (q) { out.push(`${words999(q)} ${name}`); n -= q * v; }
  });
  if (n) out.push(words999(n));
  return out.join(" ");
}

export const wordsIntl = (n) => wordsBy(n, [[1e9, "BILLION"], [1e6, "MILLION"], [1e3, "THOUSAND"]]);

export const wordsIndian = (n) => wordsBy(n, [[1e7, "CRORE"], [1e5, "LAKH"], [1e3, "THOUSAND"]]);

/* The fraction is read out as its own two digits — ninety cents, not nine. */
export const fracOf = (n) => Math.round((Math.abs(Number(n) || 0) % 1) * 100);

export function amountWords(n, unit, part, indian) {
  const whole = (indian ? wordsIndian : wordsIntl)(n);
  const f = fracOf(n);
  return `${unit} ${whole}${f ? ` AND ${part} ${words99(f)}` : ""} ONLY`;
}

/* The goods as the invoice describes them in prose — the families it actually
   carries, wrapped to the width of the box it is typed into. */
export const CI_DESCRIBE = {
  mxm: "PLASTIC (PP) EXTRUDED PIPES", mxf: "PLASTIC (PP) EXTRUDED PIPES",
  ppm: "PLASTIC (PP) MOULDED FITTINGS", grn: "PLASTIC (PA) MOULDED FITTINGS",
  box: "CORRUGATED BOXES",
};

/* A line of prose broken to the width of the box it is typed into, and given
   back as the fixed number of lines that box has — a short description leaves
   the rest of them blank rather than shortening the box. */
export function wrapTo(text, width, lines) {
  const out = [];
  String(text || "").split(/\s+/).filter(Boolean).forEach((w) => {
    const at = out.length - 1;
    if (at >= 0 && `${out[at]} ${w}`.length <= width) out[at] += ` ${w}`;
    else out.push(w);
  });
  /* Nothing is ever dropped. What will not fit in the lines the box has runs
     on along the last of them — the cell is set to shrink, so it is squeezed
     into the box rather than lost off the end of it. */
  if (out.length > lines) out.splice(lines - 1, out.length, out.slice(lines - 1).join(" "));
  return Array.from({ length: lines }, (_, i) => out[i] || "");
}

/* The same, but spread evenly over every line the box has — a long run of
   purchase orders fills the box line by line rather than piling what will not
   fit onto the last one, so any squeezing the cells then need is even. */
export const wrapEven = (text, width, lines) =>
  wrapTo(text, Math.max(width, Math.ceil(String(text || "").length / lines) + 6), lines);

/* The order box at the head of the customs papers (18, 19): two lines for
   the buyer's orders and two for any other reference. With no other
   reference the orders take all four, as the item-wise list (20) gives them. */
/* By air (`always`) the line for other references is printed even when there
   is none, as the client's air copies print it (Docs/JG_Air_Docs). */
export const orderBox = (orderRef, otherRef, width, always = false) => (otherRef || always
  ? { orders: [...wrapEven(orderRef, width, 2), "", ""], label2: "Other Reference(s):", other: otherRef || "" }
  : { orders: wrapEven(orderRef, width, 4), label2: "", other: "" });

/* Both kinds of moulded fittings on one invoice are named once (V-7.18.3) —
   "PLASTIC (PA & PP) MOULDED FITTINGS" — rather than as two entries. */
export const CI_MOULDED_BOTH = "PLASTIC (PA & PP) MOULDED FITTINGS";
/* Wrapped as one word, so a box never breaks "(PA & PP)" over two lines. */
const PA_PP = "(PA & PP)", PA_PP_WORD = "(PA_&_PP)";

export function goodsWrapped(bands, width, lines) {
  const both = bands.some((b) => b.key === "ppm") && bands.some((b) => b.key === "grn");
  const seen = [];
  bands.forEach((b) => {
    const t = both && (b.key === "ppm" || b.key === "grn") ? CI_MOULDED_BOTH : CI_DESCRIBE[b.key];
    if (t && !seen.includes(t)) seen.push(t);
  });
  // Spread over the lines evenly, so a long list is squeezed evenly too.
  return wrapEven(seen.join(", ").replace(PA_PP, PA_PP_WORD), width, lines).map((l) => l.replace(PA_PP_WORD, PA_PP));
}

/* An entry that is all digits is a figure on their sheets rather than a label —
   a customs tariff number, a metric size, a length in millimetres — and is
   written back as one. Anything else (a part code, an inch size like 1/2") is
   text, as it has to be. */
export const numOrText = (v, s) => (/^\d+$/.test(String(v || "").trim())
  ? { v: Number(v), t: "n", s } : { v: String(v || ""), s });

export const ciMarks = (ctx, rows) => {
  /* The marks are the whole consignment's — the container is marked once —
     so they run over every carton on the invoice, even when the paper has
     been narrowed to one supplier's goods. From the lowest carton number to
     the highest: allotted numbers are kept, so a line dropped from the
     invoice can leave a gap the run spans. */
  const ends = invoiceLines(ctx).filter((r) => r.boxes > 0)
    .map((r) => String(r.range).split("-").map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite));
  const first = Number(ctx.inv.serialStart) || marksStart(ctx);
  const start = ends.length ? Math.min(...ends.map((p) => p[0])) : first;
  const boxes = ctx.supplierId
    ? (ctx.inv.lines || []).reduce((n, l) => n + (Number(l.boxes) || 0), 0)
    : sum(rows, "boxes");
  const end = ends.length ? Math.max(...ends.map((p) => p[1])) : start + Math.max(0, boxes - 1);
  return { prefix: shipMark(ctx), start, end };
};

/* The shipping mark typed on the shipment (Shipping mark — "GDW", "GDW / PERTH"),
   alone: carton numbers typed with it out, and a "NOS" typed with them — every
   form adds its own "NOS :", so "GDW NOS : 11001-11519" is "GDW", never
   "GDW NOS NOS :" (V-7.10.1). Nothing typed prints no mark (V-7.10.3): the
   papers no longer fall back to GDW. */
export const shipMark = (ctx) => String(ctx.inv.ship?.marks || "").replace(/[\d\-–\s]+/g, " ").trim()
  .replace(/[^A-Za-z0-9.]+$/, "").replace(/\s*\bNOS\b\.?\s*:?$/i, "").replace(/[^A-Za-z0-9.]+$/, "").trim();

/* The letterhead mark on the customs books (18 and 19). Both files anchor it in
   the same place — just inside the top left corner of the form, three quarters
   of an inch square, with the exporter's name set right against it, which is
   why that whole block is typed right-aligned. Sizes are EMU, 914400 to the
   inch. Null while the image is still loading, and the form simply prints
   without it, as it did before. */
export const CI_LOGO = { col: 0, colOff: 66675, row: 1, rowOff: 76200, cx: 733425, cy: 733425 };

export const formLogo = (place = {}) => {
  const img = logoImage();
  return img ? { ...img, ...CI_LOGO, ...place } : null;
};

/* Doc 19 · Packing list — against 19-Packing-List.xlsx, the list that travels
   with the customs invoice and tells the port what is in each package.

   Their file is two sheets, one A4 each at 86%, nine columns wide and ruled as
   one continuous frame: solid down the columns, hairline between the goods.
   The head of it is the customs invoice's head over again — the same boxes in
   the same order — because the two are typed out of the one book.

   The goods are banded by what they are, and a band is headed with the columns
   it actually needs: the pipes carry a length and travel in packages, the
   moulded fittings have no length and travel in cartons, and the cartons
   themselves go in bundles — which is why the same quantity column is headed
   three different ways down the one form. Page 1 carries its running weight
   down as "BALANCE C/F…." and page 2 brings it back as "BAL B/F…", typed on
   the same line as the band it carries on with rather than on one of its own;
   the total and the break-up of weights by material sit at the foot of page 2.

   Everything on it stays live. Only the pieces and the packing are typed: the
   package count is their own `pieces / qty per package`, and the two weights
   are that package count against the master's weight per package — so a
   corrected quantity re-totals its line, both pages and the break-up with it.
   The head of page 2 is a reference back to page 1, cell for cell, as their
   own sheet has it; the two pages cannot then drift apart. */

/* Their weights are typed to three places and carry no separators at all. */
export const PL_WT = "0.000";

/* The bands their list prints, in its order — the same five families the
   customs invoice (18) bands by, with the package each family travels in.
   The noun changes down the form and the quantity column is headed after it. */
export const PL_BANDS = [
  ["mxm", "PLASTIC (PP) EXTRUDED PIPES : BOTH SIDE THREADED PIPES", "PKGS", "Qty/Pkg-Pcs"],
  ["mxf", "PLASTIC (PP) EXTRUDED PIPES : M / F THREADED PIPES", "PKGS", "Qty/Pkg-Pcs"],
  ["ppm", "PLASTIC (PP) MOULDED FITTINGS", "CARTONS", "Qty/Ctn-Pcs"],
  ["grn", "PLASTIC (PA) MOULDED FITTINGS", "CARTONS", "Qty/Ctn-Pcs"],
  ["box", "CORRUGATED BOXES", "BUNDLES", "Qty/BDL-Pcs"],
];

/* The buyer's copy of the list (32) heads the same five under the trade names
   its papers use, as its invoice (31) and its declaration (33) do. */
export const PL_BUYER_BANDS = PL_BANDS.map(([k, head, pkg, per]) => [k,
  head.replace("PLASTIC (PP) ", "PP ").replace("PLASTIC (PA) MOULDED FITTINGS", "NYLON MOULDED FITTINGS"),
  pkg, per]);

/* The break-up at the foot of page 2 totals by material rather than by band:
   the two threads of extruded pipe are one line of it, as their sheet has it.
   All four lines are printed whether or not the shipment carries them, because
   the form is a fixed block and a nil line is the honest answer. */
export const PL_WEIGHTS = [
  ["PLASTIC (PP) EXTRUDED PIPES", ["mxm", "mxf"]],
  ["PLASTIC (PP) MOULDED FITTINGS", ["ppm"]],
  ["PLASTIC (PA) MOULDED FITTINGS", ["grn"]],
  ["CORRUGATED BOXES", ["box"]],
];

/* The form's own frame. Page 1 holds this many lines of goods between the head
   of the list and the weight it carries forward; page 2 opens on the line that
   brings it back and holds this many under it. A band's heading and its column
   header each take one of them, as they do on their sheet. */
export const PL_TOP = 25;                     // first row of the goods frame, both pages
export const PL_P2_TOP = 26;                  // page 2's first goods line — 25 is the B/F

/* Two of the client's books are typed on this one form: the packing list that
   travels with the customs invoice (19) and the same list with the item-wise
   packing details behind it (20). Same grid, same head, same frame — what
   differs is how deep each page is ruled, how the order is stated across the
   head of it, and what page 2 closes on. The item-wise book types the whole run
   of purchase orders into the order box and spends its last page on the four
   detail tabs, so it carries no break-up of weights; the list book states one
   order and totals the weights by material at the foot.

   `body` is the lines of goods a page holds, and `scale` what each page is
   printed at — theirs is set to fit the paper, and a deeper page is set
   smaller. Column F is a shade wider in the item-wise book. */
export const PL_FORMS = {
  /* Only the packing lists customs sees before loading say "(BUNDLES)" (V-7.13.0). */
  19: { p1Body: 45, p2Body: 42, scale: [86, 86], colF: [9.33203125, 9.33203125], orders: "ref", breakup: true, pipeLen: true, bundles: true },
  // The item-wise list prints the pipes' LEN (MM) as the list book does (V-7.13.0).
  20: { p1Body: 51, p2Body: 46, scale: [79, 81], colF: [10.1640625, 10.6640625], orders: "list", otherRef: true, breakup: false, pipeLen: true, bundles: true },
  /* 32 · the buyer's copy of the list. The same frame as 19, headed with the
     buyer's own run of orders as 20 is, the goods under the trade names the
     buyer's papers use, no break-up of the weights at the foot — and signed and
     stamped, because this copy goes out rather than to customs. */
  // Oswin's pipes with their size and length, as on the commercial invoice (V-7.13.0).
  32: { p1Body: 45, p2Body: 42, scale: [86, 86], colF: [9.33203125, 9.33203125], orders: "list", breakup: false, buyer: true, signed: true, pipeLen: true },
};

/* A consignment longer than the two pages hold runs page 2 on and pushes its
   totals down rather than losing the lines off the end. */
export const plP2Body = (p2, form) => Math.max(form.p2Body, p2.length);

/* The one-page air list (Docs/JG_Air_Docs/Packing-List.xlsx): its goods frame
   runs from row 25 to row 66, the weights and the signature under it. */
export const PL_ONE_BODY = 42;

/* Rows 4-7 of the head, right of the letterhead: the order the goods were
   bought on, as [label, answer, [label edges, answer edges]].

   The list book (19) names the buyer's own order with the reference under it,
   each on its own pair of ruled lines. The item-wise book (20) has four papers
   behind it that have to be read against the orders they came off, so it gives
   the whole box to the run of purchase orders — labelled once, ruled as one
   block, and broken over the four lines their file breaks it over. */
export function plOrderBox(ctx, form, orderRef, s) {
  const box = (lines) => lines.map((line, i) => [i === 0 ? "Buyers Order No: " : "", line,
    i === 0 ? ["lt", "lrt"] : i === lines.length - 1 ? ["lb", "lrb"] : ["l", "lr"]]);
  /* The item-wise book (20) keeps the whole box for its orders until another
     reference is typed for the shipment (Shipment details → Other
     reference(s)), and then gives it the lower two lines, as the list book
     (19) does (V-7.13.0). */
  if (form.orders === "list" && !(form.otherRef && s.otherRef)) return box(wrapEven(poHeaderList(ctx), 34, 4));
  if (form.orders === "list") {
    const [o1, o2] = wrapEven(poHeaderList(ctx), 34, 2);
    return [["Buyers Order No: ", o1, ["lt", "lrt"]], ["", o2, ["lb", "lrb"]],
      ["Other Reference(s):", s.otherRef, ["lt", "lrt"]], ["", "", ["lb", "lrb"]]];
  }
  const { orders, label2, other } = orderBox(orderRef, s.otherRef, 34, !!airOf(ctx));
  if (!label2) return box(orders);
  return [["Buyers Order No: ", orders[0], ["lt", "lrt"]], ["", orders[1], ["lb", "lrb"]],
    [label2, other, ["lt", "lrt"]], ["", "", ["lb", "lrb"]]];
}

export function packingBands(ctx, buyer = false, { pipeLen = false } = {}) {
  const by = new Map();
  L(ctx).forEach((r) => {
    const k = familyOf(r.it);
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(r);
  });
  const air = !!airOf(ctx);
  return (buyer ? PL_BUYER_BANDS : PL_BANDS).filter(([k]) => by.has(k)).map(([key, head, pkg0, per0]) => {
    const rows = by.get(key);
    // The air list counts the pipes' cartons as boxes (Docs/JG_Air_Docs/Packing-List.xlsx).
    const boxed = air && (key === "mxm" || key === "mxf");
    const pkg = boxed ? "BOXES" : pkg0, per = boxed ? "Qty/Box-Pcs" : per0;
    // The pipes carry a length in its own column; a family that has none gives
    // the size that column as well, which is what the cartons need — theirs is
    // three dimensions.
    const len = lenFamilies(ctx, pipeLen).includes(key) && rows.some((r) => String(r.it.length || "").trim());
    // The air list heads the size "SIZE (MM)" even beside a length.
    return { key, rows, head, pkg, per, len, size: len && !airOf(ctx) ? "SIZE (MM/IN)" : "SIZE (MM)" };
  });
}

/* What a band's column header says. Two bands that say the same thing do not
   need it ruled twice over a page break. */
export const plShape = (band) => `${band.len}|${band.pkg}|${band.per}`;

/* One line of the frame per band heading, per column header and per item, in
   the order the form prints them, split over the two pages. */
export function packingLayout(bands, form) {
  const all = [];
  bands.forEach((band) => {
    all.push({ kind: "head", band });
    all.push({ kind: "cols", band });
    band.rows.forEach((r) => all.push({ kind: "item", band, r }));
  });
  let p1 = all.slice(0, form.p1Body);
  let p2 = all.slice(form.p1Body);
  if (!p2.length) return { p1, carry: null, p2 };
  const carry = p2[0].band;
  /* A heading left at the foot of page 1 with nothing under it heads nothing:
     it goes over the break with its band and the line it sat on is left blank,
     as their sheet leaves it. Either way page 2 types that heading on the line
     the balance is brought forward on rather than spending another on it. */
  if (p2[0].kind === "cols") p1 = p1.slice(0, -1);
  else if (p2[0].kind === "head") p2 = p2.slice(1);
  /* The columns are ruled again only where their shape changed over the break —
     the reader has just seen them at the foot of page 1. */
  const held = [...p1].reverse().find((l) => l.kind === "cols");
  if (p2[0]?.kind === "cols" && held && plShape(held.band) === plShape(carry)) p2 = p2.slice(1);
  return { p1, carry, p2 };
}

/* What is inside the packages, worded as their packing list words it — the two
   moulded families named together, "(PP) & (PA) MOULDED FITTINGS", so the whole
   description still fits the two lines the form types it on. The customs
   invoice (18) spells them out separately; this is the same goods, their
   shorter phrase for them. */
/* The same goods as the buyer's own papers name them (31, 33) — their invoice
   and their copy of the declaration call the pipes and the fittings by the
   trade names, where customs wants the material spelled out. */
export function buyerGoods(bands) {
  const has = (k) => bands.some((x) => x.key === k);
  const moulded = [has("ppm") && "PP", has("grn") && "NYLON"].filter(Boolean).join(" & ");
  const parts = [
    (has("mxm") || has("mxf")) && "PP EXTRUDED PIPES",
    moulded && `${moulded} MOULDED FITTINGS`,
    has("box") && "CORRUGATED BOXES",
  ].filter(Boolean);
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} & ${parts.at(-1)}`;
}

export function packingGoods(bands) {
  const has = (k) => bands.some((x) => x.key === k);
  const moulded = [has("ppm") && "(PP)", has("grn") && "(PA)"].filter(Boolean).join(" & ");
  const parts = [
    (has("mxm") || has("mxf")) && "PLASTIC (PP) EXTRUDED PIPES",
    moulded && `PLASTIC ${moulded} MOULDED FITTINGS`,
    has("box") && "CORRUGATED BOXES",
  ].filter(Boolean);
  // Their prose joins the list with commas and the last of it with "&".
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} & ${parts.at(-1)}`;
}

/* The consignment as the form describes it in prose — what it is made up of
   and what is inside it, broken over the two lines their form types it on. */
export const packingDescribe = (ctx, bands, rows, buyer = false) => wrapTo(
  `${packagesText(ctx, rows)} CONTAINING ${(buyer ? buyerGoods : packingGoods)(bands)}`,
  70, 2,
);

/* ---------- Doc 20 · Packing list with item-wise packing details -------------
   Against 20-Packing List with item wise Packing Details.xlsx.

   The first two sheets are the packing list itself — the same form as 19, ruled
   deeper and headed with the whole run of purchase orders (see PL_FORMS). What
   makes this a different document is the four sheets behind it: the make-up of
   every line, family by family, as the factory packed it.

   They are not four copies of one grid. Their file gives each family the columns
   that family actually needs — the risers carry a length and are banded by the
   size they belong to, the moulded fittings are a flat list, the nylon range has
   no length at all, and the cartons are measured in three dimensions instead of
   one size — so each tab states its own columns below and one builder rules
   whatever it is given.

   Everything on them stays live: the packages are pieces over what one package
   holds, and both columns are totalled with SUBTOTAL, so a filtered tab
   re-totals itself the way their sheet does.                                 */

/* Their sheets set the exporter's own codes in green and the buyer's part
   numbers in plain black — the part numbers are all digits, which is what tells
   the two apart. */
export const houseCode = (v) => !/^\d+$/.test(String(v || "").trim());

export const DT = {                                     // 20 · the detail tabs' styles
  po: { font: "refb", border: "b", valign: "center" },
  poW: { font: "refb", border: "b", valign: "center", wrap: true },
  head: { font: "refb", border: "box", align: "center", valign: "center" },
  headL: { font: "refb", border: "box", align: "left", valign: "center" },
  band: { font: "refb11", border: "box", align: "left", valign: "center" },
  ctr: { font: "ref", border: "box", align: "center", valign: "center" },
  ctrB: { font: "refb", border: "box", align: "center", valign: "center" },
  // The nylon range is typed plain all the way across, codes included.
  left: { font: "ref", border: "box", align: "left", valign: "center" },
  desc: { font: "ref", border: "box", align: "left", valign: "center", wrap: true },
  descB: { font: "refb", border: "box", align: "left", valign: "center", wrap: true },
  qty: { font: "ref", border: "box", valign: "center" },
  foot: { font: "ref", border: "t", valign: "center" },
  tot: { font: "refb", border: "box", valign: "center" },
};

/* The identity columns of a line, in whichever ink the line calls for — the
   whole block takes its colour from the item's own code, so a part number the
   buyer numbers reads black across all of them rather than only in the column
   the number happens to sit in. */
export const dtCode = (align) => (r) => ({
  font: houseCode(r.it.code) ? "refgd" : "refb", border: "box", align, valign: "center",
});

export const dtCodeL = dtCode("left"), dtCodeC = dtCode("center");

/* The paper their detail tabs are printed on — landscape A4, and as tight to
   the edge as the list itself. */
export const DT_MARGIN = { left: 0.393701, right: 0.393701, top: 0.393701, bottom: 0.393701, header: 0, footer: 0 };

/* A carton is measured across three dimensions where every other item has one
   size, and the master holds them as it writes them — "570 X 368 X 178". */
export const boxDims = (it) => {
  const parts = String(it.size || "").split(/\s*[x×*]\s*/i).map((p) => p.trim()).filter(Boolean);
  const all = parts.length > 1 ? parts : [...parts, String(it.length || "").trim()].filter(Boolean);
  return [all[0] || "", all[1] || "", all[2] || ""];
};

/* The four tabs, in the order their workbook runs them. `keys` are the families
   (see familyOf) each one gathers, `band` the heading its goods are grouped
   under — only the risers are banded, and the rest are one list.

   A column is { h, sub, span, w, get, s }: `h` is the heading it takes on the
   first header line, `sub` the one under it, and `sub: null` runs the heading
   down over both. `span` is how many columns a heading covers — the column it
   covers then gives its own `sub` and nothing else. `pcs` marks the pieces
   column, `per` what one package holds, and `pkg` the packages the two work
   out between them. `labelCols` is how far the band's name runs along the
   identity columns their sheet types it into. */
export const PL20_TABS = [
  {
    name: "Risers", keys: ["mxm", "mxf"], scale: 74, fitH: 0, labelCols: 2,
    // Banded by the block (Groups & order — BST, M/F), no longer by size (V-7.13.0).
    band: (r) => r.block?.label || "",
    cols: [
      { h: "CODE", sub: "", w: 15.6640625, get: (r) => r.it.code, s: dtCodeL },
      { h: "GD CODE", sub: "", w: 14.6640625, get: (r) => r.it.gd, s: dtCodeL },
      { h: "GL CODE", sub: null, w: 15.6640625, get: (r) => r.it.gl, s: dtCodeC },
      { h: "SIZE", sub: "MM / IN", w: 9, get: (r) => r.it.size, s: DT.ctr },
      { h: "LENGTH", sub: "MM", w: 10, get: (r) => r.it.length, s: DT.ctr },
      { h: "PACKING", span: 2, sub: "UNIT", w: 7, get: (r) => r.it.packUnit, s: DT.ctr },
      { sub: "BOX", w: 7.1640625, get: (r) => r.packing, s: DT.ctr, per: 1 },
      { h: "DESCRIPTION", sub: null, w: 29.33203125, get: (r) => r.it.description, s: DT.descB },
      { h: "QUANTITY", span: 2, sub: "PCS", w: 10.6640625, pcs: 1, s: DT.qty },
      { sub: "BOX", w: 10.6640625, pkg: 1, s: DT.qty },
    ],
  },
  {
    name: "PP Fittings", keys: ["ppm"], scale: 92, head: [19.5, 19.5],
    margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0, footer: 0 },
    cols: [
      { h: "CODE", sub: "", w: 15.6640625, get: (r) => r.it.code, s: dtCodeL },
      // Both the item code and the GD code, as the Risers tab has them (V-7.10.1).
      { h: "GD CODE", sub: "", w: 14.6640625, get: (r) => r.it.gd, s: dtCodeL },
      { h: "GL CODE", sub: "", w: 15.6640625, get: (r) => r.it.gl, s: dtCodeC },
      { h: "SIZE", sub: "MM", w: 6, get: (r) => r.it.size, s: DT.ctrB },
      { h: "LENGTH", sub: "MM", w: 10, get: (r) => r.it.length, s: DT.ctrB },
      { h: "PACKING", span: 2, sub: "UNIT", w: 7, get: (r) => r.it.packUnit, s: DT.ctr },
      { sub: "BOX", w: 7.33203125, get: (r) => r.packing, s: DT.ctr, per: 1 },
      { h: "DESCRIPTION", sub: "", w: 38.1640625, get: (r) => r.it.description, s: DT.desc },
      { h: "Quantity", span: 2, sub: "Pcs", w: 8.1640625, pcs: 1, s: DT.qty },
      { sub: "Box", w: 8.5, pkg: 1, s: DT.qty },
    ],
  },
  {
    name: "Nylon Fittings", keys: ["grn"], scale: 96, head: [27, 20.1], poHeight: 30,
    cols: [
      { h: "GD CODE", sub: "", w: 14.6640625, get: (r) => r.it.gd, s: DT.left },
      { h: "GL CODE", sub: "", w: 14.6640625, get: (r) => r.it.gl, s: DT.ctr },
      { h: "SIZE", sub: "MM", w: 6.5, get: (r) => r.it.size, s: DT.ctr },
      { h: "PACKING", span: 2, sub: "UNIT", w: 6, get: (r) => r.it.packUnit, s: DT.ctr },
      { sub: "BOX", w: 7.1640625, get: (r) => r.packing, s: DT.ctr, per: 1 },
      { h: "DESCRIPTION", sub: "", w: 29.33203125, get: (r) => r.it.description, s: DT.desc },
      { h: "QUANTITY", span: 2, sub: "PCS", w: 10.6640625, pcs: 1, s: DT.qty },
      { sub: "BOX", w: 10.6640625, pkg: 1, s: DT.qty },
    ],
  },
  {
    name: "Boxes", keys: ["box"], scale: 81, labelCols: 1,
    margins: { left: 0.25, right: 0.25, top: 0.75, bottom: 0.75, header: 0.3, footer: 0.3 },
    /* The cartons' line under the CODE column is what the board is, not a size
       band, and it is the same for the whole sheet. The master has no field for
       it, so it is the form's own words unless the group names the board. */
    spec: (rows) => {
      const g = String(rows[0]?.it.group || "").trim();
      return /ply|flute/i.test(g) ? g : "3 PLY BROAD FLUTE";
    },
    cols: [
      { h: "CODE", sub: "", w: 23.33203125, get: (r) => r.it.code, s: DT.headL },
      { h: "SIZE", span: 3, sub: "MM", w: 6.5, get: (r) => boxDims(r.it)[0], s: DT.ctr },
      { sub: "MM", w: 9.6640625, get: (r) => boxDims(r.it)[1], s: DT.ctr },
      { sub: "MM", w: 4.83203125, get: (r) => boxDims(r.it)[2], s: DT.ctr },
      { h: "PACKING", sub: "S/W BDL", w: 11, get: (r) => r.packing, s: DT.ctr, per: 1 },
      { h: "DESCRIPTION", sub: "", w: 29.33203125, get: (r) => r.it.description, s: DT.descB },
      { h: "QUANTITY", span: 2, sub: "PCS", w: 10.6640625, pcs: 1, s: DT.qty },
      { sub: "BDL", w: 10.6640625, pkg: 1, s: DT.qty },
    ],
  },
];

/* The orders a tab's goods were bought on, headed as their sheet heads it —
   only the orders that family actually came off, in the order they were
   raised. */
export function poListFor(ctx, rows) {
  const when = new Map();
  ctx.buyerMaster.forEach((r) => { if (!when.has(r.po)) when.set(r.po, r.date); });
  const mine = [...new Set(rows.flatMap((r) => r.pos || []))]
    .sort((a, b) => String(when.get(a) || "").localeCompare(String(when.get(b) || "")));
  const list = mine.map((po) => `${po}${when.get(po) ? ` DT ${ddmm(when.get(po))}` : ""}`).join(", ");
  return list ? `PO NO${mine.length > 1 ? "S" : ""} : ${list}` : "";
}

/* The goods a tab carries, grouped as it groups them: one run of items when the
   tab is a flat list, a run per band when it is not. */
export function detailGroups(tab, rows) {
  if (!tab.band) return [{ label: "", rows }];
  const by = new Map();
  rows.forEach((r) => {
    const k = tab.band(r);
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(r);
  });
  // A tab that is all one band needs no heading.
  if (by.size < 2) return [{ label: "", rows }];
  return [...by.entries()].map(([label, list]) => ({ label, rows: list }));
}

/* ---------- Doc 21 · Packing declaration -----------------------------------
   Against 21-Packaging Declaration.xlsx, and its twin 33-Packaging
   Declaration-Buyer.xlsx — the same form, one kept for the file and one sent
   to the buyer, which is why both numbers are printed from this one builder.

   It is the declaration Australia's Department of Agriculture wants with every
   consignment: what the goods are packed in, whether any of it is timber or
   bamboo, how that timber was treated if there is any, and that the container
   was clean. Not a table — a printed form on the exporter's letterhead, typed
   in Arial 10 with a box against each answer and an X in the one that applies.

   Only the head of it changes with the shipment: the vessel and its voyage,
   the bill of lading and its date, the container, and the marks and packages
   the consignment is made up of. The answers below do not: this exporter's
   goods travel in cartons and HDP bundles, so no unacceptable material and no
   timber or bamboo is used, and the treatment questions that follow from
   timber are therefore not applicable. Their own copies answer them exactly
   so, and a declaration that claimed otherwise would be a false one.

   Their working copy highlights the cells the operator fills — green over the
   vessel and the bill, yellow over the marks and the date. The copy that
   actually goes to the buyer (33) carries no highlighting at all, and neither
   does this: every one of those cells is filled from the invoice already.

   The form is described once, as runs across its ten columns, and the page and
   the worksheet are both laid out from that description.                    */

/* Their letterhead stands over the first eight rows of the form, running a
   little way into the last of them. Nothing in it is ruled on cells: the
   printed block and the frame beside it both float over those rows, so neither
   is held to a column edge. */
export const PKD_HEAD = 8;

export const PKD = {
  ttl: { font: "refb14", border: false, align: "center", valign: "center" },
  n: { font: "ref", border: false, valign: "center" },
  b: { font: "refb", border: false, valign: "center" },
  // A question ruled along to the box that answers it, as their form rules it.
  lead: { font: "ref", border: "r", valign: "center" },
  box: { font: "ref", border: "box", align: "center", valign: "center" },
  c: { font: "ref", border: false, align: "center", valign: "center" },
};

export const PKD_CLASS = { ttl: "ttl", n: "", b: "b", lead: "lead", box: "bx", c: "c" };

/* Their letterhead is not typed into the sheet at all — it is a printed block
   floated over the head of it: five lines against the right margin, in three
   inks, with the name letter-spaced, and its own frame around it. Setting that
   in cells can only ever approximate it, so the block itself is what goes on,
   scanned off their letterhead and anchored where their text box sits, with the
   mark in a second frame beside it.

   These are the anchors their own file uses, in EMU (914400 to the inch), and
   the columns below are set so that a column here is as wide as a column there
   — which is what makes the block land where it lands on their paper. */
export const PKD_COL = 609346;                    // a column of their sheet, in EMU
export const PKD_COL_D = 761810;                  // the two it widens for Q2a's answers
export const PKD_COL_E = 733400;

export const PKD_ROW = 161925;                    // one row of it, 12.75pt

/* The ten columns, and the head of the form, in the same units — what the three
   blocks below are placed against, on the sheet and on the page alike. */
export const PKD_COL_W = [PKD_COL, PKD_COL, PKD_COL, PKD_COL_D, PKD_COL_E,
  PKD_COL, PKD_COL, PKD_COL, PKD_COL, PKD_COL];

export const PKD_COL_AJ = PKD_COL_W.reduce((a, b) => a + b, 0);  // A..J, in EMU
export const PKD_HEAD_CY = PKD_ROW * PKD_HEAD;                   // the eight rows it stands over

/* Where the three of them sit, read straight off the anchors in their own file.
   None is squared off to a column: the block is set in a little from the left
   margin and a little down from the top of row 1, there is a hair of air
   between it and the frame beside it, and that frame begins part way into
   column H and stops part way into J rather than reaching the right edge of the
   form. Round any of them to the nearest column edge and the letterhead comes
   out both wider and deeper than it is on their paper. */
export const PKD_ADDR = { col: 0, colOff: 66600, row: 0, rowOff: 95400 };

export const PKD_ADDR_CX = 4842360;               // to 371160 into column H

/* The frame the mark stands in is a second empty box beside the first, ruled
   the same and squared off with it at the foot. The mark sits inside it with a
   little air all round. */
export const PKD_MARK_BOX = { col: 7, colOff: 399960, row: 0, rowOff: 85680 };

export const PKD_MARK_BOX_CX = PKD_COL * 2 - PKD_MARK_BOX.colOff + 352080;  // to 352080 into J

export const PKD_MARK_BOX_CY = PKD_ROW * 7 + 47160 - PKD_MARK_BOX.rowOff;

export const PKD_MARK = { col: 7, colOff: 542880, row: 1, rowOff: 28440 };

export const PKD_MARK_CX = 898560;

export const PKD_MARK_CY = 894960;

/* The three of them measured out from the top left of the form instead of from
   the cell each is anchored to. The sheet places them by the anchor; the page
   has no cells to anchor to and places them by this, so the two come out
   alike. */
const pkdAt = (o, cx, cy) => ({
  x: PKD_COL_W.slice(0, o.col).reduce((a, b) => a + b, 0) + o.colOff,
  y: PKD_ROW * o.row + o.rowOff, cx, cy,
});

export const PKD_PLACE = {
  addr: pkdAt(PKD_ADDR, PKD_ADDR_CX),
  box: pkdAt(PKD_MARK_BOX, PKD_MARK_BOX_CX, PKD_MARK_BOX_CY),
  mark: pkdAt(PKD_MARK, PKD_MARK_CX, PKD_MARK_CY),
};

/* Arial's own character widths, per 1000 of the type size. Counting characters
   is not good enough to tell a line that genuinely will not fit from one that
   only looks tight — a line of capitals is half again as wide as the same
   number of narrow letters — and getting that wrong either cuts words off the
   form or widens columns that did not need it. Measured this way a line comes
   out within a per cent of what the printer draws. */
export const ARIAL_W = (() => {
  const w = {};
  const put = (chars, widths) => [...chars].forEach((c, i) => { w[c] = widths[i]; });
  put("ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    [667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611]);
  put("abcdefghijklmnopqrstuvwxyz",
    [556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500]);
  put("0123456789", [556, 556, 556, 556, 556, 556, 556, 556, 556, 556]);
  return Object.assign(w, {
    " ": 278, "!": 278, '"': 355, "#": 556, $: 556, "%": 889, "&": 667, "'": 191,
    "(": 333, ")": 333, "*": 389, "+": 584, ",": 278, "-": 333, ".": 278, "/": 278,
    ":": 278, ";": 278, "<": 584, "=": 584, ">": 584, "?": 556, "@": 1015,
    "[": 278, "\\": 278, "]": 278, "^": 469, _: 556, "`": 333, "{": 334, "|": 260, "}": 334, "~": 584,
  });
})();

export const arialPt = (text, size) => [...String(text || "")]
  .reduce((w, c) => w + (ARIAL_W[c] == null ? 556 : ARIAL_W[c]), 0) / 1000 * size;

/* Their sheet leaves every column but D and E at its own default width, and a
   width stated in the file renders at exactly that same size — so the eight are
   written as the default itself, not scaled off it. Anything else throws the
   form out of proportion: D and E are set to the answers they carry, and
   padding the other eight leaves those two relatively narrow.

   That fixes what a width unit is worth in points, since their own drawing
   anchors give a default column as PKD_COL. Measure a line against any other
   figure and the form is widened for text that already fitted, or a line is cut
   off at the edge of the merge it is typed across. */
export const PKD_DEFAULT_W = 8.6796875;

export const PKD_UNIT = PKD_COL / 12700 / PKD_DEFAULT_W;

/* The two lines not typed in Arial 10, as [size, the extra bold carries]. */
export const PKD_FONT = { ttl: [14, 1.06], b: [10, 1.06] };

/* What a line needs, in columns, with a little over so a line sized to exactly
   its own columns is not left to the rounding to decide whether it fits. */
export function pkdUnits(text, k) {
  const [size, bold] = PKD_FONT[k] || [10, 1];
  return (arialPt(text, size) * bold * 1.02) / PKD_UNIT;
}

/* The ten as their sheet sets them — the two the answers to Q2a sit against
   widened, the rest left at the default. */
export const PKD_BASE = [PKD_DEFAULT_W, PKD_DEFAULT_W, PKD_DEFAULT_W, 10.7109375, 10.28515625,
  PKD_DEFAULT_W, PKD_DEFAULT_W, PKD_DEFAULT_W, PKD_DEFAULT_W, PKD_DEFAULT_W];

/* A column width is stated in characters of whatever the workbook's normal
   style is set in. Their file's is Arial 10 and this one's is not, so the same
   number renders a little under five per cent narrower here than it does there
   — measured against their own printed sheet, column by column. The widths are
   worked out above at their size and scaled by this on the way into the file,
   so the form comes out theirs. All ten are scaled: pushing only the eight
   default ones out, as widening them to a bigger number would, holds the total
   roughly right and leaves D and E relatively narrow, which is what moves every
   answer box on the form off where their form puts it. */
export const PKD_SCALE = 1.0465;

/* The same correction for the two forms whose file is set in Times New Roman 10
   — the letter to the CHA (22) and the suppliers' details (23). A width stated
   in that face is wider than the same number in this workbook's own, so their
   columns are scaled by this on the way in. Measured against their sheets as
   PKD_SCALE is against the declaration's. */
export const TNR_SCALE = 0.944;

/* Their column widths are set to the text their own copy carries; ours can be
   longer — a buyer with a longer address, a consignment described in more
   words. A line typed across merged columns is clipped by the merge rather than
   running on into the next cell, so the columns a line is typed across are
   widened together until it fits. The proportions their sheet sets are kept:
   every column in a run grows by the same factor, so the two wider ones stay
   wider. The page is printed to fit, as their file is, so a form that has grown
   this way still comes off on one sheet of paper. */
export function pkdWidths(rows, base) {
  const w = base.slice();
  rows.forEach((r) => r.cells.reduce((at, [span, v, k]) => {
    // A single cell runs on across the empty ones beside it; only a merged run
    // is held to its own width.
    if (span < 2) return at + span;
    const text = v;
    const need = pkdUnits(text, k);
    let have = 0;
    for (let i = at; i < at + span; i++) have += w[i];
    if (need > have) {
      const grow = need / have;
      for (let i = at; i < at + span; i++) w[i] *= grow;
    }
    return at + span;
  }, 0));
  return w.map((x) => Math.round(x * PKD_SCALE * 1e6) / 1e6);
}

/* Their shipment carries the vessel and its voyage in one field — "CAPE SYROS
   VOYAGE 092E", or the voyage code run straight onto the name as "XIN MEI ZHOU
   167 E" — and the form asks for them in two boxes. The word "voyage", or its
   short "VOY" / "VOY." ("XIN MEI ZHOU VOY 0FBIOE1NL", V-7.10.1), splits it
   where it is used; otherwise the trailing code does. */
export function vesselVoyage(vessel) {
  const t = String(vessel || "").trim();
  if (!t) return ["", ""];
  const named = /^(.*?)\s*\b(?:voyage|voy)\b\.?:?\s*(.*)$/i.exec(t);
  if (named) return [named[1].trim(), named[2].trim()];
  const trailing = /^(.*?)\s+(\d+\s*[A-Za-z]?)$/.exec(t);
  return trailing ? [trailing[1].trim(), trailing[2].trim()] : [t, ""];
}

/* The packages a consignment is made up of, split into cartons and bundles.
   A line goes in bundles when its item's packaging (Setup → Items) says so,
   or when it is the corrugated boxes, which always travel in HDP bundles;
   everything else is cartons. */
export const isBundle = (it) => (it?.packSet ? it.pack === "bundle" : inBundles(it) || familyOf(it) === "box");
export function packageCounts(rows) {
  const total = sum(rows, "boxes");
  const bundles = sum(rows.filter((r) => isBundle(r.it)), "boxes");
  return { total, cartons: total - bundles, bundles };
}

/* "(400 CARTONS & 61 HDP BUNDLES)" — a nil half is left out rather than
   printed, so a shipment of cartons alone reads "(461 CARTONS)". */
export function packageSplit(rows) {
  const { cartons, bundles } = packageCounts(rows);
  const parts = [cartons && `${cartons} CARTONS`, bundles && `${bundles} HDP BUNDLES`].filter(Boolean);
  return parts.length ? `(${parts.join(" & ")})` : "";
}

/* Every paper that names the packages (18, 19-21, 22, 26, 30-32) words them
   here, so they all give the same split. */
export function packagesMade(rows) {
  const split = packageSplit(rows);
  return `${sum(rows, "boxes")} PACKAGES${split ? ` ${split}` : ""}`;
}

/* The packages as every paper words them. Counted, never typed (V-7.12.0): the
   shipment no longer asks for "No & kinds of pkgs", so a figure typed on an
   older one is not read either — it could not be corrected any more. */
export function packagesText(ctx, rows) {
  const typed = "";
  // By air the cartons travel strapped to skids, and the papers say how many.
  const skids = airOf(ctx)?.skidsText || "";
  const withSkids = (t) => (skids && !/skid|pallet/i.test(t) ? `${t} ${skids}` : t);
  if (!typed) return withSkids(airOf(ctx) ? airPackages(rows) : packagesMade(rows));
  if (/carton|ctn|bundle|bdl/i.test(typed)) return withSkids(typed);
  const split = packageSplit(rows);
  return withSkids(split ? `${typed} ${split}` : typed);
}

/* The mark alone, as those same two forms name it: their marks read
   "GDW 6001-6461/461", and the prefix left once the serials are stripped out of
   that keeps the slash between them. */
export function marksNos(ctx, rows) {
  const marks = ciMarks(ctx, rows);
  const prefix = String(marks.prefix).replace(/[^A-Za-z0-9.]+$/, "");
  return `${[prefix, "NOS"].filter(Boolean).join(" ")} : ${marks.start} - ${marks.end} / ${marks.end}`;
}

/* The air papers count the packages by kind alone — "10 CARTONS", or
   "8 CARTONS & 2 HDP BUNDLES" — where the sea papers total them as packages
   first (Docs/JG_Air_Docs). */
export function airPackages(rows) {
  const { cartons, bundles } = packageCounts(rows);
  const parts = [cartons && `${cartons} CARTONS`, bundles && `${bundles} HDP BUNDLES`].filter(Boolean);
  return parts.length ? parts.join(" & ") : packagesMade(rows);
}

export function pkdPackages(ctx, rows) {
  /* By air the declaration counts what the invoices count — what was typed on
     the shipment, or the cartons — with the skids after it: "10 CARTONS
     (02 SKIDS)" (Docs/JG_Air_Docs/Packaging Declaration.xlsx). */
  /* By sea too (V-7.10.3) it counts what the invoice and the packing list
     count — the "No & kinds of pkgs" typed on the shipment, cartons and bundles
     as typed — so the three never disagree. */
  return `${marksNos(ctx, rows)} - ${packagesText(ctx, rows)} CONTAINING `;
}

/* The declaration, and the buyer's copy of it (33). Their two files are the
   same form; the buyer's names the goods the way the buyer's papers name them
   and sets the foot of it plainly, where the customs copy sets it bold. */
export function pkd21Rows(ctx, { buyer = false } = {}) {
  const E = ctx.EXPORTER, s = ctx.inv.ship || {};
  const rows = L(ctx);
  const [vessel, voyage] = vesselVoyage(s.vessel);
  /* By air (Docs/JG_Air_Docs/Packaging Declaration.xlsx) the head names the
     airline, its flights and the waybill, and the skids the cartons travel on
     are timber — declared under Q2a and treated to ISPM 15. Null by sea. */
  const air = airOf(ctx);
  const timber = !!(air && air.skids);
  const R = (...cells) => ({ cells });
  const BLANK = { cells: [[10, "", "n"]] };
  // Cells left singly rather than merged, so a long label beside them runs on.
  const blank = (n) => Array.from({ length: n }, () => [1, "", "n"]);
  // The box an answer is ticked in, and the X that ticks it.
  const tick = (on) => [1, on ? "X" : "", "box"];
  // The client's scans, once they have loaded (logo.js · primeLogo).
  const signed = !!signImage(1);

  return [
    /* Rows 1-8 carry the letterhead. Both blocks on it float over those rows
       rather than being typed into them, and each brings its own frame, so the
       rows themselves are left empty and unruled. */
    ...Array.from({ length: PKD_HEAD }, () => ({ cells: [[10, "", "n"]], lh: 1 })),
    BLANK,
    /* The title stands on a slightly deeper row in the buyer's copy than in the
       customs one — their two files differ by that much. */
    { cells: [[10, "Packing Declaration", "ttl"]], h: buyer ? 18 : 17.35 },
    ...(air ? [
      R([2, "Air Lines", "n"], [2, air.airline, "n"], [2, "Flight Number", "n"], [4, air.flights, "n"]),
      R([2, "AWB Number", "n"], [2, air.awbNo, "n"], [2, "Date", "n"],
        [4, air.awbDate ? ddmm(air.awbDate) : "", "n"]),
      BLANK,
      R([10, "Consignment Identifier (s) or Numerical link(s)", "n"]),
    ] : [
      R([2, "Vessel Name", "n"], [2, vessel, "n"], [2, "Voyage Number", "n"], [4, voyage, "n"]),
      R([2, "BL Number", "n"], [2, s.blNo || "", "n"], [2, "Date", "n"],
        [4, s.blDate ? ddmm(s.blDate) : "", "n"]),
      BLANK,
      R([10, `Consignment Identifier (s) or Numerical link(s) - CONTAINER NO : ${s.container || ""}`, "n"]),
    ]),
    R([10, pkdPackages(ctx, rows), "n"]),
    R([10, (buyer ? buyerGoods : packingGoods)(packingBands(ctx)), "n"]),
    BLANK,
    R([10, "Unacceptable Packaging Material Statement", "n"]),
    R([10, "(Packaging materials such as straw, peat, hay, chaff, used fruit & vegetable cartons are not permitted)", "n"]),
    BLANK,
    R([1, "Q1.", "n"], [9, "Have unacceptable packaging materials been used as packaging or dunnage in the consignments", "n"]),
    R([1, "", "n"], [9, "covered by this document?", "n"]),
    R([1, "A1.", "n"], [1, "Yes", "n"], tick(false), [1, "", "n"],
      [1, "No", "n"], tick(true), [4, "", "n"]),
    BLANK,
    BLANK,
    R([10, "Timber / Bamboo Packaging / Dunnage Statement", "n"]),
    R([10, "(Timber / Bamboo Packging / dunnage includes : crates, cases, pallets, skids and any other timber or bamboo ", "n"]),
    R([10, "used as a shipping aid)", "n"]),
    BLANK,
    R([1, "Q2a.", "n"], [9, "Has timber / bamboo packaging / dunnage been used in consignments covered by this document?", "n"]),
    R([1, "A2a.", "n"], [2, "Yes Timber", "n"], tick(timber), [1, "", "n"],
      [2, "Yes Bamboo", "n"], tick(false), [1, "No", "n"], tick(!timber)),
    R([8, "", "n"], [2, "(nil timber / bamboo)", "n"]),
    BLANK,
    R([10, "Treatment Certification (Only if Timber / Bamboo  Packaging / Dunnage is declared in Question2)", "n"]),
    BLANK,
    R([1, "Q3", "n"], [9, "All timber / bamboo packaging / dunnage used in the consignment has been (Please indicate below)", "n"]),
    BLANK,
    R([1, "", "n"], [7, "Treated and marked in complaince with ISPM 15?", "lead"], [1, timber ? "YES" : "NA", "box"], [1, "", "n"]),
    R([1, "", "n"], [9, "(Note : ISPM 15 is only applicable to timber packaging)", "n"]),
    R([1, "", "n"], [9, "Or", "n"]),
    BLANK,
    R([1, "", "n"], [9, "Treated in compliance with Department of Agriculture and Water Resources Treatment", "n"]),
    R([1, "", "n"], [7, "Requirements", "lead"], [1, "NA", "box"], [1, "", "n"]),
    R([1, "", "n"], [9, "(With accompanying treatment certificate)", "n"]),
    BLANK,
    R([1, "", "n"], [9, "Or", "n"]),
    BLANK,
    R([1, "", "n"], [7, "Not Treated", "lead"], [1, "NA", "box"], [1, "", "n"]),
    BLANK,
    R([10, "Container Cleanliness Statement (For FCL/X Consignments Only) - statement to be removed from document", "n"]),
    R([10, "when not relevant", "n"]),
    BLANK,
    R([10, "The container(s) covered by this document has / have been cleaned and is / are free from material of animal ", "n"]),
    R([10, "and / or plant origin and soil", "n"]),
    BLANK,
    /* Signed and stamped (V-7.13.0): the scans stand from this line down over
       the room their form leaves for them (PKD_SIGN). The signature carries
       "For M/s. Jaikvin Global" and "Proprietor" itself, so those two lines are
       left clear under it, as the signed packing list (32) leaves them; the
       date is still typed. Until the scans have loaded the lines are typed. */
    { cells: [[10, signed ? "" : `FOR ${E.name}`.toUpperCase(), buyer ? "n" : "b"]], sg: 1 },
    // The room their form leaves for the stamp and the signature.
    BLANK,
    BLANK,
    BLANK,
    /* The buyer's copy signs off a line earlier and dates it on the line under,
       across the width of the form; the customs copy puts the two on one line,
       and there "PROPRIETOR" is wider than the column it is typed in and runs
       on across the ones beside it — merging them would clip the word. */
    ...(buyer
      ? [R([10, signed ? "" : "PROPRIETOR", "n"]),
        R(...blank(5), [1, "Date:", "n"], [4, ctx.inv.date ? ddmm(ctx.inv.date) : "", "n"])]
      : [BLANK,
        R([1, signed ? "" : "PROPRIETOR", "b"], ...blank(4), [1, "Date:", "n"],
          [4, ctx.inv.date ? ddmm(ctx.inv.date) : "", "n"])]),
  ];
}

/* The signature and the stamp on the packaging declaration (21, 33), from the
   top left of the "FOR …" line, in EMU: the signature in from the left margin
   under where "FOR JAIKVIN GLOBAL" is typed, the stamp beside it. The sizes are
   the packing list's (32), and both end above the date line. */
export const PKD_SIGN = {
  sign: { cx: 2230000, x: 66600, y: 20000 },
  stamp: { cx: 692000, x: 2900000, y: 30000 },
};

/* ============================================================================
   22 · Letter to the CHA — the instruction the customs house agent prepares the
   shipping bill from (Docs/Jaikvin Process/Numbering/22-Letter to CHA.xlsx).

   Their sheet is a ruled form eleven columns wide, and every rule on it is a
   cell border rather than a table: a block's heading rules the top of it, the
   lines under it rule its sides, and the blank line that closes it rules the
   foot. So the form is described here the way it is drawn there — a run at a
   time, each naming the edges it rules — and the page, the print and the
   worksheet are all laid out from that one description.

   A spec is the edges to rule, then what the run is set in: "b" bold, "x" the
   18pt the shipper's name is typed at, and "c" / "r" / "l" where it is not set
   to the left. "-" rules nothing.

   Their working copy highlights two cells the operator fills — yellow over the
   reference, green over the invoice and its date. This carries no highlighting,
   as the declaration (21) carries none: the invoice fills itself in.        */

const CHA_FONT = { b: "ref9b", x: "ref18b" };
const CHA_ALIGN = { c: "center", r: "right", l: "left" };

/* "^" is a cell inside a run carried down from the row above: the sheet needs
   it so the grid stays straight under the merge, the page must not have it
   because the rowspan already occupies that column. */
export const CHA_HELD = "^";

export function chaStyle(spec) {
  if (spec === CHA_HELD) return { font: "ref9", border: false, valign: "bottom" };
  const [edges, ...flags] = String(spec).split(" ");
  const align = flags.map((f) => CHA_ALIGN[f]).find(Boolean);
  const font = flags.map((f) => CHA_FONT[f]).find(Boolean) || "ref9";
  return {
    font, border: edges === "-" ? false : edges,
    // A tick answers for both the lines it stands against, so it is set middle.
    valign: flags.includes("m") ? "center" : "bottom",
    ...(align ? { align } : {}),
  };
}

/* The same spec as classes for the page: an edge each, then the face and the
   setting. Kept apart from the sheet's own names so neither has to know how the
   other rules a cell. */
export function chaClass(spec) {
  const [edges, ...flags] = String(spec).split(" ");
  return [...(edges === "-" ? [] : [...edges].map((e) => `e${e}`)), ...flags.map((f) => `f${f}`)].join(" ");
}

/* Their columns, in the width units their own sheet states, and what those
   eleven come to on paper: near enough nine inches, half again as wide as the
   page they are printed on. Their file prints to fit, so the whole form —
   columns, rules and the 9pt it is typed in alike — is stepped down by about an
   eighth to land on the paper.

   That is why the widths are not simply set to the size the form comes out at.
   Build it at the printed size and the columns are right but the type is not
   stepped down with them, so the longest labels — "Delivery order", the
   carrier's name — run past the edge of cells they sit inside on their copy.
   The form is laid out at their size and left to be fitted, as theirs is. */
export const CHA_BASE = [3.83, 13.5, 15.83, 13.33, 13.33, 3.83, 12.83, 12.33, 12.33, 12.33, 12.33];

export const CHA_PT = 629;                        // A..K, in points, as their sheet sets them

export const CHA_W = CHA_BASE.map((w) => Math.round(w * TNR_SCALE * 1e6) / 1e6);

/* The agent the shipping bill is filed through — their own standing block, the
   same on every letter. */
export const CHA_AGENT = ["M/s. Velji Dosabhai & Sons P Ltd,",
  "Godrej Collseum,5th Floor, Behind Everard Nagar,",
  "Off Eastern Express Highway, Sion (E) Mumbai 400 022"];

/* By air the shipping bill is filed by the air forwarder, the same agent the
   goods are delivered to (Docs/JG_Air_Docs/Despatch Instruction.pdf). */
export const AIR_CHA_AGENT = ["M/s. Modern Cargo Services Pvt Ltd,",
  "Bapa House, 14, Samhita Warehousing Complex,",
  "Andheri Kurla Road, Andheri East, Mumbai 400 072"];

/* The standing instructions at the foot of it — theirs verbatim, and the same
   on every letter but for the carting date. That is the carting date entered
   on record packing or the shipment details; an invoice without one is dated
   with its own date, which is what this letter carried before the field existed. */
/* Where the goods on this invoice were made, as their letter words it: a
   factory outside Maharashtra by its town ("Daman", "Vapi"), one inside it by
   the state, last — "Daman, Vapi & Maharashtra". */
export function madeIn(ctx) {
  const out = [];
  let home = false;
  [...new Set(L(ctx).map((r) => r.supId))].forEach((id) => {
    if (intraState(ctx, id)) { home = true; return; }
    const s = supFor(ctx, id);
    const where = String(s.place || s.state || "").trim();
    if (where && !out.some((x) => x.toLowerCase() === where.toLowerCase())) out.push(where);
  });
  if (home) out.push(HOME_STATE.label);
  return out.length < 2 ? out.join("") : `${out.slice(0, -1).join(", ")} & ${out.at(-1)}`;
}

/* What the shipment goes in, as the CHA is told it (V-7.17.0): a nominated
   full box of the size chosen on record packing, or a share of one — LCL is
   never a nominated box, so the word goes with it. */
const CHA_BOX = { 20: "1 x 20' FCL", 40: "1 x 40' FCL", "40HC": "1 x 40' HC FCL" };
export const chaBoxNote = (ship) => {
  const size = containerSize(ship);
  return size === "LCL" ? "1. This is an LCL shipment" : `1. This is a nominated ${CHA_BOX[size]} shipment`;
};

export const CHA_NOTES = (ctx) => [
  chaBoxNote(ctx.inv.ship),
  "2. Freight Payable at Destination",
  `3. Goods manufactured in ${madeIn(ctx) || "Maharashtra"}`,
  `4. Goods will be carted on ${ddmm(ctx.inv.ship?.cartingDate || ctx.inv.date)}`,
  "5. Suppliers Details to be shown in S/Bill.",
  "6. FUMIGATION NOT REQUIRED.",
  "7. We don't claim under FTP",
  "8. Please obtain EGM Copy for GST Purpose",
];

/* Who the goods come from, what each of them sent and who carried it — the
   "Delivery of Goods" table on the right of the form. Their copy has room for
   three; a shipment drawn from more suppliers simply rules more lines. */
export function chaParties(ctx, rows) {
  const by = new Map();
  rows.forEach((r) => {
    const k = r.supId;
    if (!by.has(k)) by.set(k, { name: r.sup?.name || "—", boxes: 0, sid: k });
    by.get(k).boxes += r.boxes;
  });
  return [...by.values()].map((p) => ({ ...p, through: transportInfo(ctx, p.sid).name }));
}

export function cha22Rows(ctx) {
  const E = ctx.EXPORTER, b = ctx.buyer, s = ctx.inv.ship || {};
  const rows = L(ctx);
  const R = (...cells) => ({ cells });
  const H = (h, ...cells) => ({ cells, h });
  /* Their form types the shipper over three lines and the buyer over four, so
     each is broken to the box it is typed in rather than to wherever the commas
     in the record happen to fall. */
  const eAddr = wrapTo(E.addr, 46, 3);
  const bAddr = addrLines({ addr: b.addr });
  const party = (lead) => {
    const out = [`${lead} ${b.name || ""},`, b.brand ? `T/A ${b.brand},` : "",
      bAddr[0] ? `${bAddr[0]},` : "",
      [bAddr[1], b.country ? `(${b.country})` : ""].filter(Boolean).join(" ")].filter(Boolean);
    return Array.from({ length: 4 }, (_, i) => out[i] || "");
  };
  const consignee = party("Messrs."), notify = party("M/s.");
  // The marks and the packages, each broken over the two lines their box has.
  const [mk1, mk2] = wrapTo(marksNos(ctx, rows), 26, 2);
  const [pk1, pk2] = wrapTo(packagesMade(rows), 27, 2);
  const parties = chaParties(ctx, rows);
  const deliv = Math.max(3, parties.length);
  const notes = CHA_NOTES(ctx);
  /* "Order Copy": the buyer's order the custom invoice names as its "Buyers
     Order No:" (proformaRefOf) — the proforma number and date given on record
     packing / Edit invoice, else the buyer's order number (V-7.18.3; it used
     to be the oldest PO the boxes cleared). An invoice with neither falls back
     as the custom invoice does: the purchase orders, oldest first. */
  const po = chaOrderCopy(ctx);
  const invDt = ddmm(ctx.inv.date);
  // Their sheet prints the weights plain, to three places and no separator.
  const wt = (v, k) => Number(v || sum(rows, k) || 0).toFixed(3);

  return [
    R([11, "INSTRUCTION FOR PREPARATION OF SHIPPING BILL", "b b c"]),
    /* The reference strip. Their own note against it reads "manual": it is the
       exporter's letter number, kept in their own series and nowhere in this
       system, so it is left for the operator as their sheet leaves it. */
    H(12.75, [2, "", "ltb b"], [3, E.name, "rt"], [2, "Ref No", "ltb b"], [2, "", "tb"],
      [1, "Dt", "- b"], [1, "", "rtb l"]),
    H(12.75, [5, `Shippers :           Phones: ${E.tel || ""}`, "lrt b l"], [6, "Shipping Agents", "lrt b"]),
    /* The shipper's name stands 18pt over two of their rows; the agent's three
       lines run down beside it. Both rows are given the height their sheet
       gives them — left to size themselves to the 18pt the pair would grow to
       a third again as deep, and the form would no longer come off one page. */
    H(12.75, [5, E.name, "lr x r", 1], [6, (airOf(ctx) ? AIR_CHA_AGENT : CHA_AGENT)[0], "lr"]),
    H(15, [6, (airOf(ctx) ? AIR_CHA_AGENT : CHA_AGENT)[1], "lr"]),
    R([5, eAddr[0], "lr r"], [6, (airOf(ctx) ? AIR_CHA_AGENT : CHA_AGENT)[2], "lr"]),
    R([5, eAddr[1], "lr r"], [2, "Invoice No", "lt b"], [4, ctx.inv.invoiceNo || "", "rt"]),
    R([5, eAddr[2], "lb r"], [2, "Date", "lb b"], [4, invDt, "rb"]),
    R([5, "Consignee", "lrt b"], [2, "Notify", "lt b"], [4, "", "rt"]),
    ...consignee.map((line, i) => R([5, line, "lr"], [6, notify[i], "lr"])),
    R([5, "", "lrb"], [2, "", "lb l"], [1, "", "- l"], [3, "", "rb"]),
    R([3, "Shipment From", "lrt b"], [2, "Shipment To", "lrt b"],
      [6, "Type of Shipping Bill - DRAWBACK", "lrt b"]),
    R([3, s.receiptPlace || "", "lr"], [2, s.pod || b.shipTo || "", "lr"],
      [6, "(GST REFUND WILL BE CLAIMED)", "lr b"]),
    R([3, "", "lrb"], [2, "", "lrb"], [6, "", "lrb"]),
    R([3, airOf(ctx) ? "Airline / Flight" : "Vessel", "lrt b"], [2, "Port of Loading:", "lrt b"],
      [3, "Marks & Nos.", "lrt b"], [3, "No & Kind of Pkgs", "lrt b"]),
    // The box is a vessel's width: the airline and its flight numbers, no dates.
    R([3, airOf(ctx) ? [airOf(ctx).airline, airOf(ctx).flightNos].filter(Boolean).join(" ") : s.vessel || "", "lrb"], [2, s.pol || "", "lrb b"], [3, mk1, "lr"], [3, pk1, "lr l"]),
    R([3, "Port of Discharge:", "lrt b"], [2, "Final Destination:", "lrt b"],
      [3, mk2, "lr"], [3, pk2, "lr"]),
    R([3, s.pod || "", "lr"], [2, s.finalDest || b.country || "", "lr"], [3, "", "lr"], [3, "", "lr"]),
    R([3, "", "lrb"], [2, "", "lrb"], [3, "", "lrb"], [3, "", "lr"]),
    /* By air there is no container: the skids the cartons travel on instead. */
    R([3, airOf(ctx) ? "No of Skids" : "Container No", "lrt b"], [2, airOf(ctx) ? "Skid Wt (KGS)" : "Seal No", "lrt b"],
      [3, "Nett Weight (KGS)", "l b"], [3, "Gross Weight (KGS)", "lrt b"]),
    R([3, airOf(ctx) ? String(airOf(ctx).skids || "") : s.container || "", "lr"],
      [2, airOf(ctx) ? (airOf(ctx).skidWt ? airOf(ctx).skidWt.toFixed(3) : "") : s.seal || "", "lr b"],
      [3, wt(0, "netTotal"), "l l"], [3, wt(0, "grossTotal"), "lr l"]),
    R([3, "", "lrb"], [2, "", "lrb"], [3, "", "lb"], [3, "", "lrb l"]),
    R([3, "Freight.", "lrt b"], [2, airOf(ctx) ? "Air Waybill" : "Number of Original BL", "lrt b"], [6, "Delivery of Goods", "lrt b"]),
    R([3, airOf(ctx) && !airOf(ctx).fob ? "Prepaid" : "Payable at Destination", "lr"], [2, airOf(ctx) ? airOf(ctx).awbNo : "SEAWAY", "lr"],
      [3, "Party", "lrtb b"], [1, "Pkgs", "lrtb b c"], [2, "Through", "lrtb b c"]),
    /* The left of this block carries where and when the bill of lading is
       issued; the right carries a ruled line per supplier beside it. */
    ...Array.from({ length: deliv }, (_, i) => {
      const p = parties[i];
      const left = i === 0 ? [5, "Place & Date of Issue of Bill-of Lading", "lrt b"]
        : i === 1 ? [5, "Mumbai             Current.", "lr"] : [5, "", "lr"];
      return R(left, [3, p?.name || "", "lrtb"], [1, p ? String(p.boxes) : "", "lrtb c"],
        [2, p?.through || "", "lrtb"]);
    }),
    R([11, 'Documents attached marked "X"', "lrt b"]),
    /* The documents that travel with it. Each is ticked in a box of its own,
       and the four on the left carry the paper's number over its date. */
    R([1, "X", "lrtb b c m", 1], [1, "Invoice No ", "-"], [3, ctx.inv.invoiceNo || "", "rb"],
      [1, "X", "lrtb b c m"], [1, "SDF Dated", "-"], [1, invDt, "b"], [3, "", "r c"]),
    R([1, "", CHA_HELD], [1, "Date", "-"], [3, invDt, "tb"], [6, "", "r b"]),
    R([1, "", "ltb b c m"], [1, "", "-"], [3, "", "t"], [1, "X", "lrtb b c m"], [5, "Annexture 'A'", "lr"]),
    R([1, "X", "lrtb b c m", 1], [1, "Packing List", "-"], [3, ctx.inv.invoiceNo || "", "rb"], [6, "", "r b"]),
    R([1, "", CHA_HELD], [1, "Date", "-"], [3, invDt, "tb"], [1, "X", "lrtb b c m"],
      [1, "Delivery order", "l"], [4, "will Follow", "rb"]),
    R([1, "", "ltb b c m"], [1, "", "-"], [3, "", "t"], [6, "", "r b"]),
    R([1, "X", "lrtb b c m", 1], [1, "Order Copy", "-"], [3, po?.po || "", "b"],
      [1, "X", "lrtb b c m"], [1, "B/L Instruction", "-"], [4, "will Follow", "rb"]),
    R([1, "", CHA_HELD], [1, "Date", "-"], [3, po ? (po.dates || [po.date]).map(ddmm).join(", ") : "", "tb"], [6, "", "r b"]),
    R([1, "", "lt b c m"], [1, "", "-"], [3, "", "t"], [1, "", "lrtb b c m"], [5, "Other Documents", "lr"]),
    R([1, "X", "lrtb b c m"], [4, "Packaging Declaration", "l"], [6, "", "r b"]),
    R([11, "", "lrb"]),
    R([5, "Special Requirements/Instructions", "lrt b"], [6, "", "lrt b"]),
    // The stamp and the seal go in the open half beside the instructions.
    ...notes.map((line, i) => R([5, line, i === notes.length - 1 ? "lrb" : "lr"],
      [6, i === 3 ? "SEAL" : i === 5 ? "STAMP" : "", i === notes.length - 1 ? "lrb r" : "lr r"])),
  ];
}

/* ============================================================================
   23 · Suppliers' details — who made what on this shipment, for the shipping
   bill (Docs/Jaikvin Process/Numbering/23-Suppliers Details.xlsx).

   Their sheet is not a fixed form like 21 and 22: it is the same eight-column
   band ruled once per family of goods, headed twice — the columns above, what
   the family is below — with a clear line between one band and the next. So it
   is described here as the bands the shipment happens to carry rather than as a
   fixed count of rows, and it runs on down as many pages as it needs.

   The letterhead is the same printed block the packing declaration stands on,
   and it is placed here by the same measurements (PKD_PLACE) rather than being
   set out a second time.                                                    */

/* Their eight columns, in the width units their own sheet states, scaled as the
   letter to the CHA's are — the two files are set in the same face. */
export const SUP_BASE = [12.6640625, 30.83203125, 13.83203125, 37.5,
  14.33203125, 21, 16.1640625, 14.1640625];

export const SUP_W = SUP_BASE.map((w) => Math.round(w * TNR_SCALE * 1e6) / 1e6);

/* What a column of it comes to in EMU, and a row — what the letterhead is
   anchored against. Their sheet's own width unit is a shade over five points
   and its rows are 15. */
export const SUP_COL = SUP_BASE.map((w) => Math.round(w * 5 * 12700));

export const SUP_ROW = 15 * 12700;

export const SUP_HEAD = 7;                        // the rows the letterhead stands over

/* The letterhead over those seven rows, drawn corner to corner exactly where
   their file draws it. Their block is a text box holding live text, so it can
   be as flat and wide as the head asks; ours is a picture of that block and
   would keep its own shape given only a size. Stretched to their rectangle it
   is a shade flatter than the scan, and stands where theirs stands — which is
   worth more than its proportions: sized from its own shape instead, the head
   has to be deepened by half to reach their width, and the letterhead comes out
   half again the size of theirs at the top of the page. */
export const SUP_HEAD_ANCHORS = {
  addr: { col: 0, colOff: 57150, row: 0, rowOff: 76200, to: { col: 5, colOff: 57150, row: 6, rowOff: 28575 } },
  box: { col: 5, colOff: 142875, row: 0, rowOff: 85725, to: { col: 6, colOff: 561975, row: 6, rowOff: 38100 } },
  mark: { col: 5, colOff: 371475, row: 1, rowOff: 76200, to: { col: 5, colOff: 1104900, row: 5, rowOff: 47625 } },
};

export const SUP_LH_ROW = SUP_ROW;

/* The printed letterhead sized to the head of whatever sheet carries it: the
   block set in from the left and filled to the depth of those rows, the frame
   beside it at the same depth, and the mark inside that frame with the air the
   declaration gives it. The declaration's own proportions (PKD_MARK_*) are what
   everything here is taken from — it is the same letterhead, only the paper
   under it changes. */
export function letterheadOver(rowCy, rows, y = 76200, x = 57150) {
  const cy = rowCy * rows - y * 2;
  const cx = Math.round(cy * ADDR_ASPECT);
  const boxCx = Math.round(cy * (PKD_MARK_BOX_CX / PKD_MARK_BOX_CY));
  const boxX = x + cx + 28800;                    // their gap between the two frames
  const markCx = Math.round(boxCx * (PKD_MARK_CX / PKD_MARK_BOX_CX));
  const markCy = Math.round(cy * (PKD_MARK_CY / PKD_MARK_BOX_CY));
  return {
    addr: { x, y, cx, cy },
    box: { x: boxX, y, cx: boxCx, cy },
    mark: { x: boxX + Math.round((boxCx - markCx) / 2), y: y + Math.round((cy - markCy) / 2), cx: markCx, cy: markCy },
  };
}

/* A letterhead is drawn corner to corner: the sheet wants the two corners, the
   preview and the printed copy want the plain rectangle, and the drawing part
   wants a size besides. State the corners once and take the other two from
   them — a reader that sizes the block from the stated size rather than from
   the corners will otherwise draw it half again too big. */
export function headPlace(anchors, cols, rowCy) {
  const out = { rect: {} };
  Object.entries(anchors).forEach(([k, a]) => {
    const r = rectOf(a, cols, rowCy);
    out[k] = { ...a, cx: r.cx, cy: r.cy };
    out.rect[k] = r;
  });
  return out;
}

/* One of those anchors as a plain rectangle. */
export function rectOf(a, cols, rowCy) {
  const x = (c, off) => cols.slice(0, c).reduce((n, w) => n + w, 0) + off;
  const left = x(a.col, a.colOff);
  const top = a.row * rowCy + a.rowOff;
  return { x: left, y: top, cx: x(a.to.col, a.to.colOff) - left, cy: a.to.row * rowCy + a.to.rowOff - top };
}

export const SUP_HEAD_PLACE = headPlace(SUP_HEAD_ANCHORS, SUP_COL, SUP_ROW);
export const SUP_PLACE = SUP_HEAD_PLACE.rect;

/* Their sheet sets the family's name to shrink into the two columns it is typed
   across rather than widening them for it, so the longest — the threaded pipes
   — is set a little smaller than the rest of the list. */
const SUP_NAME_PT = (SUP_BASE[0] + SUP_BASE[1]) * 5;

// Calibri runs a little narrower than the Arial these widths are measured in.
export const supFits = (t) => arialPt(t, 11) * 0.92 <= SUP_NAME_PT;

/* A place measured from the top left of a form, as the cell and offset a
   drawing is anchored to. The letterhead is described once, in those absolute
   terms (PKD_PLACE), and every sheet that carries it works out for itself which
   of its own cells that lands in. */
export function anchorAt(cols, rowCy, p) {
  let col = 0, x = p.x;
  while (col < cols.length - 1 && x >= cols[col]) { x -= cols[col]; col += 1; }
  return {
    col, colOff: Math.round(x),
    row: Math.floor(p.y / rowCy), rowOff: Math.round(p.y % rowCy),
    cx: p.cx, cy: p.cy,
  };
}

/* A style of this form, written the way the letter to the CHA's are: the edges
   to rule, then "b" bold and "c" centred. Its column widths are stated in the
   Times New Roman its file's normal style is set in, but the form itself is
   typed in Calibri 11 — which is the face this list is read in. */
const SUP_ALIGN = { c: "center", r: "right", l: "left" };

export function supStyle(spec) {
  const [edges, ...flags] = String(spec).split(" ");
  const align = flags.map((f) => SUP_ALIGN[f]).find(Boolean);
  /* `h`: a goods line, ruled solid down its columns and in hairline between
     the lines, as their sheet rules it — an edge named outright stays solid. */
  const e = edges === "-" ? "" : edges;
  const hair = flags.includes("h") && {
    l: e.includes("l") ? "thin" : "", r: e.includes("r") ? "thin" : "",
    t: e.includes("t") ? "thin" : "hair", b: e.includes("b") ? "thin" : "hair",
  };
  return {
    font: flags.includes("b") ? "calb" : "cal",
    border: hair || (edges === "-" ? false : edges),
    valign: "bottom",
    ...(flags.includes("s") ? { shrink: true } : {}),
    ...(align ? { align } : {}),
  };
}

export const supClass = (spec) => chaClass(spec);

/* One band's worth of the form: the columns, what the family is, and a line per
   item in it. Their sheet rules every cell of it. */
function supBand(ctx, band, R) {
  const inv = ctx.inv.ship || {};
  return [
    R([2, "ITEM CODE", "lrtb b"], [1, "QUANTITY", "lrtb b c"],
      [3, "SUPPLIERS DETAILS", "lrtb b c"], [1, "TAX INV", "lrtb b c"], [1, "DATE", "lrtb b c"]),
    R([2, band.head, supFits(band.head) ? "lrtb b" : "lrtb b s"],
      [1, "PCS", "lrtb b c"], [1, "NAME", "lrtb b c"],
      [1, "DISTRICT", "lrtb b c"], [1, "GSTIN", "lrtb b c"], [1, "NO", "lrtb b c"],
      [1, "", "lrtb b c"]),
    /* The goods lines solid down the columns and hairline between them, the
       last closing the band solid; the supplier in capitals and the date as
       "04-MAY-26", as their sheet types them (Numbering/23, V-7.13.0). */
    ...band.rows.map((r, i, all) => {
      const ed = i === all.length - 1 ? "lrb" : "lr";
      return R(
        [2, r.it.code || "", `${ed} h l`],
        // Their sheet writes the count plainly, without a separator.
        [1, String(r.pieces), `${ed} h c`],
        [1, r.sup.name ? `M/s. ${String(r.sup.name).toUpperCase()}` : "", `${ed} h l`],
        [1, (r.sup.place || "").toUpperCase(), `${ed} h l`],
        [1, r.sup.gstin || "", `${ed} h l`],
        /* The supplier's own tax invoice against this shipment, and its date —
           as Shipment details → step 1 records them for each supplier
           (V-7.12.0). Blank until they are. */
        [1, supInvoiceOf(ctx, r.supId).no, `${ed} h l`], [1, dMonY(supInvoiceOf(ctx, r.supId).date), `${ed} h l`],
      );
    }),
    { cells: [[8, "", "-"]] },
  ];
}

/* A supplier's own tax invoice for the goods on this shipment — its number
   and its date, as step 1 of the shipment details records them
   (`vehicles[supplier].invNo / invDate`, V-7.12.0). Until step 1 has been
   saved with them, a supplier on this invoice reads this invoice's own number
   and date — what step 1 starts them at (V-7.12.1); one cleared there stays
   blank. */
// "04.05.2026" → "04-MAY-26".
const MON3 = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const dMonY = (d) => {
  const m = /^(\d{2})\.(\d{2})\.(\d{2})(\d{2})$/.exec(String(d || ""));
  return m ? `${m[1]}-${MON3[Number(m[2]) - 1]}-${m[4]}` : String(d || "");
};

export function supInvoiceOf(ctx, sid) {
  const inv = ctx.inv || {};
  const v = (inv.vehicles || {})[sid] || {};
  const onIt = !!sid && (inv.lines || []).some((l) => l.supplierId === sid);
  const no = v.invNo ?? (onIt ? inv.invoiceNo : "");
  const date = v.invDate ?? (onIt ? inv.date : "");
  return { no: String(no || "").trim(), date: date ? ddmm(date) : "" };
}

/* The packages alone — "519 Pkgs" (V-7.10.3): the number the typed "No & kinds
   of pkgs" starts with, or the boxes counted; the cartons-and-bundles split is
   left to the other papers. */
export function supPkgs(ctx) {
  return `${sum(L(ctx), "boxes")} Pkgs`;
}

export function sup23Rows(ctx) {
  const s = ctx.inv.ship || {};
  const R = (...cells) => ({ cells });
  const BLANK = { cells: [[8, "", "-"]] };
  const bands = packingBands(ctx);
  return [
    // The letterhead floats over the head of the sheet, as it does on 21.
    ...Array.from({ length: SUP_HEAD }, () => ({ cells: [[8, "", "-"]], h: 15, lh: 1 })),
    R([7, "SUPPLIERS DETAILS", "- c"]),
    BLANK,
    /* The strip over the list: each answer typed plain on a line of its own,
       as their sheet rules it (row 10: B, D and F:G underlined) — not in bold
       (V-7.13.0). No column edge is drawn, so a long invoice number or port
       runs on over the white beside it rather than being cut off — which is
       what their sheet does with it. */
    R([1, "Inv No & Dt", "- v"], [1, `${ctx.inv.invoiceNo || ""} DT ${ddmm(ctx.inv.date)}`, "b v"],
      [1, "NO OF PKGS", "- v"], [1, supPkgs(ctx), "b c v"],
      [1, "Shipment to", "- v"], [2, (s.pod || ctx.buyer.shipTo || "").toUpperCase(), "b v"],
      [1, "", "-"]),
    BLANK,
    ...bands.flatMap((band) => supBand(ctx, band, R)),
  ];
}

/* ============================================================================
   24 · Annexure to the bill of lading — the "attached sheet" the carrier staples
   to the B/L (Docs/Jaikvin Process/Numbering/24-BL Annexure.docx).

   This one is a typed sheet rather than a worksheet: a heading, the B/L number,
   and then the consignment described family by family — the extruded pipes
   gathered into their bores and the rest listed by code — under the exporter's
   HSN codes and the invoice it belongs to.

   It carries no money at all, and must not: the annexure travels with the bill
   of lading, which is the carrier's document and the consignee's title to the
   goods. What a piece cost is between the exporter and the buyer.

   The sheet is described here as the blocks it is typed in — a paragraph or a
   ruled table at a time — and the page, the print and the worksheet are laid
   out from that one description.                                           */

/* Their table columns, in twips as their file states them. The pipes are typed
   across two columns and everything else across three; laid out here on the
   three, so a bore and a code start in the same place down the sheet. */
export const BLA_TW = [1458, 4746, 1824];

export const BLA_W = BLA_TW.map((t) => Math.round(t / 20 / 5.299 * 1e4) / 1e4);

/* A bore as their sheet writes it — the millimetre their master keeps and the
   inch that goes with it, which the item's own group carries ("15 MM (1/2\")").
   A group with no inch in it simply prints the millimetre. */
/* The bore is worked out the way the item sequence works it out (boreMm):
   the master writes a size either in millimetres ("32") or in inches
   ('1-1/4"'), and both are the same 32MM pipe. Stripping the digits out of
   the inch spelling used to turn '1/2"' into "12MM" and '1-1/4"' into
   "114MM", which put sizes on the sheet that were never shipped and split one
   bore over several lines. The inch is the one the group names, or the
   standard one for the bore when the group (the M/F pipes') names none. */
/* The inch as their sheet writes it, a whole and a fraction joined by a hyphen
   — 1-1/2", not 1.1/2" (V-7.13.1). A group that spells it with a point is read
   the same way. */
const MM_TO_INCH = { 15: "1/2", 20: "3/4", 25: "1", 32: "1-1/4", 40: "1-1/2", 50: "2", 65: "2-1/2", 80: "3", 100: "4" };
export const boreOf = (it) => {
  const n = boreMm(it);
  const mm = n < 1e9 ? String(n) : String(it.size || "").trim();
  const inch = /\(([^)]+)\)/.exec(String(it.group || ""));
  const q = (inch ? inch[1].replace(/["”]/g, "").trim() : MM_TO_INCH[n] || "").replace(/^(\d+)\.(\d+\/\d+)$/, "$1-$2");
  return { mm, label: q ? `SIZE : ${mm}MM (${q}”)` : `SIZE : ${mm}MM` };
};

/* The pipes gathered into bores: one line per size, the lengths in it added
   up, smallest bore first, as their sheet runs them. A size shipped in one
   length names it — "SIZE : 20MM (3/4”) X 450MM"; more than one is "X ASSORTED
   LENGTHS" (V-7.13.1). */
export function blaBores(rows) {
  const by = new Map();
  rows.forEach((r) => {
    const { mm, label } = boreOf(r.it);
    if (!by.has(label)) by.set(label, { mm: Number(mm) || 0, label, pieces: 0, lens: new Set() });
    const g = by.get(label);
    g.pieces += r.pieces;
    g.lens.add(String(r.it.length || "").trim().replace(/\s*mm$/i, ""));
  });
  return [...by.values()].sort((a, b) => a.mm - b.mm).map((g) => {
    const one = g.lens.size === 1 ? [...g.lens][0] : "";
    return { mm: g.mm, pieces: g.pieces, text: `${g.label} X ${one ? `${one}MM` : "ASSORTED LENGTHS"}` };
  });
}

/* The exporter's HSN codes on this consignment, written the customs way and
   each named once, in the order the goods run. */
export const blaHsn = (rows) => [...new Set(rows.map((r) => hsnText(r.it)).filter(Boolean))];

/* The five families as this sheet heads them. The pipes are headed above their
   table and the rest inside it, which is how their file is typed. */
const BLA_BANDS = [
  { key: "mxm", over: "PP EXTRUDED ITEM: BOTH SIDE THREADED PIPES", bore: true },
  { key: "mxf", over: "PP EXTRUDED ITEMS : M/F THREADED PIPES", bore: true },
  { key: "ppm", head: "PP MOULDED ITEMS" },
  { key: "grn", head: "NYLON MOULDED ITEMS" },
  { key: "box", over: "CORRUGATED BOX SETS", head: "SIZE" },
];

export function bla24Rows(ctx) {
  const rows = L(ctx), s = ctx.inv.ship || {};
  const P = (text, k = "n") => ({ kind: "p", text, k });
  const of = (key) => rows.filter((r) => familyOf(r.it) === key);
  const out = [
    P("ATTACHED SHEET", "ttl"),
    P(""),
    P(`BL NO :   ${s.blNo || ""}`),
    P("DESCRIPTION OF GOODS", "mid"),
    P(""),
  ];
  BLA_BANDS.forEach((band) => {
    const mine = of(band.key);
    if (!mine.length) return;
    if (band.over) out.push(P(band.over, "hd"));
    if (band.bore) {
      out.push({
        kind: "tbl",
        rows: [[["", 2], ["PIECES"]],
          ...blaBores(mine).map((b) => [[b.text, 2], [String(b.pieces)]])],
      });
    } else {
      // The cartons are described by the three dimensions their master keeps.
      const desc = (r) => (band.key === "box"
        ? `${boxDims(r.it).filter(Boolean).join(" X ")} MM`
        : String(r.it.description || "").replace(/\s*\n\s*/g, " "));
      out.push({
        kind: "tbl",
        rows: [[["CODE"], [band.head], ["PIECES"]],
          ...mine.map((r) => [[r.it.code || ""], [desc(r)], [String(r.pieces)]])],
      });
    }
    out.push(P(""));
  });
  const hsn = blaHsn(rows);
  if (hsn.length) out.push(P(`SHIPPERS HSN CODE: ${hsn.join(", ")}`));
  out.push(P(`AS PER OUR INV NO. ${ctx.inv.invoiceNo || ""} Dt ${ddmm(ctx.inv.date)}`));
  return out;
}

/* ============================================================================
   26 · Shipping instructions — what the exporter hands the shipping line so the
   line can raise the bill of lading (Docs/Jaikvin Process/Numbering/
   26-Shipping Instructions.xls).

   Their sheet is the line's own booking form: four columns, printed on white
   (their copy's grey ground is left off, V-7.13.0), and the cargo described in one tall
   block down the middle. It is ruled cell by cell, so it is described here the
   way the letter to the CHA is — a run at a time, each naming the edges it
   rules, then "b" bold, "c" centred, "w" wrapped down the box it is typed in
   and "g" where their sheet had its grey ground — no longer drawn.

   Their working copy highlights the cells the operator fills. The container and
   its seal are filled from the shipment here, and the description is written
   from the invoice, so only the line's own booking number is left to be typed —
   and, as on the declaration (21), nothing is highlighted.               */

const SI_ALIGN = { c: "center", r: "right", l: "left" };

export function siStyle(spec) {
  if (spec === CHA_HELD) return { font: "ref9", border: false, valign: "bottom" };
  const [edges, ...flags] = String(spec).split(" ");
  const align = flags.map((f) => SI_ALIGN[f]).find(Boolean);
  return {
    // Typed in Calibri, though the columns are measured in the Arial their
    // workbook's normal style is set in.
    font: flags.includes("b") ? "cal10b" : "cal10",
    border: edges === "-" ? false : edges,
    ...(flags.includes("w") ? { wrap: true, valign: "top" } : { valign: "bottom" }),
    ...(align ? { align } : {}),
  };
}

export const siClass = (spec) => chaClass(spec);

/* Their four columns, in the width units their own sheet states. It is set in
   Arial 10, as the packing declaration is, so it takes that same correction.

   The cargo description's two columns are each split for the HS code table
   under it — HS CODE and DESCRIPTION across the first, PACKAGES, GROSS WEIGHT
   and TOTAL CBM across the second — so the form is laid on seven columns
   whose outer edges are their four's. `SI_SPLIT` is how many of the seven
   each of their four became. */
export const SI_BASE = [20.4, 8.6, 27.24, 9.4, 11.6, 11.41, 15.27];
export const SI_SPLIT = [1, 2, 3, 1];

export const SI_W = SI_BASE.map((w) => Math.round(w * PKD_SCALE * 1e6) / 1e6);

/* The two blocks of standing text on it — the line's terms, and what the form
   says the container holds. Theirs verbatim. */
export const SI_TERMS = [
  "SHIPPER LOAD, STOW, WEIGHT & COUNT TERMINAL / CONTAINER HANDLING CHARGES.",
  "DESTUFFING CHARGES AND TRANSPORTATION CHARGES AT DESTINATION AS PER LINES",
  "TARIFF ON CONSIGNEE'S ACCOUNT",
];

/* Their sheet dates the shipping bill with dashes where the rest of the library
   uses stops. */
export const dashDate = (s) => ddmm(s).replace(/\./g, "-");

/* A party as the form takes it — up to the five lines it allows, in capitals,
   the way a bill of lading is typed. */
export function siParty(lead, b) {
  const addr = addrLines({ addr: b.addr });
  return [`${lead} ${b.name || ""},`, b.brand ? `T/A, ${b.brand},` : "",
    addr[0] ? `${addr[0]},` : "",
    [addr[1], b.country ? `(${b.country}).` : ""].filter(Boolean).join(" ")]
    .filter(Boolean).slice(0, 5).join("\n").toUpperCase();
}

/* What the line is told the container holds: the packages counted in figures
   and again in words, the split their form asks for, what the goods are, and
   the shipping bill and HSN codes that go with them. */
export function siCargo(ctx, rows) {
  const s = ctx.inv.ship || {};
  const total = sum(rows, "boxes");
  const split = packageSplit(rows);
  const hsn = [...new Set(rows.map((r) => String(r.it.hsn || "").trim()).filter(Boolean))];
  const sb = s.sbNo ? `S/BILL NO. : ${s.sbNo}${s.sbDate ? ` DT ${dashDate(s.sbDate)}` : ""}` : "";
  return [
    "SAID TO CONTAIN / WEIGHT",
    `TOTAL ${total} PACKAGES`,
    `(TOTAL ${wordsIntl(total)} PACKAGES ONLY)`,
    split ? `${split} CONTAINING` : "CONTAINING",
    packingGoods(packingBands(ctx)),
    "DESCRIPTION AS PER ATTACHED SHEET",
    "",
    sb,
    hsn.length ? `SHIPPERS HSN CODE : ${hsn.join(", ")}` : "",
  ].filter((l, i, a) => l !== "" || a[i + 1]).join("\n");
}

/* The goods by HS code, as the table under the cargo description lists
   them: what they are, how many packages, their gross weight and volume. */
export function siHsnTable(rows) {
  const byHsn = new Map();
  rows.forEach((r) => {
    const k = String(r.it.hsn || "").replace(/\D/g, "") || "—";
    if (!byHsn.has(k)) byHsn.set(k, []);
    byHsn.get(k).push(r);
  });
  const what = (hsn, arr) => {
    if (hsn.startsWith("4821")) return "Printed Paper Labels";
    const has = (...f) => arr.some((r) => f.includes(familyOf(r.it)));
    if (hsn.startsWith("4819") || (has("box") && !has("mxm", "mxf", "ppm", "grn"))) return "Corrugated Boxes";
    const moulded = [has("ppm") && "(PP)", has("grn") && "(PA)"].filter(Boolean).join(" & ");
    return [has("mxm", "mxf") && "Plastic (PP) Extruded Pipes", moulded && `Plastic ${moulded} Moulded Fittings`]
      .filter(Boolean).join(" & ") || "Goods";
  };
  return [...byHsn].map(([hsn, arr]) => ({
    hsn, what: what(hsn, arr),
    packages: sum(arr, "boxes"), gross: sum(arr, "grossTotal"), cbm: sum(arr, "volTotal"),
  }));
}

/* Their four columns' spans, onto the seven the form is laid on. */
function siSpread(cells) {
  let at = 0;
  return cells.map(([span, ...rest]) => {
    let n = 0;
    for (let c = at; c < at + span; c++) n += SI_SPLIT[c];
    at += span;
    return [n, ...rest];
  });
}

export function si26Rows(ctx) {
  const E = ctx.EXPORTER, b = ctx.buyer, s = ctx.inv.ship || {};
  const rows = L(ctx);
  const R = (...cells) => ({ cells });
  const H = (h, ...cells) => ({ cells, h });
  const shipper = [`${E.name || ""},`, ...wrapTo(E.addr, 34, 3)].filter(Boolean).join("\n").toUpperCase();
  const party = siParty("MESSRS", b);
  const kg = (v, k) => Number(v || sum(rows, k) || 0).toFixed(3);
  const vol = sum(rows, "volTotal");
  const packages = String(sum(rows, "boxes"));
  /* The HS code table, between the description and the line's terms — its
     header, a line per HS code and the grand total, then a blank line. It
     takes its depth out of the blank lines below the terms, so the form
     keeps its length while it can. */
  const hs = siHsnTable(rows);
  const side = (cells, h) => ({ cells: [[1, "", "lr g"], ...cells, [1, "", "lr c g"]], ...(h ? { h } : {}), wide: true });
  const table = [
    side([[1, "HS CODE", "lrtb b c g w"], [1, "DESCRIPTION", "lrtb b c g w"], [1, "PACKAGES", "lrtb b c g w"],
      [1, "GROSS WEIGHT", "lrtb b c g w"], [1, "TOTAL CBM", "lrtb b c g w"]], 25.5),
    ...hs.map((x) => side([[1, x.hsn, "lrtb c"], [1, x.what, "lrtb c"], [1, String(x.packages), "lrtb c"],
      [1, x.gross.toFixed(3), "lrtb c"], [1, x.cbm.toFixed(2), "lrtb c"]])),
    side([[2, "Grand Total", "lrtb b c"], [1, String(sum(hs, "packages")), "lrtb b c"],
      [1, sum(hs, "gross").toFixed(3), "lrtb b c"], [1, sum(hs, "cbm").toFixed(2), "lrtb b c"]]),
    side([[5, "", "lr"]]),
  ];

  // The eight blank lines their form leaves between the terms and the footer.
  const filler = Array.from({ length: Math.max(0, 8 - table.length) },
    () => R([1, "", "lr g"], [2, "", "lr g"], [1, "", "lr c g"]));

  const form = [
    R([2, "SHIPPER (MAX 5 LINES)", "lrt b g"], [2, "BOOKING NO :", "lrt b g"]),
    /* The line's own booking number, as entered on record packing or the
       shipment details — blank until it is, for whoever books the space. */
    H(50.25, [2, shipper, "lrb w g"], [2, s.bookingNo || "", "lrb w g"]),
    R([2, "CONSIGNEE (MAX 5 LINES)", "lrt b g"], [2, "B/L TYPE :", "lrt b g"]),
    H(52.5, [2, party, "lrb w g"], [2, "SEAWAY BL", "lrb w g"]),
    R([2, "NOTIFY PARTY 1 (MAX 5 LINES)", "lrt b g"], [2, "NOTIFY PARTY 2 (MAX 5 LINES)", "lrt b g"]),
    H(54, [2, party, "lrb w g"], [2, "", "lrb w g"]),
    R([2, "VESSEL AND VOYAGE", "lrt b g"], [2, "PLACE OF RECEIPT :", "lrt b g"]),
    R([2, s.vessel || "", "lrb g"], [2, s.receiptPlace || "", "lrb g"]),
    R([1, "PORT OF LOADING :", "lrt b g"], [1, "PORT OF DISCHARGE :", "lrt b g"],
      [2, "PLACE OF DELIVERY :", "lrt b g"]),
    R([1, s.pol || "", "lrb g"], [1, s.pod || b.shipTo || "", "lrb g"],
      [2, s.finalDest || b.country || "", "lrb g"]),
    R([1, "MARKS &\nNUMBERS", "lrt b w g"], [2, "CARGO DESCRIPTION", "lrtb b c g"],
      [1, "CARGO WEIGHTS", "lrtb b c g"]),
    /* The marks stand five rows deep and the description ten, as their form
       rules them; the weights run down the column beside both. */
    R([1, marksNos(ctx, rows), "lr w", 4], [2, siCargo(ctx, rows), "lrt w", 9],
      [1, "GROSS WEIGHT", "lrt b c g"]),
    /* The marks stand five rows deep and the description ten, so the rows under
       them give a cell for the columns those two cover before their own. */
    ...[["", kg(0, "grossTotal"), "lr c"], ["", "KGS", "lr b c g"],
      ["", "", "lr c g"], ["", "", "lr c g"]]
      .map(([, v, k]) => R([1, "", CHA_HELD], [2, "", CHA_HELD], [1, v, k])),
    R([1, "CONTAINER NO :", "lr b g"], [2, "", CHA_HELD], [1, "", "lrb c g"]),
    R([1, s.container || "", "lr"], [2, "", CHA_HELD], [1, "NET WEIGHT", "lrt b c g"]),
    R([1, "", "lr g"], [2, "", CHA_HELD], [1, kg(0, "netTotal"), "lr c"]),
    R([1, "A/SEAL NO : ", "lr b g"], [2, "", CHA_HELD], [1, "KGS", "lr b c g"]),
    R([1, s.seal || "", "lr"], [2, "", CHA_HELD], [1, "", "lr c g"]),
    R([1, "", "lr g"], [2, "", "lr"], [1, "", "lr c g"]),
    "table",
    R([1, "", "lr g"], [2, SI_TERMS[0], "lr"], [1, "", "lrb c g"]),
    R([1, "", "lr g"], [2, SI_TERMS[1], "lr"], [1, "FCL / FCL", "lrt b c g"]),
    R([1, "", "lr g"], [2, SI_TERMS[2], "lr"], [1, `${num(vol, 2)} cubic Mtr`, "lrt c"]),
    ...filler,
    H(24.75, [1, "", "lrb g"], [2, "", "lrb g"], [1, "", "lrb c g"]),
    R([1, "TOTAL NO OF PACKAGES", "lr b g"], [2, "SOB STAMPED AND DATE", "lrt b c g"],
      [1, "FREIGHT", "lr b c g"]),
    R([1, packages, "lr c"], [2, "", "lr g"], [1, "COLLECT", "lr c g"]),
    R([1, "", "lrb g"], [2, "", "lrb g"], [1, "", "lrb g"]),
  ];
  return form.flatMap((r) => (r === "table" ? table : [{ ...r, cells: siSpread(r.cells) }]))
    .map(({ wide, ...r }) => r);
}

/* ============================================================================
   26A · AWB instructions — the air counterpart of the shipping instructions:
   what the forwarder drafts the air waybill from (Docs/JG_Air_Docs/AWB
   Format.xls). The same four-column booking form as 26, with the airline and
   its flights where the vessel was, the carton dimensions and skids where the
   container and seal were, and the freight prepaid. */
export function awbCargo(ctx, rows) {
  const s = ctx.inv.ship || {};
  const hsn = [...new Set(rows.map((r) => String(r.it.hsn || "").replace(/\D/g, "")).filter(Boolean))];
  const items = rows.map((r) => `${r.it.code || r.it.gd} - ${r.pieces} PCS`);
  const sb = s.sbNo ? `S/BILL NO. : ${s.sbNo}${s.sbDate ? ` DT ${ddmm(s.sbDate)}` : ""}` : "S/BILL NO. : _______ DT __________";
  return [
    `${packagesText(ctx, rows)} CONTAINING`,
    packingGoods(packingBands(ctx)),
    ...(items.length <= 4 ? items : ["DESCRIPTION AS PER ATTACHED SHEET"]),
    "",
    sb,
    hsn.length ? `SHIPPERS HSN CODE : ${hsn.join(", ")}` : "",
  ].filter((l, i, a) => l !== "" || a[i + 1]).join("\n");
}

/* Their AWB form names the port of loading by its city — "MUMBAI, INDIA" — where
   the invoices name the air cargo complex ("SAHAR AIR CARGO, MUMBAI (INDIA)"). */
export const awbPortOfLoading = (pol) => {
  const last = String(pol || "").split(",").pop().trim();
  const m = /^(.*?)\s*\(([^)]+)\)$/.exec(last);
  return (m ? `${m[1]}, ${m[2]}` : last).toUpperCase();
};

export function awb26aRows(ctx) {
  const E = ctx.EXPORTER, b = ctx.buyer, s = ctx.inv.ship || {};
  // Built from whatever is on the invoice, even before its mode says air.
  const a = airOf({ ...ctx, inv: { ...ctx.inv, ship: { ...s, mode: "air" } } });
  const rows = L(ctx);
  const R = (...cells) => ({ cells });
  const H = (h, ...cells) => ({ cells, h });
  const shipper = [`${E.name || ""},`, ...wrapTo(E.addr, 34, 3)].filter(Boolean).join("\n").toUpperCase();
  const party = siParty("MESSRS", b);
  const gross = sum(rows, "grossTotal");
  const net = sum(rows, "netTotal");
  const hs = siHsnTable(rows);
  const side = (cells, h) => ({ cells: [[1, "", "lr g"], ...cells, [1, "", "lr c g"]], ...(h ? { h } : {}), wide: true });
  const table = [
    side([[1, "HS CODE", "lrtb b c g w"], [1, "DESCRIPTION", "lrtb b c g w"], [1, "PACKAGES", "lrtb b c g w"],
      [1, "GROSS WEIGHT", "lrtb b c g w"], [1, "TOTAL CBM", "lrtb b c g w"]], 25.5),
    ...hs.map((x) => side([[1, x.hsn, "lrtb c"], [1, x.what, "lrtb c"], [1, String(x.packages), "lrtb c"],
      [1, x.gross.toFixed(3), "lrtb c"], [1, x.cbm.toFixed(2), "lrtb c"]])),
    side([[2, "Grand Total", "lrtb b c"], [1, String(sum(hs, "packages")), "lrtb b c"],
      [1, sum(hs, "gross").toFixed(3), "lrtb b c"], [1, sum(hs, "cbm").toFixed(2), "lrtb b c"]]),
    side([[5, "", "lr"]]),
  ];
  const filler = Array.from({ length: Math.max(0, 8 - table.length) },
    () => R([1, "", "lr g"], [2, "", "lr g"], [1, "", "lr c g"]));
  const pod = String(s.pod || b.shipTo || "").toUpperCase();
  const country = String(b.country || "").toUpperCase();

  const form = [
    R([2, "SHIPPER (MAX 5 LINES)", "lrt b g"], [2, "BOOKING NO :", "lrt b g"]),
    H(50.25, [2, shipper, "lrb w g"], [2, s.bookingNo || "", "lrb w g"]),
    R([2, "CONSIGNEE (MAX 5 LINES)", "lrt b g"], [2, "AWB TYPE :", "lrt b g"]),
    H(52.5, [2, party, "lrb w g"], [2, String(s.awbType || "").toUpperCase(), "lrb w g"]),
    R([2, "NOTIFY PARTY 1 (MAX 5 LINES)", "lrt b g"], [2, "NOTIFY PARTY 2 (MAX 5 LINES)", "lrt b g"]),
    H(54, [2, party, "lrb w g"], [2, String(s.notify2 || "").toUpperCase(), "lrb w g"]),
    R([2, "AIRLINE NAME AND FLIGHT NUMBER", "lrt b g"], [2, "PLACE OF RECEIPT :", "lrt b g"]),
    R([2, a.shippedPer, "lrb g"], [2, s.receiptPlace || "", "lrb g"]),
    R([1, "PORT OF LOADING :", "lrt b g"], [1, "PORT OF DISCHARGE :", "lrt b g"],
      [2, "PLACE OF DELIVERY :", "lrt b g"]),
    R([1, awbPortOfLoading(s.pol), "lrb g"], [1, [pod, country].filter(Boolean).join(", "), "lrb g"],
      [2, a.deliveryPlace || pod, "lrb g"]),
    R([1, "MARKS &\nNUMBERS", "lrt b w g"], [2, "CARGO DESCRIPTION", "lrtb b c g"],
      [1, "CARGO WEIGHTS", "lrtb b c g"]),
    R([1, marksNos(ctx, rows), "lr w", 4], [2, awbCargo(ctx, rows), "lrt w", 9],
      [1, "TOTAL WEIGHT", "lrt b c g"]),
    ...[[(gross + a.skidWt).toFixed(3), "lr c"], ["KGS", "lr b c g"], ["SKID WEIGHT", "lrt b c g"],
      [a.skidWt ? a.skidWt.toFixed(3) : "", "lr c"]]
      .map(([v, k]) => R([1, "", CHA_HELD], [2, "", CHA_HELD], [1, v, k])),
    /* The gross weight of the goods stands over the net, and the carton
       dimensions close the weights column under them, as their sheet has it
       (Docs/JG_Air_Docs/AWB Format.xls). The column under the marks is left
       shaded; the volume is in the HS code table's TOTAL CBM. */
    R([1, "", "lr g"], [2, "", CHA_HELD], [1, "KGS", "lrb b c g"]),
    R([1, "", "lr g"], [2, "", CHA_HELD], [1, "GROSS WEIGHT", "lrt b c g"]),
    R([1, "", "lr g"], [2, "", CHA_HELD], [1, gross.toFixed(3), "lr c"]),
    R([1, "", "lr g"], [2, "", CHA_HELD], [1, "KGS", "lrb b c g"]),
    R([1, "", "lr g"], [2, "", CHA_HELD], [1, "NET WEIGHT", "lrt b c g"]),
    R([1, "", "lr g"], [2, "", "lr"], [1, net.toFixed(3), "lr c"]),
    R([1, "", "lr g"], [2, "", "lr"], [1, "KGS", "lrb b c g"]),
    "table",
    R([1, "", "lr g"], [2, "", "lr"], [1, "DIMENSION OF CTN", "lrt b c g"]),
    R([1, "", "lr g"], [2, "", "lr"], [1, a.dims || "", "lr c"]),
    R([1, "", "lr g"], [2, "", "lr"], [1, "", "lrb c g"]),
    ...filler,
    H(24.75, [1, "", "lrb g"], [2, "", "lrb g"], [1, "", "lrb c g"]),
    R([1, "TOTAL NO OF PACKAGES", "lr b g"], [2, "SOB STAMPED AND DATE", "lrt b c g"],
      [1, "FREIGHT", "lr b c g"]),
    R([1, String(sum(rows, "boxes")), "lr c"], [2, "", "lr g"], [1, a.freightTerms, "lr c g"]),
    R([1, "", "lrb g"], [2, "", "lrb g"], [1, "", "lrb g"]),
  ];
  return form.flatMap((r) => (r === "table" ? table : [{ ...r, cells: siSpread(r.cells) }]))
    .map(({ wide, ...r }) => r);
}

/* ============================================================================
   27 · Declaration of verified gross mass — what the exporter signs to say what
   the loaded container weighs (Docs/Jaikvin Process/Numbering/27-VGM.pdf).

   It is one of the letter-paper declarations, like 13 to 16: their printed
   letterhead, a heading, a ruled table of fifteen numbered particulars, and the
   signature block and notes under it.

   Four of those particulars are not facts about the shipment at all but about
   the weighing — the line's booking number, the tare stamped on that container's
   door, the weighbridge slip and the time it was weighed. None is recorded
   here, and a verified gross mass is a legally declared weighed figure, so they
   are left for whoever has the weighbridge ticket in hand rather than worked
   out from an assumed tare.                                                 */

/* The weighbridge they use, as their form prints it. */
export const VGM_BRIDGE = ["CLM10072551", "SHRI NARAYAN WEIGH BRIDGE",
  "SARVE NO. 127/2, VILLAGE KHOPTE,  POST", "KOPROLI,TAL. URAN.", "DIST-RAIGAD"];

/* The notes at the foot, theirs verbatim. */
export const VGM_NOTES = ["*Indicates mandatory fields",
  "**Shippers not having IEC no. CIN No. may provide information as follows:",
  "Company - PAN NO.", "Individuals", "Indian National - AADHAR No",
  "Foreign National - PASSPORT No & Country of issue of passport."];

export const VGM_MAX = "30480 Kgs per Container";

/* Their form dates the weighing and the signature with slashes. */
export const slashDate = (s) => ddmm(s).replace(/\./g, "/");

/* Item 7, the container's size, as their form answers it — "1x20’FCL" for
   the twenty-foot box every shipment went in until the size was asked
   (V-7.17.0). */
const VGM_BOX = { 20: "1x20’FCL", 40: "1x40’FCL", "40HC": "1x40’HC FCL", LCL: "LCL" };
export const vgmBox = (ship) => VGM_BOX[containerSize(ship)];

/* The fifteen particulars, as [serial, what is asked, what is answered]. A
   serial ending in a star is one the form marks mandatory. */
export function vgm27Rows(ctx) {
  const E = ctx.EXPORTER, s = ctx.inv.ship || {};
  return [
    ["1*", "Booking No.", s.bookingNo || ""],
    ["2*", "Name of the shipper", E.name || ""],
    ["3*", "Shipper Registration /License no.( IEC No/CIN No)**", E.iec || ""],
    ["4*", "Name and designation of official of the shipper authorized to sign document",
      `${SIGNATORY} – Proprietor`],
    ["5*", "24 x 7 contact details of authorized official of shipper", E.tel || ""],
    ["6*", "Container No.", s.container || ""],
    ["7*", "Container Size ( TEU/FEU/other) 20' or 40'", vgmBox(s)],
    ["8*", "Maximum permissible weight of container as per the CSC plate", VGM_MAX],
    ["9*", "Weighbridge registration no. & Address of Weighbridge", VGM_BRIDGE.join("\n")],
    ["10*", "Weighing Method (Method-1 /Method-2)", "METHOD-2"],
    /* The verified mass and the time of weighing come off the weighbridge
       ticket, so both are left blank for it. */
    ["11*", "Verified Gross Mass of the Container (with unit of measure KG / MT / LBS)", ""],
    ["12*", "Date and time of weighing", ""],
    ["13*", "Weighing Slip No.", ""],
    ["14", "Type (Normal/Reefer/Hazardous/FLAT RACK/OPEN TOP)", "NORMAL"],
    ["15", "If Hazardous  UN NO.IMDG class", "NON HAZ"],
  ];
}

/* Who signs it and when — the block under the table. */
export const vgm27Sign = (ctx) => [
  ["Name", SIGNATORY.toUpperCase()],
  ["Designation", "PROPRIETOR"],
  ["Date", slashDate(ctx.inv.ship?.blDate || ctx.inv.date)],
  ["SEAL/STAMP", ""],
];

/* ============================================================================
   29 · E-way bill, export leg — the goods moving from the factory to the port
   (Docs/Jaikvin Process/Numbering/29-Eway Bill Format for Export (Sales).pdf).

   Where 10 is the portal's entry form for the inward leg, this is the bill the
   portal prints once the outward one has been raised: five numbered sections in
   ruled boxes. The number, the date it was generated, how long it is valid and
   the distance are the portal's own — it works them out when the bill is raised
   — so those boxes are ruled and left, and everything the exporter supplies is
   filled in. Printed this way it is both what to key in and what to check the
   portal's copy against.                                                    */

const EWX_ALIGN = { c: "center", r: "right", l: "left" };

export function ewxStyle(spec) {
  const [edges, ...flags] = String(spec).split(" ");
  const align = flags.map((f) => EWX_ALIGN[f]).find(Boolean);
  return {
    font: flags.includes("t") ? "refb11" : flags.includes("b") ? "ref9b" : "ref9",
    border: edges === "-" ? false : edges,
    /* Everything in their four blocks stands centred in the row, wrapped
       labels included — the rows are deep enough to hold two lines. */
    ...(flags.includes("w") ? { wrap: true } : {}),
    valign: "center",
    ...(align ? { align } : {}),
  };
}

export const ewxClass = (spec) => chaClass(spec);

/* Twelve columns, even but for the two the addresses need. */
export const EWX_BASE = [7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7];

export const EWX_W = EWX_BASE.map((w) => Math.round(w * PKD_SCALE * 1e6) / 1e6);

/* The goods as the portal lists them: a line per HSN, the pieces under it, what
   they come to in rupees at the invoice's own rate, and the rate of tax. */
export function ewxGoods(ctx, rows) {
  const ex = exRate(ctx);
  const by = new Map();
  rows.forEach((r) => {
    /* A line per HSN and rate: two suppliers of one HSN can be taxed at
       different rates (Setup → Suppliers → GST %). */
    const hsn = String(r.it.hsn || "").trim() || "—";
    const rate = gstFor(ctx, r.it, r.supId);
    const k = `${hsn}|${rate}`;
    if (!by.has(k)) by.set(k, { hsn, rate, names: [], pieces: 0, taxable: 0 });
    const g = by.get(k);
    const name = bandOf(r.it);
    if (!g.names.includes(name)) g.names.push(name);
    g.pieces += r.pieces;
    g.taxable += r.fobTotal * ex;
  });
  return [...by.values()].map((g) => ({ ...g, rate: Math.round(g.rate * 10000) / 100 }));
}

/* One bill per factory the goods leave from (V-7.13.0), as the inward bills
   (10) are raised one per supplier: each carries that factory's goods, at the
   value they are sold at, from its own gate to the port. */
export function ewx29Groups(ctx) {
  const by = new Map();
  L(ctx).forEach((r) => { if (!by.has(r.supId)) by.set(r.supId, []); by.get(r.supId).push(r); });
  return [...by.entries()].map(([sid, rows]) => ({ sid, sp: supFor(ctx, sid), rows }));
}

export function ewx29Rows(ctx, rows = L(ctx)) {
  const E = ctx.EXPORTER, b = ctx.buyer, s = ctx.inv.ship || {};
  const R = (...cells) => ({ cells });
  const goods = ewxGoods(ctx, rows);
  const taxable = goods.reduce((a, g) => a + g.taxable, 0);
  // Under LUT (V-7.14.0) the rate is stated and no IGST is charged.
  const igst = lutOn(ctx) ? 0 : goods.reduce((a, g) => a + g.taxable * g.rate / 100, 0);
  /* The goods leave the factory that made them. One supplier and the bill names
     it; several and it names the exporter, whose invoice the movement is on. */
  const sups = [...new Set(rows.map((r) => r.supId))].map((id) => supFor(ctx, id));
  const from = sups.length === 1 ? sups[0] : null;
  const dispatch = from
    ? [from.name || "", from.addr || "", [from.place, from.state, from.pin].filter(Boolean).join(", ")]
    : [E.name || "", ...wrapTo(E.addr, 44, 2)];
  const to = ewShipTo(ctx);
  const ship = [to.name, to.addr, `${to.place},${to.state}-${to.pin}`.toUpperCase()];
  const band = (t) => R([12, t, "lrtb b"]);
  const money = (n) => num(n, 2);

  return [
    R([12, "e-Way Bill", "- t"]),
    band("1. E-WAY BILL Details"),
    R([4, "eWay Bill No: ", "lrt"], [4, "Generated Date: ", "lrt"],
      [4, `Generated By: ${E.gstin || ""}`, "lrt"]),
    R([4, "", "lrb"], [4, "", "lrb"], [4, "Valid Upto: ", "lrb"]),
    R([4, "Mode: Road", "lrtb"], [4, "Approx Distance: ", "lrtb"], [4, "", "lrtb"]),
    R([4, "Type: Outward - Export", "lrtb w"],
      [4, `Document Details: Tax Invoice - ${ctx.inv.invoiceNo || ""} - ${slashDate(ctx.inv.date)}`, "lrtb w"],
      [3, "Transaction type: Combination of 2 and 3", "lrtb w"], [1, "Portal: 1", "lrtb"]),
    band("2.Address Details"),
    R([6, "From", "lrtb b"], [6, "To", "lrtb b"]),
    R([6, `GSTIN : ${E.gstin || ""}`, "lrt"], [6, "GSTIN : URP", "lrt"]),
    R([6, (E.name || "").toUpperCase(), "lr"], [6, (b.name || "").toUpperCase(), "lr"]),
    R([6, "MAHARASHTRA", "lr"], [6, "OTHER COUNTRIES", "lr"]),
    R([6, ":: Dispatch From ::", "lr"], [6, ":: Ship To ::", "lr"]),
    ...Array.from({ length: 3 }, (_, i) => R(
      [6, (dispatch[i] || "").toUpperCase(), i === 2 ? "lrb w" : "lr w"],
      [6, (ship[i] || "").toUpperCase(), i === 2 ? "lrb w" : "lr w"],
    )),
    band("3. Goods Details"),
    R([2, "HSN Code", "lrtb b w c"], [4, "Product Name & Desc.", "lrtb b w c"],
      [2, "Quantity", "lrtb b w c"], [2, "Taxable Amount Rs.", "lrtb b w c"],
      [2, "Tax Rate (C+S+I+Cess+Cess Non.Advol)", "lrtb b w c"]),
    ...goods.map((g) => R(
      [2, g.hsn, "lrtb c"], [4, g.names.join(" & "), "lrtb w"],
      [2, `${num(g.pieces, 2)} PCS`, "lrtb c"], [2, money(g.taxable), "lrtb r"],
      [2, `NE+NE+${g.rate.toFixed(3)}+NE+0.00`, "lrtb c w"],
    )),
    R([2, "Tot. Tax'ble Amt", "lrtb b w c"], [1, "CGST Amt", "lrtb b w c"],
      [1, "SGST Amt", "lrtb b w c"], [2, "IGST Amt", "lrtb b w c"],
      [1, "CESS Amt", "lrtb b w c"], [2, "CESS Non.Advol Amt", "lrtb b w c"],
      [1, "Other Amt", "lrtb b w c"], [2, "Total Inv.Amt", "lrtb b w c"]),
    R([2, money(taxable), "lrtb c"], [1, "0.00", "lrtb c"], [1, "0.00", "lrtb c"],
      [2, money(igst), "lrtb c"], [1, "0.00", "lrtb c"], [2, "0.00", "lrtb c"],
      [1, "0.00", "lrtb c"], [2, money(taxable + igst), "lrtb c"]),
    band("4. Transportation Details"),
    R([6, "Transporter ID & Name : ", "lrtb"],
      [6, `Transporter Doc. No & Date : ${slashDate(ctx.inv.date)}`, "lrtb"]),
    band("5. Vehicle Details"),
    R([1, "Mode", "lrtb b w c"], [3, "Vehicle / Trans Doc No & Dt.", "lrtb b w c"],
      [2, "From", "lrtb b w c"], [2, "Entered Date", "lrtb b w c"],
      [2, "Entered By", "lrtb b w c"], [1, "CEWB No. (If any)", "lrtb b w c"],
      [1, "Portal", "lrtb b w c"]),
    R([1, "Road", "lrtb c"], [3, "", "lrtb"],
      [2, (from?.place || "").toUpperCase(), "lrtb c"], [2, "", "lrtb c"],
      [2, E.gstin || "", "lrtb c"], [1, "-", "lrtb c"], [1, "1", "lrtb c"]),
  ];
}

/* ============================================================================
   28 · Cost sheets — what the exporter shows the chamber so it can issue the
   certificate of origin (Docs/Jaikvin Process/Numbering/28-Cost-Sheets.xlsx).

   Their workbook is one sheet per factory: what that factory made, what it was
   bought for, what it cost to process and what it is being exported at. So this
   is one sheet per supplier on the invoice, in the order the packing list runs
   them, on white (their grey ground left off, V-7.13.0) under the same printed
   letterhead the suppliers' details (23) carries.

   The four figures under the FOB price are the costing the app already keeps
   (35): what was paid the factory, the cartons the goods travel in, and the
   overhead and profit that make up the rest. They add to the FOB exactly, which
   is what the chamber checks. Their own copy splits the last two on a ratio of
   their own; taking the app's keeps the cost sheet and the costing report
   saying the same thing about the same shipment.                            */

export const CS_BASE = [6.7109375, 9.140625, 9.140625, 10.28515625, 9.140625, 9.140625,
  9.140625, 9.140625, 9.140625, 9.140625, 10.28515625, 9.140625];

export const CS_W = CS_BASE.map((w) => Math.round(w * PKD_SCALE * 1e6) / 1e6);

export const CS_COL = CS_BASE.map((w) => Math.round(w * 5.5276 * 12700));

export const CS_ROW = Math.round(15 * 12700);

export const CS_HEAD = 7;

/* The letterhead where their drawing stands it: the address in its own ruled
   box from A into I, the mark in the box beside it, ending in J with the
   summary box below (V-7.18.5 — it was wider than that, and unframed). The
   address is a picture of their text, so it keeps its shape and is ranged
   right inside the box, as the text is in theirs. */
export const CS_PLACE = (() => {
  const at = (col, colOff, row, rowOff, toCol, toOff, toRow, toRowOff) =>
    rectOf({ col, colOff, row, rowOff, to: { col: toCol, colOff: toOff, row: toRow, rowOff: toRowOff } }, CS_COL, CS_ROW);
  const frame = at(0, 66675, 0, 95250, 8, 12700, 6, 38100);
  const box = at(8, 41275, 0, 85725, 9, 587375, 6, 38100);
  const mark = at(8, 161925, 0, 171450, 9, 447675, 5, 114300);
  const pad = 28575;
  const cx = Math.min(frame.cx - pad * 2, Math.round((frame.cy - pad * 2) * ADDR_ASPECT));
  const cy = Math.round(cx / ADDR_ASPECT);
  return {
    frame, box, mark,
    addr: { x: frame.x + frame.cx - pad - cx, y: frame.y + Math.round((frame.cy - cy) / 2), cx, cy },
  };
})();

/* The raw material every one of these goods is moulded or extruded from. Their
   sheet names it once, against the chapter heading it is imported under. */
export const CS_MATERIAL = { name: "POLYPROPYLENE", origin: "INDIA", hs: "3902", unit: "PCS" };

const CS_ALIGN = { c: "center", r: "right", l: "left" };

export function csStyle(spec) {
  const [edges, ...flags] = String(spec).split(" ");
  const align = flags.map((f) => CS_ALIGN[f]).find(Boolean);
  return {
    font: flags.includes("b") ? "calb" : "cal",
    border: edges === "-" ? false : edges,
    /* Everything in their four blocks stands centred in the row, wrapped
       labels included — the rows are deep enough to hold two lines. */
    ...(flags.includes("w") ? { wrap: true } : {}),
    valign: "center",
    ...(align ? { align } : {}),
  };
}

export const csClass = (spec) => chaClass(spec);

/* One factory's costing, as the client's cost sheets work it
   (Docs/Jaikvin Process/Numbering/28-Cost-Sheets.xlsx): what the goods realise
   in rupees (F15), the indigenous raw materials — what they were bought for
   (F18) — the direct cost of processing as the supplier's % of those (F20 =
   F18 × n / 100; Setup → Suppliers → Direct processing cost %, V-7.18.3), and
   the overhead and profit that make up the difference (F22 = F15 − F18 − F20).
   A supplier with no % set costs 0 here and `pctSet` is false, so the sheet
   says so instead of printing a made-up figure (it was boxes × ₹16). */
export function csCosting(ctx, arr, sp) {
  const ex = exRate(ctx);
  const fob = sum(arr, "fobTotal") * ex;
  const purchase = sum(arr, "valTotal");
  const raw = sp?.processingPct;
  const pctSet = raw != null && raw !== "" && Number.isFinite(Number(raw)) && Number(raw) >= 0;
  const pct = pctSet ? Number(raw) : 0;
  const direct = (purchase * pct) / 100;
  return { fob, purchase, pct, pctSet, direct, overhead: fob - purchase - direct };
}

/* One sheet's worth of the form, for one factory. */
/* "KP/26-27/0412 DT 02.05.2026" — the supplier's invoice in the cost sheet's
   "BE / invoice No & Date" column. */
const csInvoice = (ctx, sp) => {
  const { no, date } = supInvoiceOf(ctx, sp?.id);
  return no ? `${no}${date ? ` DT ${date}` : ""}` : "";
};

export function cs28Rows(ctx, sp, arr) {
  const R = (...cells) => ({ cells });
  const H = (h, ...cells) => ({ cells, h });
  const c = csCosting(ctx, arr, sp);
  const money = (n) => `₹ ${num(n, 2)}`;
  const hsn = [...new Set(arr.map((r) => hsnText(r.it)).filter(Boolean))].join(", ");
  const goods = packingGoods(PL_BANDS
    .filter(([k]) => arr.some((r) => familyOf(r.it) === k))
    .map(([key]) => ({ key })));
  // Two lines to a box, as their sheet rules them: the label over its second
  // line, and the figure against the first.
  const pair = (a, b, v, v2 = "") => [
    R([5, a, "lrt g"], [5, v, "lrt l g"], [2, "", "- g"]),
    R([5, b, "lrb g"], [5, v2, "lrb l g"], [2, "", "- g"]),
  ];
  const head = (title) => [
    R([1, "No", "lrt g"], [2, "Name of Materials", "lrt g"], [1, "Country of", "lrt g"],
      [1, "HS", "lrt g"], [2, "BE / invoice No", "lrt g"], [1, "Per Unit", "lrt g"],
      [2, "Quantity used", "lrt g"], [2, "Value of material", "lrt g"]),
    R([1, "", "lr g"], [2, "Used", "lr g"], [1, "Origin", "lr g"], [1, "Code", "lr g"],
      [2, "& Date", "lr g"], [1, "", "lr g"], [2, "in the Finished", "lr g"], [2, "used in the", "lr g"]),
    R([1, "", "lrb g"], [2, "", "lrb g"], [1, "", "lrb g"], [1, "", "lrb g"], [2, "", "lrb g"],
      [1, "", "lrb g"], [2, "Product", "lrb g"], [2, "Finished Product", "lrb g"]),
  ];
  const blank = () => R([1, "", "lrtb g"], [2, "", "lrtb g"], [1, "", "lrtb g"], [1, "", "lrtb g"],
    [2, "", "lrtb g"], [1, "", "lrtb g"], [2, "", "lrtb g"], [2, "", "lrtb g"]);

  return [
    ...Array.from({ length: CS_HEAD }, () => ({ cells: [[12, "", "- g"]], h: 15, lh: 1 })),
    // Centred over the summary box (A to J), as theirs is, not over the page.
    R([10, "COST SHEET", "- c g"], [2, "", "- g"]),
    R([10, "(For Certificate of Origin to be issued to Manufacturer Exporter or Merchant Exporter)", "- c g"], [2, "", "- g"]),
    R([12, "", "- g"]),
    R([1, "Inv No", "- g"], [4, ctx.inv.invoiceNo || "", "-"], [1, "Date", "- g"],
      [4, ddmm(ctx.inv.date), "- l"], [2, "", "- g"]),
    R([12, "", "- g"]),
    R([5, "Name of the Finished Product", "lrtb g"], [5, goods, "lrtb g"], [2, "", "- g"]),
    R([5, "HS Code of the Product", "lrtb g"], [5, hsn, "lrtb l g"], [2, "", "- g"]),
    R([5, "FOB Price / Ex-Work Price of Product", "lrtb g"], [5, money(c.fob), "lrtb l"], [2, "", "- g"]),
    ...pair("1. Value of imported / undetermined : Origin", "    raw material", "NIL"),
    ...pair("2. Value of indigenous Raw Materials :", "", money(c.purchase)),
    ...pair("3. Direct Cost of Processing", "", money(c.direct),
      c.pctSet ? "" : "Not set — Setup → Suppliers → Direct processing cost %"),
    ...pair("4. Overhead & Indirect Cost of Processing", "    Including Profit", money(c.overhead)),
    // The box closes at its own right edge, J.
    R([10, "", "t g"], [2, "", "- g"]),
    R([12, "(A) Details of Raw Materials of Imported / Undetermined Origin", "- g"]),
    R([12, "", "- g"]),
    ...head(),
    blank(),
    R([1, "", "lrtb g"], [11, "NOT APPLICABLE", "lrtb c g"]),
    blank(),
    R([12, "", "t g"]),
    R([8, "", "- g"], [2, "TOTAL", "- g"], [2, "", "b g"]),
    R([12, "", "- g"]),
    R([12, "(B) Details of Raw Materials of Indian Origin", "- g"]),
    R([12, "", "b g"]),
    ...head(),
    /* The factory's own invoice for the material — its number and date as
       step 1 of the shipment details records them (V-7.12.0); ruled and left
       blank until they are. */
    R([1, "1", "lrtb c g"], [2, CS_MATERIAL.name, "lrtb g"], [1, CS_MATERIAL.origin, "lrtb g"],
      [1, CS_MATERIAL.hs, "lrtb c g"], [2, csInvoice(ctx, sp), "lrtb w"], [1, CS_MATERIAL.unit, "lrtb g"],
      [2, "100%", "lrtb c g"], [2, money(c.purchase), "lrtb l"]),
    blank(),
    blank(),
    R([12, "", "t g"]),
    R([8, "", "- g"], [2, "TOTAL", "- g"], [2, money(c.purchase), "b l g"]),
    R([12, "", "- g"]),
    R([9, "Calculation of RVC/QVC/AIFTA Content as per the requirment of FTA / PTA / CEPA :", "- g"],
      [3, "", "b g"]),
    R([12, "", "- g"]),
    H(15, [12, "Seal", "- r"]),
    H(15, [12, "Stamp", "- r"]),
  ];
}

/* A cost sheet per factory on the invoice, in the order the packing list runs
   them. */
export function cs28Docs(ctx) {
  const lines = L(ctx), bySup = new Map();
  lines.forEach((x) => { if (!bySup.has(x.supId)) bySup.set(x.supId, []); bySup.get(x.supId).push(x); });
  return [...bySup.entries()].map(([sid, arr]) => {
    const sp = supFor(ctx, sid);
    return { supplierId: sid, code: sp.code || String(sid), name: sp.name || String(sid), rows: cs28Rows(ctx, sp, arr) };
  });
}

/* ============================================================================
   30 · Letter to the buyer — what goes out with the scanned documents once the
   container has sailed (Docs/Jaikvin Process/Numbering/30-Letter to Buyer.xlsx).

   A letter rather than a form: their printed letterhead across the head of it,
   the buyer's address, one ruled line describing the shipment, the enclosures
   numbered, the remittance asked for, and the signature and stamp at the foot.
   The last two are the client's own scans, which is why this paper is signed
   where the rest are left blank for a wet signature.                        */

/* Their seventeen columns. The sixth and seventh are the same width and their
   file states them as one range, which is easy to read as a single column —
   do that and everything from the sixth rightwards sits a column out of place,
   and the last of them takes the width of the sheet's default instead. */
export const LTB_BASE = [3.15, 2.29, 5.14, 7, 5.14, 2.86, 2.86, 3, 4, 3, 12.57,
  7.29, 10.57, 15.14, 9, 9.42, 12];

export const LTB_W = LTB_BASE.map((w) => Math.round(w * PKD_SCALE * 1e6) / 1e6);

export const LTB_COL = LTB_BASE.map((w) => Math.round(w * 5.5276 * 12700));

export const LTB_ROW = Math.round(15 * 12700);

export const LTB_HEAD = 7;

export const LTB_PLACE = letterheadOver(LTB_ROW, LTB_HEAD);

/* Where the signature and the stamp go: four rows deep at the foot, the block
   against the left margin and the stamp a little to the right of it, as the
   client signs and stamps their own copy. */
export const LTB_SIGN_CX = 2522080;
export const LTB_STAMP_CX = 735840;

/* The credit the buyer is given — their letter asks for the remittance thirty
   five days after the container sails, and names the day of the week it falls
   on so the buyer can diarise it. */
export const LTB_CREDIT_DAYS = 35;

/* Where the money goes. Their letter prints the branch, the SWIFT and the IFSC
   with the account, none of which the shipment record carries. */
export const LTB_BANK = {
  line1: "HDFC BANK LTD, Ghatkopar E Branch, Mumbai - SWIFT - HDFCINBBXXX , IFSC CODE: HDFC0000118",
  line2: "for credit to :Jaikvin Global, Mumbai A/C No. 50200050724100.",
};

/* The papers that travel with the letter, in the order it lists them. The first
   two carry the numbers and dates of the invoice and the bill of lading. */
export const LTB_ENCLOSURES = ["Packing List", "Packaging Declaration",
  "Container Weight Declaration (CWD)", "Certificate of Origin"];

/* By air there is no container to declare; the forwarder's freight
   certificate goes in its place (Docs/JG_Air_Docs/Original Documents Letter.xlsx). */
export const LTB_ENCLOSURES_AIR = ["Packing List", "Packaging Declaration",
  "Freight Certificate", "Certificate of Origin"];

/* "Malaysia Airlines" — the airline as a letter names it, not in capitals. */
// Title case, keeping the short trade abbreviations (PP, PA, MxM) in capitals.
const titleCase = (t) => String(t || "").toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase())
  .replace(/\b(Pp|Pa|Hdp)\b/g, (m) => m.toUpperCase());

const LTB_ALIGN = { c: "center", r: "right", l: "left" };

export function ltbStyle(spec) {
  const [edges, ...flags] = String(spec).split(" ");
  const align = flags.map((f) => LTB_ALIGN[f]).find(Boolean);
  return {
    // Typed in Calibri 11, as their letter is (Numbering/30, V-7.13.0).
    font: flags.includes("b") ? "calb" : "cal",
    border: edges === "-" ? false : edges,
    /* Everything in their four blocks stands centred in the row, wrapped
       labels included — the rows are deep enough to hold two lines. */
    ...(flags.includes("w") ? { wrap: true } : {}),
    valign: "center",
    ...(align ? { align } : {}),
  };
}

export const ltbClass = (spec) => chaClass(spec);

/* The remittance date and the day it falls on. */
export function ltbDue(ctx) {
  const s = ctx.inv.ship || {};
  const sailed = s.blDate || ctx.inv.date;
  if (!sailed) return { day: "", date: "" };
  const d = new Date(sailed);
  d.setDate(d.getDate() + LTB_CREDIT_DAYS);
  return { day: d.toLocaleDateString("en-US", { weekday: "long" }), date: ddmm(d) };
}

/* What the air letter calls the packages: "Cartons" or "Bundles" when they are
   all one kind, "Packages" when they are a mix. */
const airPackKind = (rows) => {
  const { cartons, bundles } = packageCounts(rows);
  return cartons && bundles ? "Packages" : bundles ? "Bundles" : "Cartons";
};

export function ltb30Rows(ctx) {
  const E = ctx.EXPORTER, b = ctx.buyer, s = ctx.inv.ship || {};
  const rows = L(ctx);
  const R = (...cells) => ({ cells });
  const GAP = { cells: [[17, "", "-"]] };
  const bAddr = addrLines({ addr: b.addr });
  const due = ltbDue(ctx);
  const air = airOf(ctx);
  const total = sum(rows, "fobTotal");
  // Sold CFR by air, the invoice line splits into the FOB and the freight.
  const split = air && !air.fob && air.freight ? air.freight : 0;
  const money = (n) => usd(n).replace(/^\$\s*/, "");
  const terms = air ? air.terms : String(s.terms || "").trim().toUpperCase() || "FOB MUMBAI";
  const orders = poHeaderList(ctx);
  const poLines = Object.keys(citedOrders(ctx)).length > 1 ? wrapTo(orders, 92, 2) : [orders];

  return [
    ...Array.from({ length: LTB_HEAD }, () => ({ cells: [[17, "", "-"]], lh: 1 })),
    /* Their own letter number and its date (Docs/JG_Air_Docs/Original Documents
       Letter.xlsx), as typed on the shipment — or left to be written in. */
    R([17, airLetterHead(ctx, "ltb")[0], "-"]),
    R([17, airLetterHead(ctx, "ltb")[1], "- l"]),
    GAP,
    R([17, `Messrs. ${b.brand || b.name || ""},`, "- l"]),
    ...[bAddr[0], bAddr[1], b.country ? `(${b.country})` : ""]
      .filter(Boolean).map((line) => R([17, line, "- l"])),
    /* The buyer's own contact is not kept here, so the line is printed for it
       to be written on. */
    R([3, "Kind Attn :", "-"], [14, "", "- l"]),
    GAP,
    /* By air the letter names the kind of package and the goods the way the
       buyer's papers do — "10 Cartons  PP Extruded Pipes" (Docs/JG_Air_Docs/
       Original Documents Letter.xlsx). */
    air
      ? R([2, "Ref :", "-"], [2, "Shipment of ", "-"], [1, String(sum(rows, "boxes")), "b c"],
        [3, airPackKind(rows), "-"], [9, titleCase(buyerGoods(packingBands(ctx, true))), "b"])
      : R([2, "Ref :", "-"], [2, "Shipment of ", "-"], [1, String(sum(rows, "boxes")), "b c"],
        /* The line after the packages is ruled and left for the goods to be
           written in (V-7.13.0). */
        [3, "Packages", "-"], [9, "", "b"]),
    /* The line the container sails with is not kept here either, so that box is
       ruled and left the way their own copy rules it. */
    air
      ? R([1, "", "-"], [2, "per", "-"],
        [14, [titleCase(air.airline), air.flights ? `Flight No ${air.flights}` : ""].filter(Boolean).join(" "), "b"])
      : R([1, "", "-"], [2, "per", "-"], [7, s.vessel || "", "b"], [1, "Ship of", "t"],
        [1, "", "tb"], [2, "Ship Sailed on ", "t"],
        [2, s.blDate ? ddmm(s.blDate) : "", "tb l"], [1, "", "-"]),
    /* The air letter does not list the orders (Docs/JG_Air_Docs). By sea, more
       than one order runs on to a second ruled line, as their letter has it
       (Numbering/30, V-7.13.0). */
    ...(air ? [] : poLines.map((line, i) => R([4, i ? "" : "Your PO Nos", "-"], [13, line, "b"]))),
    GAP,
    R([17, "With reference to the above, hope you must have received our E-mail of this date, giving full shipment details.", "- l"]),
    GAP,
    R([17, "Enclosed please find herewith the following Scanned Documents duly signed:", "- l"]),
    GAP,
    R([1, "1", "-"], [7, `Our Invoice No : ${ctx.inv.invoiceNo || ""}`, "-"],
      /* The amount ruled under itself alone, and the terms of delivery after it,
         typed plain — "for US$ 562.50 FOB MUMBAI" (V-7.13.0). */
      [1, "Dt", "-"], [2, ddmm(ctx.inv.date), "b l"], [1, "for US$", "-"],
      [1, money(total - split), "b l"], [4, split ? "" : terms, "-"]),
    ...(split ? [R([1, "", "-"], [16, `FOB MUMBAI + US$ ${money(split)} FREIGHT CHARGES = US$ ${money(total)} TOTAL ${air.terms} VALUE.`, "b"])] : []),
    air
      ? R([1, "2", "-"], [2, "AWB No. ", "-"], [5, air.awbNo, "b l"], [1, "Dt", "-"],
        [2, air.awbDate ? ddmm(air.awbDate) : "", "b l"], [6, "", "-"])
      : R([1, "2", "-"], [2, "B/L No. ", "-"], [5, s.blNo || "", "b l"], [1, "Dt", "-"],
        [2, s.blDate ? ddmm(s.blDate) : "", "b l"], [6, "", "-"]),
    ...(air ? LTB_ENCLOSURES_AIR : LTB_ENCLOSURES).map((t, i) => R([1, String(i + 3), "-"], [16, t, "-"])),
    GAP,
    R([17, "We hope you will find the above in order.", "-"]),
    GAP,
    // Their air letter asks for no dated remittance — the draft is at sight.
    ...(air ? [] : [
      R([17, `Kindly arrange the remittance on ${due.day} ${due.date} (Shipment Date + ${LTB_CREDIT_DAYS} Days).`, "-"]),
      GAP]),
    R([17, `Remittance to ${LTB_BANK.line1}`, "-"]),
    R([17, LTB_BANK.line2, "- b"]),
    GAP,
    R([17, "Please advice the remittance details upon doing so enabling us to check with our bankers.", "-"]),
    GAP,
    R([17, "Hope you will receive the consignment in good order and will open out your entire satisfaction.", "-"]),
    GAP,
    R([17, "Assuring you for our best services at all times.", "-"]),
    GAP,
    R([17, "Thanking You,", "-"]),
    GAP,
    R([17, "Yours Faithfully,", "-"]),
    // The four rows the signature and the stamp stand over.
    ...Array.from({ length: 5 }, () => ({ cells: [[17, "", "-"]], sg: 1 })),
    GAP,
    R([2, "Encl :", "-"], [15, "a/a.", "-"]),
  ];
}

/* ============================================================================
   40 · Export bill regularisation — what goes to the bank so it can issue the
   BRC once the money has landed (Docs/Jaikvin Process/Numbering/
   40-Export Bill Regularisation Submission.xlsx).

   A letter on their printed letterhead with four ruled blocks under it — the
   invoice, the shipping bill, the FIRC and the transport documents — and then
   the standing declarations the bank requires: FEMA, OFAC, and the three
   pro-formas that are filled in only if they apply (a buyer/remitter mismatch,
   a remittance more than 270 days late, a reduction in the invoice value).
   Those three are printed with their blanks, as their file prints them: they
   are forms to be completed by hand if the case arises, not statements this
   shipment makes.

   The FIRC's own number, its value date and the amount remitted are the bank's
   to supply — they come back with the remittance — so those boxes are ruled
   and left, as the weighbridge's ticket is on the gross-mass declaration.   */

export const EBR_AD_CODE = "0510001";

/* The account the proceeds are credited to — the same one the letter to the
   buyer asks for the remittance into (30). */
export const EBR_ACCOUNT = "50200050724100";

/* Why the documents are late, as their copy states it. */
export const EBR_DELAY_REASON = "AWAITING PAYMENT";

export const EBR_FEMA = [
  "I / We hereby declare that the above transaction does not involve, and is not designed for the purpose of any ",
  "contravention or evasion of the provisions of the FEMA 1999 or of any rule, regulation, notification, direction or order ",
  "made thereunder. I / We also hereby agree and undertake to give such information / documents as will reasonably",
  "satisfy you about this transaction in terms of the above declaration. I / We also undertake that if I / We refuse to ",
  "comply with any such requirements or make only unsatisfactory compliance therewith, the bank shall refuse in ",
  "writing to undertake the transaction and shall if it has reason to believe that any contravention / evasion is ",
  "contemplated by me / us report the matter to Reserve Bank Of India. *I / We further declare that the undersigned ",
  "has / have the authority to give this declaration and undertaking on behalf of the firm / company.",
];

export const EBR_OFAC = [
  "I / We hereby declare that the above transaction does not involve, and is not designed for the purpose of any",
  "contravention or evasion of the provisions of the OFAC.",
];

export const EBR_MISMATCH = [
  "Export consignment of............ (FCY Amount) vide GR Form / shipping bill no.....… dated …....",
  "The ……………………………………. (description of goods and quantity) was exported to M/s …………………………",
  "(name and country of the buyer). The invoice/ proforma invoice number is ……………..dated …….. (Copy ",
  "enclosed).",
  "We have received the proceeds / advance amount for the above invoice (FIRC number is ..............) from M/s ",
  "……………………… (name of the remitter and country) and not from the buyer due ",
  "to............................................................................... (reasons)",
  "",
  "We declare that the money has been remitted through normal banking channel and request you to kindly ",
  "adjust the export bill ……………vide above invoice number…… against the amount received........(FCY Amount) ",
  "vide your FIRC no. ……dated………. We also confirm that we are in the business of exports for a period of more ",
  "than six months.",
  "",
  "We also indemnify you against any possible loss arising due to whatsoever reasons in processing this ",
  "transaction.",
];

export const EBR_270 = [
  "This is to inform that We have received funds from consignee after 270 days due to___________",
  "________________________________(reason) whereas ship on board date is _______________",
  "",
  "Details of invoices are as below--",
];

export const EBR_REDUCTION = [
  /* One line in their file, set to justify, so it overflows into the blank row
     beneath it. Typed as the two lines it actually prints as, so everything
     under it stands where theirs does. */
  "M/s (exporter)……..requests you to permit reduction in invoice value in respect of Inv No……… drawn by us on",
  "(buyer’s name) ",
  "Inv no. ……", "", "Amount……", "", "Consignee……", "",
  "Shipping bill number…………….", "", "Shipping bill amount …………….", "", "Reduction amount………", "",
  "We hereby declare as follows:", "",
  "1.The reduction does not exceed 25 percent of the invoice value", "",
  "2.It does not relate to export commodities subject to floor price stipulations.", "",
  "3.M/s ……….(exporter)is not on the exporter’s caution list of Reserve Bank of India.", "",
  "4.M/s (exporter) undertakes to surrender proportionate export incentives availed.",
];

const EBR_ALIGN = { c: "center", r: "right", l: "left" };

export function ebrStyle(spec) {
  const [edges, ...flags] = String(spec).split(" ");
  /* The Arial half of the letter is typed plain and left to spill; the Calibri
     declarations under it are set justified, which is what gives them their
     stretched word spacing. */
  const align = flags.map((f) => EBR_ALIGN[f]).find(Boolean)
    || (flags.includes("j") ? "justify" : "");
  /* `m` rules the edges named in the medium weight their invoice table is
     framed in; `u` underlines, as their subject line is (Numbering/40). */
  const medium = flags.includes("m") && edges !== "-"
    && Object.fromEntries([...edges].map((e) => [e, "medium"]));
  return {
    font: flags.includes("j") ? (flags.includes("b") ? "calb" : "cal")
      : flags.includes("b") ? (flags.includes("u") ? "refbu" : "refb") : flags.includes("u") ? "refun" : "ref",
    border: medium || (edges === "-" ? false : edges),
    /* Everything in their four blocks stands centred in the row, wrapped
       labels included — the rows are deep enough to hold two lines. */
    ...(flags.includes("w") ? { wrap: true } : {}),
    valign: "center",
    ...(align ? { align } : {}),
  };
}

export const ebrClass = (spec) => chaClass(spec);

/* Their paper is the declaration's (21) — the same ten columns, the same
   letterhead across the head of it. */
export const EBR_BASE = [PKD_DEFAULT_W, PKD_DEFAULT_W, PKD_DEFAULT_W, 10.7109375, 10.28515625,
  10.42578125, 10.42578125, PKD_DEFAULT_W, PKD_DEFAULT_W, PKD_DEFAULT_W];

export const EBR_W = EBR_BASE.map((w) => Math.round(w * PKD_SCALE * 1e6) / 1e6);

export const EBR_HEAD = 8;

/* Where the three pieces of the letterhead sit on this paper, corner to corner
   as their file draws them: the address across A to H, the mark's frame from
   there to J, and the globe inside it. */
export const EBR_HEAD_PLACE = headPlace({
  addr: { col: 0, colOff: 66675, row: 0, rowOff: 95250, to: { col: 7, colOff: 200025, row: 7, rowOff: 47625 } },
  box: { col: 7, colOff: 228600, row: 0, rowOff: 85725, to: { col: 9, colOff: 180975, row: 7, rowOff: 47625 } },
  mark: { col: 7, colOff: 371475, row: 1, rowOff: 28575, to: { col: 9, colOff: 47625, row: 6, rowOff: 114300 } },
}, PKD_COL_W, PKD_ROW);

export function ebr40Rows(ctx) {
  const E = ctx.EXPORTER, b = ctx.buyer, s = ctx.inv.ship || {};
  const rows = L(ctx);
  const R = (...cells) => ({ cells });
  const H = (h, ...cells) => ({ cells, h });
  const GAP = { cells: [[10, "", "-"]] };
  /* Their four ruled blocks stand on rows twice the depth of the letter's, and
     the declarations at the end on rows a little deeper again — which is what
     gives the form its spacing. Left to size themselves the rows come out tight
     where a line is short and deep where a label wraps, and the blocks read as
     a squashed copy of the form. */
  const BLOCK = 25.5, DECL = 15, TBL = 15.75;
  const GAPB = { cells: [[10, "", "-"]], h: BLOCK };
  const fob = sum(rows, "fobTotal");
  const money = (n) => Number(n || 0).toFixed(2);
  const dated = (d) => (d ? ddmm(d) : "");
  const party = `MESSRS ${(b.name || "").toUpperCase()}`;
  // A block's heading, then its lines: label, answer, label, answer.
  const head = (t) => H(BLOCK, [10, t, "lrtb b c"]);
  const pair = (k1, v1, k2, v2) => H(BLOCK, [2, k1, "lrtb w"], [3, v1, "lrtb c"], [2, k2, "lrtb w"], [3, v2, "lrtb c"]);
  const wide = (k, v) => H(BLOCK, [2, k, "lrtb w"], [8, v, "lrtb c"]);

  return [
    ...Array.from({ length: EBR_HEAD }, () => ({ cells: [[10, "", "-"]], lh: 1 })),
    R([5, "To,", "-"], [5, dated(s.blDate || ctx.inv.date), "- r"]),
    R([10, "The Branch Manager", "-"]),
    R([10, `${s.bank || "HDFC Bank Ltd,"}`, "-"]),
    R([10, s.bankAddr || "Mumbai", "-"]),
    GAP,
    R([1, "Sub", "- b u"], [9, "Submission of Export Invoices for issuance of BRC", "- b u"]),
    GAP,
    R([10, "Dear Sir / Madam,", "-"]),
    GAP,
    R([10, "Please find below following export documents for processing ", "-"]),
    GAP,
    head("INVOICE DETAILS"),
    pair("Invoice No", ctx.inv.invoiceNo || "", "Invoice Date", dated(ctx.inv.date)),
    pair("Invoice Currency", "US DOLLARS", "Invoice Amount", `$${money(fob)}`),
    H(BLOCK, [3, "Buyer / Consignee Name", "lrtb w"], [7, party, "lrtb c"]),
    GAPB,
    head("SHIPPING BILL DETAILS"),
    pair("Shipping Bill No", s.sbNo || "", "Shipping Bill Date", dated(s.sbDate)),
    pair("Shipping Bill Amount", `$${money(fob)}`, "AD Code", EBR_AD_CODE),
    GAPB,
    head("FIRC DETAILS"),
    /* The FIRC's own number, its date and what was remitted come back from the
       bank with the money, so those boxes are ruled and left. */
    pair("FIRC / Inward No", "", "Value Date of Inward Remittance", ""),
    wide("Remitter Name", party),
    H(BLOCK, [2, "FIRC / Inward Amount", "lrtb w"], [3, "", "lrtb c"], [5, "", "lrtb"]),
    H(BLOCK, [2, "FIRC / Inward Utilise Amount", "lrtb w"], [3, `$${money(fob)}`, "lrtb c"], [5, "", "lrtb"]),
    H(BLOCK, [2, "Balance in FIRC", "lrtb b w"], [3, "", "lrtb c"], [5, "", "lrtb"]),
    GAPB,
    head("TRANSPORT DOCUMENT DETAILS"),
    airOf(ctx)
      ? pair("Shipped on Board Date", dated(s.awbDate), "BL / Airway Bill No", s.awbNo || "")
      : pair("Shipped on Board Date", dated(s.blDate), "BL / Airway Bill No", s.blNo || ""),
    pair("PORT OF LOADING\n(COUNTRY)", s.pol || "", "PORT OF DISCHARGE\n(COUNTRY)",
      (s.finalDest || b.country || "").toUpperCase()),
    GAP,
    R([10, "We request you to process the above bills and issue BRC at your earliest. Charges if any should be debited to our", "-"]),
    R([10, `Current A/c No ${EBR_ACCOUNT}. Please note the documents are submitted after 21 days from the GR/Shipping Bill`, "-"]),
    R([10, `date as ${EBR_DELAY_REASON} (reason for delay in submitting the documents).  We are eligible to export the above`, "-"]),
    R([10, `mentioned goods under the current Foreign Trade Policy in place and our IEC Code is ${E.iec || ""}.`, "-"]),
    GAP,
    R([10, `In case of any queries please contact us on Tel No. ${E.tel || ""} or email us at ${E.email || ""}.`, "-"]),
    GAP,
    /* Their file breaks the page here: the letter and its four blocks come off
       one sheet, and the standing declarations start the next. */
    { cells: [[10, "FEMA DECLARATION", "- b"]], brk: true },
    ...EBR_FEMA.map((t) => R([10, t, "-"])),
    GAP,
    R([10, "OFAC DECLARATION", "- b"]),
    ...EBR_OFAC.map((t) => R([10, t, "-"])),
    GAP,
    R([10, "BUYER REMITTER MISMATCH DECLARATION (IF ANY)", "- b"]),
    ...EBR_MISMATCH.map((t) => R([10, t, "-"])),
    GAP,
    R([10, `For M/s. ${E.name}`, "-"]),
    GAP, GAP, GAP,
    R([10, "Proprietor.", "-"]),
    GAP,
    /* The pro-formas take a sheet of their own: run on under the declarations
       they spill over the foot of the second. */
    { ...H(DECL, [10, "270 Days Delay Declaration for Invoice No.- (If Required)", "- b j"]), brk: true },
    { cells: [[10, "", "- j"]], h: DECL },
    ...EBR_270.map((t) => H(DECL, [10, t, "- j"])),
    { cells: [[10, "", "- j"]], h: TBL },
    /* The five columns their form rules for the invoices the delay covers, with
       the three lines it leaves to write them on. */
    H(45.75, ...["Sr. No.", "Invoice No.", "Our  invoice in CCY", "Your Ref.", "Amount Received in CCY"]
      .map((h) => [2, h, "lrtb j w m"])),
    ...["1", "2", "3"].map((n) => H(TBL, [2, n, "lrtb j m"], ...Array.from({ length: 4 }, () => [2, "", "lrtb j m"]))),
    { cells: [[10, "", "- j"]], h: DECL },
    H(DECL, [10, "You are requested to process this transaction.", "- j"]),
    H(DECL, [10, "For, ________________", "- j"]),
    { cells: [[10, "", "- j"]], h: DECL },
    H(DECL, [10, "Authorized Signatory.", "- j"]),
    { cells: [[10, "", "- j"]], h: DECL },
    H(DECL, [10, "DECLARATION FOR INVOICE REDUCTION:-(IF REQUIRED)", "- b j"]),
    { cells: [[10, "", "- j"]], h: DECL },
    ...EBR_REDUCTION.map((t) => H(DECL, [10, t, "- j"])),
    { cells: [[10, "", "- j"]], h: DECL },
    H(DECL, [10, "Yours truly,", "- j"]),
    H(DECL, [10, "For, ________________", "- j"]),
    { cells: [[10, "", "- j"]], h: DECL },
    H(DECL, [10, "Authorized Signatory.", "- j"]),
  ];
}

/* 36–39 · the balance orders are built in balance.js (V-7.18.0). */

/* ============================================================================
   34 · Container weight declaration — what the road carrier is handed before
   the box is moved (Docs/Jaikvin Process/Numbering/
   34-Container Weight Declaration Form (CWD).docx).

   Not one of the exporter's own papers: it is the Australian statutory form
   their forwarder issues, so it is printed as their file prints it — the title
   over three ruled blocks, the four ways of arriving at a weight, the space the
   declaration is signed in, and the seven notes the form carries. It is on no
   letterhead at all, which is why this one is not built on the letter paper the
   declarations either side of it use.

   Their file is a Word document, so the Word download hands over the .docx the
   builder types rather than one read off the print layout — see `docx` below. */

/* The tare their form declares for the twenty-foot box, in kilograms. It is
   stamped on the container door rather than recorded here, and their own filled
   copy carries this figure, so it stands as the form's own. */
export const CWD_TARE = 2185;

/* The goods, as their form words them — the same three families the proforma
   bands the order into, said in one line. */
export const CWD_COMMODITY = "PP EXTRUDED PIPES , PP & NYLON MOULDED FITTINGS AND CORRUGATED BOXES";

/* The runs of choices their form prints for the carrier to ring. The one that
   applies is marked here rather than left to a pen: what this shipment is comes
   from the same facts document 27 declares — a full twenty-foot box of ordinary
   goods — so the two papers cannot contradict one another. */
export const CWD_STATUS = ["Full", "Empty"];
export const CWD_CARGO = ["General", "Hazardous", "Oversize", "Reefer"];
export const CWD_BOX = ["20ft", "40ft", "40HC", "Other"];
export const CWD_RING = { status: "Full", cargo: "General", box: "20ft", method: 3 };
/* The container type ringed is the size chosen on record packing (V-7.17.0).
   LCL cargo has no box of its own to declare, so nothing is ringed — the
   carrier marks it by hand. The cargo is always General: the office ships no
   hazardous, oversize or reefer goods, and would ring one by hand if it did. */
const CWD_BOX_OF = { 20: "20ft", 40: "40ft", "40HC": "40HC" };
export const cwdRing = (ship) => ({ ...CWD_RING, box: CWD_BOX_OF[containerSize(ship)] || null });

/* The ink their form marks its own instructions in — the "circle where
   applicable" notes and the one over the load box. */
export const CWD_BLUE = "#0070C0";

/* Their form sets each weight as two lines — the figure, and the unit under it. */
export const CWD_UNIT = "Kgs";

/* The four ways of arriving at a weight, theirs verbatim. Their form rings the
   third on the signed copy — the box and what is in it, weighed together, which
   is what the weighbridge ticket behind document 27 certifies. */
export const CWD_METHOD = ["Estimation", "Weighing of Contents",
  "Weighing of Container & Contents", "Weighing of Truck & Container"];

/* The seven notes at the foot, theirs verbatim, and the line the form closes
   on. Note 1 runs to a second line on their sheet, so it is carried as two. */
export const CWD_NOTES = [
  "1. The “Responsible entity” is responsible for providing an accurate Container Weight Declaration (CWD):",
  "This is usually the person in Australia who engages the road carrier or offers the container for transport by road in Australia.",
  "2. Including details of the packer enables easy identification of the person who packed the container. The packer could also be the “responsible entity”.",
  "3. Separating the weight of the container and its contents ensures there is no confusion as to whether the declared weight is a net weight or a gross weight.",
  "4. This enables the person who is relying on the CWD to determine its likely accuracy.",
  "5. CWD details could be included in another document e.g., the Export Pre Receival Advice (PRA), or provided separately.",
  "6. The contents of the CWD must be readily available to an authorised officer or police officer who seeks to ascertain its contents, there and then in the presence of the container (whether by examining documents located on or in the vehicle or by obtaining the information by radio or mobile or other means).",
  "7. Information contained in the Container Weight Declaration is provided to Fremantle Mart International Pty Ltd by the responsible entity. Freight Mart International accepts no liability for any losses arising from any inaccuracy of information provided to Freight Mart International by the responsible entity.",
];

export const CWD_CLOSE = "The Container Weight Declaration (CWD) is a statutory requirement for all container movements (full or empty) and should be sent no later than the day prior to the scheduled movement.";

/* Their form dates the declaration with spaced slashes, as it is typed. */
export const cwdDate = (s) => slashDate(s).replace(/\//g, " / ");

/* What the form has to say, gathered off the shipment.

   The three weights are the ones their form separates on purpose — note 3 says
   why: the tare off the door, the goods as packed, and the two added. The
   packed weight is the shipment's own gross, which is a weighed figure; only
   the tare is the container's, and it is the form's own. */
export function cwd34(ctx) {
  const E = ctx.EXPORTER, b = ctx.buyer, s = ctx.inv.ship || {};
  const cargo = sum(L(ctx), "grossTotal");
  /* The tare off the container's door, as step 2 of the shipment details takes
     it (V-7.12.0); until it is typed, the form's own figure — which is a
     twenty-foot box's, so any other size leaves the tare and the gross blank
     to be filled in (V-7.18.6). */
  const tare = Number(s.tareWt) > 0 ? Number(s.tareWt) : containerSize(s) === "20" ? CWD_TARE : null;
  const kg = (n) => Number(n || 0).toFixed(3);
  const line = (parts, sep = ", ") => parts.filter(Boolean).join(sep);
  return {
    container: s.container || "",
    /* Both parties are named the way their form names them: who they are and
       where, then the number they are reached on, on a line of its own. */
    consignor: [line([E.name, E.addr]), E.tel ? `Phone: +91${E.tel}` : ""].filter(Boolean),
    consignee: [
      line([`${b.name || ""}${b.brand ? `, T/A ${b.brand}` : ""}`, b.addr || b.shipTo,
        b.country ? `(${b.country})` : ""], ", "),
      b.tel ? `Tel : +${b.tel}` : "",
    ].filter(Boolean),
    tare: tare === null ? "" : kg(tare),
    cargo: kg(cargo),
    gross: tare === null ? "" : kg(tare + cargo),
    /* The goods as the commercial invoice names them on its "Invoice of" line
       (31), so the two papers describe the same container in the same words
       (V-7.12.0). The form's own wording stands in for an invoice with none. */
    commodity: buyerGoods(invoiceBands(ctx, CI_BUYER_BANDS)) || CWD_COMMODITY,
    name: SIGNATORY.toUpperCase(),
    date: cwdDate(ctx.inv.ship?.blDate || ctx.inv.date),
  };
}

/* ---------- PP and GRN as two sheets (V-7.10.0) -----------------------------
   Their PO-stage books (2 Barcode, 3 Packing, 4 Purchase, 5 Sales) keep the
   order on two tabs: the PP fittings, then the nylon (GRN) fittings. The GRN
   tab is the PP one less its CODE and LENGTH columns, typed plainer — codes
   in black, the bar code held as a number, rows at Excel's own height — and
   set landscape on a smaller scale. Which range a line is in comes off its
   item's Group (Nylon Moulded Fittings), else its range ("Hansa-GRN",
   "VP-GRN"), else its sticker rule. */
export const isGrnRow = (r) => {
  // The item's Group decides first (V-7.12.3): Nylon Moulded Fittings is the
  // GRN tab, any other group is not.
  const fam = groupFamily(r.it?.productGroup);
  if (fam) return fam === "grn";
  return r.block?.range ? /-GRN$/i.test(r.block.range) : RANGES[1].is(r);
};

/** An order's lines as [{ key: "pp" | "grn", rows }], each with its own block
 *  headings, the empty range left out. */
export function splitRanges(ctx, rows) {
  const pp = rows.filter((r) => !isGrnRow(r));
  const grn = rows.filter(isGrnRow);
  return [["pp", pp], ["grn", grn]].filter(([, r]) => r.length)
    .map(([key, r]) => ({ key, rows: withBlocks(ctx, r) }));
}

const GRN = {
  gd: { font: "ref", border: "box", align: "left", valign: "center" },
  gl: { font: "ref", border: "box", align: "center", valign: "bottom" },
  size: { font: "ref", border: "box", align: "center", valign: "center" },
  bar: { font: "ref", border: "box", align: "center", valign: "bottom", fmt: "0" },
  hsn: { font: "ref", border: "box", align: "center", valign: "bottom", fmt: "0.0000" },
};
const colName = (n) => { let s = ""; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

/** The PP sheet made into its GRN twin: `drop` the 0-based columns it does
 *  not have, re-point every formula and merge, retype the goods lines. */
export function grnSheet(sheet, { name, drop = [], widths, tabColor, plainHeads = false, boxBanner = false }) {
  const gone = new Set(drop);
  const keep = [];                                  // new index → old index
  const width = Math.max(...sheet.rows.map((r) => (r || []).length), sheet.widths?.length || 0);
  for (let i = 0; i < width; i++) if (!gone.has(i)) keep.push(i);
  const to = new Map(keep.map((o, n) => [o + 1, n + 1]));   // 1-based old → new
  const moveRef = (f) => String(f).replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)/g,
    (m, d1, c, d2, r) => (to.has(colNo(c)) ? `${d1}${colName(to.get(colNo(c)))}${d2}${r}` : m));
  const moveRange = (ref) => {
    const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(ref);
    if (!m) return ref;
    // A run that loses columns keeps the ones left; one that loses all goes.
    const cols = []; for (let c = colNo(m[1]); c <= colNo(m[3]); c++) if (to.has(c)) cols.push(to.get(c));
    return cols.length ? `${colName(cols[0])}${m[2]}:${colName(cols[cols.length - 1])}${m[4]}` : null;
  };

  const heads = 3;                                  // banner + the two heading rows
  const last = sheet.rows.length;                   // the TOTAL row
  /* The banner and a block's band are typed in column A across the row; when
     A goes, their text and left edge move to the first column left. */
  const lead = (row, ri) => ri === 0 || sheet.heights?.[ri] === 15;
  const rows = sheet.rows.map((row, ri) => keep.map((o, n) => {
    if (n === 0 && gone.has(0) && lead(row, ri) && row?.[0] && typeof row[0] === "object") return { ...row[0] };
    const cell = (row || [])[o];
    if (cell == null || typeof cell !== "object") return cell;
    let c = cell.f ? { ...cell, f: moveRef(cell.f) } : { ...cell };
    if (plainHeads && c.s === WB.headRed && ri > 0) c.s = WB.head;
    if (ri >= heads && ri < last - 1) {
      if (c.s === WB.gd) c.s = GRN.gd;
      else if (c.s === WB.gdC) c.s = GRN.gl;
      else if (c.s === WB.head) c.s = GRN.size;
      else if (c.s === WB.hsn) c.s = GRN.hsn;
      else if (c.s === WB.code) {
        const t = String(c.v ?? "").trim();
        c = /^\d+$/.test(t) ? { v: Number(t), t: "n", s: GRN.bar } : { ...c, s: { ...GRN.bar, fmt: undefined } };
      }
    }
    return c;
  }));
  // Purchase's GRN tab boxes its banner where the PP tab only rules under it.
  if (boxBanner && rows[0]) {
    const n = rows[0].length;
    rows[0] = rows[0].map((c, i) => ({ ...(c || {}), s: i === 0 ? WB.poL : i === n - 1 ? WB.poR : WB.poM }));
  }
  const heights = sheet.rows.map((_, ri) => {
    if (ri === 1 || ri === 2) return 20.25;
    const h = sheet.heights?.[ri];
    return h === 15 ? 15 : undefined;                // a block's band keeps its height
  });
  const out = fitSheet({
    ...sheet,
    name,
    rows,
    heights,
    merges: (sheet.merges || []).map(moveRange).filter(Boolean),
    widths: widths || keep.map((o) => sheet.widths?.[o]).filter((w) => w != null),
    tabColor: tabColor || sheet.tabColor,
    repeatRows: sheet.repeatRows,
    page: {
      ...sheet.page, orientation: "landscape", scale: 48, fit: true,
      margins: { left: 0.51181102362204722, right: 0.51181102362204722, top: 0.51181102362204722, bottom: 0.51181102362204722, header: 0, footer: 0 },
    },
  }, { widen: false });
  // The two heading rows stay as their book sets them: the wrapped headings
  // are merged down both rows and fit without growing them.
  out.heights[1] = 20.25;
  out.heights[2] = 20.25;
  return out;
}

/* ---------- a built worksheet, drawn as HTML (V-7.10.0) ---------------------
   For a paper whose Excel is laid out cell for cell (the supplier PO letter),
   the screen and the PDF are drawn from that same sheet, so the three can
   never disagree: column widths and row heights at the sheet's proportions,
   every edge in its own weight (thin, hair, double), the fonts the workbook
   registers, the merges, the alignment, the number formats, and the picture
   where its anchor puts it. The whole is scaled to `width` px — the paper's
   printable width — as Excel's "fit to page" scales the sheet.

   Formula cells print the `v` the builder works out beside the formula. */
const colPx = (w) => Math.round((Number(w) || 8.43) * 7 + 5);
function cellText(v, fmt) {
  if (v == null || v === "") return "";
  if (typeof v !== "number") return String(v);
  const f = String(fmt || "General");
  const sections = f.split(";");
  if (v === 0 && sections.length >= 3 && sections[2] === "") return "";
  const sec = v < 0 && sections[1] ? sections[1] : sections[0];
  const prefix = (/^"([^"]*)"\\?\s?/.exec(sec) || [])[1];
  const space = /^"[^"]*"\\ /.test(sec) ? " " : "";
  const dec = ((/0\.(0+)/.exec(sec) || [])[1] || "").length;
  const group = /#,##/.test(sec);
  if (f === "General") return String(Math.round(v * 1e9) / 1e9);
  const n = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: group });
  return `${prefix != null ? prefix + space : ""}${v < 0 ? "-" : ""}${n}`;
}
const edgeCss = (style) => (style === "double" ? "3px double #000" : style === "hair" ? "0.5px solid #000"
  : style === "medium" ? "2px solid #000" : style ? "1px solid #000" : "none");
function edgesOf(border) {
  if (!border) return {};
  if (typeof border === "object") return { l: border.l, r: border.r, t: border.t, b: border.b };
  const e = String(border === "box" ? "lrtb" : border).split("#")[0];
  return { l: e.includes("l") && "thin", r: e.includes("r") && "thin", t: e.includes("t") && "thin", b: e.includes("b") && "thin" };
}

export function sheetHtml(sheet, { width = 718, cls = "" } = {}) {
  const rows = sheet.rows || [];
  /* Only what their sheet prints: the columns of its print area, less any it
     hides. The supplier's order carries a column H past its print area (A:G);
     drawn, it was an empty strip down the right of the PDF that pushed the
     form off the middle of the page (V-7.13.0). */
  const area = /^[A-Z]+\d+:([A-Z]+)\d+$/.exec(String(sheet.printArea || ""));
  const lastCol = area ? colNo(area[1]) : Infinity;
  const hiddenCol = new Set(sheet.hiddenCols || []);
  const ncol = Math.min(lastCol, Math.max(sheet.widths?.length || 0, ...rows.map((r) => (r || []).length)));
  const shown = (c) => !hiddenCol.has(c);
  const nat = Array.from({ length: ncol }, (_, i) => (shown(i) ? colPx(sheet.widths?.[i]) : 0));
  const k = width / nat.reduce((a, b) => a + b, 0);
  const defH = Number(sheet.defaultRowHeight) || 12.75;
  const rowPx = rows.map((_, r) => (Number(sheet.heights?.[r]) || defH) * 96 / 72 * k);

  // Merges: the anchor spans, the rest are skipped.
  const span = new Map();
  const covered = new Set();
  (sheet.merges || []).forEach((ref) => {
    const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(String(ref));
    if (!m) return;
    const c1 = colNo(m[1]) - 1, r1 = +m[2] - 1, c2 = colNo(m[3]) - 1, r2 = +m[4] - 1;
    span.set(`${r1}:${c1}`, [r2, c2]);
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (r !== r1 || c !== c1) covered.add(`${r}:${c}`);
  });
  const at = (r, c) => { const x = rows[r]?.[c]; return x == null ? {} : (typeof x === "object" ? x : { v: x }); };

  /* The picture rides in the cell its anchor falls in — the head of a merge
     when it falls inside one — placed from that cell's corner, so the grid
     stays one table of text (in the Word copy too) with the mark over it. */
  const img = sheet.image;
  let picAt = null;
  if (img && img.src) {
    let r0 = img.row || 0, c0 = img.col || 0;
    for (const [key, [r2, c2]] of span) {
      const [r1, c1] = key.split(":").map(Number);
      if (r0 >= r1 && r0 <= r2 && c0 >= c1 && c0 <= c2) { r0 = r1; c0 = c1; break; }
    }
    const left = (nat.slice(c0, img.col || 0).reduce((x, y) => x + y, 0) + (img.colOff || 0) / EMU_PX) * k;
    const top = rowPx.slice(r0, img.row || 0).reduce((x, y) => x + y, 0) + ((img.rowOff || 0) / EMU_PX) * k;
    picAt = { key: `${r0}:${c0}`, html: `<img src="${img.src}" alt="" style="position:absolute;left:${left.toFixed(1)}px;top:${top.toFixed(1)}px;width:${((img.cx || 0) / EMU_PX * k).toFixed(1)}px;height:${((img.cy || 0) / EMU_PX * k).toFixed(1)}px">` };
  }
  const body = rows.map((row, r) => {
    const tds = [];
    for (let c = 0; c < ncol; c++) {
      if (covered.has(`${r}:${c}`) || !shown(c)) continue;
      const cell = at(r, c);
      const s = cell.s || sheet.colStyle || {};
      const [r2, cEnd] = span.get(`${r}:${c}`) || [r, c];
      const c2 = Math.min(cEnd, ncol - 1);
      let across = 0;
      for (let j = c; j <= c2; j++) if (shown(j)) across += 1;
      // A merged run takes its outer edges from the cells along them.
      const e = edgesOf(s.border);
      const right = edgesOf(at(r, c2).s?.border).r;
      const bottom = edgesOf(at(r2, c).s?.border).b;
      const f = fontCss(s.font || "base", k);
      const v = cell.v !== undefined ? cell.v : "";
      const text = cellText(typeof v === "number" || cell.t === "n" ? Number(v) : v, s.fmt);
      const num = typeof v === "number";
      const align = s.align || (num ? "right" : "left");
      const valign = s.valign === "center" ? "middle" : s.valign || "bottom";
      const css = [f, `text-align:${align}`, `vertical-align:${valign}`,
        `border-left:${edgeCss(e.l)}`, `border-right:${edgeCss(c2 !== c ? right : e.r)}`,
        `border-top:${edgeCss(e.t)}`, `border-bottom:${edgeCss(r2 !== r ? bottom : e.b)}`,
        `padding:0 ${(2 * k).toFixed(2)}px`, "line-height:1.15", "background:#fff",
        s.wrap ? "white-space:pre-wrap" : "white-space:pre",
        s.shrink ? "overflow:hidden" : "overflow:visible"].join(";");
      const sp = `${r2 > r ? ` rowspan="${r2 - r + 1}"` : ""}${across > 1 ? ` colspan="${across}"` : ""}`;
      const pic = picAt && picAt.key === `${r}:${c}` ? picAt.html : "";
      tds.push(`<td${sp} style="${css}${pic ? ";position:relative" : ""}">${pic}${esc(text)}</td>`);
    }
    return `<tr style="height:${rowPx[r].toFixed(2)}px">${tds.join("")}</tr>`;
  }).join("");

  const cols = nat.filter((_, i) => shown(i)).map((w) => `<col style="width:${(w * k).toFixed(2)}px">`).join("");
  return `<div class="xlsheet ${cls}" style="width:${width}px"><table class="xl" style="border-collapse:collapse;table-layout:fixed;width:${width}px;margin:0;background:#fff;color:#000">
    <colgroup>${cols}</colgroup>${body}</table></div>`;
}

/* ---------- reshaping a built sheet's columns (V-7.10.0) --------------------
   Both re-point every formula, merge and the picture's anchor, so a sheet can
   be built once and cut to what one supplier's paper needs. */
function moveCols(sheet, to, insertAfter = null) {
  const moveRef = (f) => String(f).replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)/g,
    (m, d1, c, d2, r) => (to(colNo(c)) ? `${d1}${colName(to(colNo(c)))}${d2}${r}` : m));
  const moveRange = (ref) => {
    const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(ref);
    if (!m) return ref;
    const cols = [];
    for (let c = colNo(m[1]); c <= colNo(m[3]); c++) if (to(c)) cols.push(to(c));
    // A run over the split column takes in its new neighbour.
    if (insertAfter != null && colNo(m[1]) <= insertAfter && colNo(m[3]) >= insertAfter) cols.push(insertAfter + 1);
    if (!cols.length) return null;
    return `${colName(Math.min(...cols))}${m[2]}:${colName(Math.max(...cols))}${m[4]}`;
  };
  return { moveRef, moveRange };
}

/** The sheet less the 0-based columns in `drop`. */
export function dropColumns(sheet, drop) {
  const gone = new Set(drop);
  const width = Math.max(...sheet.rows.map((r) => (r || []).length), sheet.widths?.length || 0);
  const keep = [];
  for (let i = 0; i < width; i++) if (!gone.has(i)) keep.push(i);
  const map = new Map(keep.map((o, n) => [o + 1, n + 1]));
  const { moveRef, moveRange } = moveCols(sheet, (c) => map.get(c));
  return {
    ...sheet,
    rows: sheet.rows.map((row) => keep.map((o) => {
      const c = (row || [])[o];
      return c && typeof c === "object" && c.f ? { ...c, f: moveRef(c.f) } : c;
    })),
    merges: (sheet.merges || []).map(moveRange).filter(Boolean),
    widths: keep.map((o) => sheet.widths?.[o]).filter((w) => w != null),
    printArea: sheet.printArea && moveRange(sheet.printArea),
  };
}

/** The sheet with 0-based column `col` split in two, `widths` the pair's. */
export function splitColumn(sheet, col, widths) {
  const at = col + 1;                                // 1-based
  const { moveRef, moveRange } = moveCols(sheet, (c) => (c > at ? c + 1 : c), at);
  const rows = sheet.rows.map((row) => {
    const r = (row || []).map((c) => (c && typeof c === "object" && c.f ? { ...c, f: moveRef(c.f) } : c));
    const src = r[col];
    // The new cell carries the split one's frame, empty.
    r.splice(col + 1, 0, src && typeof src === "object" ? { v: "", s: src.s } : "");
    return r;
  });
  const w = (sheet.widths || []).slice();
  w.splice(col, 1, ...widths);
  const image = sheet.image && (sheet.image.col || 0) > col ? { ...sheet.image, col: sheet.image.col + 1 } : sheet.image;
  return {
    ...sheet, rows, widths: w, image,
    merges: (sheet.merges || []).map(moveRange).filter(Boolean),
    printArea: sheet.printArea && moveRange(sheet.printArea),
    hiddenCols: (sheet.hiddenCols || []).map((h) => (h > col ? h + 1 : h)),
  };
}

/* Oswin's order is placed by size and length, every other factory's by its
   description (V-7.10.0): the letter and the annexures show one or the other. */
export const isOswinSupplier = (sp) => /oswin/i.test(`${sp?.code || ""} ${sp?.name || ""}`);
