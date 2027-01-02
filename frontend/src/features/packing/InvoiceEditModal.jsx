import { Fragment, useMemo, useState } from "react";
import { FileText, Check, Trash2, Hash, Plus, X, AlertTriangle } from "lucide-react";
import {
  Modal, Btn, Field, Input, NumberInput, Pill, Mono, Note, Empty, XScroll, Spinner, ErrorState, Select,
} from "../../components/ui/index.jsx";
import ItemPicker from "../../components/ItemPicker.jsx";
import { useItems, useSuppliers, useInvoiceMutations, useOptions, useOpenOrders, useBalance, useAllocationPreview, usePriceCheck } from "../../api/hooks.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import { useAuth } from "../../auth/AuthProvider.jsx";
import { bySequence } from "../../lib/sequence.js";
import { previewSerials, rangeText } from "../../lib/serials.js";
import { fillOldest, forget as forgetPicks, fromLines, leftAfter, pickForAll, placement, toPins, togglePick, typeCell } from "../../lib/poAlloc.js";
import { legsFor, projectOwed, walkOldest, withLegsBack } from "../../lib/poProject.js";
import { useDebounced } from "../../lib/useDebounced.js";
import { PoForAll, PoPicker } from "./PoPicker.jsx";
import { PriceMoves } from "./PriceCheck.jsx";
import { ContainerSizeField, LutField } from "../shipments/ShipTermsFields.jsx";
import { useTransportLoader } from "../../lib/loaderMode.js";
import { containerSize, lutYes, shipMode } from "../../lib/modes.js";
import PackTag from "../../components/ui/PackTag.jsx";
import { dmyNum } from "../../lib/format.js";
import { legsFromPlaced } from "../../lib/packaging.js";

/* Edit an invoice — number, date, serial start, and the lines themselves:
   retype the boxes, drop an item that never went on the container, or add one
   that was missed when the packing was recorded. Serial ranges preview live,
   so what each line's cartons will be numbered is visible before saving.

   Carton numbers are locked once allotted (lib/serials.js): customs already
   have them, so removing an item leaves its numbers unused instead of
   shifting every line after it, and an added item takes the numbers after the
   last one given. "Renumber all cartons" is the deliberate way to close the
   gaps — for an invoice whose numbers have not gone to customs yet.

   An item already on the invoice keeps the price it was raised at; a line
   added here is priced from the orders its boxes clear, exactly as recording
   the packing would have priced it. A line whose boxes move to other orders
   under Custom PO takes those orders' prices. Deleting the invoice outright is left to
   an admin (the API refuses anyone else).

   Every line shows, as record packing does, what its item still owes —
   "N still pending · PO …", counting down as the boxes are typed — and under
   the boxes the orders they clear, oldest first (V-7.12.1). The item picker
   does the same for an item being added. The shipping mark and the proforma,
   given on record packing, are corrected here. */
export default function InvoiceEditModal({ inv, onClose }) {
  useTransportLoader(shipMode(inv.ship));
  const itemsQ = useItems();
  const items = itemsQ.data || [];
  const suppliers = useSuppliers().data || [];
  const { update, remove } = useInvoiceMutations();
  const { isAdmin } = useAuth();
  const toast = useToast();

  const [invoiceNo, setInvoiceNo] = useState(inv.invoice_no);
  const [date, setDate] = useState(inv.date);
  const [marks, setMarks] = useState(inv.ship?.marks || "");
  const [proformaNo, setProformaNo] = useState(inv.ship?.proformaNo || "");
  const [proformaDate, setProformaDate] = useState(inv.ship?.proformaDate || "");
  const [lut, setLut] = useState(lutYes(inv.ship?.lut));
  // 20 Feet, 40 Feet or LCL, as given on record packing (V-7.18.6). Never
  // chosen, it stays unset until it is chosen here.
  const [size, setSize] = useState(inv.ship?.containerSize || "");
  /* The box's own number, seal and tare belong to the box that was booked: a
     new size leaves them as typed, and says so. */
  const oldBox = containerSize({ containerSize: size }) !== containerSize(inv.ship)
    && [inv.ship?.container && "container number", inv.ship?.seal && "seal number", Number(inv.ship?.tareWt) > 0 && "tare weight"].filter(Boolean);
  const [serialStart, setSerialStart] = useState(String(inv.serial_start || ""));
  // The exchange rate (RBI) given on record packing, corrected here (V-7.17.0).
  // The invoice's one ₹/$ rate (V-7.18.3): an older invoice whose rate was
  // typed only on the shipment details shows that one here.
  const [rbi, setRbi] = useState(inv.rbi ? String(inv.rbi) : (Number(inv.ship?.exRate) > 0 ? String(inv.ship.exRate) : ""));
  const [lines, setLines] = useState((inv.lines || []).map((l, i) => ({
    key: l.id || `l${i}`, item_id: l.item_id, supplier_id: l.supplier_id,
    boxes: String(l.boxes ?? ""), packaging: l.packaging || null,
  })));
  const [confirm, setConfirm] = useState(false);
  const [adding, setAdding] = useState(false);
  const [renumber, setRenumber] = useState(false);
  const [allocation, setAllocation] = useState(inv.allocation || "fifo");
  const [choice, setChoice] = useState(() => fromLines(inv.lines));
  const custom = allocation === "custom";

  const byId = useMemo(() => Object.fromEntries(items.map((i) => [i.id, i])), [items]);
  const supCode = (id) => suppliers.find((s) => s.id === id)?.code || "—";
  const opts = useOptions().data;
  const layout = opts?.group_layout;
  const setPack = (key, v) => setLines((p) => p.map((l) => (l.key === key ? { ...l, packaging: v } : l)));

  /* Changing a line's boxes undoes any split typed for the old figure; the
     orders chosen for it stand. Removing the line lets those go as well. */
  const forget = (key, gone) => {
    const id = lines.find((l) => l.key === key)?.item_id;
    if (id) setChoice((c) => forgetPicks(c, [id], gone));
  };
  const setBoxes = (key, v) => { setLines((p) => p.map((l) => (l.key === key ? { ...l, boxes: v } : l))); forget(key); };
  const drop = (key) => { setLines((p) => p.filter((l) => l.key !== key)); forget(key, true); };
  /* Everything typed into the picker joins the invoice in one action — each
     line slotted in where the item sequence puts it, ahead of the first line
     that comes after it. The lines already there keep their order, so the
     cartons already numbered on this invoice do not move. */
  const add = (picked) => {
    const cmp = bySequence({ suppliers, layout, getItem: (l) => byId[l.item_id] || {}, supplierOf: (l) => l.supplier_id });
    setLines((p) => picked.reduce((list, { variant, qty }, i) => {
      const line = {
        key: `new:${variant.item_id}:${Date.now()}:${i}`, item_id: variant.item_id,
        supplier_id: variant.supplier_id, boxes: String(qty), fresh: true, packaging: null,
      };
      const at = list.findIndex((l) => cmp(line, l) < 0);
      return at < 0 ? [...list, line] : [...list.slice(0, at), line, ...list.slice(at)];
    }, p));
    setAdding(false);
  };

  const totalBoxes = lines.reduce((s, l) => s + (Number(l.boxes) || 0), 0);

  /* Custom PO — chosen line by line as in record packing, with this invoice's
     own boxes counted as free. */
  const poRows = useMemo(() => lines
    .map((l) => ({ item_id: l.item_id, boxes: Number(l.boxes) || 0, gd: byId[l.item_id]?.gd, description: byId[l.item_id]?.description }))
    .filter((r) => r.boxes > 0), [lines, byId]);
  /* The orders still holding every item on the invoice, with this invoice's
     own boxes handed back — what Custom PO offers, and what the "still
     pending" tags below count down from. */
  const lineIds = useDebounced(useMemo(() => [...new Set(lines.map((l) => l.item_id))].sort(), [lines]), 350);
  const openQ = useOpenOrders(lineIds, inv.id);
  const open = custom ? openQ.data : undefined;
  const place = useMemo(() => placement(poRows, open, choice.picks, choice.manual), [poRows, open, choice]);

  /* What each item owes and which orders its boxes clear — live as the boxes
     are typed, exactly as record packing shows it (V-7.12.1). An item off this
     invoice counts down from the balance register; one on it from the open
     orders with this invoice left out (or, until those arrive, the register
     with this invoice's own legs handed back). */
  const balance = useBalance().data;
  const owedBy = useMemo(() => Object.fromEntries((balance?.item || [])
    .map((r) => [r.item_id, r.pending_detail || []])), [balance]);
  const baseOf = (id) => (Array.isArray(openQ.data?.[id])
    ? openQ.data[id]
    : inv.po_legs?.[id] ? withLegsBack(owedBy[id], inv.po_legs[id]) : owedBy[id] || []);
  const was = useMemo(() => Object.fromEntries((inv.lines || []).map((l) => [l.item_id, Number(l.boxes) || 0])), [inv.lines]);
  /* A line as it was saved keeps the orders the ledger gave it; a line added
     or retyped is asked of the ledger at this invoice's date, this invoice
     left out — the walk down the open orders stands in until it answers. */
  const unchanged = (l) => !l.fresh && Math.floor(Number(l.boxes) || 0) === was[l.item_id];
  const askLines = useDebounced(useMemo(() => lines.filter((l) => Number(l.boxes) > 0 && !unchanged(l))
    .map((l) => ({ item_id: l.item_id, boxes: Math.floor(Number(l.boxes)) }))
    .sort((a, b) => a.item_id.localeCompare(b.item_id)), [lines, was]), 350);
  const preview = useAllocationPreview(!custom && askLines.length ? { date, lines: askLines, exclude_invoice_id: inv.id } : null).data || {};
  const fifoOf = (l) => (unchanged(l)
    ? { legs: inv.po_legs?.[l.item_id] || [], spare: 0 }
    : legsFor(preview[l.item_id], baseOf(l.item_id), l.boxes));
  /* "N still pending · PO …" for a line: Custom PO counts what the chosen
     orders leave; FIFO what the boxes' own orders leave. */
  const owedAfter = (l) => {
    const base = baseOf(l.item_id);
    if (custom) {
      const left = Array.isArray(open?.[l.item_id]) ? leftAfter(open[l.item_id], place.byItem[l.item_id]) : base;
      return projectOwed(left.map((o) => ({ ...o, open: o.left ?? o.open })), []);
    }
    return projectOwed(base, fifoOf(l).legs);
  };
  /* The item picker counts down the same way for an item being added. */
  const pendingOf = (id, typed) => {
    const base = baseOf(id);
    const fifo = walkOldest(base, typed);
    return { ...projectOwed(base, fifo.legs), ...fifo };
  };
  /* Renumbering puts the lines in today's item sequence first — the order the
     papers list them in — exactly as the save does (V-7.10.2). An invoice
     raised under an older sequence would otherwise renumber in its old order
     and still print out of step. The table shows them in that order too. */
  const shown = useMemo(() => {
    if (!renumber) return lines;
    const cmp = bySequence({ suppliers, layout, getItem: (l) => byId[l.item_id] || {}, supplierOf: (l) => l.supplier_id });
    return lines.map((l, i) => [l, i]).sort((a, b) => cmp(a[0], b[0]) || a[1] - b[1]).map(([l]) => l);
  }, [renumber, lines, suppliers, layout, byId]);

  /* What the save will number each line — kept numbers for the lines already
     on the invoice, the next free ones for a line added here. */
  const serials = useMemo(
    () => previewSerials({ inv, lines: shown, start: serialStart, renumber }),
    [inv, shown, serialStart, renumber],
  );
  const clashing = new Set(serials.clashes.flat());
  const gdOf = (key) => { const l = lines.find((x) => x.key === key); return byId[l?.item_id]?.gd || "a line"; };

  /* The price list in force on the invoice's date against the prices on it
     (V-7.18.5) — so an invoice raised at the old ones can be put right here. */
  const checkBody = useDebounced(JSON.stringify(lines.length && date && (!custom || place.ok) ? {
    date, buyer_id: inv.buyer_id || null, allocation, invoice_id: inv.id,
    lines: lines.filter((l) => Number(l.boxes) > 0).map((l) => ({
      item_id: l.item_id, supplier_id: l.supplier_id, boxes: Math.floor(Number(l.boxes)),
      ...(custom ? { po_alloc: toPins(place.byItem[l.item_id]) } : {}),
    })),
  } : null), 350);
  const priceQ = usePriceCheck(useMemo(() => JSON.parse(checkBody), [checkBody]));
  const moves = checkBody !== "null" ? priceQ.data?.rows || [] : [];
  const [reprice, setReprice] = useState(false);
  const canReprice = moves.length > 0 && !priceQ.data?.shipped;

  const save = () => update.mutate(
    {
      id: inv.id,
      body: {
        invoice_no: invoiceNo, date, serial_start: Number(serialStart) || 0, rbi: Number(rbi) || 0,
        allocation,
        // The mark and the proforma, given on record packing (V-7.12.0), and
        // whether it is exported under LUT (V-7.16.0).
        ship: { ...(inv.ship || {}), marks: marks.trim(), proformaNo: proformaNo.trim(), proformaDate, lut, ...(size ? { containerSize: size } : {}) },
        lines: shown.map((l) => ({
          item_id: l.item_id, supplier_id: l.supplier_id, boxes: Number(l.boxes) || 0,
          packaging: l.packaging || null,
          ...(custom ? { po_alloc: toPins(place.byItem[l.item_id]) } : {}),
        })),
        ...(renumber ? { renumber: true } : {}),
        ...(reprice && canReprice ? { price_basis: "list" } : {}),
      },
    },
    // A refusal (an overlap the preview missed, a lost connection) is toasted
    // by the mutation itself, and the form stays open to correct it.
    { onSuccess: () => { toast(`Invoice ${invoiceNo} updated — ${lines.length} line${lines.length === 1 ? "" : "s"}, ${totalBoxes} boxes`); onClose(); } },
  );
  const del = () => remove.mutate(inv.id, {
    onSuccess: () => { toast(`Invoice ${inv.invoice_no} deleted`); onClose(); },
  });

  return (
    <Modal title={`Edit invoice · ${inv.invoice_no}`} icon={FileText} onClose={onClose}
      footer={<>
        {confirm
          ? <span className="row wrap" style={{ gap: 8 }}>
            <span style={{ fontSize: 12.5, color: "var(--amber-ink)" }}>Delete this invoice permanently?</span>
            <Btn variant="danger" size="sm" icon={Trash2} onClick={del}>Confirm delete</Btn>
            <Btn variant="ghost" size="sm" onClick={() => setConfirm(false)}>Keep</Btn>
          </span>
          : isAdmin ? <Btn variant="ghost" size="sm" icon={Trash2} onClick={() => setConfirm(true)}>Delete invoice</Btn> : <span />}
        <div className="row" style={{ gap: 8 }}>
          <Btn variant="ghost" size="sm" onClick={onClose}>Cancel</Btn>
          <Btn size="sm" icon={Check} disabled={update.isPending || !lines.length || serials.clashes.length > 0 || (custom && !place.ok)} onClick={save}>
            {update.isPending ? "Saving…" : "Save changes"}
          </Btn>
        </div>
      </>}>
      {/* The invoice's own fields, and the one thing you might add, on a line. */}
      <div className="row wrap" style={{ gap: 12, alignItems: "flex-end", marginBottom: 14 }}>
        <div className="grid-3" style={{ flex: "1 1 min(520px, 100%)" }}>
          {/* In the order record packing asks them (V-7.17.0). */}
          <Field label="Invoice number"><Input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} /></Field>
          <Field label="Invoice date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Invoice date" /></Field>
          <LutField value={lut} onChange={setLut} />
          <Field label="Proforma number"><Input value={proformaNo} onChange={(e) => setProformaNo(e.target.value)} placeholder="e.g. JG/PI/26-27/014" /></Field>
          <Field label="Proforma date"><Input type="date" value={proformaDate} onChange={(e) => setProformaDate(e.target.value)} aria-label="Proforma date" /></Field>
          <Field label="Exchange rate (RBI) ₹/$" hint="The Reserve Bank reference rate on the packing date, as given on record packing.">
            <NumberInput className="rate" decimal value={rbi} onChange={setRbi} placeholder="e.g. 87.25" />
          </Field>
          <Field label="Deduct boxes from" hint="FIFO clears the oldest open order first. Custom PO comes off the order you choose under each item.">
            <Select value={allocation} onChange={(e) => setAllocation(e.target.value)} aria-label="Deduct boxes from">
              <option value="fifo">FIFO — oldest order first</option>
              <option value="custom">Custom PO</option>
            </Select>
          </Field>
          <Field label="Shipping mark" hint="Just the mark — the papers add NOS and the carton numbers.">
            <Input value={marks} onChange={(e) => setMarks(e.target.value)} placeholder="e.g. GDW" />
          </Field>
          <ContainerSizeField ship={{ containerSize: size }} onSet={(p) => setSize(p.containerSize)} />
          <Field label="Serial (carton) start" hint="The first carton number on this invoice. Changing it moves every line's numbers by the same amount; each line keeps its place.">
            <NumberInput value={serialStart} onChange={setSerialStart} placeholder="e.g. 2001" />
          </Field>
        </div>
        <Btn variant={adding ? "ghost" : "teal"} icon={adding ? X : Plus} onClick={() => setAdding((a) => !a)}>
          {adding ? "Close" : "Add an item"}
        </Btn>
      </div>

      {oldBox && oldBox.length > 0 && (
        <Note tone="amber" icon={AlertTriangle}>
          The {oldBox.join(", ").replace(/, ([^,]*)$/, " and $1")} on this shipment {oldBox.length === 1 ? "was" : "were"} entered
          for the earlier container size. If the container changed, correct {oldBox.length === 1 ? "it" : "them"} in the shipment details after saving.
        </Note>
      )}

      {adding && (
        <ItemPicker unit="boxes" where="on this invoice"
          chosen={lines.map((l) => l.item_id)} onAdd={add} pendingOf={balance ? pendingOf : undefined} />
      )}

      <Note tone="teal" icon={Hash}>
        {renumber
          ? <>Every line will be numbered afresh from {Number(serialStart) || "the start"} in the order the papers list the items, closing any gaps.</>
          : <>Allotted serials stay with their line — removing an item leaves its numbers unused, and an added item takes the numbers from {serials.next}.</>}
        {" "}· <b style={{ color: "var(--ink)" }}>{totalBoxes} boxes</b> on {lines.length} line{lines.length === 1 ? "" : "s"}
        {!renumber && serials.gaps > 0 ? <> · {serials.gaps} number{serials.gaps === 1 ? "" : "s"} unused</> : null}.
      </Note>
      <label className="row" style={{ gap: 8, fontSize: 12.5, color: "var(--muted)", margin: "8px 0 12px" }}>
        <input type="checkbox" checked={renumber} onChange={(e) => setRenumber(e.target.checked)} />
        Renumber all cartons from the serial start, in the order the papers list the items — only if these numbers have not gone to customs yet
      </label>
      {serials.clashes.length > 0 && (
        <Note tone="amber" icon={AlertTriangle}>
          {serials.clashes.map(([a, b]) => `${gdOf(a)} now runs into ${gdOf(b)}’s cartons`).join("; ")}.
          Allotted serials are fixed, so the boxes cannot grow past the next line’s numbers — lower them,
          or tick “Renumber all cartons”.
        </Note>
      )}

      {moves.length > 0 && (
        <div className="stack-sm" style={{ marginBottom: 12 }}>
          <Note tone="amber" icon={AlertTriangle}>
            <b>{moves.length} line{moves.length === 1 ? " is" : "s are"} not at the price list in force on {dmyNum(date)}.</b>{" "}
            {canReprice ? (
              <label className="row" style={{ gap: 9, flexWrap: "nowrap", alignItems: "flex-start", cursor: "pointer", marginTop: 6 }}>
                <input type="checkbox" checked={reprice} onChange={(e) => setReprice(e.target.checked)}
                  style={{ width: 15, height: 15, accentColor: "var(--teal)", marginTop: 2, flexShrink: 0 }} />
                <span><b>Restate this invoice at that price list when saved.</b> Every paper of this invoice then prints the new prices. Left unticked, the prices stay as they are.</span>
              </label>
            ) : "This invoice is shipped, so its prices stay as they were sent."}
          </Note>
          <PriceMoves rows={moves} from="invoice" />
        </div>
      )}

      {custom && (
        <PoForAll rows={poRows} open={open} place={place}
          onPick={(po) => setChoice((c) => pickForAll(c, poRows, open, po))}
          onFillAll={() => setChoice((c) => poRows.reduce((x, r) => fillOldest(x, r.item_id, open?.[r.item_id], r.boxes), c))} />
      )}

      {itemsQ.data === undefined ? (
        itemsQ.isError ? <ErrorState error={itemsQ.error} onRetry={itemsQ.refetch} /> : <Spinner label="Loading the invoice lines…" />
      ) : lines.length ? (
        // The table scrolls sideways on its own, so a narrow screen does not
        // drag the invoice fields off with it.
        <XScroll className="tbl-wrap edit-tbl" deps={[lines.length]}>
        <table className="tbl">
          <thead>
            <tr>
              <th>Item</th><th>Supplier</th><th className="r">Boxes</th><th>Serial range</th>
              <th className="r" style={{ width: 52 }}></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((l) => {
              const it = byId[l.item_id] || {};
              const placed = custom && Number(l.boxes) > 0 ? place.byItem[l.item_id] : null;
              const fifo = custom ? { legs: [], spare: 0 } : fifoOf(l);
              const pend = owedAfter(l);
              return (
                <Fragment key={l.key}>
                <tr>
                  <td>
                    <Mono>{it.gd}</Mono>{" "}
                    <span style={{ color: "var(--ink)", whiteSpace: "pre-line" }}>{it.description}</span>
                    {l.fresh && <> <Pill tone="teal">new</Pill></>}
                    <div>
                      <PackTag item={it} value={l.packaging} name={it.gd}
                        legs={placed ? legsFromPlaced(placed, open?.[l.item_id]) : (l.fresh ? null : inv.po_legs?.[l.item_id])}
                        onChange={(v) => setPack(l.key, v)} />
                    </div>
                    {/* What the item still owes once these boxes are in,
                        counting down as they are typed — as record packing
                        shows it (V-7.12.1). */}
                    {balance && (
                      <div style={{ marginTop: 4 }}>
                        {pend.boxes
                          ? <Pill tone="amber">{pend.boxes} still pending{pend.pos.length ? ` · PO ${pend.pos.join(", ")}` : ""}</Pill>
                          : <Pill tone="green"><Check size={11} /> clear</Pill>}
                      </div>
                    )}
                  </td>
                  <td><Pill>{supCode(l.supplier_id)}</Pill></td>
                  <td className="r">
                    {/* The boxes, and under them the orders they clear, oldest
                        first — live as they are typed. */}
                    <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                      <NumberInput className="input-sm num-in" style={{ width: 90 }}
                        aria-label={`Boxes for ${it.gd || "this line"}`}
                        value={l.boxes} onChange={(v) => setBoxes(l.key, v)} />
                      {fifo.legs.length > 0 && (
                        <span className="fifo-tag">
                          <Pill tone="green">Cleared : {fifo.legs.map((x) => `PO ${x.po}(${x.boxes})`).join(", ")}</Pill>
                        </span>
                      )}
                      {fifo.spare > 0 && (
                        <span className="fifo-tag">
                          <Pill tone="amber">{fifo.spare} box{fifo.spare === 1 ? "" : "es"} beyond what is on order</Pill>
                        </span>
                      )}
                    </span>
                  </td>
                  <td style={clashing.has(l.key) ? { color: "var(--amber-ink)", fontWeight: 700 } : undefined}>
                    <Mono>{rangeText(serials.ranges[l.key], l.boxes)}</Mono>
                  </td>
                  <td className="r">
                    <button className="icon-btn bare" title={`Remove ${it.gd || "this line"} from the invoice`} onClick={() => drop(l.key)}>
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
                {placed && (
                  <tr className="po-pick-row">
                    <td colSpan={5}>
                      <PoPicker name={it.gd || "this item"} boxes={Number(l.boxes) || 0} legs={open?.[l.item_id]} query={openQ} placed={placed} buyerId={inv.buyer_id}
                        onToggle={(po) => setChoice((c) => togglePick(c, l.item_id, po))}
                        onCell={(po, val, max) => setChoice((c) => typeCell(c, l.item_id, placed, po, val, max))}
                        onFill={() => setChoice((c) => fillOldest(c, l.item_id, open?.[l.item_id], l.boxes))} />
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        </XScroll>
      ) : (
        <Empty icon={FileText} title="Every line has been removed">
          An invoice needs at least one item. Add one above{isAdmin ? ", or delete the invoice outright" : ""}.
        </Empty>
      )}
    </Modal>
  );
}
