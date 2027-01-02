import { Plane, Ship, Truck } from "lucide-react";
import { Field, Input, Select, Seg } from "../../components/ui/index.jsx";
import { useOptions } from "../../api/hooks.js";
import { portsFor } from "../../lib/ports.js";
import { CONTAINER_SIZES, MODES, containerSize, listFor, lutYes, modeLabel, shipMode } from "../../lib/modes.js";

/* The shipment's terms, picked from the lists kept under Setup → Additional
   settings rather than typed fresh on every invoice — so "FOB MUMBAI" is
   spelled one way on every paper.

   Used by record packing (the terms are known when the goods are packed) and
   by the shipment details, which write the same `ship` block of the invoice:

     terms     terms of delivery          payment   terms of payment
     pol       port of loading            pod       ship to port (discharge)
     bank…     the bank account the proceeds come in through
     cartingDate, bookingNo                proformaNo, proformaDate

   An invoice saved before the lists existed may hold a value that is not on
   a list; it is still offered, marked as such, so opening and saving the
   form never silently clears it.

   The terms and both ports are offered for the shipment's mode of transport
   only (Setup ticks Water / Air / Land on each). A value picked under another
   mode is kept and marked "not for Air", never cleared behind the user's back. */

const LEGACY = "__current__";

function ListSelect({ label, value, options, onChange, hint, empty = "— select —", all, mode }) {
  const cur = value || "";
  const known = options.some((o) => o === cur);
  // On the list, just not ticked for this shipment's mode.
  const otherMode = cur && !known && all && all.includes(cur);
  return (
    <Field label={label} hint={hint}>
      <Select value={cur} onChange={(e) => onChange(e.target.value)} aria-label={label} placeholder={empty}>
        <option value="">{empty}</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
        {cur && !known && <option value={cur}>{cur} ({otherMode ? `not for ${modeLabel(mode)}` : "not on the list"})</option>}
      </Select>
    </Field>
  );
}

/* Export under LUT — Yes / No, on record packing and Edit invoice (V-7.16.0).
   The papers read it off the invoice: purchases at GST 0.10 %, the custom
   invoice at 18 % with nothing charged, "Under LUT No. … DT …", and the GST
   letters to each supplier are raised only for a Yes. */
export function LutField({ value, onChange }) {
  return (
    <Field label="Export under LUT" hint="Yes: the goods are bought at GST 0.10 % (IGST, or CGST + SGST 0.05 % each inside Maharashtra), the custom invoice states 18 % with nothing charged under the LUT in Setup → Statutory details, and the GST declaration and GST documents to each supplier are raised. No: IGST paid, as before.">
      <Select value={lutYes(value) ? "yes" : "no"} onChange={(e) => onChange(e.target.value === "yes")} aria-label="Export under LUT">
        <option value="no">No — IGST paid</option>
        <option value="yes">Yes — under LUT</option>
      </Select>
    </Field>
  );
}

/* Water / Air / Land — what the shipment goes by. */
const MODE_ICON = { water: Ship, air: Plane, land: Truck };
export function ModePicker({ value, onChange }) {
  return (
    <Field label="Mode of transport" hint="Decides the ports and terms offered, what the next step asks for, and the papers generated.">
      <Seg options={MODES.map((m) => [m.k, m.label, MODE_ICON[m.k]])} value={value} onChange={onChange} />
    </Field>
  );
}

/* Port of loading and ship-to port, for one mode — step 2 of the shipment. */
export function PortFields({ ship, onSet, buyer }) {
  const o = useOptions().data || {};
  const mode = shipMode(ship);
  const forMode = (key) => listFor(o, key, mode);
  const pods = portsFor(buyer, { ports_ship_to: forMode("ports_ship_to") });
  const hint = (what) => `From Setup → Additional settings → ${what}, ticked ${modeLabel(mode)}.`;
  return (
    <>
      <ListSelect label="Port of loading" value={ship.pol} options={forMode("ports_loading")} all={o.ports_loading}
        mode={mode} onChange={(v) => onSet({ pol: v })} hint={hint("Port of loading")} />
      <ListSelect label="Ship to port (discharge)" value={ship.pod} options={pods} all={o.ports_ship_to} mode={mode}
        onChange={(v) => onSet({ pod: v })}
        hint={buyer?.ports?.length ? `This buyer's ports first. ${hint("Ship to port")}` : hint("Ship to port")} />
    </>
  );
}

/* The entries this shipment holds that its mode does not offer — named in a
   note so the user can pick again. */
export function modeMismatches(ship, options) {
  const mode = shipMode(ship);
  const out = [];
  [["pol", "ports_loading", "Port of loading"], ["pod", "ports_ship_to", "Ship to port"], ["terms", "terms_delivery", "Terms of delivery"]]
    .forEach(([k, key, label]) => {
      const v = ship?.[k];
      if (v && (options?.[key] || []).includes(v) && !listFor(options, key, mode).includes(v)) out.push(`${label} “${v}”`);
    });
  return out;
}

/* What a bank account prints as on the papers — the name and branch on the
   "Through" line, the branch's town under it. */
export const bankLines = (b) => {
  const branch = String(b.branch || "").trim();
  const name = String(b.bank_name || "").trim();
  const bank = branch ? `${name}, ${branch}${/branch$/i.test(branch) ? "" : " BRANCH"}` : name;
  const where = [branch.replace(/\s*branch$/i, ""), b.city, b.state]
    .map((x) => String(x || "").trim()).filter(Boolean).join(", ");
  return { bank, bankAddr: where ? `${where} (INDIA)` : "" };
};

const last4 = (n) => String(n || "").slice(-4);
const bookingClean = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/* Each of the shipment's terms on its own, so a form can set them in the
   order the office reads them (record packing, V-7.17.0). The default export
   below lays them out together for the forms that take them as one run. */
export function TermsField({ ship, onSet }) {
  const o = useOptions().data || {};
  const mode = shipMode(ship);
  return (
    <ListSelect label="Terms of delivery" value={ship.terms} options={listFor(o, "terms_delivery", mode)} all={o.terms_delivery}
      mode={mode} onChange={(v) => onSet({ terms: v })} />
  );
}

export function PaymentField({ ship, onSet }) {
  const o = useOptions().data || {};
  return <ListSelect label="Terms of payment" value={ship.payment} options={o.terms_payment || []} onChange={(v) => onSet({ payment: v })} />;
}

export function BankField({ ship, onSet }) {
  const o = useOptions().data || {};
  const banks = o.banks || [];
  const bankId = ship.bankId && banks.some((b) => b.id === ship.bankId) ? ship.bankId : (ship.bank ? LEGACY : "");
  const pickBank = (id) => {
    if (id === LEGACY) return;
    if (!id) { onSet({ bankId: "", bank: "", bankAddr: "", bankAccount: "", bankIfsc: "" }); return; }
    const b = banks.find((x) => x.id === id);
    if (!b) return;
    onSet({ bankId: b.id, ...bankLines(b), bankAccount: b.account_no || "", bankIfsc: b.ifsc || "" });
  };
  return (
    <Field label="Bank" hint="The account the proceeds come in through — Setup → Additional settings → Banks.">
      <Select value={bankId} onChange={(e) => pickBank(e.target.value)} aria-label="Bank" placeholder="— select —">
        <option value="">— select —</option>
        {banks.map((b) => (
          <option key={b.id} value={b.id}>
            {b.bank_name}{b.branch ? ` — ${b.branch}` : ""}{b.account_no ? ` · A/c …${last4(b.account_no)}` : ""}
          </option>
        ))}
        {bankId === LEGACY && <option value={LEGACY}>{ship.bank} (not on the list)</option>}
      </Select>
    </Field>
  );
}

export const CartingField = ({ ship, onSet }) => (
  <Field label="Carting date"><Input type="date" value={ship.cartingDate || ""} onChange={(e) => onSet({ cartingDate: e.target.value })} aria-label="Carting date" /></Field>
);

export const BookingField = ({ ship, onSet }) => (
  <Field label="Booking number" hint="Letters and digits only.">
    <Input value={ship.bookingNo || ""} onChange={(e) => onSet({ bookingNo: bookingClean(e.target.value) })} placeholder="e.g. MUM0123456" autoComplete="off" />
  </Field>
);

export const ProformaNoField = ({ ship, onSet }) => (
  <Field label="Proforma number"><Input value={ship.proformaNo || ""} onChange={(e) => onSet({ proformaNo: e.target.value })} placeholder="e.g. JG/PI/26-27/014" /></Field>
);

export const ProformaDateField = ({ ship, onSet }) => (
  <Field label="Proforma date"><Input type="date" value={ship.proformaDate || ""} onChange={(e) => onSet({ proformaDate: e.target.value })} aria-label="Proforma date" /></Field>
);

/* 20 feet, 40 feet, 40 HC or LCL (V-7.17.0). A shipment that never chose goes
   in a 20-foot box, so that is what it shows. */
/* Record packing and Edit invoice (V-7.18.6) offer 20 Feet, 40 Feet and LCL
   Cargo (V-7.18.1); a shipment already set to another size still shows it, so
   nothing is changed by opening it. */
const SIZE_LABELS = { 20: "20 Feet", 40: "40 Feet", LCL: "LCL Cargo" };
export const ContainerSizeField = ({ ship, onSet }) => {
  const cur = containerSize(ship);
  const opts = CONTAINER_SIZES.filter((c) => SIZE_LABELS[c.k] || c.k === cur);
  return (
    <Field label="Container size" hint="Printed on the letter to the CHA (“a nominated 1 x 20' FCL shipment”, or “an LCL shipment”), the VGM's container size and the container type ringed on the Container Weight Declaration. Boxes & volume takes its capacity from it.">
      <Select value={cur} onChange={(e) => onSet({ containerSize: e.target.value })} aria-label="Container size">
        {opts.map((c) => <option key={c.k} value={c.k}>{SIZE_LABELS[c.k] || c.label}</option>)}
      </Select>
    </Field>
  );
};

export default function ShipTermsFields({ ship, onSet, buyer, show = {} }) {
  // The ports sit in step 2 of the shipment; record packing shows them here.
  const withPorts = show.ports !== false;
  return (
    <>
      <TermsField ship={ship} onSet={onSet} />
      <PaymentField ship={ship} onSet={onSet} />
      {withPorts && <PortFields ship={ship} onSet={onSet} buyer={buyer} />}
      <BankField ship={ship} onSet={onSet} />
      {show.bankAddr && (
        <Field label="Bank address"><Input value={ship.bankAddr || ""} onChange={(e) => onSet({ bankAddr: e.target.value })} placeholder="GHATKOPAR (E), MUMBAI 400 077 (INDIA)" /></Field>
      )}
      <CartingField ship={ship} onSet={onSet} />
      <BookingField ship={ship} onSet={onSet} />
      {show.proforma && (
        <>
          <ProformaNoField ship={ship} onSet={onSet} />
          <ProformaDateField ship={ship} onSet={onSet} />
        </>
      )}
    </>
  );
}
