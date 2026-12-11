import { UNIT_MODES, STICKER_RULES, UOMS } from "../../lib/constants.js";

/* "per pc" / "per 100" after a price's label, so the box says which basis
   the figure in it is in (V-7.15.0). A label may be a function of the form as
   it stands — RecordModal and the add drawer both call it with the draft. */
export const basisWord = (mode) => (mode === "100" ? "per 100" : mode === "custom" ? "custom" : "per pc");
export const fieldLabel = (s, f) => (typeof s.label === "function" ? s.label(f || {}) : s.label);

/* One description of an item's fields, shared by the add drawer and the edit
   modal so the two can never fall out of step. */
export const itemSections = (supOpts) => [
  {
    n: "1", title: "Identity", hint: "OSWIN and GL codes are only used by the ranges that carry them.",
    fields: [
      { key: "code", label: "Code *" }, { key: "gd", label: "GD code *" },
      { key: "oswin", label: "OSWIN code" }, { key: "gl", label: "GL code" },
      { key: "description", label: "Description", type: "textarea", span: 2 },
      { key: "barcode", label: "Bar code number" },
      { key: "supplier_id", label: "Supplier", type: "select", options: supOpts },
      { key: "product_group", label: "Group", type: "group",
        hint: "What the item is — e.g. PP Moulded Fittings. The list — and the order the groups print in — is kept under Setup → Additional settings → Groups & order; + adds a new one. A new item starts in its supplier's. The papers list and print the item with its Group." },
      { key: "group", label: "Size band",
        hint: 'The band the supplier sheets file it under and the bore a pipe is sized by — e.g. 25 MM (1") or PP PIPES M/F THREADED. Optional.' },
    ],
  },
  {
    n: "2", title: "Physical", hint: "Drives boxes, volume and weight on every packing list.",
    fields: [
      { key: "size", label: "Size (mm)" }, { key: "length", label: "Length (mm)" },
      { key: "uom", label: "Ordered in", type: "select", options: UOMS, allowEmpty: false },
      { key: "pack_unit", label: "Pieces per unit pack", type: "number" },
      { key: "packing", label: "Pieces per box *", type: "number" },
      { key: "packaging_type", label: "Type of packaging", type: "packaging",
        hint: "What it travels in — the list is kept under Setup → Additional settings; + adds a new one." },
      { key: "volume", label: "Volume / box (m³)", type: "number", step: "0.001" },
      { key: "net_per_box", label: "Nett weight / box (kg)", type: "number", step: "0.001" },
      { key: "gross_per_box", label: "Gross weight / box (kg)", type: "number", step: "0.001" },
      { key: "boxes_per_container", label: "Boxes per container", type: "number", step: "1",
        hint: "Standard container capacity — Kiran, VP and Hansa items 500; Oswin's item by item, off their Boxes per Container sheet (a new Oswin item takes its figure from it by GD code). The price list costs a container at this many boxes and spreads its freight and other charges over them. Blank (0) works it out from the volume." },
    ],
  },
  {
    n: "3", title: "Barcode stickers & labels",
    hint: "Stickers per box = ( bag + piece ) × multiplier, rounded on the GRN range. Labels = boxes × that × the allowance. Sheets = RoundUp ( labels ÷ labels per sheet ).",
    fields: [
      { key: "bg_per_box", label: "Bag stickers / box", type: "number" },
      { key: "p_per_box", label: "Piece stickers / box", type: "number" },
      { key: "sticker_mult", label: "Sticker multiplier", type: "number", step: "0.01", hint: "1.1 on most rows" },
      { key: "sticker_round", label: "Round the total?", type: "bool", hint: "Yes on the GRN range" },
      { key: "stickers_fixed", label: "Fixed total (override)", type: "number", hint: "0 = work it out" },
      { key: "label_spoilage", label: "Label allowance", type: "number", step: "0.01", hint: "1.05 on the Oswin range" },
      { key: "type_up", label: "Labels per sheet", type: "number" },
      { key: "sticker_rule", label: "Range", type: "select", options: STICKER_RULES, allowEmpty: false },
    ],
  },
  {
    n: "4", title: "HSN & pricing",
    hint: "HSN drives GST. The basis (per piece / per 100) sits before each price and groups the Proforma.",
    fields: [
      { key: "hsn", label: "HSN code" },
      { key: "value_mode", label: "Purchase basis", type: "select", options: UNIT_MODES, allowEmpty: false },
      { key: "unit_value", label: (f) => `Purchase price ₹ ${basisWord(f?.value_mode)}`, type: "number", step: "0.0001",
        hint: "Typed in the Purchase basis beside it — per piece, or per 100 pieces for a supplier who quotes by the hundred (VP, Hansa, Kiran). Up to four places. The price list and the orders work it out a piece at a time." },
      { key: "fob_mode", label: "FOB basis", type: "select", options: UNIT_MODES, allowEmpty: false },
      { key: "unit_fob100", label: (f) => `FOB price $ ${basisWord(f?.fob_mode)}`, type: "number", step: "0.0001",
        hint: "Typed in the FOB basis beside it — per piece or per 100 pieces. Up to four places." },
      { key: "source_sheet", label: "Source sheet", hint: "Where in Masters.xlsx this row came from" },
    ],
  },
];

/* Flattened into the RecordModal schema, section headers included. */
export const itemSchema = (supOpts) =>
  itemSections(supOpts).flatMap((s) => [{ section: s.title, hint: s.hint }, ...s.fields]);

export const ITEM_NUM = ["pack_unit", "packing", "volume", "net_per_box", "gross_per_box",
  "bg_per_box", "p_per_box", "type_up", "sticker_mult", "stickers_fixed", "label_spoilage",
  "unit_value", "unit_fob100", "boxes_per_container"];

/* Boxes a standard container takes, for a new item of a supplier whose figure
   is known (V-7.12.0): Kiran, VP and Hansa fill one at 500 boxes. Oswin's is to
   come, so its items are left blank. Mirrors calc.standard_boxes. */
export const STANDARD_BPC = 500;
export function standardBoxes(sup) {
  const t = `${sup?.code || ""} ${sup?.name || ""}`.trim();
  if (!t || /oswin/i.test(t)) return null;
  return /\bkiran\b|\bhansa\b|\bvp\b|^vp/i.test(t) ? STANDARD_BPC : null;
}
