/* Mode of transport — sea (water), air or land.

   Setup → Additional settings ticks which modes each port of loading, ship-to
   port and term of delivery serves (`options.modes`), and a shipment offers
   only the entries ticked for its own mode. The mode lives on the invoice's
   `ship` block (`ship.mode`); an invoice without one is a sea shipment — every
   invoice before V-7.5.0 was. Land follows the sea rules and papers until a
   land document set is supplied.

   Mirrored in backend/app/calc.py (SHIP_MODES, ship_mode, container_done,
   ship_step_done) — keep the two in step. */

export const MODES = [
  { k: "water", label: "Water", long: "Sea freight" },
  { k: "air", label: "Air", long: "Air freight" },
  { k: "land", label: "Land", long: "Road / rail" },
];
export const MODE_KEYS = MODES.map((m) => m.k);
export const modeLabel = (k) => MODES.find((m) => m.k === k)?.label || "Water";

/* The lists whose entries carry modes. */
export const MODE_LISTS = ["terms_delivery", "ports_loading", "ports_ship_to"];

export const shipMode = (ship) => {
  const m = String(ship?.mode || "").trim().toLowerCase();
  return MODE_KEYS.includes(m) ? m : "water";
};

/* The modes one entry serves. Nothing saved means it was added before modes
   existed: it serves sea, as everything did then. */
export const entryModes = (options, key, value) => {
  const m = options?.modes?.[key]?.[value];
  return Array.isArray(m) && m.length ? m : ["water"];
};

/* Entries added before modes existed, whose modes have not been confirmed. */
export const unconfirmed = (options, key) => {
  if (!MODE_LISTS.includes(key)) return [];
  const saved = options?.modes?.[key] || {};
  return (options?.[key] || []).filter((v) => !(saved[v] && saved[v].length));
};

/* A list as one mode sees it. A list without modes is offered whole. */
export const listFor = (options, key, mode) => {
  const all = options?.[key] || [];
  if (!MODE_LISTS.includes(key)) return all;
  return all.filter((v) => entryModes(options, key, v).includes(mode));
};

/* What a shipment's step 2 and step 3 need before they count as done. */
export const flightLegs = (ship) => (Array.isArray(ship?.flights) ? ship.flights : [])
  .filter((f) => f && String(f.no || "").trim());

export function containerDone(ship, skip) {
  if (skip?.container) return true;
  const s = ship || {};
  if (shipMode(s) === "air") return !!(s.pol && s.pod);
  return !!(s.container && s.seal);
}

export function shipStepDone(ship, skip) {
  if (skip?.ship) return true;
  const s = ship || {};
  if (shipMode(s) === "air") return !!(s.awbNo && s.awbDate && s.airline && flightLegs(s).length);
  return !!(s.blNo && s.blDate && s.vessel);
}

/* The ship as the papers print it — "CAPE SYROS 092E" — from the ship's name
   and its voyage, typed apart since V-7.12.0. A shipment saved before then has
   only the one box (`vessel`), which is read back into the two: the last word
   is the voyage when it carries a digit. */
/* Printed as their copies print it: "CAPE SYROS VOYAGE 092E" — the word
   VOYAGE between the two (V-7.13.0; it had been dropped, "CAPE SYROS 092E").
   A voyage typed with the word already in front of it is not doubled. */
const VOY = /^(?:voyage|voy)\b\.?:?\s*/i;
export const vesselText = (ship) => {
  const name = String(ship?.shipName || "").trim();
  const voy = String(ship?.voyage || "").trim().replace(VOY, "");
  return name && voy ? `${name} VOYAGE ${voy}` : name || voy;
};

export function splitVessel(ship) {
  const s = ship || {};
  if (s.shipName != null || s.voyage != null) return { shipName: s.shipName || "", voyage: String(s.voyage || "").replace(VOY, "") };
  // "CAPE SYROS VOYAGE 092E" / "XIN MEI ZHOU VOY 0FBIOE1NL" — split at the word.
  const named = /^(.*?)\s*\b(?:voyage|voy)\b\.?:?\s*(.*)$/i.exec(String(s.vessel || "").trim());
  if (named && named[1].trim()) return { shipName: named[1].trim(), voyage: named[2].trim() };
  const words = String(s.vessel || "").trim().split(/\s+/).filter(Boolean);
  if (words.length > 1 && /\d/.test(words[words.length - 1])) {
    return { shipName: words.slice(0, -1).join(" "), voyage: words[words.length - 1] };
  }
  return { shipName: words.join(" "), voyage: "" };
}

/* What a shipment block is saved as: the two boxes, and the one line every
   paper and the status rules read (`vessel`). */
export const withVessel = (ship) => {
  const s = { ...(ship || {}) };
  if (s.shipName != null || s.voyage != null) s.vessel = vesselText(s);
  return s;
};

/* "Shipment details complete" — what the documents screen and the invoice
   modal check before saying the post-shipment fields will print. */
export function shipComplete(ship) {
  const s = ship || {};
  if (shipMode(s) === "air") return !!(s.awbNo && s.airline && flightLegs(s).length && s.pod);
  return !!(s.blNo && s.vessel && s.container && s.pod);
}

/* What identifies the consignment once loaded: the container by sea, the air
   waybill by air. */
export const carriageRef = (ship) => (shipMode(ship) === "air"
  ? (ship?.awbNo ? `AWB ${ship.awbNo}` : "")
  : ship?.container || "");

/* What step 2 and step 3 are called for each mode. */
export const STEP_LABELS = {
  water: { s2: "Container & BL", s3: "Ship & voyage" },
  land: { s2: "Container & BL", s3: "Ship & voyage" },
  air: { s2: "Cargo & airports", s3: "AWB / flight" },
};

/* ---- the papers each mode is shipped on ---------------------------------

   Sea-only papers are the ones about a container or a bill of lading; the air
   set (Docs/JG_Air_Docs) replaces the shipping instructions with the AWB
   instructions and adds the declaration of origin. Everything else is common,
   and the shared papers print their air wording when the shipment goes by air. */
export const SEA_ONLY_DOCS = ["24", "26", "27", "34"];
export const AIR_ONLY_DOCS = ["16A", "26A"];

/* An air shipment is papered with the client's air set and nothing else
   (Docs/JG_Air_Docs) — the sixteen documents its checklist names below. A sea
   (or land) shipment has the whole library less the air-only papers. */
/* Not papers that travel with the goods, so the mode does not touch them: the
   container's costing (35, V-7.11.0) is worked out however it went. */
export const ANY_MODE_DOCS = ["35"];

/* Whether a shipment is exported under LUT (V-7.14.0) — `ship.lut`, saved as
   true / false; a "Yes" typed in by hand counts too. It is chosen on record
   packing and corrected on Edit invoice (V-7.16.0). */
export const lutYes = (v) => v === true || /^(y|yes|true|1)$/i.test(String(v ?? "").trim());

/* The container the goods go in (V-7.17.0) — `ship.containerSize`, chosen on
   record packing and corrected in step 2 of the 3-step shipment. A shipment
   saved before it was asked goes in a 20-foot box, as every paper printed
   then. LCL is cargo too small for a box of its own, shared with others'.

   It is read by the letter to the CHA ("a nominated 1 x 20' FCL shipment"),
   the VGM (item 7, the container size) and the container weight declaration
   (the container type ringed). */
export const CONTAINER_SIZES = [
  { k: "20", label: "20 feet" },
  { k: "40", label: "40 feet" },
  { k: "40HC", label: "40 HC (High Cube)" },
  { k: "LCL", label: "LCL cargo" },
];
export const containerSize = (ship) => {
  const v = String(ship?.containerSize ?? "").trim().toUpperCase().replace(/\s+/g, "");
  return CONTAINER_SIZES.some((c) => c.k === v) ? v : "20";
};
export const isLcl = (ship) => containerSize(ship) === "LCL";

/* The letters only an export under LUT has (V-7.16.0): the GST declaration
   and the GST documents to each factory, and the second lot after sailing.
   They are offered for an invoice packed under LUT and for no other — the
   declaration claims the concessional rate, which an IGST-paid shipment does
   not. The purchase order (8A) is raised only for the declaration to cite, so
   it is held back with them (V-7.17.0). The bank's request letter (40A) goes
   with either. */
export const LUT_ONLY_DOCS = ["8A", "8B", "8C", "30A"];
export const docForLut = (no, ship) => !LUT_ONLY_DOCS.includes(String(no)) || lutYes(ship?.lut);

/* The papers of an export under LUT and the bank's request letter (V-7.14.0)
   go with the goods however they travel — the CA's request letter itself is
   for an air consignment — so they are offered by sea and by air alike. */
export const LUT_DOCS = ["8A", "8B", "8C", "30A", "40A"];
export const docInMode = (no, mode) => (ANY_MODE_DOCS.includes(String(no)) || LUT_DOCS.includes(String(no)) || (mode === "air"
  ? MODE_CHECKLIST.air.generated.includes(String(no))
  : !AIR_ONLY_DOCS.includes(String(no))));

export const docsForMode = (nos, mode) => (nos || []).filter((no) => docInMode(no, mode));

/* The checklist the shipment screens show: what the app generates for this
   mode, in the order the work runs, and what arrives from outside. */
export const MODE_CHECKLIST = {
  air: {
    generated: ["11", "10", "12", "13", "14", "15", "16A", "17", "18", "19", "21", "23", "26A", "30", "31", "33"],
    external: [
      ["Air waybill (AWB)", "Issued by the airline / forwarder against the AWB instructions."],
      ["Shipping bill", "Filed by the CHA at the air cargo complex — its number and date go on step 2."],
      ["Freight certificate", "The forwarder's statement of the air freight — sent to the buyer with the originals."],
      ["Certificate of origin", "From the chamber / DGFT portal — listed on the letter to the buyer."],
    ],
  },
  water: {
    generated: ["11", "10", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "23", "24", "26", "27", "29", "30", "31", "33", "34"],
    external: [
      ["Bill of lading", "Issued by the shipping line against the shipping instructions."],
      ["Shipping bill", "Filed by the CHA — its number and date go on step 2."],
    ],
  },
};
MODE_CHECKLIST.land = MODE_CHECKLIST.water;

/* One ₹/$ rate per invoice (V-7.18.3): the Exchange rate box on the shipment
   details and the 3-step shipment shows the rate given on record packing /
   Edit invoice until one is typed there, and the server keeps
   the two in step on save — so the papers never fall back to a rate nobody
   entered. */
export const withRate = (ship, rbi) => ({
  ...(ship || {}),
  exRate: ship?.exRate || (Number(rbi) > 0 ? String(rbi) : ""),
});
