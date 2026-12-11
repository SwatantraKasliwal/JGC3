/* A label keeps the name alone; what stood in brackets after it — the unit,
   an aside: "Barcode cost (₹ / sheet)", "Skid weight (kg)" — moves into its
   "i", so every label in a row of boxes is one line and the boxes line up
   (V-7.15.0). A star stays with the name ("Buyer name (x) *" → "Buyer name *").
   A bracket with no space before it ("Other reference(s)") is part of the
   word and stays; so does one in the middle ("Serial (carton) start").

   Returns { name, aside } — aside "" when there was nothing to move. */
const ASIDE = /^(.*\S)\s+\(([^()]+)\)(\s*\*)?$/;

export function splitAside(label) {
  if (typeof label !== "string") return { name: label, aside: "" };
  const m = ASIDE.exec(label);
  if (!m || !m[2].trim()) return { name: label, aside: "" };
  return { name: `${m[1]}${m[3] ? " *" : ""}`, aside: m[2].trim() };
}
