/* The unified price list's arithmetic — what one piece is estimated to cost,
   the FOB that comes to, and the profit a rounded FOB really leaves.

   The API works the same figures (backend/app/calc.py · piece_cost,
   price_estimate) and sends them with the list; this is that arithmetic line
   for line, so the estimate follows each keystroke without a round trip.
   scripts/test-unit.mjs and backend/tests/test_v7110.py / test_v7150.py check
   shared cases against both — keep the two in step.

   Worked box by box and container by container, as the office's own sheet
   works it (V-7.15.0):

     01 base cost / box   = purchase / box + barcode / box + carton / box
                            (purchase / box = ₹ a piece × pieces per box;
                             barcode / box = sheets a box uses × ₹ a sheet;
                             no carton for a supplier set to none)
     02 container base    = base cost / box × boxes per container
     03 container total   = container base + freight + other charges
                            + commission (the supplier's % of the container's
                            purchase value — Hansa 3 %, others none)
     04 cost / box        = container total ÷ boxes per container
     05 exact cost / pc   = cost / box ÷ pieces per box
     06 selling price ₹   = exact cost × ( 1 + margin % )
     07 calculated FOB $  = selling price ÷ quoted ₹/$
     08 final FOB $       = typed, up to four places
     09 sale difference   = final FOB − the FOB in force
     10 actual profit ₹   = final FOB × current ₹/$ − exact cost

   An item with no boxes per container cannot share a container's charges:
   its cost / box is then its base cost plus its commission, and the freight
   and other charges are left off (the list flags it). The per-piece shares
   (barcode, carton, transport, other, commission) are the same figures
   spread over one piece.                                                     */

const n = (x) => {
  const v = Number(x);
  return Number.isFinite(v) ? v : 0;
};

/** One piece of `row` (a row of GET /api/prices/costing/{buyer}) at
    `purchasePc` ₹, against the dashboard `params`. */
export function pieceCost(purchasePc, row, params, commissionPct = row?.commission_pct) {
  const pcs = n(row?.packing);
  const bpc = n(row?.boxes_per_container);
  const pct = n(commissionPct);
  const purchase = n(purchasePc);
  const out = {
    purchase,
    pcs,
    purchase_box: purchase * pcs,
    barcode_box: pcs ? n(row?.sheets_per_box) * n(params?.barcode_sheet) : 0,
    carton_box: pcs && row?.cartons !== false ? n(params?.carton_price) : 0,
    boxes: bpc,
    container_pcs: bpc * pcs,
  };
  out.base_box = out.purchase_box + out.barcode_box + out.carton_box;               // 01
  out.container_base = out.base_box * bpc;                                          // 02
  out.freight = bpc && pcs ? n(params?.transport_fcl) : 0;
  out.other_fcl = bpc && pcs ? n(params?.other_fcl) : 0;
  out.commission_fcl = (out.purchase_box * bpc * pct) / 100;
  out.container_total = out.container_base + out.freight + out.other_fcl + out.commission_fcl; // 03
  out.cost_box = bpc ? out.container_total / bpc : out.base_box + (out.purchase_box * pct) / 100; // 04
  out.cost = pcs ? out.cost_box / pcs : purchase * (1 + pct / 100);                 // 05
  // The same, a piece at a time.
  out.barcode = pcs ? out.barcode_box / pcs : 0;
  out.carton = pcs ? out.carton_box / pcs : 0;
  out.transport = out.container_pcs ? out.freight / out.container_pcs : 0;
  out.other = out.container_pcs ? out.other_fcl / out.container_pcs : 0;
  out.commission = (purchase * pct) / 100;
  return out;
}

/** The estimate, the selling price and calculated FOB ($ a piece) and —
    given the final FOB ($ a piece) — the profit it really makes at the
    current rate, in ₹ a piece and in percent of the cost. */
export function priceEstimate(purchasePc, row, params, { margin = 0, finalFobPc = null, commissionPct } = {}) {
  const c = pieceCost(purchasePc, row, params, commissionPct ?? row?.commission_pct);
  const quoted = n(params?.ex_rate);
  const current = n(params?.real_rate);
  c.selling = c.cost * (1 + n(margin) / 100);                                      // 06
  c.fob_calc = quoted ? c.selling / quoted : 0;                                     // 07
  c.actual = finalFobPc != null ? n(finalFobPc) * current - c.cost : null;          // 10
  c.actual_pct = c.actual != null && c.cost ? (c.actual * 100) / c.cost : null;
  return c;
}

/* An item's prices are quoted per piece or per hundred (its basis). The
   working is per piece; what is shown and typed is in the item's basis. */
export const perPiece = (value, mode) => (mode === "100" ? n(value) / 100 : n(value));
export const inBasis = (perPc, mode) => (mode === "100" ? n(perPc) * 100 : n(perPc));

/** New against old, in percent — null when there is no old figure to compare. */
export const pctChange = (oldV, newV) => (n(oldV) ? ((n(newV) - n(oldV)) * 100) / n(oldV) : null);

/* A purchase price moving by more than this is likely mistyped (a 1 for a 10,
   a misplaced point) — the list marks it for a second look. */
export const SUSPECT_PCT = 25;
export const suspect = (pct) => pct != null && Math.abs(pct) >= SUSPECT_PCT;

/* Two places, the way the invoice takes a price. Half up, as the rest of the
   price list rounds (lib/prices.js). */
export const twoPlaces = (x) => Math.floor(n(x) * 100 + 0.5 + 1e-9) / 100;

/* Four places — the most a final FOB is typed to (V-7.15.0). Half up. */
export const fourPlaces = (x) => Math.floor(n(x) * 10000 + 0.5 + 1e-9) / 10000;

/* A final FOB as it is typed: digits and one point, cut at four places. */
export const fourDp = (v) => String(v ?? "").replace(/^(\d*\.\d{4})\d+$/, "$1");
