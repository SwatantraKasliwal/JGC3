import { L, lutPoOf, sheetHtml, supFor, supplierLetterSheet } from "./common.js";

/* 8A · Purchase order (Suppliers' Reports, V-7.14.0) — the order an invoice's
   goods are bought from each factory under, for the GST declaration and the
   GST documents that go with an export under LUT.

   It is the Suppliers' PO letter (6) laid over the invoice's purchase (8)
   rather than the order book: each factory's lines as invoiced — the pieces
   and the rate it was bought at — with no annexure. Its number is the buyer's
   order that cleared the most of that factory's boxes, and it is dated ten
   days before the invoice (lutPoOf). Under LUT the GST line reads the
   concessional 0.10 % (supplierTax). */
export function lutPoDocs(ctx) {
  const bySup = new Map();
  L(ctx).forEach((r) => { if (!bySup.has(r.supId)) bySup.set(r.supId, []); bySup.get(r.supId).push(r); });
  return [...bySup.entries()].map(([sid, arr]) => {
    const sp = supFor(ctx, sid);
    const sheet = supplierLetterSheet(ctx, sp, arr, { ref: lutPoOf(ctx, sid).ref });
    return {
      supplierId: sid, code: sp.code || sid, name: sp.name || sid,
      docName: `Purchase_Order_${(sp.code || sid).replace(/[^A-Za-z0-9]+/g, "_")}`,
      // Drawn from the sheet the Excel writes, as the Suppliers' PO is.
      html: sheetHtml(sheet, { width: 718, cls: "letter-xl" }),
      sheets: [sheet],
      page: "portrait",
    };
  });
}

export const B_8A = (ctx) => ({
  name: "Purchase_Order",
  html: lutPoDocs(ctx).map((d) => d.html).join('<div class="pgbrk"></div>'),
  page: "portrait",
});
