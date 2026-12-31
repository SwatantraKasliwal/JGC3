import { useMemo, useState } from "react";
import { PackageCheck, Check, Search, Boxes, Trash2 } from "lucide-react";
import {
  Card, CardHead, Btn, Field, Input, NumberInput, Select, Pill, Mono, DataTable, Drawer, Step,
  Empty, SearchInput, FootStats, ResultState, Spinner, ErrorState,
} from "../../components/ui/index.jsx";
import {
  useGroupedItems, useBuyers, useSuppliers, useTransports, useInvoiceMutations, useBalance,
  useItems, useOptions, useAllocationPreview, useOpenOrders, usePriceCheck,
} from "../../api/hooks.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import { todayISO, num } from "../../lib/format.js";
import { useDebounced } from "../../lib/useDebounced.js";
import { transportsFor } from "../../lib/transports.js";
import { sortBySequence, blockOf, blockHeads } from "../../lib/sequence.js";
import { fillOldest, forget as forgetPicks, leftAfter, pickForAll, placement, toPins, togglePick, typeCell } from "../../lib/poAlloc.js";
import {
  BankField, BookingField, CartingField, ContainerSizeField, LutField, ModePicker, PaymentField, PortFields,
  ProformaDateField, ProformaNoField, TermsField,
} from "../shipments/ShipTermsFields.jsx";
import { shipMode } from "../../lib/modes.js";
import { PoForAll, PoFrom, PoPicker } from "./PoPicker.jsx";
import PriceChoice from "./PriceCheck.jsx";
import { useTransportLoader } from "../../lib/loaderMode.js";
import PackTag from "../../components/ui/PackTag.jsx";
import { legsFromPlaced } from "../../lib/packaging.js";

/* Record packing — boxes clear the oldest open order first (FIFO), or come off
   the orders chosen for each item, under the item itself (Custom PO).

   The shipment's terms, its proforma number and date and the shipping mark are
   given here too (V-7.12.0): they are settled by the time the goods are
   packed, and every paper reads them off the invoice.

   The RBI reference rate lives here, not at order entry: it is the rate on
   the day the goods were packed, which is what the customs invoice and the
   bank need. Serial (carton) numbers start here too — allotted when the
   invoice is created and kept by each line from then on. */
export default function RecordPackingDrawer({ onClose }) {
  const buyers = useBuyers().data || [];
  const suppliers = useSuppliers().data || [];
  const transports = useTransports().data || [];
  const balanceQ = useBalance();
  const balance = balanceQ.data;
  const { create } = useInvoiceMutations();
  const toast = useToast();

  const [invoiceNo, setInvoiceNo] = useState("");
  const [date, setDate] = useState(todayISO());
  const [buyerId, setBuyerId] = useState("");
  const [rbi, setRbi] = useState("");
  const [serialStart, setSerialStart] = useState("2001");
  const [packingTransports, setPackingTransports] = useState({});
  /* The shipment's terms, known when the goods are packed — they are written
     to the invoice's shipment details, where they can still be changed. */
  const [ship, setShip] = useState({});
  const setShipPart = (patch) => setShip((p) => ({ ...p, ...patch }));
  // The mode picked below turns the loading picture with it.
  useTransportLoader(shipMode(ship));
  /* FIFO, or the orders chosen for each item (lib/poAlloc.js). */
  const [allocation, setAllocation] = useState("fifo");
  const [choice, setChoice] = useState({ picks: {}, manual: {} });
  const custom = allocation === "custom";
  const items = useItems().data || [];
  const opts = useOptions().data;
  const layout = opts?.group_layout;
  const itemById = useMemo(() => Object.fromEntries(items.map((i) => [i.id, i])), [items]);
  const buyer = buyers.find((b) => b.id === buyerId);
  const [boxesBy, setBoxesBy] = useState({});
  const [q, setQ] = useState("");
  const [supFilter, setSupFilter] = useState("");

  const dq = useDebounced(q);
  const found = useGroupedItems({ q: dq, supplier_id: supFilter });
  const fetched = found.data || [];
  /* The picker above is filtered; the summary below and the supplier swap
     need the whole master. React Query caches both. */
  const allGroups = useGroupedItems({}).data || [];
  const supById = (id) => suppliers.find((s) => s.id === id) || {};
  const supCode = (id) => supById(id).code || "—";
  const supName = (id) => supById(id).name || "—";

  /* item id → the other factories that make the same product, so a line can
     be moved from one to another straight from the summary. */
  const siblings = useMemo(() => {
    const m = {};
    allGroups.forEach((g) => g.variants.forEach((v) => { m[v.item_id] = g; }));
    return m;
  }, [allGroups]);

  /* What each item still owes, before this draft. The balance register is the
     same ledger the packing allocation uses, so the projection below matches
     what the save will actually do. */
  const owed = useMemo(() => {
    const m = {};
    (balance?.item || []).forEach((r) => {
      m[r.item_id] = {
        boxes: r.pending,
        pos: r.pending_pos || [],
        // The open orders in the sequence they will actually be cleared —
        // oldest first. The API sorts them; nothing here re-sorts them.
        detail: r.pending_detail || [],
      };
    });
    return m;
  }, [balance]);

  /* Which PO each box goes to — shown under the input as it is typed, so
     nobody has to trust the word "FIFO" without seeing it. The API works it
     out with the ledger itself, at this invoice's date; until its answer for
     the figure on screen arrives, the same walk down the open orders is done
     here as a stand-in (exact unless the invoice is dated before others). */
  const typedLines = useDebounced(useMemo(
    () => Object.entries(boxesBy).map(([item_id, v]) => ({ item_id, boxes: Math.max(0, Math.floor(Number(v) || 0)) }))
      .filter((l) => l.boxes > 0).sort((a, b) => a.item_id.localeCompare(b.item_id)),
    [boxesBy],
  ), 350);
  const preview = useAllocationPreview(!custom && typedLines.length ? { date, lines: typedLines } : null).data || {};
  const openIds = useMemo(() => typedLines.map((l) => l.item_id), [typedLines]);
  const openQ = useOpenOrders(custom ? openIds : []);
  const fifoFor = (itemId, typed) => {
    let left = Math.max(0, Math.floor(Number(typed) || 0));
    if (!left) return { legs: [], spare: 0 };
    const srv = preview[itemId];
    if (srv && srv.legs.reduce((n, l) => n + l.boxes, 0) + srv.spare === left) return srv;
    const legs = [];
    (owed[itemId]?.detail || []).forEach((d) => {
      if (left <= 0) return;
      const take = Math.min(d.remaining, left);
      if (take > 0) { legs.push({ po: d.po, date: d.date, boxes: take, closes: take >= d.remaining }); left -= take; }
    });
    return { legs, spare: left };
  };

  /* Changing a line's boxes undoes any split typed for the old figure; the
     orders chosen for it stand — a box emptied to be typed again included.
     Taking the line off lets those go as well. */
  const setB = (id, v) => {
    setBoxesBy((p) => ({ ...p, [id]: v }));
    setChoice((c) => forgetPicks(c, [id]));
  };

  /* Retyping the boxes in the summary is the same edit as retyping them in
     step 2 — one piece of state, so the two can never disagree. Switching the
     supplier moves the boxes onto that factory's own master row, which is
     what decides who we book the goods in from. */
  /* item id → "bundle" | "carton" picked under the line (V-7.10.2). Absent:
     as its orders say, else the packaging rule, else the item. */
  const [packs, setPacks] = useState({});
  const setPack = (id, v) => setPacks((p) => { const n = { ...p }; if (v) n[id] = v; else delete n[id]; return n; });
  const moveSupplier = (fromId, toId) => {
    if (!toId || toId === fromId) return;
    setChoice((c) => forgetPicks(forgetPicks(c, [fromId], true), [toId]));
    setPacks((p) => {
      if (!p[fromId]) return p;
      const n = { ...p, [toId]: p[fromId] };
      delete n[fromId];
      return n;
    });
    setBoxesBy((p) => {
      const next = { ...p };
      const moved = Number(next[fromId]) || 0;
      delete next[fromId];
      next[toId] = String((Number(next[toId]) || 0) + moved);
      return next;
    });
  };
  const dropLine = (id) => {
    setBoxesBy((p) => { const n = { ...p }; delete n[id]; return n; });
    setChoice((c) => forgetPicks(c, [id], true));
    setPack(id, null);
  };

  /* What is still owed goes to the top — that is the work. Items with nothing
     pending sink below, most-owed first within each block, so the list reads
     in the order the boxes actually need entering. */
  const groups = useMemo(() => {
    const owe = (g) => g.variants.reduce((s, v) => s + (owed[v.item_id]?.boxes || 0), 0);
    return [...fetched]
      .map((g) => ({ ...g, _owed: owe(g) }))
      .sort((a, b) => (b._owed - a._owed) || (dq.trim() ? 0 : String(a.gd).localeCompare(String(b.gd))));
  }, [fetched, owed, dq]);
  const pendingCount = groups.filter((g) => g._owed > 0).length;

  /* The summary is built from the unfiltered master, not from the list above:
     narrowing the search or the supplier filter must never make a line you
     have already typed disappear from what you are about to invoice.

     It is in the item order (Setup → Additional settings → Groups & order:
     group, sub-group, supplier, then size or code), which is the order the
     invoice numbers its cartons in: the serial ranges below are the ones the
     invoice will carry. */
  const rows = useMemo(() => {
    const out = [];
    allGroups.forEach((g) => g.variants.forEach((v) => {
      const b = Number(boxesBy[v.item_id]) || 0;
      if (b > 0) {
        out.push({
          key: v.item_id, gd: g.gd, description: g.description,
          item_id: v.item_id, supplier_id: v.supplier_id, boxes: b,
          volume: b * (v.volume || 0),
        });
      }
    }));
    const opt = {
      suppliers, layout,
      getItem: (r) => itemById[r.item_id] || { gd: r.gd, supplier_id: r.supplier_id },
      supplierOf: (r) => r.supplier_id,
    };
    const sorted = sortBySequence(out, opt);
    // Where a block of a range opens (Oswin, then Oswin · PMF …) — the same
    // breaks the documents print.
    const heads = blockHeads(sorted, blockOf(opt));
    let sr = Number(serialStart) || 0;
    return sorted.map((r, i) => {
      const from = sr; sr += r.boxes;
      return { ...r, range: `${from}–${sr - 1}`, head: heads[i] };
    });
  }, [allGroups, boxesBy, suppliers, layout, itemById, serialStart]);

  const totalBoxes = rows.reduce((s, r) => s + r.boxes, 0);
  const totalVol = rows.reduce((s, r) => s + r.volume, 0);
  const supAgg = useMemo(() => {
    const g = {};
    rows.forEach((r) => {
      g[r.supplier_id] = g[r.supplier_id] || { supplierId: r.supplier_id, boxes: 0, volume: 0 };
      g[r.supplier_id].boxes += r.boxes;
      g[r.supplier_id].volume += r.volume;
    });
    return Object.values(g);
  }, [rows]);
  const supIds = supAgg.map((s) => s.supplierId);

  const open = custom ? openQ.data : undefined;
  const place = useMemo(() => placement(rows, open, choice.picks, choice.manual), [rows, open, choice]);
  /* The price list in force on the invoice's date against the orders cleared
     (V-7.18.5). Where they differ the office chooses; the choice is for the
     prices it was made on, and is asked again when those change. */
  const checkNow = JSON.stringify(rows.length && date && (!custom || place.ok) ? {
    date, buyer_id: buyerId || null, allocation,
    lines: rows.map((r) => ({
      item_id: r.item_id, supplier_id: r.supplier_id, boxes: r.boxes,
      ...(custom ? { po_alloc: toPins(place.byItem[r.item_id]) } : {}),
    })),
  } : null);
  const checkBody = useDebounced(checkNow, 350);
  const priceQ = usePriceCheck(useMemo(() => JSON.parse(checkBody), [checkBody]));
  const moves = checkNow !== "null" ? priceQ.data?.rows || [] : [];
  const movesKey = JSON.stringify([date, buyerId, moves.map((m) => [m.item_id, m.list, m.order])]);
  const [basis, setBasis] = useState({ key: "", value: "" });
  const priceBasis = basis.key === movesKey ? basis.value : "";
  const priceReady = checkNow === checkBody && !!priceQ.data && !priceQ.isPlaceholderData && !priceQ.isFetching && !priceQ.isError;
  const buyerNeeded = !buyerId && !!priceQ.data?.buyer_needed;   // the prices are the buyer's; several hold these items
  const canSave = !!invoiceNo && rows.length > 0 && !create.isPending && (!custom || place.ok)
    && priceReady && !buyerNeeded && (!moves.length || !!priceBasis);
  /* Why "Create invoice" is not ready, in the order it would be put right. */
  const missing = !rows.length ? "Enter the boxes packed first"
    : !invoiceNo ? "Give the invoice a number"
      : !custom || place.ok ? (priceQ.isError ? "Could not check the prices against the price list — try again in step 3"
        : !priceReady ? "Checking the prices against the price list" : buyerNeeded ? "Choose the buyer in step 1 — more than one buyer has orders for these items, each with their own prices" : moves.length && !priceBasis ? "Choose the price this invoice takes, in step 3" : "")
        : !place.known ? "Still finding the purchase orders that hold these items"
          : place.short ? `Choose the purchase order for ${num(place.short, 0)} more box${place.short === 1 ? "" : "es"}`
            : `${num(place.over, 0)} more box${place.over === 1 ? "" : "es"} placed on orders than were packed`;

  /* Pending projected AFTER the boxes typed in this draft — the boxes, and the
     orders that will still hold some. Each supplier's row is its own master
     item, so the group's outstanding balance is the sum across its variants. */
  const projPending = (variants) => {
    let boxes = 0;
    const pos = new Set();
    variants.forEach((v) => {
      const base = owed[v.item_id] || { boxes: 0, pos: [], detail: [] };
      const typed = Math.max(0, Math.floor(Number(boxesBy[v.item_id]) || 0));
      boxes += Math.max(0, base.boxes - typed);
      if (!typed) { base.pos.forEach((p) => pos.add(p)); return; }
      if (custom && Array.isArray(open?.[v.item_id])) {
        leftAfter(open[v.item_id], place.byItem[v.item_id]).filter((o) => o.left > 0).forEach((o) => pos.add(o.po));
        return;
      }
      const taken = {};
      fifoFor(v.item_id, typed).legs.forEach((l) => { taken[l.po] = (taken[l.po] || 0) + l.boxes; });
      const held = {};
      base.detail.forEach((d) => { held[d.po] = (held[d.po] || 0) + d.remaining; });
      base.pos.filter((p) => (held[p] || 0) > (taken[p] || 0)).forEach((p) => pos.add(p));
    });
    return { boxes, pos: boxes ? [...pos] : [] };
  };

  const save = () => {
    if (!canSave) return;
    create.mutate(
      {
        invoice_no: invoiceNo, date, buyer_id: buyerId || null,
        rbi: Number(rbi) || 0, serial_start: Number(serialStart) || 0,
        packing_transports: packingTransports,
        ship: Object.fromEntries(Object.entries(ship).filter(([, v]) => v !== "" && v != null)),
        allocation, price_basis: moves.length ? priceBasis : "order",
        lines: rows.map((r) => ({
          item_id: r.item_id, supplier_id: r.supplier_id, boxes: r.boxes,
          packaging: packs[r.item_id] || null,
          ...(custom ? { po_alloc: toPins(place.byItem[r.item_id]) } : {}),
        })),
      },
      {
        onSuccess: () => {
          toast(`Invoice ${invoiceNo} created — ${totalBoxes} boxes · serials ${serialStart}–${(Number(serialStart) || 0) + totalBoxes - 1}`);
          onClose();
        },
      },
    );
  };

  return (
    <Drawer title="Record packing"
      subtitle={custom ? "Enter an item's boxes, then choose the order they come off — right under the item." : "Boxes you enter here clear the oldest open order first."}
      icon={PackageCheck} onClose={onClose}
      footer={<>
        {/* The summary table's own totals, plus the serial block the invoice
            will number its cartons with. */}
        <FootStats empty="Enter boxes packed to begin" items={rows.length ? [
          { label: "Boxes", value: num(totalBoxes, 0) },
          { label: "Volume m³", value: num(totalVol, 3) },
          { label: "Carton serials", value: `${Number(serialStart) || 0}–${(Number(serialStart) || 0) + totalBoxes - 1}` },
          ...(buyerNeeded ? [{ label: "Buyer to choose", value: "step 1" }] : []),
          ...(moves.length && !priceBasis ? [{ label: "Price to choose", value: "step 3" }] : []),
          ...(custom && place.short ? [{ label: "To place on a PO", value: num(place.short, 0) }] : []),
        ] : []} />
        <div className="row" style={{ gap: 8 }}>
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn icon={Check} disabled={!canSave} onClick={save} title={canSave ? undefined : missing}>
            {create.isPending ? "Saving…" : "Create invoice"}
          </Btn>
        </div>
      </>}>
      <div className="stack">
        <section>
          <Step n="1" title="Which invoice are these boxes going on?" hint="One invoice can carry boxes from several suppliers. Set the exchange rate and the carton serial start here." />
          {/* Laid out in the order the office reads them (V-7.17.0): the
              invoice, then how the goods go, then the terms and the box —
              three across, so each row reads left to right. */}
          <div className="grid-3">
            <Field label="Buyer">
              <Select value={buyerId} onChange={(e) => setBuyerId(e.target.value)}>
                <option value="">—</option>
                {buyers.map((b) => <option key={b.id} value={b.id}>{b.name}{b.brand ? ` — ${b.brand}` : ""}</option>)}
              </Select>
            </Field>
            <Field label="Invoice number"><Input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} placeholder="JG/26-27/6003" /></Field>
            <Field label="Invoice date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Invoice date" /></Field>
            {/* Export under LUT (V-7.14.0) is settled when the goods are
                packed, so it is chosen here (V-7.16.0), no longer on the
                pre-shipment details; Edit invoice changes it later. */}
            <LutField value={ship.lut} onChange={(lut) => setShip((p) => ({ ...p, lut }))} />
            {/* The proforma and the shipping mark are known when the goods are
                packed, so they are given here (V-7.12.0) — every paper reads
                them off the invoice; Edit changes them later. */}
            <ProformaNoField ship={ship} onSet={setShipPart} />
            <ProformaDateField ship={ship} onSet={setShipPart} />
            {/* The mode decides which ports and terms are offered after it. */}
            <ModePicker value={shipMode(ship)} onChange={(mode) => setShip((p) => ({ ...p, mode }))} />
            <PortFields ship={ship} onSet={setShipPart} buyer={buyer} />
            <Field label="Deduct boxes from" hint="FIFO clears the oldest open order first. Custom PO lets you choose, for each item, the order its boxes come off.">
              <Select value={allocation} onChange={(e) => setAllocation(e.target.value)} aria-label="Deduct boxes from">
                <option value="fifo">FIFO — oldest order first</option>
                <option value="custom">Custom PO</option>
              </Select>
            </Field>
            <Field label="Shipping mark" hint="Just the mark — the papers add NOS and the carton numbers. Left empty, no mark is printed.">
              <Input value={ship.marks || ""} onChange={(e) => setShip((p) => ({ ...p, marks: e.target.value }))} placeholder="e.g. GDW" />
            </Field>
            <Field label="Serial (carton) start" hint="The first carton number. Each line takes the next block of numbers in the item order (Setup → Additional settings → Groups & order), so ranges never overlap. Once allotted, a line keeps its numbers: removing an item later leaves its numbers unused instead of shifting the rest.">
              <NumberInput value={serialStart} onChange={setSerialStart} placeholder="e.g. 2001" />
            </Field>
            <TermsField ship={ship} onSet={setShipPart} />
            <PaymentField ship={ship} onSet={setShipPart} />
            <BankField ship={ship} onSet={setShipPart} />
            {/* 20 feet, 40 feet, 40 HC or LCL (V-7.17.0) — the letter to the
                CHA, the VGM and the CWD say what is chosen. */}
            {/* Three choices here, as the office asked (V-7.18.1). */}
            <ContainerSizeField ship={ship} onSet={setShipPart} only={["20", "40", "LCL"]}
              labels={{ 20: "20 Feet", 40: "40 Feet", LCL: "LCL Cargo" }} />
            <Field label="Exchange rate (RBI) ₹/$" hint="The Reserve Bank reference rate on the packing date — captured here, not at order entry.">
              <NumberInput className="rate" decimal value={rbi} onChange={setRbi} placeholder="e.g. 87.25" />
            </Field>
            <CartingField ship={ship} onSet={setShipPart} />
            <BookingField ship={ship} onSet={setShipPart} />
          </div>
        </section>

        <section>
          <div className="row wrap" style={{ justifyContent: "space-between", alignItems: "flex-end", gap: 10 }}>
            <Step n="2" title="How many boxes did each supplier pack?" hint={custom
              ? "Everything still pending is listed first. Type an item's boxes and the orders holding it open under it — choose the one they come off."
              : "Everything still pending is listed first. Type a figure and the line beneath it names the orders those boxes clear — oldest first."} />
            <div className="row" style={{ gap: 8, marginBottom: 10 }}>
              <Select className="input-sm" style={{ width: 210 }} value={supFilter} onChange={(e) => setSupFilter(e.target.value)}>
                <option value="">All suppliers</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
              </Select>
              <div style={{ width: 220, maxWidth: "100%" }}><SearchInput value={q} onChange={setQ} placeholder="Find an item…" /></div>
            </div>
          </div>
          {custom && (
            <PoForAll rows={rows} open={open} place={place}
              onPick={(po) => setChoice((c) => pickForAll(c, rows, open, po))}
              onFillAll={() => setChoice((c) => rows.reduce((x, r) => fillOldest(x, r.item_id, open?.[r.item_id], r.boxes), c))} />
          )}
          <Card>
            <div style={{ maxHeight: custom ? 520 : 340, overflowY: "auto" }}>
              {/* Nothing is called "clear" or "no match" before both the item
                  list and the pending balances have actually arrived. */}
              {balance === undefined ? (
                balanceQ.isError
                  ? <ErrorState error={balanceQ.error} onRetry={balanceQ.refetch} title="Could not work out what is still pending" />
                  : <Spinner label="Working out what is still pending…" />
              ) : (
              <ResultState query={found} count={groups.length} pending={dq !== q} loading="Loading items…"
                empty={(
                  <Empty icon={Search} title="No item matches">
                    {supFilter
                      ? <>Nothing from {supCode(supFilter)}{q ? <> matches “{q}”</> : " is in the item master yet"}. Pick another supplier, or clear the search.</>
                      : <>Try the GD code, item code, supplier or description.</>}
                  </Empty>
                )}>
              {groups.map((g, i) => {
                const pi = projPending(g.variants);
                // One divider between what is still owed and what is clear.
                const firstClear = g._owed === 0 && i > 0 && groups[i - 1]._owed > 0;
                return (
                  <div key={g.key}>
                    {firstClear && (
                      <div style={{ padding: "7px 14px", background: "var(--surface-2)", borderTop: "1px solid var(--border)", fontSize: 11, letterSpacing: 0.6, color: "var(--faint)", textTransform: "uppercase" }}>
                        Nothing pending · {groups.length - pendingCount} item(s)
                      </div>
                    )}
                    <div style={{ padding: "11px 14px", borderTop: i && !firstClear ? "1px solid var(--border)" : "none" }}>
                    <div className="row" style={{ marginBottom: 8 }}>
                      <Mono>{g.gd}</Mono>
                      <span style={{ fontSize: 12.5, fontWeight: 650, color: "var(--ink)", whiteSpace: "pre-line" }}>{g.description}</span>
                      <span className="grow" />
                      {pi.boxes
                        ? <Pill tone="amber">{pi.boxes} still pending{pi.pos.length ? ` · PO ${pi.pos.join(", ")}` : ""}</Pill>
                        : <Pill tone="green"><Check size={11} /> clear</Pill>}
                    </div>
                    <div className="stack-sm">
                      {g.variants.map((v, si) => {
                        const typed = Math.max(0, Math.floor(Number(boxesBy[v.item_id]) || 0));
                        const placed = custom && typed ? place.byItem[v.item_id] : null;
                        const fifo = custom ? { legs: [], spare: 0 } : fifoFor(v.item_id, typed);
                        return (
                          <div key={v.item_id}>
                          <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                            <span className="row" style={{ minWidth: 0, gap: 8, paddingTop: 5 }}>
                              <Pill tone={si ? "" : "teal"}>{supCode(v.supplier_id)}</Pill>
                              <span style={{ fontSize: 11.5, color: "var(--faint)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                {supById(v.supplier_id).name}
                              </span>
                            </span>
                            {/* The input, and under it — right-aligned, mirroring the
                                amber "still pending" tag above — which orders these
                                boxes clear, oldest first, live as you type. */}
                            <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4, minWidth: 110 }}>
                              <NumberInput className={`input-sm num-in${boxesBy[v.item_id] ? " filled" : ""}`} style={{ width: 110 }}
                                placeholder="0" aria-label={`Boxes of ${g.gd} packed by ${supCode(v.supplier_id)}`}
                                value={boxesBy[v.item_id] || ""} onChange={(val) => setB(v.item_id, val)} />
                              {fifo.legs.length > 0 && (
                                <span className="fifo-tag">
                                  <Pill tone="green">
                                    Cleared : {fifo.legs.map((l) => `PO ${l.po}(${l.boxes})`).join(", ")}
                                  </Pill>
                                </span>
                              )}
                              {fifo.spare > 0 && (
                                <span className="fifo-tag">
                                  <Pill tone="amber">
                                    {fifo.spare} box{fifo.spare === 1 ? "" : "es"} beyond what is on order
                                  </Pill>
                                </span>
                              )}
                            </span>
                          </div>
                          {/* Custom PO: the orders holding this very item, and the
                              one its boxes come off. */}
                          {placed && (
                            <PoPicker name={g.gd} boxes={typed} legs={open?.[v.item_id]} query={openQ} placed={placed} buyerId={buyerId}
                              onToggle={(po) => setChoice((c) => togglePick(c, v.item_id, po))}
                              onCell={(po, val, max) => setChoice((c) => typeCell(c, v.item_id, placed, po, val, max))}
                              onFill={() => setChoice((c) => fillOldest(c, v.item_id, open?.[v.item_id], typed))} />
                          )}
                          </div>
                        );
                      })}
                    </div>
                    </div>
                  </div>
                );
              })}
              </ResultState>
              )}
            </div>
          </Card>
        </section>

        <section>
          <Step n="3" title="Check before you create the invoice"
            hint="Edit the boxes or switch the supplier right here — step 2 follows along." />
          {rows.length ? (
            <div className="stack-sm">
              <Card>
                <DataTable serial
                  freeze={3}
                  columns={[
                    { key: "gd", w: 104, label: "GD code", render: (r) => (
                      <span className="pack-cell">
                        <Mono>{r.gd}</Mono>
                        <PackTag item={itemById[r.item_id] || r} value={packs[r.item_id]} name={r.gd}
                          legs={custom ? legsFromPlaced(place.byItem[r.item_id], open?.[r.item_id]) : fifoFor(r.item_id, r.boxes).legs}
                          onChange={(v) => setPack(r.item_id, v)} />
                      </span>
                    ) },
                    { key: "desc", w: 220, label: "Description", render: (r) => <span style={{ whiteSpace: "pre-line" }}>{r.description}</span> },
                    { key: "range", w: 118, label: "Carton serials", render: (r) => <Mono>{r.range}</Mono> },
                    {
                      key: "sp", w: 190, label: "Supplier",
                      render: (r) => {
                        const variants = siblings[r.item_id]?.variants || [];
                        if (variants.length < 2) return <Pill>{supCode(r.supplier_id)}</Pill>;
                        return (
                          <Select className="input-sm" style={{ width: 174 }} value={r.item_id}
                            onChange={(e) => moveSupplier(r.item_id, e.target.value)}>
                            {variants.map((v) => (
                              <option key={v.item_id} value={v.item_id}>
                                {supCode(v.supplier_id)} — {supName(v.supplier_id)}
                              </option>
                            ))}
                          </Select>
                        );
                      },
                    },
                    {
                      key: "boxes", w: 116, label: "Boxes", align: "r", strong: true,
                      render: (r) => (
                        <NumberInput className="input-sm num-in filled" style={{ width: 100 }}
                          aria-label={`Boxes for ${r.gd}`}
                          value={boxesBy[r.item_id] ?? ""} onChange={(val) => setB(r.item_id, val)} />
                      ),
                    },
                    { key: "vol", w: 104, label: "Volume m³", align: "r", render: (r) => num(r.volume, 3) },
                    ...(custom ? [{ key: "po", w: 260, label: "Deducted from", render: (r) => <PoFrom placed={place.byItem[r.item_id]} /> }] : []),
                    {
                      key: "_x", w: 48, label: "", align: "r",
                      render: (r) => (
                        <button className="icon-btn bare" title="Remove this line" onClick={() => dropLine(r.item_id)}>
                          <Trash2 size={14} />
                        </button>
                      ),
                    },
                  ]}
                  rows={rows} rowKey={(r) => r.key} section={(r) => r.head}
                  footer={[{ v: "Total", span: 4 }, { v: totalBoxes, align: "r" }, { v: num(totalVol, 3), align: "r" }, ...(custom ? [{ v: "" }] : []), { v: "" }]}
                />
              </Card>
              {checkNow !== "null" && (
                <PriceChoice query={priceQ} date={date} value={priceBasis} onChange={(value) => setBasis({ key: movesKey, value })} />
              )}
              <Card>
                <CardHead icon={Boxes} title="Supplier-wise totals" />
                <DataTable serial
                  columns={[
                    { key: "code", label: "Supplier", render: (s) => <Pill>{supCode(s.supplierId)}</Pill> },
                    { key: "boxes", label: "Total boxes", align: "r", strong: true, render: (s) => s.boxes },
                    { key: "vol", label: "Total volume m³", align: "r", render: (s) => num(s.volume, 3) },
                  ]}
                  rows={supAgg} rowKey={(s) => s.supplierId}
                />
              </Card>
            </div>
          ) : (
            <Card><Empty icon={PackageCheck} title="Nothing packed yet">Type the boxes each supplier delivered and the invoice preview builds itself.</Empty></Card>
          )}
        </section>

        {supIds.length > 0 && (
          <section>
            <Step n="4" title="Who is the transporter for each supplier?" hint="Pick the carrier that will move each supplier's boxes. Added under Setup → Transport." />
            <Card>
              <div className="stack-sm" style={{ padding: 14 }}>
                {supIds.map((sid) => {
                  const sp = supById(sid);
                  const opts = transportsFor(transports, sid);
                  return (
                    <div key={sid} className="row" style={{ justifyContent: "space-between", gap: 10 }}>
                      <span className="row" style={{ gap: 8 }}>
                        <Pill tone="teal">{sp.code}</Pill>
                        <span style={{ fontSize: 12.5, color: "var(--ink)" }}>{sp.name}</span>
                      </span>
                      <Select style={{ width: 300 }} value={packingTransports[sid] || ""}
                        onChange={(e) => setPackingTransports((p) => ({ ...p, [sid]: e.target.value }))}>
                        <option value="">— select transporter —</option>
                        {opts.map((t) => <option key={t.id} value={t.id}>{t.name} · {t.transport_id}</option>)}
                        {!opts.length && <option value="" disabled>No transport added for {sp.code}</option>}
                      </Select>
                    </div>
                  );
                })}
              </div>
            </Card>
          </section>
        )}
      </div>
    </Drawer>
  );
}
