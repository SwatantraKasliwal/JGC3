import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Layers, Globe, Truck, Route, Users as UsersIcon, Plus, Trash2, AlertTriangle, SlidersHorizontal, Columns3, BadgeCheck, Activity } from "lucide-react";
import {
  Card, CardHead, Btn, Seg, Field, Input, Select, Pill, Mono, EditBtn, Empty, Note, Step, Spinner, ErrorState,
} from "../../components/ui/index.jsx";
import { useAuth } from "../../auth/AuthProvider.jsx";
import { useIsMobile } from "../../lib/useIsMobile.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import {
  useSuppliers, useCreateSupplier, useUpdateSupplier, useDeleteSupplier,
  useBuyers, useCreateBuyer, useUpdateBuyer, useDeleteBuyer,
  useTransports, useCreateTransport, useUpdateTransport, useDeleteTransport,
  useItemGroups, useUsers, useOptions,
} from "../../api/hooks.js";
import { EMPTY_SUPPLIER, supplierBundles } from "../../lib/constants.js";
import UsersPanel from "./UsersPanel.jsx";
import ItemsPanel from "./ItemsPanel.jsx";
import RecordModal from "./RecordModal.jsx";
import AdditionalSettingsPanel from "./AdditionalSettingsPanel.jsx";
import DocColumnsPanel from "./DocColumnsPanel.jsx";
import StatutoryPanel from "./StatutoryPanel.jsx";
import ActivityLogPanel from "./ActivityLogPanel.jsx";

/* Setup — everything you configure once and rarely touch again.

   Items get their own panel (a few hundred rows need finding before editing);
   buyers, suppliers and transports are short lists, so each is a list beside
   the form that adds to it. */

/* A list of what is already saved, and the form that adds to it.

   On a desktop the two sit side by side, which is what makes adding five
   suppliers in a row quick. A phone has no room for both, so the form becomes
   an "Add" button at the top of the list and opens as a dialog — the saved
   records stay the first thing on screen either way. */
function PartyPanel({ title, icon, count, children, form, mobile, addLabel, onAdd }) {
  if (mobile) {
    return (
      <Card>
        <CardHead icon={icon} title={`${count} ${title}`}>
          <Btn size="sm" icon={Plus} onClick={onAdd}>{addLabel}</Btn>
        </CardHead>
        <div>{children}</div>
      </Card>
    );
  }
  return (
    <div className="split" style={{ gridTemplateColumns: "minmax(0,1.35fr) minmax(0,1fr)" }}>
      <Card>
        <CardHead icon={icon} title={`${count} ${title}`} />
        <div>{children}</div>
      </Card>
      <Card pad>{form}</Card>
    </div>
  );
}

const SUPPLIER_SCHEMA = [
  { key: "code", label: "Code *" }, { key: "name", label: "Name *", span: 2 },
  { key: "gstin", label: "GSTIN" },
  { key: "addr", label: "Address", type: "textarea", span: 2 },
  { key: "place", label: "Place" }, { key: "pin", label: "PIN code" }, { key: "state", label: "State" },
  /* "Your Ref" on the supplier PO comes off the price list now (Other Reports →
     Price list → Your Ref, V-7.12.0), so it is no longer kept here. */
  {
    key: "gst_pct", label: "GST %", type: "pct",
    hint: "GST on this supplier's items, e.g. 12. Left blank, the documents use the rate the item's HSN code implies.",
  },
  {
    key: "cartons", label: "Cartons", type: "select", allowEmpty: false,
    options: [{ value: "Yes", label: "Yes" }, { value: "No", label: "No" }],
    hint: "Whether this supplier's goods go in cartons we pay for. No leaves the carton cost off its lines in Costing and the price list.",
  },
  {
    key: "bundles", label: "Bundles", type: "select", allowEmpty: false,
    options: [{ value: "Yes", label: "Yes" }, { value: "No", label: "No" }],
    hint: "Whether this supplier's goods go in bundles as well as cartons. Yes keeps the PACKED IN column and the CARTONS / BUNDLES rows on its packing (Oswin, Pushpam); No leaves them off.",
  },
  {
    key: "commission_pct", label: "Commission %", type: "pct",
    hint: "Buying commission on this supplier's goods, as a % of the purchase value — e.g. Hansa 3. Left blank, none. Costing and the price list charge it.",
  },
  {
    key: "processing_pct", label: "Direct processing cost %", type: "pct",
    hint: "The cost sheet's 3. Direct Cost of Processing, as a % of the value of indigenous raw materials — e.g. Oswin 10, VP / Hansa / Kiran 8, Pushpam 40. Left blank, the cost sheet shows 0 and says it is not set.",
  },
  {
    key: "gst_office", label: "GST office", type: "textarea", span: 2,
    hint: "The supplier's GST jurisdictional office, a line to a line — e.g. The Asst Commissioner of UTGST & CGST / Udyog Bhavan, 3rd Floor, / Bhenslore / Kunta / DAMAN. The GST declaration of an export under LUT is addressed to it.",
  },
  {
    key: "weights", label: "Weights", type: "select", allowEmpty: false,
    options: [{ value: "auto", label: "Auto" }, { value: "manual", label: "Manual" }],
    hint: "Whether this supplier's box weights are worked out or entered by hand",
  },
];
/* `ports` is picked from Setup → Additional settings → Ship to port, so the
   schema is built with that list in hand. */
const BUYER_SCHEMA = (portOpts) => [
  { key: "name", label: "Buyer name *", span: 2 }, { key: "brand", label: "Trading as (brand)", span: 2 },
  { key: "addr", label: "Address", type: "textarea", span: 4 },
  { key: "country", label: "Country" },
  { key: "curr", label: "Currency" }, { key: "order_no", label: "Buyer order no.", span: 2 },
  {
    key: "ports", label: "Ports (ship to)", type: "multiselect", options: portOpts, span: 4,
    hint: "Pick every port this buyer takes delivery at — from Additional settings → Ship to port.",
    empty: "No ports yet — add them under Setup → Additional settings → Ship to port.",
  },
  {
    key: "our_reference", label: "Our reference", span: 2,
    hint: "Our own file reference for this buyer — prints under the shipping marks on the supplier purchase order.",
  },
  /* The buyer's own letterhead. Document 17 reproduces their purchase order
     form, so these are their details, not ours — leave them blank for a buyer
     whose form we do not print. */
  {
    key: "logo", label: "Logo", type: "image", span: 2,
    hint: "The mark above their name on their letterhead, as it prints at the top of the proforma.",
  },
  {
    key: "signature", label: "Signature", type: "image", span: 2,
    hint: "Their signature, as they sign their order. Prints at the foot of every page of the proforma's PDF only, not in Excel or Word.",
  },
  {
    key: "stamp", label: "Round stamp", type: "image", span: 2,
    hint: "Their round rubber stamp, set over the signature. PDF only, like the signature.",
  },
  { key: "tagline", label: "Tagline", span: 2, hint: "The line under their name on their letterhead — e.g. Plumbing & Irrigation." },
  { key: "ac_code", label: "A/C code", hint: "The account code they file us under, as it prints on their purchase order." },
  { key: "abn", label: "ABN" }, { key: "acn", label: "ACN" },
  { key: "tel", label: "Telephone" }, { key: "fax", label: "Fax" },
  { key: "po_box", label: "PO box", span: 2, hint: "The postal address on the foot of their form, beside the street address." },
  { key: "web", label: "Website" }, { key: "email", label: "E-mail", span: 2 },
];

// The add forms start from the same blanks the edit modals save back to, so a
// field can never exist in one and be missing from the other.
const BLANK_SUPPLIER = { code: "", name: "", place: "", gstin: "", addr: "", pin: "", state: "", gst_pct: "", cartons: "Yes", bundles: "No", commission_pct: "", processing_pct: "", gst_office: "" };
/* The Yes / No the form shows for what the API keeps as true / false. Bundles
   not yet set reads as its default: Oswin and Pushpam Yes, the rest No. */
const supplierForm = (s) => ({ ...s, cartons: s.cartons === false ? "No" : "Yes", bundles: supplierBundles(s) ? "Yes" : "No" });
const BLANK_BUYER = {
  name: "", brand: "", country: "", curr: "USD", ship_to: "", addr: "", order_no: "", our_reference: "",
  tagline: "", ac_code: "", abn: "", acn: "", tel: "", fax: "", web: "", email: "", po_box: "", logo: "",
  signature: "", stamp: "",
  ports: [],
};

/* The documents still print one "ship to" port for a buyer; it is the first of
   the ports picked, so the papers and the list never disagree. A buyer saved
   with no ports keeps whatever port it had. A GST % typed into the side form
   arrives as text — blank is "not set", which is not 0 %. */
const withShipTo = (b) => ({ ...b, ports: b.ports || [], ship_to: (b.ports && b.ports[0]) || b.ship_to || "" });
const gstOf = (v) => (v === "" || v == null ? null : Number(v));

/* A buyer's ports, offered from the master list; a buyer saved before ports
   were a list shows its old single port ticked. */
const portsOf = (b) => (b.ports?.length ? b.ports : (b.ship_to ? [b.ship_to] : []));
const BLANK_TRANSPORT = { name: "", transport_id: "", supplier_ids: [] };

/* Bring a record or card into view once its tab has drawn it, and mark it for a
   moment so the eye lands on the right one. Gives up after a few seconds. */
function showFound(id, tries = 40) {
  const at = [...document.querySelectorAll("[data-find]")].find((x) => x.dataset.find === id);
  // A card's wrapper takes no box of its own, so the grid lays the card out.
  const el = at?.classList.contains("find-wrap") ? at.firstElementChild : at;
  if (!el) { if (tries) setTimeout(() => showFound(id, tries - 1), 100); return; }
  el.scrollIntoView({ block: el.offsetHeight > window.innerHeight / 2 ? "start" : "center" });
  el.classList.add("found");
  setTimeout(() => el.classList.remove("found"), 2600);
}

export default function SetupPage() {
  const { isAdmin, has } = useAuth();
  const toast = useToast();
  const canItems = has("setup.items");
  const canParties = has("setup.parties");
  const [tab, setTabNow] = useState(canItems ? "items" : canParties ? "buyers" : "users");
  /* Document columns holds its changes until Save: leaving the tab with any
     unsaved asks first (the panel's own dialog — Save, Discard or stay). */
  const [colsDirty, setColsDirty] = useState(false);
  const [leaveTo, setLeaveTo] = useState(null);
  const setTab = (t) => {
    if (t === tab) return;
    if (tab === "doccols" && colsDirty) setLeaveTo(t);
    else setTabNow(t);
  };
  /* ?tab=users — the gear in the profile menu — or any tab from the search box
     (V-7.18.6): &at= the record or card to bring into view, &q= / &sup= what to
     narrow Items to. Taken once and cleared, so the same link works again while
     Setup is already open. */
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab");
  const [itemsAsk, setItemsAsk] = useState({ n: 0, q: "", sup: "" });
  useEffect(() => {
    if (!asked) return;
    const ok = ["users", "activity"].includes(asked) ? isAdmin
      : asked === "items" ? canItems
        : ["buyers", "suppliers", "transports"].includes(asked) ? canParties
          : ["doccols", "statutory", "additional"].includes(asked) && (canItems || canParties);
    if (ok) {
      setTab(asked);
      if (asked === "items") setItemsAsk((p) => ({ n: p.n + 1, q: params.get("q") || "", sup: params.get("sup") || "" }));
      if (params.get("at")) showFound(params.get("at"));
    }
    setParams({}, { replace: true });
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
  const options = useOptions().data || {};
  const portOpts = (options.ports_ship_to || []).map((p) => ({ value: p, label: p }));
  const buyerSchema = BUYER_SCHEMA(portOpts);
  const [editing, setEditing] = useState(null);
  // On a phone the add form is a dialog rather than a column beside the list.
  const [creating, setCreating] = useState(null);
  const [failed, setFailed] = useState("");
  const mobile = useIsMobile();

  const suppliersQ = useSuppliers();
  const buyersQ = useBuyers();
  const transportsQ = useTransports();
  const suppliers = suppliersQ.data || [];
  const buyers = buyersQ.data || [];
  const transports = transportsQ.data || [];
  /* Each list says it is loading (or could not load) before it ever says
     "nothing added yet". */
  const listState = (q, label) => (q.data === undefined
    ? (q.isError ? <ErrorState error={q.error} onRetry={q.refetch} /> : <Spinner label={label} />)
    : null);
  const groups = useItemGroups().data || [];
  const users = useUsers(isAdmin).data || [];
  const itemCount = groups.reduce((s, g) => s + g.count, 0);

  const supCode = (id) => suppliers.find((s) => s.id === id)?.code || "—";
  const supOpts = suppliers.map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }));

  const createSupplier = useCreateSupplier(); const updateSupplier = useUpdateSupplier(); const delSupplier = useDeleteSupplier();
  const createBuyer = useCreateBuyer(); const updateBuyer = useUpdateBuyer(); const delBuyer = useDeleteBuyer();
  const createTransport = useCreateTransport(); const updateTransport = useUpdateTransport(); const delTransport = useDeleteTransport();

  const [sDraft, setSDraft] = useState(BLANK_SUPPLIER);
  const [bDraft, setBDraft] = useState(BLANK_BUYER);
  const [tDraft, setTDraft] = useState(BLANK_TRANSPORT);

  const TRANSPORT_SCHEMA = [
    { key: "name", label: "Transport name *", span: 2 },
    { key: "transport_id", label: "Transport ID (GSTIN)", span: 2 },
    {
      key: "supplier_ids", label: "Suppliers served", type: "multiselect", options: supOpts, span: 4,
      hint: "A carrier may collect from more than one supplier — pick every one it serves.",
    },
  ];

  return (
    <div className="stack">
      <Seg options={[
        ...(canItems ? [["items", `Items · ${itemCount}`, Layers]] : []),
        ...(canParties ? [["buyers", `Buyers · ${buyers.length}`, Globe], ["suppliers", `Suppliers · ${suppliers.length}`, Truck], ["transports", `Transport · ${transports.length}`, Route]] : []),
        ...(isAdmin ? [["users", `Users · ${users.length}`, UsersIcon]] : []),
        ...((canItems || canParties) ? [["doccols", "Document columns", Columns3],
          // The exporter's PAN, GSTIN, IEC, LUT, RCMC and MSME numbers (V-7.12.0) —
          // just before Additional settings since V-7.12.2.
          ["statutory", "Statutory details", BadgeCheck],
          ["additional", "Additional settings", SlidersHorizontal]] : []),
        // Who signed in when, from where, and what they last worked on (V-7.18.2).
        ...(isAdmin ? [["activity", "Activity log", Activity]] : []),
      ]} value={tab} onChange={setTab} />

      {failed && <Note tone="amber" icon={AlertTriangle}>{failed}</Note>}

      {tab === "items" && canItems && <ItemsPanel key={itemsAsk.n} initialQ={itemsAsk.q} initialSup={itemsAsk.sup} />}
      {tab === "additional" && (canItems || canParties) && <AdditionalSettingsPanel />}
      {tab === "activity" && isAdmin && <ActivityLogPanel />}
      {tab === "statutory" && (canItems || canParties) && <StatutoryPanel />}
      {tab === "doccols" && (canItems || canParties) && <DocColumnsPanel onDirty={setColsDirty} leave={leaveTo}
        onLeave={(go) => { if (go) setTabNow(leaveTo); setLeaveTo(null); }} />}

      {/* ---------------- BUYERS ---------------- */}
      {tab === "buyers" && (
        <PartyPanel title={`buyer${buyers.length === 1 ? "" : "s"}`} icon={Globe} count={buyers.length}
          mobile={mobile} addLabel="Add buyer" onAdd={() => setCreating({ type: "buyer" })}
          form={<>
            <div style={{ marginBottom: 14 }}><Step n="+" title="Add a buyer" hint="Nothing technical — it is just a form." /></div>
            <div className="stack-sm">
              <Field label="Buyer name"><Input value={bDraft.name} onChange={(e) => setBDraft({ ...bDraft, name: e.target.value })} placeholder="e.g. Aqua Distributors Ltd" /></Field>
              <Field label="Trading as (brand)"><Input value={bDraft.brand} onChange={(e) => setBDraft({ ...bDraft, brand: e.target.value })} placeholder="e.g. AquaMark" /></Field>
              <div className="grid-2">
                <Field label="Country"><Input value={bDraft.country} onChange={(e) => setBDraft({ ...bDraft, country: e.target.value })} placeholder="e.g. Australia" /></Field>
                <Field label="Currency"><Input value={bDraft.curr} onChange={(e) => setBDraft({ ...bDraft, curr: e.target.value })} /></Field>
              </div>
              <Field label="Ports (ship to)" hint="Every port this buyer takes delivery at — added under Setup → Additional settings → Ship to port.">
                <div className="row wrap" style={{ gap: 6, padding: "4px 0" }}>
                  {portOpts.length ? portOpts.map((o) => {
                    const on = bDraft.ports.includes(o.value);
                    return (
                      <button key={o.value} type="button" className={`pill${on ? " pill-teal" : ""}`}
                        style={{ cursor: "pointer", border: "1px solid var(--line)" }}
                        onClick={() => setBDraft((p) => ({ ...p, ports: on ? p.ports.filter((x) => x !== o.value) : [...p.ports, o.value] }))}>
                        {on ? "✓ " : ""}{o.label}
                      </button>
                    );
                  }) : <span style={{ fontSize: 12, color: "var(--faint)" }}>No ports yet — add them under Additional settings → Ship to port.</span>}
                </div>
              </Field>
              <Field label="Address" hint="Prints as the consignee on the proforma, the customs invoice and the BL annexure.">
                <textarea className="input" rows={2} style={{ resize: "vertical", fontFamily: "inherit" }}
                  value={bDraft.addr} onChange={(e) => setBDraft({ ...bDraft, addr: e.target.value })}
                  placeholder="e.g. 13, Tesla Link, Wangara WA 6065" />
              </Field>
              <Field label="Buyer order no."><Input value={bDraft.order_no} onChange={(e) => setBDraft({ ...bDraft, order_no: e.target.value })} placeholder="e.g. JG/26-P/09" /></Field>
              <Field label="Our reference" hint="Our own file reference for this buyer. It prints under the shipping marks on the supplier purchase order and carries into the Excel exports.">
                <Input value={bDraft.our_reference} onChange={(e) => setBDraft({ ...bDraft, our_reference: e.target.value })} placeholder="e.g. JG/EXP/26-27/AU" />
              </Field>
              <div>
                <Btn icon={Plus} disabled={!bDraft.name || createBuyer.isPending} onClick={() => createBuyer.mutate(
                  withShipTo(bDraft),
                  { onSuccess: () => { toast(`Buyer ${bDraft.name} added`); setBDraft(BLANK_BUYER); } },
                )}>Add buyer</Btn>
              </div>
            </div>
          </>}>
          {listState(buyersQ, "Loading buyers…") || (buyers.length ? buyers.map((b, i) => (
            <div key={b.id} data-find={b.id} style={{ padding: "14px 16px", borderTop: i ? "1px solid var(--border)" : "none" }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <div className="row" style={{ gap: 10, alignItems: "center" }}>
                  {b.logo && <img src={b.logo} alt="" style={{ height: 28, maxWidth: 60, objectFit: "contain" }} />}
                  <div>
                    <div style={{ color: "var(--ink)", fontWeight: 650, fontSize: 14 }}>{b.name}</div>
                    <div style={{ fontSize: 11.5, color: "var(--faint)" }}>Trading as {b.brand || "—"}</div>
                  </div>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <EditBtn onClick={() => setEditing({ type: "buyer", value: b })} />
                  <button className="icon-btn bare" title="Delete buyer"
                    onClick={() => delBuyer.mutate(b.id, { onError: (e) => setFailed(e.message), onSuccess: () => toast(`Buyer ${b.name} removed`) })}><Trash2 size={14} /></button>
                </div>
              </div>
              <div className="grid-3" style={{ marginTop: 12, gap: 12 }}>
                {[["Country", b.country], ["Currency", b.curr], ["Ports", portsOf(b).join(", ")], ["Address", b.addr],
                  ["Order no.", b.order_no], ["Our reference", b.our_reference], ["Tagline", b.tagline],
                  ["A/C code", b.ac_code], ["Telephone", b.tel], ["E-mail", b.email]].map(([k, v]) => (
                  <div key={k}><div style={{ fontSize: 10.5, color: "var(--faint)" }}>{k}</div><div style={{ fontSize: 12.5, color: "var(--ink-2)", fontWeight: 500 }}>{v || "—"}</div></div>
                ))}
              </div>
            </div>
          )) : <Empty icon={Globe} title="No buyers yet">Add your first buyer with the form beside this list.</Empty>)}
        </PartyPanel>
      )}

      {/* ---------------- SUPPLIERS ---------------- */}
      {tab === "suppliers" && (
        <PartyPanel title="suppliers" icon={Truck} count={suppliers.length}
          mobile={mobile} addLabel="Add supplier" onAdd={() => setCreating({ type: "supplier" })}
          form={<>
            <div style={{ marginBottom: 14 }}><Step n="+" title="Add a supplier" hint="Name, GSTIN and address print on the supplier PO and the e-way bill." /></div>
            <div className="stack-sm">
              <Field label="Supplier name"><Input value={sDraft.name} onChange={(e) => setSDraft({ ...sDraft, name: e.target.value })} placeholder="e.g. Anand Polymers" /></Field>
              <div className="grid-2">
                <Field label="Code"><Input value={sDraft.code} onChange={(e) => setSDraft({ ...sDraft, code: e.target.value })} placeholder="e.g. AP" /></Field>
                <Field label="GSTIN"><Input value={sDraft.gstin} onChange={(e) => setSDraft({ ...sDraft, gstin: e.target.value })} placeholder="e.g. 27AAEFK9877D1ZX" /></Field>
              </div>
              <Field label="Address" hint="Prints on the supplier PO, the e-way bill and the supplier-details sheet.">
                <textarea className="input" rows={2} style={{ resize: "vertical", fontFamily: "inherit" }}
                  value={sDraft.addr} onChange={(e) => setSDraft({ ...sDraft, addr: e.target.value })}
                  placeholder="e.g. Gala No 5, 1st Floor, Meenakshi Industrial Estate-2" />
              </Field>
              <div className="grid-3">
                <Field label="Place"><Input value={sDraft.place} onChange={(e) => setSDraft({ ...sDraft, place: e.target.value })} placeholder="e.g. Daman" /></Field>
                <Field label="PIN code"><Input value={sDraft.pin} onChange={(e) => setSDraft({ ...sDraft, pin: e.target.value })} placeholder="e.g. 396210" /></Field>
                <Field label="State"><Input value={sDraft.state} onChange={(e) => setSDraft({ ...sDraft, state: e.target.value })} placeholder="e.g. Maharashtra" /></Field>
              </div>
              <div className="grid-3">
                <Field label="GST %" hint="GST on every item this supplier makes, e.g. 12. Left blank, the documents use the rate the HSN code implies.">
                  <Input value={sDraft.gst_pct} inputMode="decimal" placeholder="e.g. 12"
                    onChange={(e) => setSDraft({ ...sDraft, gst_pct: e.target.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1") })} />
                </Field>
                <Field label="Cartons" hint="Packed in cartons we pay for? No leaves the carton cost off in Costing and the price list.">
                  <Select value={sDraft.cartons} onChange={(e) => setSDraft({ ...sDraft, cartons: e.target.value })} aria-label="Cartons">
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                  </Select>
                </Field>
                <Field label="Commission %" hint="% of the purchase value — e.g. Hansa 3. Blank, none.">
                  <Input value={sDraft.commission_pct} inputMode="decimal" placeholder="e.g. 3"
                    onChange={(e) => setSDraft({ ...sDraft, commission_pct: e.target.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1") })} />
                </Field>
              </div>
              <div className="grid-3">
                <Field label="Bundles" hint="Goods go in bundles as well as cartons? Yes keeps the cartons / bundles break-up on its packing (Oswin, Pushpam).">
                  <Select value={sDraft.bundles} onChange={(e) => setSDraft({ ...sDraft, bundles: e.target.value })} aria-label="Bundles">
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                  </Select>
                </Field>
                <Field label="Direct processing cost %" hint="Cost sheet: % of the value of indigenous raw materials — e.g. Oswin 10, VP / Hansa / Kiran 8, Pushpam 40. Blank, not set (0).">
                  <Input value={sDraft.processing_pct} inputMode="decimal" placeholder="e.g. 8"
                    onChange={(e) => setSDraft({ ...sDraft, processing_pct: e.target.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1") })} />
                </Field>
              </div>
              <Field label="GST office" hint="The supplier's GST jurisdictional office, a line to a line. The GST declaration of an export under LUT is addressed to it.">
                <textarea className="input" rows={3} style={{ resize: "vertical", fontFamily: "inherit" }}
                  value={sDraft.gst_office} onChange={(e) => setSDraft({ ...sDraft, gst_office: e.target.value })}
                  placeholder={"e.g. The Asst Commissioner of UTGST & CGST\nUdyog Bhavan, 3rd Floor,\nDAMAN"} />
              </Field>
              <div>
                <Btn icon={Plus} disabled={!sDraft.name || createSupplier.isPending} onClick={() => createSupplier.mutate(
                  { ...EMPTY_SUPPLIER, ...sDraft, gst_pct: gstOf(sDraft.gst_pct), commission_pct: gstOf(sDraft.commission_pct), processing_pct: gstOf(sDraft.processing_pct), code: sDraft.code || sDraft.name.slice(0, 2).toUpperCase() },
                  { onSuccess: () => { toast(`Supplier ${sDraft.name} added`); setSDraft(BLANK_SUPPLIER); } },
                )}>Add supplier</Btn>
              </div>
            </div>
          </>}>
          {listState(suppliersQ, "Loading suppliers…") || (suppliers.length ? suppliers.map((s, i) => (
            <div key={s.id} data-find={s.id} className="row" style={{ padding: "12px 16px", borderTop: i ? "1px solid var(--border)" : "none", justifyContent: "space-between" }}>
              <div style={{ minWidth: 0 }}>
                <div className="row" style={{ gap: 7 }}>
                  <span style={{ color: "var(--ink)", fontWeight: 650, fontSize: 13.5 }}>{s.name}</span>
                  <Pill>{s.code}</Pill>
                  {s.gst_pct != null && <Pill tone="teal">GST {Number(s.gst_pct)}%</Pill>}
                  {s.commission_pct != null && <Pill tone="teal">Commission {Number(s.commission_pct)}%</Pill>}
                  {s.processing_pct != null
                    ? <Pill tone="teal">Processing {Number(s.processing_pct)}%</Pill>
                    : <Pill tone="amber" title="Cost sheet: 3. Direct Cost of Processing shows 0 until it is set">processing % not set</Pill>}
                  {s.cartons === false && <Pill tone="amber">no cartons</Pill>}
                  {supplierBundles(s) && <Pill tone="teal" title="Its packing breaks the boxes into cartons and bundles">bundles</Pill>}
                </div>
                <div style={{ fontSize: 11.5, color: "var(--faint)", marginTop: 2 }}>{s.place || "—"} · <Mono>{s.gstin || "—"}</Mono></div>
                {s.addr && <div style={{ fontSize: 11.5, color: "var(--faint)", marginTop: 2 }}>{s.addr} {s.pin} {s.state}</div>}
              </div>
              <div className="row" style={{ gap: 8 }}>
                {s.weights === "manual" && <Pill tone="amber">weights manual</Pill>}
                <EditBtn onClick={() => setEditing({ type: "supplier", value: s })} />
                <button className="icon-btn bare" title="Delete supplier"
                  onClick={() => delSupplier.mutate(s.id, { onError: (e) => setFailed(e.message), onSuccess: () => toast(`Supplier ${s.name} removed`) })}><Trash2 size={14} /></button>
              </div>
            </div>
          )) : <Empty icon={Truck} title="No suppliers yet">Add one here, or load the master workbook under Items.</Empty>)}
        </PartyPanel>
      )}

      {/* ---------------- TRANSPORT ---------------- */}
      {tab === "transports" && (
        <PartyPanel title={`transport${transports.length === 1 ? "" : "s"}`} icon={Route} count={transports.length}
          mobile={mobile} addLabel="Add transport" onAdd={() => setCreating({ type: "transport" })}
          form={<>
            <div style={{ marginBottom: 14 }}><Step n="+" title="Add a transport" hint="You pick this carrier when filling a shipment's vehicle details." /></div>
            <div className="stack-sm">
              <Field label="Transport name"><Input value={tDraft.name} onChange={(e) => setTDraft({ ...tDraft, name: e.target.value })} placeholder="e.g. SUHANI TRANSPORT" /></Field>
              <Field label="Transport ID (GSTIN)"><Input value={tDraft.transport_id} onChange={(e) => setTDraft({ ...tDraft, transport_id: e.target.value })} placeholder="e.g. 27AZUPK5958Q1Z0" /></Field>
              <Field label="Suppliers served" hint="A carrier may collect from more than one supplier.">
                <div className="row wrap" style={{ gap: 6, padding: "4px 0" }}>
                  {supOpts.map((o) => {
                    const on = tDraft.supplier_ids.includes(o.value);
                    return (
                      <button key={o.value} type="button" className={`pill${on ? " pill-teal" : ""}`}
                        style={{ cursor: "pointer", border: "1px solid var(--line)" }}
                        onClick={() => setTDraft((p) => ({
                          ...p,
                          supplier_ids: on ? p.supplier_ids.filter((x) => x !== o.value) : [...p.supplier_ids, o.value],
                        }))}>
                        {on ? "✓ " : ""}{o.label}
                      </button>
                    );
                  })}
                </div>
              </Field>
              <div>
                <Btn icon={Plus} disabled={!tDraft.name || createTransport.isPending} onClick={() => createTransport.mutate(
                  tDraft,
                  { onSuccess: () => { toast(`Transport ${tDraft.name} added`); setTDraft(BLANK_TRANSPORT); } },
                )}>Add transport</Btn>
              </div>
            </div>
          </>}>
          {listState(transportsQ, "Loading transports…") || (transports.length ? transports.map((t, i) => {
            const ids = t.supplier_ids?.length ? t.supplier_ids : (t.supplier_id ? [t.supplier_id] : []);
            return (
              <div key={t.id} data-find={t.id} className="row" style={{ padding: "12px 16px", borderTop: i ? "1px solid var(--border)" : "none", justifyContent: "space-between" }}>
                <div>
                  <div className="row" style={{ gap: 7 }}>
                    <span style={{ color: "var(--ink)", fontWeight: 650, fontSize: 13.5 }}>{t.name}</span>
                    <Pill><Mono>{t.transport_id || "—"}</Mono></Pill>
                  </div>
                  <div className="row wrap" style={{ gap: 4, marginTop: 4, fontSize: 11.5, color: "var(--faint)" }}>
                    Serves: {ids.length ? ids.map((id) => <Pill key={id}>{supCode(id)}</Pill>) : "—"}
                  </div>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <EditBtn onClick={() => setEditing({ type: "transport", value: t })} />
                  <button className="icon-btn bare" title="Delete transport"
                    onClick={() => delTransport.mutate(t.id, { onError: (e) => setFailed(e.message), onSuccess: () => toast(`Transport ${t.name} removed`) })}><Trash2 size={14} /></button>
                </div>
              </div>
            );
          }) : <Empty icon={Route} title="No transports yet">Add carriers and link each to the suppliers it serves.</Empty>)}
        </PartyPanel>
      )}

      {tab === "users" && isAdmin && <UsersPanel />}

      {creating?.type === "buyer" && (
        <RecordModal title="Add a buyer" cols={4} schema={buyerSchema} value={BLANK_BUYER}
          saving={createBuyer.isPending} onClose={() => setCreating(null)}
          onSave={(body) => createBuyer.mutate(withShipTo(body), {
            onError: (e) => setFailed(e.message),
            onSuccess: () => { toast(`Buyer ${body.name} added`); setCreating(null); },
          })} />
      )}
      {creating?.type === "supplier" && (
        <RecordModal title="Add a supplier" cols={4} schema={SUPPLIER_SCHEMA} value={{ ...EMPTY_SUPPLIER, ...BLANK_SUPPLIER }}
          saving={createSupplier.isPending} onClose={() => setCreating(null)}
          onSave={(body) => createSupplier.mutate(
            { ...body, code: body.code || (body.name || "").slice(0, 2).toUpperCase() },
            {
              onError: (e) => setFailed(e.message),
              onSuccess: () => { toast(`Supplier ${body.name} added`); setCreating(null); },
            },
          )} />
      )}
      {creating?.type === "transport" && (
        <RecordModal title="Add a transport" cols={4} schema={TRANSPORT_SCHEMA} value={BLANK_TRANSPORT}
          saving={createTransport.isPending} onClose={() => setCreating(null)}
          onSave={(body) => createTransport.mutate(body, {
            onError: (e) => setFailed(e.message),
            onSuccess: () => { toast(`Transport ${body.name} added`); setCreating(null); },
          })} />
      )}

      {editing?.type === "buyer" && (
        <RecordModal title={`Edit buyer · ${editing.value.name}`} cols={4} schema={buyerSchema}
          value={{ ...editing.value, ports: portsOf(editing.value) }}
          saving={updateBuyer.isPending} onClose={() => setEditing(null)}
          onSave={(body) => updateBuyer.mutate({ id: editing.value.id, body: withShipTo(body) }, { onSuccess: () => { toast("Buyer updated"); setEditing(null); } })} />
      )}
      {editing?.type === "supplier" && (
        <RecordModal title={`Edit supplier · ${editing.value.name}`} cols={4} schema={SUPPLIER_SCHEMA} value={supplierForm(editing.value)}
          saving={updateSupplier.isPending} onClose={() => setEditing(null)}
          onSave={(body) => updateSupplier.mutate({ id: editing.value.id, body }, { onSuccess: () => { toast("Supplier updated"); setEditing(null); } })} />
      )}
      {editing?.type === "transport" && (
        <RecordModal title={`Edit transport · ${editing.value.name}`} cols={4} schema={TRANSPORT_SCHEMA} value={editing.value}
          saving={updateTransport.isPending} onClose={() => setEditing(null)}
          onSave={(body) => updateTransport.mutate({ id: editing.value.id, body }, { onSuccess: () => { toast("Transport updated"); setEditing(null); } })} />
      )}
    </div>
  );
}
