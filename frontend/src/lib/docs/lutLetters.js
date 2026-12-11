import {
  CI_BUYER_BANDS, DL, DL_SET, L, airOf, buyerGoods, ddmm, despatchTo, esc, formGrid, intraState, invoiceBands,
  letterFootBlock, letterFootRows, letterSheet, letterheadBlock, letterheadRows, lutPoOf, lutRef,
  signedLetterClose, signedLetterRows, supFor, supInvoiceOf, sum,
} from "./common.js";
import { purchaseGst } from "./doc8.js";

/* The GST letters of an export under LUT (V-7.14.0), from the CA's own files
   (Docs/Jaikvin Process/LUT):

     8B · GST declaration — to the factory's GST office: we buy its goods at
          the concessional rate (Notification 41/2017-Integrated Tax (Rate),
          or 40/2017-Central Tax (Rate) for a factory in Maharashtra), under
          the purchase order enclosed (Oswin-GST Declaration.xlsx).
     8C · GST documents — to the factory, enclosing the declaration, our GST
          certificate, RCMC, LUT and the purchase order, for it to file with
          its GST officer (Oswin-GST Documents.xlsx).
     30A · GST documents (2nd lot) — to the factory after sailing, enclosing
          the shipping bill, the BL and its own invoice signed for, as proof
          of export (GST Documents 2nd Lot.xlsx).

   One letter per factory on the invoice, each on the letterhead and signed
   and stamped, as the despatch instructions (11) are. Each is described once
   (an array of blocks) and laid out twice — as the page, and as the sheet. */

const RULE = "__________";
const today = () => new Date().toISOString().slice(0, 10);
const up = (v) => String(v || "").toUpperCase();

/* The letter's own number and date, as typed on the shipment (Shipment details
   → step 3); `fallback` dates it when none is typed. */
const letterHead = (ctx, key, fallback) => {
  const s = ctx.inv.ship || {};
  return [String(s[`${key}Ref`] || "").trim(), ddmm(s[`${key}Date`] || fallback)];
};

/* The notification the concessional rate is claimed under: the IGST one for a
   factory outside Maharashtra, the CGST one inside it. */
const notification = (ctx, sid) => (intraState(ctx, sid)
  ? { short: "40/2017- Central Tax (rate)", long: "40/2017-Central Tax (Rate)", docs: "40/2017 – Central & State Tax (rate)" }
  : { short: "41/2017- Integrated Tax (rate)", long: "41/2017-Integrated Tax (Rate)", docs: "41/2017 – Integrated Tax (rate)" });

/* The factory as the letters address it: "M/s." and its name, then the
   address lines the despatch letter prints. */
const factoryTo = (sp) => [`M/s. ${String(sp.name || "").replace(/,\s*$/, "")},`, ...despatchTo(sp).slice(1)];

/* "M/s. Oswin Plastics P Ltd, Daman" — the name with its town. */
const factoryNamed = (sp, sep = ", ") => `M/s. ${String(sp.name || "").replace(/,\s*$/, "")}${sp.place ? `${sep}${sp.place}` : ""}`;

/* ---- one description, two layouts ----------------------------------------
   Blocks: { head: [line, …] } the number and date over the address;
   { to: [line, …] }; { ref: [key, line, …] } the reference, its key in the
   first column; { p, b } a paragraph (b: bold); { list: [[n, text], …] };
   { close: who } — "Yours faithfully," signed and stamped. */
function letterHtml(E, blocks) {
  const body = blocks.map((k) => {
    if (k.head) return `<div class="ref">${k.head.map((l) => esc(l) || "&nbsp;").join("<br>")}</div>`;
    if (k.to) return `<p class="to">${k.to.map(esc).join("<br>")}</p>`;
    if (k.ref) {
      const [key, ...lines] = k.ref;
      return `<p class="refline">${lines.map((l, i) => `<span class="k">${i ? "" : esc(key)}</span>&nbsp;&nbsp;&nbsp;${esc(l)}`).join("<br>")}</p>`;
    }
    if (k.list) return `<table class="ins">${k.list.map(([n, t]) => `<tr><td class="n">${esc(n)}</td><td>${esc(t)}</td></tr>`).join("")}</table>`;
    if (k.close) return signedLetterClose(E, k.close);
    return `<p${k.b ? ' class="b"' : ""}>${esc(k.p)}</p>`;
  }).join("\n    ");
  return `<div class="dl pg"><div class="pgbody">
    ${letterheadBlock(E)}
    ${body}
    </div>
    ${letterFootBlock(E)}
  </div>`;
}

function letterWorksheet(name, E, blocks) {
  const G = formGrid(6);
  const { row, gap } = G;
  const line = (text, s = DL.body) => row([[6, { v: text, s }]]);
  letterheadRows(G, E, { flow: true, pin: true });
  // A blank line keeps a line's height, as the despatch letter's does.
  const blank = () => row([[6, { v: "", s: DL.body }]], DL_SET.line);
  let sg;
  blocks.forEach((k) => {
    if (k.head) { k.head.forEach((l) => (l ? line(l) : blank())); gap(10.5); return; }
    if (k.to) { k.to.forEach((l) => line(l)); gap(10.5); return; }
    if (k.ref) {
      const [key, ...lines] = k.ref;
      lines.forEach((l, i) => row([[1, { v: i ? "" : key, s: DL.key }], [5, { v: l, s: DL.body }]]));
      gap();
      return;
    }
    if (k.list) {
      k.list.forEach(([n, t]) => { row([[1, { v: n, s: DL.step }], [5, { v: t, s: DL.body }]]); gap(2.25); });
      gap();
      return;
    }
    if (k.close) { sg = signedLetterRows(G, E, k.close); gap(); return; }
    line(k.p, k.b ? DL.b : DL.body);
    gap();
  });
  letterFootRows(G, E);
  return letterSheet(name, G, undefined, sg);
}

/* Each factory on the invoice, with its lines. */
function bySupplier(ctx) {
  const by = new Map();
  L(ctx).forEach((r) => { if (!by.has(r.supId)) by.set(r.supId, []); by.get(r.supId).push(r); });
  return [...by.entries()];
}

function perSupplier(ctx, docName, sheetName, blocksOf) {
  const E = ctx.EXPORTER;
  return bySupplier(ctx).map(([sid, rows]) => {
    const sp = supFor(ctx, sid);
    const blocks = blocksOf(sid, sp, rows);
    return {
      supplierId: sid, code: sp.code || sid, name: sp.name || sid,
      docName: `${docName}_${(sp.code || sid).replace(/[^A-Za-z0-9]+/g, "_")}`,
      html: letterHtml(E, blocks),
      sheets: [letterWorksheet(sheetName, E, blocks)],
      page: "portrait",
    };
  });
}

const joined = (docs) => docs.map((d) => d.html).join('<div class="pgbrk"></div>');

/* ---- 8B · GST declaration ------------------------------------------------ */

/* The factory's GST office as Setup → Suppliers → GST office gives it, a line
   to a line; ruled lines to write it in while it is blank. */
const officeLines = (sp) => {
  const lines = String(sp.gstOffice || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  return lines.length ? lines : ["The Asst Commissioner of CGST,", RULE + RULE, RULE + RULE];
};

export function gstDeclarationDocs(ctx) {
  const E = ctx.EXPORTER;
  return perSupplier(ctx, "GST_Declaration", "GST Declaration", (sid, sp) => {
    const po = lutPoOf(ctx, sid);
    const n = notification(ctx, sid);
    const rcmc = `${E.rcmc || RULE} Dt ${E.rcmcDate || RULE}`;
    const poRef = `${po.no} Dt. ${ddmm(po.date)}`;
    return [
      // Dated as the covering letter (8C) it travels with.
      { head: [ddmm(ctx.inv.ship?.gstDocDate || po.date)] },
      { to: ["To,", ...officeLines(sp)] },
      { ref: ["Sub", `Intimation of Merchant Export as per Notification No. ${n.short} Dated 23.10.17-reg.`] },
      { p: "Dear Sir / Madam," },
      { p: `We, M/s. ${E.name} bearing GST Number ${E.gstin} (Copy enclosed) and registered with Federation of Indian Export Promotion Organizations under RCMC No ${rcmc}.` },
      { p: `We hereby intimate you that we are procuring goods at concessional rate from ${factoryNamed(sp, " ")} having GSTIN No. ${sp.gstin || RULE} in terms of Notification No. ${n.long} Dated 23.10.2017.` },
      { p: `We have placed the purchase order bearing PO No ${poRef} (Copy enclosed).` },
      { p: "We undertake that we will export the above goods (As mentioned in PO) within Ninety Days." },
      { p: `We will submit copy of shipping bill or bill of export containing details of GSTIN and Tax Invoice of ${factoryNamed(sp)} alongwith proof of export general manifest.` },
      { close: "Proprietor" },
      { p: "Encl" },
      { list: [["1", "GST Reg. Certificate"],
        ["2", `Copy of Registration with FIEO under RCMC No ${E.rcmc || RULE} DT ${E.rcmcDate || RULE}`],
        ["3", `PO No ${poRef}`]] },
    ];
  });
}

export const B_8B = (ctx) => ({ name: "GST_Declaration", html: joined(gstDeclarationDocs(ctx)), page: "portrait" });

/* ---- 8C · GST documents (with the purchase order) ------------------------ */

export function gstDocumentsDocs(ctx) {
  return perSupplier(ctx, "GST_Documents", "GST Documents", (sid, sp) => {
    const po = lutPoOf(ctx, sid);
    const n = notification(ctx, sid);
    const lut = lutRef(ctx);
    return [
      { head: letterHead(ctx, "gstDoc", po.date) },
      { to: factoryTo(sp) },
      { ref: ["Ref", `Our Order No ${up(po.no)}   Dt ${ddmm(po.date)}`] },
      { p: "Dear Sir," },
      { p: "With reference to the above, enclosed please find herewith the following :" },
      { list: [
        ["1", `Declaration as per Notification No ${n.docs} Dated 23.10.17.`],
        ["2", "Self-Certified copy of Our GST Registration Certificate"],
        ["3", "Self-Certified copy of Our RCMC with FIEO"],
        ["4", `Self-Certified copy of LUT - ARN No : ${lut.no} Dt ${lut.date}`],
        ["5", `Purchase Order No ${up(po.no)}   Dt ${ddmm(po.date)}`],
      ] },
      { p: "Kindly submit the above documents with your GST Jurisdictional Officer" },
      { p: "Please obtain an acknowledgement of submission on the enclosed ACKNOWLEDGEMENT COPY and return the same to us. You may keep a copy of the acknowledgement for your records also." },
      { p: "Thanking You," },
      { close: "Proprietor" },
      { p: "Encl   a/a" },
    ];
  });
}

export const B_8C = (ctx) => ({ name: "GST_Documents", html: joined(gstDocumentsDocs(ctx)), page: "portrait" });

/* ---- 30A · GST documents, 2nd lot (proof of export) ---------------------- */

/* What the factory's own invoice comes to: its goods as bought, and the GST at
   the rate it charged — the INV VALUE of its purchase sheet (8). */
const factoryInvoiceValue = (ctx, rows) => Math.round(sum(rows, "valTotal") + purchaseGst(ctx, rows).amount);

export function gstProofDocs(ctx) {
  const s = ctx.inv.ship || {};
  const air = airOf(ctx);
  return perSupplier(ctx, "GST_Documents_Second_Lot", "GST Docs Second Lot", (sid, sp, rows) => {
    const po = lutPoOf(ctx, sid);
    const si = supInvoiceOf(ctx, sid);
    const yourInv = `${si.no || RULE} Dt. ${si.date || RULE}`;
    const goods = buyerGoods(invoiceBands({ ...ctx, supplierId: sid }, CI_BUYER_BANDS)) || "the goods";
    const [firstRef, firstDate] = letterHead(ctx, "gstDoc", po.date);
    const transport = air
      ? `AWB No ${s.awbNo || RULE} Dt. ${ddmm(s.awbDate) || RULE}`
      : `BL No ${s.blNo || RULE} Dt. ${ddmm(s.blDate) || RULE}`;
    return [
      { head: letterHead(ctx, "gstPoe", today()) },
      { to: factoryTo(sp) },
      { ref: ["Ref:", `Your Invoice No: ${yourInv}   For Rs. ${factoryInvoiceValue(ctx, rows).toLocaleString("en-IN")}`,
        `Being the supply of ${goods}`] },
      { p: "Dear Sir," },
      { p: `With reference to the above and our Letter No ${firstRef || RULE} Dt. ${firstDate || RULE} covering GST Declaration, Self-Certified copy of GST Registration Certificate, Self-Certified copy of RCMC with FIEO and our Purchase Order, enclosed please find herewith the following :` },
      { list: [
        ["1.", `Shipping Bill No ${s.sbNo || RULE} Dt. ${ddmm(s.sbDate) || RULE}`],
        ["2.", transport],
        ["3.", `Your Invoice No ${yourInv} duly signed and stamped as acknowledgement for receipt of goods.`],
      ] },
      { p: "Kindly submit to your GST Office as Proof of Export." },
      { p: "Kindly acknowledge the receipt" },
      { p: "Thanking You," },
      { close: "Proprietor" },
      { p: "Encl: a/a." },
    ];
  });
}

export const B_30A = (ctx) => ({ name: "GST_Documents_Second_Lot", html: joined(gstProofDocs(ctx)), page: "portrait" });
