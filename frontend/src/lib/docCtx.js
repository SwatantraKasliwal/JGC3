import { cmpKey, defaultLayout, itemBlock, itemRank } from "./sequence.js";
import { DOC_BLANKABLE } from "./columnPrefs.js";
import { cleanPack, itemPack, packKind } from "./packaging.js";

/* Adapter — API records into the shape the document engine reads.

   `lib/docs.js` is the reference build's engine, kept verbatim so all 40
   layouts stay identical. It speaks camelCase; the API speaks snake_case.
   Rather than touch 40 builders, everything is translated here, once. */

/* The exporter and its registration numbers — lib/exporter.js, kept free of
   React so the unit tests can read it. */
export { EXPORTER, exporterOf } from "./exporter.js";
import { exporterOf } from "./exporter.js";
import { withVessel } from "./modes.js";

/* `hidden` is the set of item fields unticked under Setup → Items. The
   papers blank the ones that are pure identity (OSWIN, GL, bar code); see
   lib/columnPrefs.js for why the rest always print. */
export const docItem = (i, hidden, packRule) => {
  const blank = (k, v) => (hidden && DOC_BLANKABLE[k] && hidden.has(k) ? "" : v);
  return {
    id: i.id, code: i.code, gd: i.gd, oswin: blank("oswin", i.oswin), gl: blank("gl", i.gl),
    size: i.size, length: i.length, packing: i.packing, packUnit: i.pack_unit,
    description: i.description, barcode: blank("barcode", i.barcode), hsn: i.hsn,
    volume: i.volume, netPerBox: i.net_per_box, grossPerBox: i.gross_per_box,
    bgPerBox: i.bg_per_box, pPerBox: i.p_per_box, typeUp: i.type_up,
    stickerMult: i.sticker_mult, stickerRound: i.sticker_round, stickerRule: i.sticker_rule,
    stickersFixed: i.stickers_fixed, labelSpoilage: i.label_spoilage,
    uom: i.uom, valueMode: i.value_mode, unitValue: i.unit_value,
    fobMode: i.fob_mode, unitFob100: i.unit_fob100,
    group: i.group, supplierId: i.supplier_id,
    // Setup → Items → Group (V-7.12.2): which table the papers print it in.
    productGroup: i.product_group || "",
    sourceSheet: i.source_sheet, packagingType: i.packaging_type || "Cartons",
    /* The packaging type the item goes in — Setup → Additional settings →
       Packaging by length, else its own (lib/packaging.js, V-7.10.2) — and
       the papers' kind of it, "bundle" | "carton". A line may still say
       otherwise — docs/common.js invoiceLines. */
    packType: itemPack(i, packRule),
    pack: packKind(itemPack(i, packRule)),
    priceFrom: i.price_from || "",
  };
};

/* The item order as a comparator over document items — what L() and
   orderAgg() list rows in: Setup → Additional settings → Groups & order
   (group, sub-group, supplier, then size or code). `layout` is the API's
   `group_layout`; without one, the standard order. */
export function itemComparator(suppliers = [], layout) {
  const supOf = Object.fromEntries((suppliers || []).map((s) => [s.id, s]));
  const board = layout || defaultLayout(suppliers);
  const keys = new Map();
  const keyOf = (it) => {
    if (!keys.has(it)) keys.set(it, itemRank(it, supOf[it?.supplierId] || "", board));
    return keys.get(it);
  };
  return (a, b) => cmpKey(keyOf(a), keyOf(b));
}

/* Which group and sub-group a document item sits in (Groups & order) — what
   L() and orderAgg() head their rows with. */
export function itemBlocker(suppliers = [], layout) {
  const supOf = Object.fromEntries((suppliers || []).map((s) => [s.id, s]));
  const board = layout || defaultLayout(suppliers);
  return (it) => itemBlock(it || {}, supOf[it?.supplierId] || "", board);
}

export const docBuyer = (b) => (b ? {
  id: b.id, name: b.name, brand: b.brand, country: b.country, curr: b.curr,
  shipTo: b.ship_to, addr: b.addr, orderNo: b.order_no,
  ourReference: b.our_reference || "",
  /* The buyer's own letterhead — what their purchase order (document 17)
     prints around the goods. Blank until Setup fills it in. */
  tagline: b.tagline || "", acCode: b.ac_code || "", abn: b.abn || "", acn: b.acn || "",
  tel: b.tel || "", fax: b.fax || "", web: b.web || "", email: b.email || "", poBox: b.po_box || "",
  logo: b.logo || "",
  /* Their signature and round stamp (V-7.18.4) — on the PDF of their order only. */
  signature: b.signature || "", stamp: b.stamp || "",
} : {
  name: "—", brand: "—", country: "—", curr: "USD", shipTo: "", addr: "",
  orderNo: "", ourReference: "",
  tagline: "", acCode: "", abn: "", acn: "", tel: "", fax: "", web: "", email: "", poBox: "", logo: "",
  signature: "", stamp: "",
});

export const docSupplier = (s) => ({
  id: s.id, code: s.code, name: s.name, place: s.place, gstin: s.gstin,
  addr: s.addr, pin: s.pin, state: s.state,
  yourReference: s.your_reference || "",
  // GST on this supplier's goods, in percent; null = not set (HSN rate).
  gstPct: s.gst_pct ?? null,
  // The GST office the LUT's GST declaration is addressed to (V-7.14.0).
  gstOffice: s.gst_office || "",
  /* The cost sheet's direct cost of processing, % of the raw materials'
     value (V-7.18.3); null = not set. */
  processingPct: s.processing_pct ?? null,
  /* Cartons-and-bundles break-up on its packing (V-7.18.4); null = the
     default for the supplier (Oswin and Pushpam yes, others no). */
  bundles: s.bundles ?? null,
});

/* The supplier PO's "Your Ref" (V-7.10.1): the reference given with the
   supplier's latest rate change dated on or before the order — it holds until
   the next change that gives one. With none, Setup → Suppliers' own. */
export function refOn(refs, supplierId, on) {
  let best = null;
  (refs || []).forEach((r) => {
    if (r.supplier_id !== supplierId || !r.your_ref || (on && r.effective > on)) return;
    if (!best || r.effective > best.effective || (r.effective === best.effective && (r.created_at || "") > (best.created_at || ""))) best = r;
  });
  return best ? best.your_ref : "";
}

export const docTransport = (t) => ({
  id: t.id, name: t.name, transportId: t.transport_id,
  supplierId: t.supplier_id, supplierIds: t.supplier_ids || [],
});

/* The shipment as the papers read it (V-7.13.0): the vessel line is made from
   the ship's name and voyage as typed now — "CAPE SYROS VOYAGE 092E" — rather
   than the line saved with them, so a shipment saved before the word VOYAGE
   came back prints it too. */
export const docShip = (ship) => withVessel(ship || {});

export const docInvoice = (inv) => (inv ? {
  id: inv.id, invoiceNo: inv.invoice_no, date: inv.date, buyerId: inv.buyer_id,
  rbi: inv.rbi, serialStart: inv.serial_start,
  vehicles: inv.vehicles || {}, ship: docShip(inv.ship), stepSkip: inv.step_skip || {},
  packingTransports: inv.packing_transports || {},
  /* item id → [{po, date, boxes}]: the orders this invoice's boxes cleared,
     oldest first, from the server's FIFO ledger. Absent on an API that
     predates it; the papers then fall back to the whole order book. */
  poLegs: inv.po_legs || null,
  /* Each line carries the prices the invoice was actually raised at. A
     delivered invoice is history — its customs paperwork, the supplier's bill
     and the bank documents were all issued at these figures — so every
     document rebuilt from it must reproduce them, never today's price. A line
     with no snapshot predates the columns and falls back to the master. */
  lines: (inv.lines || []).map((l) => ({
    itemId: l.item_id, supplierId: l.supplier_id, boxes: l.boxes,
    unitValue: l.unit_value, valueMode: l.value_mode,
    unitFob100: l.unit_fob100, fobMode: l.fob_mode,
    /* The first carton this line was allotted — kept for good, so a line
       removed from the invoice leaves its numbers unused rather than shifting
       the rest (customs already have them). Null on an API that predates it. */
    serialFrom: l.serial_from ?? null,
    // The packaging type picked for this line; null = as its orders / the item say.
    packaging: l.packaging || null,
  })),
} : null);

/* The buyer order book, in the engine's row shape.

   Each line carries the prices the order was actually agreed at — the API
   returns them on the line — so a master edit in Setup does not restate an
   order already placed. A line with no snapshot (written before the columns
   existed) falls back to the item master, exactly as the API does. */
export const docOrderLines = (poLines, itemsById) =>
  (poLines || []).map((r) => {
    const item = itemsById[r.item_id];
    if (!item) return null;
    const priced = {
      ...item,
      unitValue: r.unit_value == null ? item.unitValue : Number(r.unit_value),
      valueMode: r.value_mode || item.valueMode,
      unitFob100: r.unit_fob100 == null ? item.unitFob100 : Number(r.unit_fob100),
      fobMode: r.fob_mode || item.fobMode,
      // The supplier price list the order's price came from (Purchase heading).
      priceFrom: r.price_from || (r.unit_value == null ? item.priceFrom : "") || "",
      // Our own price list the FOB came from (Sales heading).
      fobFrom: r.fob_from || (r.unit_fob100 == null ? item.priceFrom : "") || "",
    };
    const pack = cleanPack(r.packaging);
    return {
      id: r.id, po: r.po, date: r.date, buyerId: r.buyer_id,
      itemId: r.item_id, qty: r.qty, rbi: r.rbi,
      // The packaging type chosen on this order line (V-7.10.2).
      item: pack ? { ...priced, pack: packKind(pack), packType: pack, packSet: true } : priced,
      packaging: pack,
    };
  }).filter(Boolean);

/* Assemble everything one document needs.

   `supplierId` narrows every paper to one supplier's goods (the Documents
   page's supplier filter); `layout` is the item order the rows are listed
   in and headed by (Setup → Additional settings → Groups & order);
   `hidden` the item fields Setup → Items has unticked; `colRules` the
   columns Setup → Document columns hides or deletes, per document
   (lib/docColumns.js rulesByDoc). */
export function docCtx({
  invoice, items = [], buyers = [], suppliers = [], poLines = [], transports = [], invoices = [],
  supplierId = "", layout, hidden, colRules, packRule, statutory,
}) {
  const docItems = items.map((i) => docItem(i, hidden, packRule));
  const byId = Object.fromEntries(docItems.map((i) => [i.id, i]));
  const sups = suppliers.map(docSupplier);
  const inv = docInvoice(invoice);
  const buyer = docBuyer(buyers.find((b) => b.id === invoice?.buyer_id) || buyers[0]);
  const lines = docOrderLines(poLines, byId);
  return {
    inv, buyer, items: docItems,
    supplierId: supplierId || "",
    colRules: colRules || {},
    cmpItems: itemComparator(suppliers, layout),
    blockOf: itemBlocker(suppliers, layout),
    buyerMaster: supplierId ? lines.filter((r) => r.item.supplierId === supplierId) : lines,
    invoices: invoices.map(docInvoice),
    SUPPLIERS: sups,
    BUYERS: buyers.map(docBuyer),
    EXPORTER: exporterOf(statutory),
    transports: transports.map(docTransport),
    supCode: (id) => sups.find((s) => s.id === id)?.code || "—",
  };
}

/* The purchase-order stage context.

   The PO papers are raised the moment the buyer's order is entered, so
   they must not wait on a packing invoice the way every later document does.
   The engine still reads `ctx.inv` for the document date and the shipment
   block, so one is synthesised from the order: the PO's own date, its buyer,
   and no shipment details — those genuinely do not exist yet and print blank.
   `ctx.po` marks the context as PO-stage; `orderRefOf` in lib/docs.js prints
   that number as the order reference. */
export function poCtx({
  po, items = [], buyers = [], suppliers = [], poLines = [], transports = [],
  supplierId = "", layout, hidden, colRules, supplierRefs = [], packRule, statutory,
}) {
  const docItems = items.map((i) => docItem(i, hidden, packRule));
  const byId = Object.fromEntries(docItems.map((i) => [i.id, i]));
  const all = (poLines || []).filter((r) => r.po === po);
  const poDate = all.reduce((min, r) => (!min || r.date < min ? r.date : min), null);
  /* "Your Ref" comes off the price list alone (V-7.12.0): the reference given
     with the supplier's latest rate change dated on or before the order. Setup
     → Suppliers no longer keeps one of its own. */
  const sups = suppliers.map(docSupplier).map((s) => ({ ...s, yourReference: refOn(supplierRefs, s.id, poDate) }));
  // Narrowed to one supplier, the order is that supplier's lines of it.
  const mine = supplierId ? all.filter((r) => byId[r.item_id]?.supplierId === supplierId) : all;
  const date = all.reduce((min, r) => (!min || r.date < min ? r.date : min), null);
  const buyerId = all.find((r) => r.buyer_id)?.buyer_id || null;
  const rbi = all.find((r) => r.rbi)?.rbi || 0;

  return {
    po,
    supplierId: supplierId || "",
    colRules: colRules || {},
    cmpItems: itemComparator(suppliers, layout),
    blockOf: itemBlocker(suppliers, layout),
    inv: {
      id: `po-${po}`, invoiceNo: "", date: date || new Date().toISOString().slice(0, 10),
      buyerId, rbi, serialStart: 1,
      vehicles: {}, ship: {}, stepSkip: {}, packingTransports: {}, lines: [],
    },
    buyer: docBuyer(buyers.find((b) => b.id === buyerId) || buyers[0]),
    items: docItems,
    buyerMaster: docOrderLines(mine, byId),
    invoices: [],
    SUPPLIERS: sups,
    BUYERS: buyers.map(docBuyer),
    EXPORTER: exporterOf(statutory),
    transports: transports.map(docTransport),
    supCode: (id) => sups.find((s) => s.id === id)?.code || "—",
  };
}
