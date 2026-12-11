import { L, ddmm, esc, exRate, gstFor, lutOn, num, sum, tableOf } from "./common.js";

/* 25 · E-invoice. The IRN header, then the goods a little way down the page
   with the tax on each — IGST rounded to the whole rupee line by line, as the
   customs invoice (18) charges it, so the two total the same (V-7.13.0). */
export const B_25 = (ctx) => {
  const rows = L(ctx), ex = exRate(ctx), s = ctx.inv.ship || {};
  const taxOf = (r) => r.fobTotal * ex;
  const rate = (r) => gstFor(ctx, r.it, r.supId);
  // Under LUT (V-7.14.0) the rate stands and no IGST is charged, as on 18.
  const lut = lutOn(ctx);
  const igstOf = (r) => (lut ? 0 : Math.round(taxOf(r) * rate(r)));
  const cols = [
    { h: "Code", f: (r) => esc(r.it.code) }, { h: "HSN", f: (r) => esc(r.it.hsn) }, { h: "Description", f: (r) => esc(r.it.description) },
    { h: "Qty", r: 1, key: "qty", t: "int", v: (r) => r.pieces, f: (r) => r.pieces.toLocaleString("en-IN") },
    { h: "Taxable ₹", r: 1, key: "taxable", t: "inr", v: taxOf, f: (r) => num(taxOf(r)) },
    { h: "IGST %", c: 1, f: (r) => `${Number((rate(r) * 100).toFixed(2))}%` },
    { h: "IGST ₹", r: 1, key: "igst", t: "inr", fml: (r) => (lut ? "0" : `ROUND({taxable}*${rate(r)},0)`), f: (r) => num(igstOf(r)) },
    { h: "Total ₹", r: 1, key: "total", t: "inr", fml: "{taxable}+{igst}", f: (r) => num(taxOf(r) + igstOf(r)) },
  ];
  const tax = sum(rows, "fobTotal") * ex, gst = rows.reduce((a, r) => a + igstOf(r), 0);
  const irn = String(s.irn || "");
  const html = `<div class="title">E-INVOICE (IRN)</div>
    <table style="width:100%"><tr><td class="k">Invoice No.</td><td class="b">${esc(ctx.inv.invoiceNo)} DT ${ddmm(ctx.inv.date)}</td><td class="k">IRN</td><td class="sub">${esc(irn) || "&nbsp;"}</td></tr>
    <tr><td class="k">Ack No</td><td>${esc(s.ackNo || "") || "&nbsp;"}</td><td class="k">Ack Dt</td><td>${esc(s.ackDt || "") || "&nbsp;"}</td></tr></table>
    <div style="height:14mm"></div>
    ${tableOf(cols, rows, [{ v: "TOTAL", span: 4 }, { v: num(tax), r: 1, sum: "taxable", t: "inr" }, { v: "" },
    { v: num(gst), r: 1, sum: "igst", t: "inr" }, { v: num(tax + gst), r: 1, sum: "total", t: "inr" }])}`;
  return { name: "E_Invoice", html };
};
