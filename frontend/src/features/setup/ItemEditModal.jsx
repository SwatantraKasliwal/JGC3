import { useMemo, useState } from "react";
import { RefreshCw, CalendarDays, History, Tags } from "lucide-react";
import { Note, Pill, Input, Btn } from "../../components/ui/index.jsx";
import { useAuth } from "../../auth/AuthProvider.jsx";
import { localToday } from "../../lib/prices.js";
import { HistoryModal } from "../reports/PriceListPanel.jsx";
import { useSuppliers, useUpdateItem, usePendingForItem, useApplyPrices, useItemBuyerPrices } from "../../api/hooks.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import { usdp, dmyNum } from "../../lib/format.js";
import RecordModal from "./RecordModal.jsx";
import { itemSchema, basisWord } from "./itemFields.js";

/* A rate as typed: two places at least, four at most (₹3.45, ₹0.0345). */
const trimFig = (v) => (Number(v) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/* Edit one master item. Every field the workbook carries is editable, grouped
   the way the add drawer groups them.

   Changing the purchase price or the FOB price raises the question the client
   asked for: orders already on the book were agreed at the old figure, so do
   they move or not? The tick below the form answers it at the moment of
   saving. It starts ticked and reaches the pending orders for the item dated
   from the day the new price holds from; a second tick, off to start with,
   takes in the pending orders dated before it too (V-7.18.1 — 7.17.0 moved
   every pending order, whatever its date, with no say). Untick both and the
   open orders keep the price they were placed at. Either way, delivered lines
   never move, and every new order uses the new price.

   The day the new price holds from is its own box, straight after the FOB
   price (V-7.17.0). */

/* The draft key for that day. It is not an item column: save() turns it into
   the price_from the server files the new price under. */
const SINCE = "price_since";

/* Compared numerically, not as text: retyping "2" as "2.00" is not a price
   change and must not raise the question. */
const moved = (a, b, k, m) => Math.abs((Number(a?.[k]) || 0) - (Number(b?.[k]) || 0)) > 1e-9
  || String(a?.[m] ?? "") !== String(b?.[m] ?? "");
const changed = (a, b) => moved(a, b, "unit_value", "value_mode") || moved(a, b, "unit_fob100", "fob_mode");

export default function ItemEditModal({ item, onClose }) {
  const suppliers = useSuppliers().data || [];
  const update = useUpdateItem();
  const applyPrices = useApplyPrices();
  const toast = useToast();
  const { has } = useAuth();
  const [applyToPending, setApplyToPending] = useState(true);
  const [applyOlder, setApplyOlder] = useState(false);
  // The supplier's reference for the new price — the supplier PO's "Your Ref" (V-7.10.1).
  const [priceRef, setPriceRef] = useState("");
  const [hist, setHist] = useState(false);
  const buyerFobs = useItemBuyerPrices(item.id, has("reports.prices")).data || [];
  const supCode = (id) => suppliers.find((s) => s.id === id)?.code || "—";
  const when = (s) => (s ? new Date(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`).toLocaleDateString("en-GB") : "");

  const supOpts = useMemo(
    () => suppliers.map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` })),
    [suppliers],
  );

  /* The day the new price holds from (V-7.9.0): today unless said otherwise,
     never before the price now in force, never after today. New orders dated
     from it use the new price. */
  const schema = useMemo(() => itemSchema(supOpts).flatMap((s) => s.key !== "unit_fob100" ? [s] : [s, {
    key: SINCE, label: "Price changed on", type: "date", min: item.price_from, max: localToday(), fallback: localToday(),
    hint: `The day the new purchase or FOB price holds from — today unless you change it. Used only when a price above is changed; new orders dated from it use the new price${item.price_from ? `. It cannot be before ${item.price_from.split("-").reverse().join("/")}, when the price now in force began — an earlier one goes in on Other Reports → Price list` : ""}.`,
  }]), [supOpts, item.price_from]);

  const save = (draft) => {
    const priceMoved = changed(item, draft);
    const { price_set_at: _a, price_from: _b, [SINCE]: since, ...body } = draft;
    // A price left alone is not sent: this form may have been open while the
    // price list moved it, and must not write the old figure back (V-7.18.5).
    [["unit_value", "value_mode"], ["unit_fob100", "fob_mode"]].forEach(([k, m]) => {
      if (!moved(item, draft, k, m)) { delete body[k]; delete body[m]; }
    });
    if (priceMoved) body.price_from = since || localToday();
    if (priceMoved && priceRef.trim()) body.price_ref = priceRef.trim();
    update.mutate({ id: item.id, body }, {
      onSuccess: () => {
        // Only ever apply when a price actually moved and a tick is on: the
        // pending orders dated from the day the price holds from, and with the
        // second tick those before it too, at the price of that day.
        if (priceMoved && (applyToPending || applyOlder)) {
          applyPrices.mutate({ item_id: item.id, since: body.price_from, ...(applyOlder ? { older: true } : {}) }, {
            onSuccess: (res) => toast(
              res.updated
                ? `Item updated — ${res.updated} pending order line${res.updated === 1 ? "" : "s"} repriced (PO ${res.pos.join(", ")})`
                : "Item updated — no pending order needed repricing",
            ),
            onSettled: onClose,
          });
          return;
        }
        toast(priceMoved
          ? `Item updated — open orders keep the price they were placed at`
          : `Item ${body.gd || body.code} updated`);
        onClose();
      },
    });
  };

  /* Sits under the form, above Save, and appears the moment a price is
     touched — never silently. When nothing is outstanding it still says so,
     rather than vanishing and leaving you wondering whether the system
     noticed the change at all. */
  const sinceBlock = (draft) => (
    <Note tone="teal" icon={CalendarDays}>
      <span className="row wrap" style={{ gap: 10, alignItems: "center" }}>
        <span>The new price holds from <b>{dmyNum(draft[SINCE] || localToday())}</b> — <i>Price changed on</i>, beside the FOB price.</span>
        <b>Your Ref</b>
        <Input className="input-sm" style={{ width: 240 }} value={priceRef} maxLength={300}
          onChange={(e) => setPriceRef(e.target.value)} placeholder="optional — printed on the supplier PO"
          aria-label="Your Ref for the new price" />
      </span>
    </Note>
  );

  /* When the prices now in force were set — shown on every edit, price
     touched or not. */
  const ownFob = (b) => moved(item, b, "unit_fob100", "fob_mode");
  const fobBlock = buyerFobs.length > 0 && (
    <Note tone={buyerFobs.some(ownFob) ? "amber" : "teal"} icon={Tags}>
      <b>FOB by buyer, from the price list:</b>{" "}
      <span className="row wrap" style={{ gap: 4, display: "inline-flex", verticalAlign: "middle" }}>
        {buyerFobs.map((b) => (
          <Pill key={b.buyer_id} tone={ownFob(b) ? "amber" : "teal"}>
            {b.name} · {usdp(b.unit_fob100)} {basisWord(b.fob_mode)}{b.effective ? ` from ${dmyNum(b.effective)}` : ""}
          </Pill>
        ))}
      </span>
      <div style={{ marginTop: 3, color: "var(--muted)" }}>
        New orders for {buyerFobs.length === 1 ? "this buyer" : "these buyers"} take this price, not the item's own FOB of {usdp(item.unit_fob100)} {basisWord(item.fob_mode)}.
        A new FOB typed in this form replaces it from its date.
      </div>
    </Note>
  );
  const datedBlock = (
    <div className="row wrap" style={{ gap: 10, fontSize: 12.5, color: "var(--muted)", alignItems: "center" }}>
      <CalendarDays size={14} />
      {item.price_from
        ? <span>Prices in force from <b style={{ color: "var(--ink)" }}>{item.price_from.split("-").reverse().join("/")}</b>
          {item.price_set_at ? <> · updated on {when(item.price_set_at)}</> : null}</span>
        : <span>Prices as they came in with the item master — not revised since.</span>}
      <Btn size="sm" variant="ghost" icon={History} onClick={() => setHist(true)}>Price history</Btn>
    </div>
  );

  return (
    <>
    <RecordModal
      title={`Edit item · ${item.gd || item.code}`}
      schema={schema}
      value={{ ...item, [SINCE]: localToday() }}
      cols={4}
      saving={update.isPending || applyPrices.isPending}
      onClose={onClose}
      onSave={save}
      /* Only surfaced once a price field is actually touched — editing a
         barcode should not ask about purchase orders. */
      beforeSave={(draft) => (
        <div className="stack-sm">
          {datedBlock}
          {fobBlock}
          {changed(item, draft) && sinceBlock(draft)}
          {changed(item, draft) && (
            <ApplyBlock item={item} since={draft[SINCE] || localToday()}
              apply={applyToPending} setApply={(v) => { setApplyToPending(v); if (!v) setApplyOlder(false); }}
              older={applyOlder} setOlder={setApplyOlder} />
          )}
        </div>
      )}
    />
    {hist && <HistoryModal item={item} scope="supplier" canEdit={has("reports.prices")} supCode={supCode} onClose={() => setHist(false)} />}
    </>
  );
}

/* Which pending orders the new price reaches, for the day it holds from —
   its own component so it can read the day off the form as it is typed. */
function ApplyBlock({ item, since, apply, setApply, older, setOlder }) {
  const pending = usePendingForItem(item.id, since);
  const open = pending.data || { pos: [], boxes: 0, lines: 0, older_pos: [], older_boxes: 0 };
  const olderPos = open.older_pos || [];
  const was = item.unit_value ? <> they were placed at (₹{trimFig(item.unit_value)} {basisWord(item.value_mode)}
    {item.unit_fob100 ? <> · {usdp(item.unit_fob100)} {basisWord(item.fob_mode)}</> : null})</> : null;
  const box = { width: 15, height: 15, accentColor: "var(--teal)", cursor: "inherit", marginTop: 2, flexShrink: 0 };
  const pills = (list, tone) => (
    <span className="row wrap" style={{ gap: 4, display: "inline-flex", verticalAlign: "middle" }}>
      {list.map((p) => <Pill key={p.po} tone={tone}>{p.po} ({dmyNum(p.date)}) · {p.boxes}</Pill>)}
    </span>
  );
  if (pending.isLoading || pending.isError) {
    return (
      <Note tone="teal" icon={RefreshCw}>
        <b>Price changed.</b>{" "}
        {pending.isLoading ? "Checking which orders are still open…"
          : "Could not check the open orders — the new price still saves, and every new order will use it."}
      </Note>
    );
  }
  if (!open.pos.length && !olderPos.length) {
    return (
      <Note tone="teal" icon={RefreshCw}>
        <b>Price changed.</b> There is nothing outstanding on this item, so no order is affected. Every new order
        will use the new price; anything already delivered keeps what it was invoiced at.
      </Note>
    );
  }
  const olderLocked = open.pos.length > 0 && !apply;
  return (
    <Note tone={apply || older ? "amber" : "teal"} icon={RefreshCw}>
      {open.pos.length > 0 ? (
        <label className="row" style={{ gap: 9, alignItems: "flex-start", cursor: "pointer" }}>
          <input type="checkbox" checked={apply} onChange={(e) => setApply(e.target.checked)} style={box} />
          <span>
            <b>Apply the new price to the pending orders for this item dated from {dmyNum(since)}.</b>
            <div style={{ marginTop: 3 }}>
              {open.boxes} box{open.boxes === 1 ? "" : "es"} still outstanding across {pills(open.pos, "amber")}
            </div>
          </span>
        </label>
      ) : (
        <div>No pending order for this item is dated from {dmyNum(since)}.</div>
      )}
      {olderPos.length > 0 && (
        <label className="row" style={{ gap: 9, alignItems: "flex-start", marginTop: 8,
          cursor: olderLocked ? "not-allowed" : "pointer", opacity: olderLocked ? 0.55 : 1 }}>
          <input type="checkbox" checked={older} disabled={olderLocked} onChange={(e) => setOlder(e.target.checked)} style={box} />
          <span>
            <b>Also apply it to the pending orders dated before {dmyNum(since)}.</b>
            <div style={{ marginTop: 3 }}>
              {open.older_boxes} box{open.older_boxes === 1 ? "" : "es"} still outstanding across {pills(olderPos, "teal")}
            </div>
          </span>
        </label>
      )}
      <div style={{ marginTop: 6, color: "var(--muted)" }}>
        Left unticked, those orders keep the price{was}. Anything already delivered never moves either way,
        and every new order dated from {dmyNum(since)} uses the new price.
      </div>
    </Note>
  );
}
