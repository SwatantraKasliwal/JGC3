import { useEffect, useMemo, useState } from "react";
import {
  Truck, Container, Ship, Plane, Check, ChevronRight, ChevronLeft, SkipForward, Lock, Plus, Trash2, AlertTriangle,
} from "lucide-react";
import { Modal, Btn, Field, Input, Select, Pill, Note, Step } from "../../components/ui/index.jsx";
import { useIsMobile } from "../../lib/useIsMobile.js";
import { useSuppliers, useTransports, useInvoiceMutations, useBuyers, useOptions, useItems } from "../../api/hooks.js";
import ShipTermsFields, { ModePicker, PortFields, modeMismatches } from "./ShipTermsFields.jsx";
import ModeDocs from "./ModeDocs.jsx";
import { useToast } from "../../providers/ToastProvider.jsx";
import { INV_STATUS_TONE } from "../../lib/constants.js";
import { transportsFor } from "../../lib/transports.js";
import { STEP_LABELS, containerDone, shipStepDone, shipMode, modeLabel, splitVessel, withRate, withVessel, lutYes } from "../../lib/modes.js";
import { invoiceWeights } from "../../lib/weights.js";
import { useTransportLoader } from "../../lib/loaderMode.js";

/* Shipment wizard — three gated steps that move an invoice from
   "Ready to dispatch" → "Dispatched" → "Ready to Ship" → "Shipped".
   Each step unlocks only once the previous one is filled or skipped.
     1  Each supplier's own tax invoice, then the vehicle it came on
     2  The mode of transport (Water / Air / Land), the ports for that mode,
        the shipping bill, then the container & seal, its tare and size and
        the BL (sea, land) — or the cartons, skids and the AWB (air)
     3  The ship's name and voyage by sea, the airline and flights by air

   Since V-7.12.0 nothing here asks for the weights or the packages: the nett
   and gross weights are worked out from the packing list (lib/weights.js) and
   the packages counted, so every paper states the same figures. The shipping
   mark and the proforma are given when the packing is recorded.
   The status shown here mirrors calc.invoice_status on the server, and the
   step rules lib/modes.js (containerDone, shipStepDone). Land runs on the sea
   form until a land document set is supplied. */

const EMPTY_VEHICLE = { vehicleNo: "", transportId: "", transportName: "", source: "", dest: "", invNo: "", invDate: "" };
const MAX_FLIGHTS = 6;

const rowDone = (v) => !!(v && v.vehicleNo && v.source && v.dest);

/* Where the trucks deliver by default: the CFS at Nhava Sheva by sea, the air
   forwarder at Saki Naka by air (Docs/JG_Air_Docs/Despatch Instruction.pdf). */
const defaultDest = (ship) => (shipMode(ship) === "air" ? "Saki Naka" : "Nhava Sheva");

export default function ShipmentWizard({ inv, onClose }) {
  const suppliers = useSuppliers().data || [];
  const transports = useTransports().data || [];
  const items = useItems().data;
  const options = useOptions().data || {};
  const buyer = (useBuyers().data || []).find((b) => b.id === inv.buyer_id);
  const { update } = useInvoiceMutations();
  const toast = useToast();

  const mobile = useIsMobile();

  const supById = (id) => suppliers.find((s) => s.id === id) || {};
  const sups = [...new Set((inv.lines || []).map((l) => l.supplier_id).filter(Boolean))];

  const [vehicles, setVehicles] = useState(() => {
    const v = { ...(inv.vehicles || {}) };
    sups.forEach((s) => {
      const ex = v[s] || {};
      const opts = transportsFor(transports, s);
      const tid = ex.transportId || (inv.packing_transports || {})[s] || opts[0]?.id || "";
      const t = transports.find((x) => x.id === tid);
      const sp = supById(s);
      v[s] = {
        ...EMPTY_VEHICLE, ...ex,
        transportId: tid,
        transportName: ex.transportName || t?.name || "",
        source: ex.source || sp?.place || "",
        dest: ex.dest || defaultDest(inv.ship),
        // The supplier's invoice starts as this shipment's own number and
        // date (V-7.12.1) — checked, and changed where the supplier's differs.
        // A figure cleared on purpose stays cleared.
        invNo: ex.invNo ?? (inv.invoice_no || ""),
        invDate: ex.invDate ?? (inv.date || ""),
      };
    });
    return v;
  });
  /* The form can open before Setup's lists have arrived, and those defaults are
     only worked out once — so fill in what is still blank when they land, and
     keep each transporter's name as Setup now spells it. */
  useEffect(() => {
    if (!transports.length && !suppliers.length) return;
    setVehicles((prev) => {
      const next = { ...prev };
      sups.forEach((s) => {
        const ex = next[s] || EMPTY_VEHICLE;
        const tid = ex.transportId || (inv.packing_transports || {})[s] || transportsFor(transports, s)[0]?.id || "";
        next[s] = {
          ...ex, transportId: tid,
          transportName: transports.find((x) => x.id === tid)?.name || ex.transportName || "",
          source: ex.source || supById(s)?.place || "",
        };
      });
      return next;
    });
  }, [transports, suppliers]); // eslint-disable-line react-hooks/exhaustive-deps

  // The ship's name and voyage are two boxes (V-7.12.0); an older shipment's
  // one line is read back into them.
  const [ship, setShip] = useState(() => ({ ...withRate(inv.ship, inv.rbi), ...splitVessel(inv.ship) }));
  const [skip, setSkip] = useState({ ...(inv.step_skip || {}) });
  const [step, setStep] = useState(1);
  const mode = shipMode(ship);
  // Choosing Air or Land here turns the loading picture at once.
  useTransportLoader(mode);
  const air = mode === "air";
  const labels = STEP_LABELS[mode];

  const done1 = skip.vehicle || (sups.length > 0 && sups.every((s) => rowDone(vehicles[s])));
  const done2 = containerDone(ship, skip);
  const done3 = shipStepDone(ship, skip);
  const unlocked = { 1: true, 2: done1, 3: done1 && done2 };
  const status = done1 && done2 && done3 ? "Shipped"
    : done1 && done2 ? "Ready to Ship"
      : done1 ? "Dispatched" : "Ready to dispatch";
  const mismatched = modeMismatches(ship, options);

  const setVeh = (sid, k, val) => setVehicles((p) => ({ ...p, [sid]: { ...p[sid], [k]: val } }));
  const setSh = (k, val) => setShip((p) => ({ ...p, [k]: val }));
  const setShMany = (patch) => setShip((p) => ({ ...p, ...patch }));
  const setSkp = (k, val) => setSkip((p) => ({ ...p, [k]: val }));
  const pickTransport = (sid, tid) => {
    const t = transports.find((x) => x.id === tid);
    setVehicles((p) => ({ ...p, [sid]: { ...p[sid], transportId: tid, transportName: t?.name || "" } }));
  };

  /* Flight legs — "MH195 DT 11.11.2026, MH 127 DT 13.11.2026". There is always
     one row to type into; an empty row is not saved. */
  const legs = Array.isArray(ship.flights) && ship.flights.length ? ship.flights : [{ no: "", date: "" }];
  const setLeg = (i, k, v) => setSh("flights", legs.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const addLeg = () => legs.length < MAX_FLIGHTS && setSh("flights", [...legs, { no: "", date: "" }]);
  const dropLeg = (i) => setSh("flights", legs.filter((_, j) => j !== i));

  const save = () => {
    const body = withVessel({ ...ship, mode });
    if (Array.isArray(body.flights)) body.flights = body.flights.filter((f) => String(f.no || "").trim());
    update.mutate(
      { id: inv.id, body: { vehicles, ship: body, step_skip: skip } },
      { onSuccess: () => { toast(`Shipment updated · ${inv.invoice_no} — ${status}`); onClose(); } },
    );
  };

  const STEPS = [
    { n: 1, label: "Vehicle details", icon: Truck, done: done1, key: "vehicle" },
    { n: 2, label: labels.s2, icon: air ? Plane : Container, done: done2, key: "container" },
    { n: 3, label: labels.s3, icon: air ? Plane : Ship, done: done3, key: "ship" },
  ];

  const mobileSave = mobile && (
    <div className="wiz-save">
      <Btn size="lg" icon={Check} disabled={update.isPending} onClick={save}>
        {update.isPending ? "Saving…" : "Save shipment details"}
      </Btn>
    </div>
  );
  const skipBox = (k) => (
    <label className="row" style={{ gap: 8, fontSize: 12.5, color: "var(--muted)" }}>
      <input type="checkbox" checked={!!skip[k]} onChange={(e) => setSkp(k, e.target.checked)} />
      <SkipForward size={13} /> Skip this step for now
    </label>
  );
  /* The despatch letter and the letter to the buyer carry the client's own
     letter number and date at their head — by sea and by air alike. */
  const letterNos = (
    <div className="grid-2">
      <Field label="Despatch letter No." hint="Printed at the head of the despatch instructions.">
        <Input value={ship.diRef || ""} onChange={(e) => setSh("diRef", e.target.value)} placeholder="e.g. JG/2026/1151" />
      </Field>
      <Field label="Despatch letter date"><Input type="date" value={ship.diDate || ""} onChange={(e) => setSh("diDate", e.target.value)} /></Field>
      <Field label="Letter to buyer No." hint="Printed at the head of the letter sending the originals.">
        <Input value={ship.ltbRef || ""} onChange={(e) => setSh("ltbRef", e.target.value)} placeholder="e.g. JG/2026/1155" />
      </Field>
      <Field label="Letter to buyer date"><Input type="date" value={ship.ltbDate || ""} onChange={(e) => setSh("ltbDate", e.target.value)} /></Field>
    </div>
  );
  /* The pickup letter to the transporter (11A, by sea) carries when the lorry
     collects and when it is to reach the port across its head. */
  const pickupTimes = (
    <div className="grid-2">
      <Field label="Pickup date" hint="Printed at the head of the pickup letter to the transporter.">
        <Input type="date" value={ship.pickupDate || ""} onChange={(e) => setSh("pickupDate", e.target.value)} />
      </Field>
      <Field label="Pickup time"><Input type="time" value={ship.pickupTime || ""} onChange={(e) => setSh("pickupTime", e.target.value)} /></Field>
      <Field label="Reach port date"><Input type="date" value={ship.reachDate || ""} onChange={(e) => setSh("reachDate", e.target.value)} /></Field>
      <Field label="Reach port time"><Input type="time" value={ship.reachTime || ""} onChange={(e) => setSh("reachTime", e.target.value)} /></Field>
    </div>
  );
  const mismatchNote = mismatched.length > 0 && (
    <Note tone="amber" icon={AlertTriangle}>
      {mismatched.join(", ")} {mismatched.length === 1 ? "is" : "are"} not ticked for {modeLabel(mode)} in Setup → Additional settings — pick again, or tick {modeLabel(mode)} on {mismatched.length === 1 ? "it" : "them"} there.
    </Note>
  );
  /* The weights the papers will print, worked out from the packing list —
     the gross rounded to the nearest 100 kg by sea (lib/weights.js). */
  const wts = useMemo(() => invoiceWeights(inv, items, ship), [inv, items, ship]);
  const kg = (n) => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const weightsNote = items && (
    <Note tone="teal">
      Weights are worked out from the packing list — nett <b>{kg(wts.net)} kg</b>, gross <b>{kg(wts.gross)} kg</b>
      {wts.adjusted ? <> (packed {kg(wts.rawGross)} kg, rounded to the nearest 100 over the {wts.adjusted} heaviest lines)</> : null}
      {air && Number(ship.skidWt) ? <> · with the skids {kg(wts.gross + (Number(ship.skidWt) || 0))} kg</> : null}.
    </Note>
  );
  const sbFields = (
    <>
      <Field label="Shipping bill No."><Input value={ship.sbNo || ""} onChange={(e) => setSh("sbNo", e.target.value)} /></Field>
      <Field label="Shipping bill date"><Input type="date" value={ship.sbDate || ""} onChange={(e) => setSh("sbDate", e.target.value)} aria-label="Shipping bill date" /></Field>
    </>
  );

  return (
    <Modal title={`Shipment · ${inv.invoice_no}`} icon={air ? Plane : Ship} onClose={onClose}
      footer={<>
        <span className="row" style={{ gap: 8, fontSize: 12.5, color: "var(--muted)" }}>
          <Pill tone="teal">{modeLabel(mode)}</Pill>
          Status: <Pill tone={INV_STATUS_TONE[status] || ""}>{status}</Pill>
        </span>
        <div className="row" style={{ gap: 8 }}>
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          {step > 1 && <Btn variant="ghost" icon={ChevronLeft} onClick={() => setStep(step - 1)}>Back</Btn>}
          {step < 3 && <Btn iconRight={ChevronRight} disabled={!unlocked[step + 1]} onClick={() => setStep(step + 1)}>Next step</Btn>}
          <Btn icon={Check} disabled={update.isPending} onClick={save}>{update.isPending ? "Saving…" : "Save"}</Btn>
        </div>
      </>}>
      <div className="wiz-steps">
        {STEPS.map((s) => (
          <button key={s.n} className={`wiz-step${step === s.n ? " on" : ""}${unlocked[s.n] ? "" : " locked"}`}
            onClick={() => unlocked[s.n] && setStep(s.n)}>
            <span className="wiz-ic">{unlocked[s.n] ? (s.done ? <Check size={14} /> : <s.icon size={14} />) : <Lock size={13} />}</span>
            <span className="grow" style={{ textAlign: "left" }}>
              <span className="wiz-t">Step {s.n}</span>
              <span className="wiz-s">{s.label}</span>
            </span>
            {s.done && !skip[s.key] && <Pill tone="green">done</Pill>}
            {skip[s.key] && <Pill tone="amber">skipped</Pill>}
          </button>
        ))}
      </div>

      {step === 1 && (
        <div className="stack">
          <Step n="1" title="Vehicle & invoice details — supplier-wise" hint="One vehicle per supplier on this invoice, and the supplier's invoice number and date — filled with this invoice's own, to check. Pick the transporter you added under Setup → Transport." />
          {sups.map((sid) => {
            const sp = supById(sid);
            const opts = transportsFor(transports, sid);
            return (
              <div key={sid} className="wiz-card">
                <div className="row" style={{ marginBottom: 10, gap: 8 }}>
                  <Pill tone="teal">{sp.code}</Pill>
                  <span style={{ fontWeight: 650, color: "var(--ink)" }}>{sp.name}</span>
                </div>
                <div className="grid-2">
                  {/* The supplier's own tax invoice first, then the lorry it
                      came on (V-7.17.0) — the suppliers' details and the cost
                      sheet print the invoice. */}
                  <Field label="Supplier invoice No." hint={`${sp.code || "The supplier"}'s invoice for these goods — filled with this shipment's invoice number and date; change them if ${sp.code || "the supplier"}'s own differ.`}>
                    <Input value={vehicles[sid]?.invNo || ""} onChange={(e) => setVeh(sid, "invNo", e.target.value)} placeholder="e.g. KP/26-27/0412" />
                  </Field>
                  <Field label="Supplier invoice date">
                    <Input type="date" value={vehicles[sid]?.invDate || ""} onChange={(e) => setVeh(sid, "invDate", e.target.value)} />
                  </Field>
                  <Field label="Transporter" hint="Selected from the transports added for this supplier.">
                    <Select value={vehicles[sid]?.transportId || ""} onChange={(e) => pickTransport(sid, e.target.value)}>
                      <option value="">— select transport —</option>
                      {opts.map((t) => <option key={t.id} value={t.id}>{t.name} · {t.transport_id}</option>)}
                      {!opts.length && <option value="" disabled>No transport added for {sp.code}</option>}
                    </Select>
                  </Field>
                  <Field label="Vehicle number"><Input value={vehicles[sid]?.vehicleNo || ""} onChange={(e) => setVeh(sid, "vehicleNo", e.target.value)} placeholder="e.g. MH-04-KL-2231" /></Field>
                  <Field label="Source"><Input value={vehicles[sid]?.source || ""} onChange={(e) => setVeh(sid, "source", e.target.value)} placeholder={sp.place || "Origin"} /></Field>
                  <Field label="Destination"><Input value={vehicles[sid]?.dest || ""} onChange={(e) => setVeh(sid, "dest", e.target.value)} placeholder={defaultDest(ship)} /></Field>
                </div>
              </div>
            );
          })}
          {!sups.length && <Note tone="amber">This invoice has no supplier on any line — add one under Packing before filling vehicle details.</Note>}
          {!done1 && !skip.vehicle && sups.length > 0 && (
            <Note tone="amber">
              Enter a vehicle number, source and destination for {sups.filter((s) => !rowDone(vehicles[s])).map((s) => supById(s).code).join(", ")} to unlock Step 2.
            </Note>
          )}
          {done1 && !skip.vehicle && <Note tone="teal">Vehicle details complete — Step 2 ({labels.s2.toLowerCase()}) is unlocked.</Note>}
          {skipBox("vehicle")}
          {mobileSave}
        </div>
      )}

      {step === 2 && (
        <div className="stack">
          <Step n="2" title={air ? "Mode, airports & cargo" : "Mode, ports & container"}
            hint={air
              ? "Pick Air, then the airport of loading and the destination — that moves the invoice to “Ready to Ship”."
              : "Pick the mode first — the ports offered follow it. Filling the container & seal moves the invoice to “Ready to Ship”."} />
          <div className="grid-2">
            <ModePicker value={mode} onChange={(m) => setSh("mode", m)} />
          </div>
          <div className="grid-2">
            <PortFields ship={ship} onSet={setShMany} buyer={buyer} />
          </div>
          {mismatchNote}
          {/* After the mode and the ports, in the office's order (V-7.17.0):
              the shipping bill, then the container or the cargo, then the BL
              or the AWB. */}
          {air ? (
            <div className="grid-2">
              {sbFields}
              <Field label="Carton dimensions" hint="For the AWB instructions.">
                <Input value={ship.dims || ""} onChange={(e) => setSh("dims", e.target.value)} placeholder="40 X 40 X 40 CMS" />
              </Field>
              <Field label="No. of skids" hint="The pallets the cartons travel strapped to — printed as “(02 SKIDS)”.">
                <Input type="number" min="0" step="1" value={ship.skids ?? ""} onChange={(e) => setSh("skids", e.target.value)} placeholder="0" />
              </Field>
              <Field label="Skid weight (kg)" hint="Added to the gross weight for the total weight on the papers.">
                <Input type="number" min="0" step="0.001" value={ship.skidWt ?? ""} onChange={(e) => setSh("skidWt", e.target.value)} placeholder="0.000" />
              </Field>
              {/* Typed here with the cargo, as the BL is by sea; with the
                  airline and a flight in step 3 they mark it “Shipped”. */}
              <Field label="AWB No."><Input value={ship.awbNo || ""} onChange={(e) => setSh("awbNo", e.target.value)} placeholder="e.g. 232-19269504" /></Field>
              <Field label="AWB Date"><Input type="date" value={ship.awbDate || ""} onChange={(e) => setSh("awbDate", e.target.value)} /></Field>
            </div>
          ) : (
            <div className="grid-2">
              {sbFields}
              <Field label="Container No."><Input value={ship.container || ""} onChange={(e) => setSh("container", e.target.value)} placeholder="e.g. OOCU0793142" /></Field>
              <Field label="Seal No."><Input value={ship.seal || ""} onChange={(e) => setSh("seal", e.target.value)} placeholder="e.g. IND-0054079" /></Field>
              <Field label="Tare wt (kg)" hint="The container's own weight, off its door — the CWD adds the cargo to it.">
                <Input type="number" min="0" step="0.001" value={ship.tareWt ?? ""} onChange={(e) => setSh("tareWt", e.target.value)} placeholder="e.g. 2185" />
              </Field>
              {/* Container size is chosen on record packing only — the office's
                  step 2 by sea goes from the tare weight to the BL (V-7.18.1). */}
              <Field label="BL No."><Input value={ship.blNo || ""} onChange={(e) => setSh("blNo", e.target.value)} placeholder="e.g. SFPM2605165498" /></Field>
              <Field label="BL Date"><Input type="date" value={ship.blDate || ""} onChange={(e) => setSh("blDate", e.target.value)} /></Field>
            </div>
          )}
          {weightsNote}
          {mode === "land" && <Note tone="teal">Land shipments use the sea form and papers for now — container, seal and BL / consignment note.</Note>}
          {skipBox("container")}
          {mobileSave}
        </div>
      )}

      {step === 3 && (
        <div className="stack">
          {air ? (
            <>
              <Step n="3" title="Airline & flight details" hint="The airline and a flight — with the AWB from step 2 — mark the invoice “Shipped”." />
              {!(ship.awbNo && ship.awbDate) && <Note tone="amber">The AWB number and date are entered in step 2, with the cargo.</Note>}
              <div className="grid-2">
                <Field label="Airline"><Input value={ship.airline || ""} onChange={(e) => setSh("airline", e.target.value)} placeholder="e.g. MALAYSIA AIRLINES" /></Field>
                <Field label="AWB type" hint="As the forwarder books it — e.g. MAWB, HAWB.">
                  <Input value={ship.awbType || ""} onChange={(e) => setSh("awbType", e.target.value)} placeholder="optional" />
                </Field>
              </div>
              {letterNos}
              <div className="wiz-card">
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
                  <span style={{ fontWeight: 650, color: "var(--ink)", fontSize: 13 }}>Flights</span>
                  <Btn size="sm" variant="ghost" icon={Plus} disabled={legs.length >= MAX_FLIGHTS} onClick={addLeg}>Add a leg</Btn>
                </div>
                <div className="stack-sm">
                  {legs.map((l, i) => (
                    <div key={i} className="row wrap" style={{ gap: 8, alignItems: "flex-end" }}>
                      <Field label={`Flight ${i + 1} number`} style={{ flex: "1 1 160px" }}>
                        <Input value={l.no || ""} onChange={(e) => setLeg(i, "no", e.target.value.toUpperCase())} placeholder="e.g. MH195" />
                      </Field>
                      <Field label="Date" style={{ flex: "1 1 160px" }}>
                        <Input type="date" value={l.date || ""} onChange={(e) => setLeg(i, "date", e.target.value)} />
                      </Field>
                      {legs.length > 1 && (
                        <button type="button" className="icon-btn bare" title={`Remove flight ${i + 1}`} onClick={() => dropLeg(i)} style={{ marginBottom: 6 }}>
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              <div className="grid-2">
                <Field label="Place of delivery" hint="Printed as the port of destination — leave blank to use the ship-to port.">
                  <Input value={ship.deliveryPlace || ""} onChange={(e) => setSh("deliveryPlace", e.target.value)} placeholder={ship.pod || "e.g. PERTH"} />
                </Field>
                <Field label="Freight">
                  <Select value={ship.freightTerms || "PREPAID"} onChange={(e) => setSh("freightTerms", e.target.value)} aria-label="Freight">
                    <option value="PREPAID">Prepaid</option>
                    <option value="COLLECT">Collect</option>
                  </Select>
                </Field>
                <Field label="Approx freight (US$)" hint="Sold CFR / CIF, this comes off the invoice value to give the FOB printed on the invoices and the letter to the buyer.">
                  <Input type="number" min="0" step="0.01" value={ship.freight ?? ""} onChange={(e) => setSh("freight", e.target.value)} placeholder="e.g. 352.50" />
                </Field>
                <Field label="Notify party 2" hint="Only if the AWB names a second party.">
                  <Input value={ship.notify2 || ""} onChange={(e) => setSh("notify2", e.target.value)} placeholder="optional" />
                </Field>
                <ShipTermsFields ship={ship} onSet={setShMany} buyer={buyer} show={{ bankAddr: true, ports: false }} />
                <Field label="Exchange rate ₹/$" hint="The rate the customs invoice and the bank documents are converted at.">
                  <Input className="rate" type="number" step="0.01" value={ship.exRate || ""} onChange={(e) => setSh("exRate", e.target.value)} />
                </Field>
              </div>
            </>
          ) : (
            <>
              <Step n="3" title="Ship & shipping details" hint="The ship's name and its voyage — with the BL from step 2 — mark the invoice “Shipped”." />
              <div className="grid-2">
                <Field label="Ship name"><Input value={ship.shipName || ""} onChange={(e) => setSh("shipName", e.target.value)} placeholder="e.g. CAPE SYROS" /></Field>
                <Field label="Voyage No."><Input value={ship.voyage || ""} onChange={(e) => setSh("voyage", e.target.value)} placeholder="e.g. 092E" /></Field>
                {/* Terms and bank come off the lists in Setup → Additional
                    settings (the ports are picked in step 2); carting date and
                    booking are typed here — the proforma on record packing. */}
                <ShipTermsFields ship={ship} onSet={setShMany} buyer={buyer} show={{ bankAddr: true, ports: false }} />
                <Field label="Exchange rate ₹/$" hint="The rate the customs invoice and the bank documents are converted at.">
                  <Input className="rate" type="number" step="0.01" value={ship.exRate || ""} onChange={(e) => setSh("exRate", e.target.value)} />
                </Field>
              </div>
              {letterNos}
              {pickupTimes}
              {!ship.blNo && <Note tone="amber">The BL number and date are entered in step 2, with the container.</Note>}
            </>
          )}
          {mismatchNote}

          {/* Export under LUT (V-7.14.0): the factories' goods bought at the
              concessional 0.1 % and the custom invoice charging no IGST under
              the LUT in Setup → Statutory details. Whether it is, is chosen on
              record packing (V-7.16.0); here only the GST letters to each
              factory are numbered and dated, as the despatch letter is. */}
          {lutYes(ship.lut) && (
            <>
              <Step n="3" title="Export under LUT" hint="Chosen on Shipment → Record packing (Edit invoice changes it). The GST letters to each supplier carry the numbers and dates below." />
              <div className="grid-2">
                <Field label="GST documents letter No." hint="Printed at the head of the GST documents sent with the purchase order; the GST declaration is dated with it.">
                  <Input value={ship.gstDocRef || ""} onChange={(e) => setSh("gstDocRef", e.target.value)} placeholder="e.g. JG/2026/1063" />
                </Field>
                <Field label="GST documents letter date" hint="Blank: the purchase order's date (10 days before the invoice).">
                  <Input type="date" value={ship.gstDocDate || ""} onChange={(e) => setSh("gstDocDate", e.target.value)} />
                </Field>
                <Field label="GST documents (second lot) letter No." hint="Printed at the head of the proof-of-export letter sent after sailing.">
                  <Input value={ship.gstPoeRef || ""} onChange={(e) => setSh("gstPoeRef", e.target.value)} placeholder="e.g. JG/2026/1214" />
                </Field>
                <Field label="GST documents (second lot) letter date" hint="Blank: the day it is printed.">
                  <Input type="date" value={ship.gstPoeDate || ""} onChange={(e) => setSh("gstPoeDate", e.target.value)} />
                </Field>
              </div>
            </>
          )}

          {/* What the e-invoice portal hands back, and the two carriage boxes
              the customs invoice (18) prints. Blank is normal — the form leaves
              them empty, as it does on a shipment that has not been registered
              yet. */}
          <Step n="3" title="e-Invoice & carriage" hint="Printed on the customs invoice. Leave blank until the portal returns them." />
          <div className="grid-2">
            <Field label="IRN No"><Input value={ship.irn || ""} onChange={(e) => setSh("irn", e.target.value)} /></Field>
            <Field label="Other reference(s)"><Input value={ship.otherRef || ""} onChange={(e) => setSh("otherRef", e.target.value)} /></Field>
            <Field label="Ack No"><Input value={ship.ackNo || ""} onChange={(e) => setSh("ackNo", e.target.value)} /></Field>
            <Field label="Ack date"><Input value={ship.ackDt || ""} onChange={(e) => setSh("ackDt", e.target.value)} placeholder="04-05-2026  3:51:00 PM" /></Field>
            <Field label="Pre-carriage by"><Input value={ship.preCarriage || ""} onChange={(e) => setSh("preCarriage", e.target.value)} /></Field>
            <Field label="Place of receipt"><Input value={ship.receiptPlace || ""} onChange={(e) => setSh("receiptPlace", e.target.value)} /></Field>
          </div>
          {skipBox("ship")}
          <ModeDocs mode={mode} invId={inv.id} onOpen={onClose} />
          <Note tone="teal">Once all three steps are filled or skipped, the invoice status becomes <b>Shipped</b> and every downstream document is populated.</Note>
          {mobileSave}
        </div>
      )}
    </Modal>
  );
}
