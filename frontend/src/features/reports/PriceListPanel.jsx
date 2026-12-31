import { useEffect, useMemo, useState } from "react";
import {
  Tags, Users, History, RotateCcw, Check, CalendarDays, AlertTriangle, Undo2, Percent, ListChecks, X, RefreshCw,
  Sliders, Calculator,
} from "lucide-react";
import {
  Card, CardHead, Btn, Seg, Mono, Pill, DataTable, Input, NumberInput, Select, Note, Modal, Spinner,
  ErrorState, SearchInput, Field, IconBtn, errorText, FormulaHelp,
} from "../../components/ui/index.jsx";
import DownloadMenu from "../../components/ui/DownloadMenu.jsx";
import {
  useSuppliers, useBuyers, usePriceHistory, usePriceRevisions, usePriceMutations, usePriceReach,
  usePriceCosting, useCostParams, useSaveCostParams,
} from "../../api/hooks.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import { useDebounced } from "../../lib/useDebounced.js";
import { dmyNum, num, todayISO } from "../../lib/format.js";
import { downloadGridExcel, downloadGridPDF, downloadGridWord } from "../../lib/download.js";
import { setLeaveGuard, clearLeaveGuard, guardedLeave } from "../../lib/leaveGuard.js";
import { basisLabel, localToday, figure, sameFig } from "../../lib/prices.js";
import { priceEstimate, perPiece, inBasis, pctChange, suspect, SUSPECT_PCT, fourDp, fourPlaces } from "../../lib/priceCosting.js";

/* Other Reports → Price list — one list for one buyer (V-7.11.0).

   The supplier price list and the buyer price list used to be two lists. They
   are one now, read for the buyer picked at the head: every item with the
   supplier's purchase price in force printed over the box the new one is typed
   in, how far the new one moves (a large move is flagged — usually a typing
   slip), what a piece is estimated to cost on top of it (barcodes, carton,
   transport, commission, other charges — spread over the item's standard
   container), the margin wanted, the FOB that comes to at the quoted rate, the
   final FOB typed to two places as the invoice takes it, and the profit that
   final FOB really leaves at the current rate.

   The dashboard above the list holds the charges and the two exchange rates.
   One date at the head says when the new figures hold from: a price agreed in
   April may only reach the office in June, so that is the office's to say, not
   the computer's. A save writes the new purchase price to the supplier list,
   the final FOB to this buyer's list, and the margin beside it.

   An order is placed at the prices in force on its own date. Orders already
   placed from the date a save holds from, and still open, take the new prices
   too once "apply to orders" is ticked (V-7.10.2) — the tick starts empty and
   the save waits for it, or for "Save, orders unchanged" — the same choice
   Setup → Items offers, listed by order before saving. Delivered boxes and
   every invoice keep what they were raised at. Any save can be withdrawn and any earlier price gone back to —
   the history is kept, never overwritten. Leaving with unsaved changes asks
   first (lib/leaveGuard.js). */

const rs = (v, d = 2) => `₹${num(v, d)}`;
const ds = (v) => `$${num(v, 4)}`;
/* The API keeps naive UTC: read it as UTC, show the office's day. */
const when = (s) => {
  if (!s) return "";
  const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB");
};
const descLine = (s) => String(s || "").split("\n")[0];
/* " — 6 order lines restated (PO 2036486, 2036510)" after a save that applied
   the change to orders already placed. */
const repricedText = (res) => (res?.repriced
  ? ` — ${res.repriced} order line${res.repriced === 1 ? "" : "s"} restated (PO ${(res.pos || []).join(", ")})` : "");

/* ---- Unsaved changes ------------------------------------------------------ */
function useUnsaved({ count, save, discard, canSave, what, blocked }) {
  const [pending, setPending] = useState(null);     // the move waiting on an answer
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const guard = useMemo(() => ({ ask: (proceed) => { setErr(""); setPending(() => proceed); } }), []);
  const dirty = count > 0;
  useEffect(() => {
    if (!dirty) return undefined;
    setLeaveGuard(guard);
    return () => clearLeaveGuard(guard);
  }, [dirty, guard]);

  const go = () => {
    const p = pending;
    clearLeaveGuard(guard);
    setPending(null);
    p?.();
  };
  const modal = pending && (
    <Modal size="sm" title="Save the price changes?" icon={AlertTriangle} onClose={() => setPending(null)}
      footer={<>
        <Btn variant="ghost" size="sm" onClick={() => setPending(null)}>Stay</Btn>
        <Btn variant="ghost" size="sm" icon={X} onClick={() => { discard(); go(); }}>Discard</Btn>
        <Btn size="sm" icon={Check} disabled={!canSave || busy} onClick={async () => {
          setBusy(true);
          setErr("");
          try { await save(); go(); } catch (e) { setErr(errorText(e).text); } finally { setBusy(false); }
        }}>{busy ? "Saving…" : "Save & leave"}</Btn>
      </>}>
      <p style={{ fontSize: 13, color: "var(--muted)", margin: "0 0 10px", lineHeight: 1.55 }}>
        {count} {what}{count === 1 ? " has" : "s have"} been changed on this list and not saved.
        Save {count === 1 ? "it" : "them"} before leaving, or let {count === 1 ? "it" : "them"} go?
      </p>
      {!canSave && <Note tone="amber" icon={CalendarDays}>{blocked || "Pick the date the prices hold from (at the head of the list) to save them."}</Note>}
      {err && <Note tone="amber" icon={AlertTriangle}>{err}</Note>}
    </Modal>
  );
  return modal;
}

/* ---- One box with the figure in force printed over it -------------------- */
function OldNew({ old, value, onChange, placeholder, width = 112, disabled, changed, decimal = true }) {
  return (
    <span className="pl-cell">
      <span className="pl-old">{old}</span>
      <NumberInput decimal={decimal} className={`input-sm num-in pl-in${changed ? " filled" : ""}`} style={{ width }}
        value={value} onChange={onChange} placeholder={placeholder} disabled={disabled} aria-label={placeholder} />
    </span>
  );
}

const fromCell = (effective, setAt, setBy, none = "as in the item master") => (
  <span className="pl-from">
    {effective ? <b>{dmyNum(effective)}</b> : <span style={{ color: "var(--faint)" }}>{none}</span>}
    {setAt && <span>set {when(setAt)}{setBy ? ` · ${setBy}` : ""}</span>}
  </span>
);

/* ---- The head: the date, the note, save ---------------------------------- */
function SaveBar({ day, setDay, note, setNote, count, hidden, saving, canEdit, onSave, onDiscard, onRevisions, extra, blocked, onSaveKeep }) {
  return (
    <Card>
      <div className="pl-bar">
        <Field label="Prices hold from *" hint="The day the new figures took effect — it may be before today.">
          <Input type="date" className="input-sm" style={{ width: 170 }} value={day} max={localToday()}
            onChange={(e) => setDay(e.target.value)} disabled={!canEdit} aria-label="Prices hold from" />
        </Field>
        <Field label="Note" hint="Optional — e.g. the supplier's letter">
          <Input className="input-sm" style={{ width: 240 }} value={note} maxLength={300}
            onChange={(e) => setNote(e.target.value)} disabled={!canEdit} placeholder="e.g. Kiran price list, April" />
        </Field>
        {extra}
        <span className="grow" />
        <div className="row wrap pl-actions">
          <Btn variant="ghost" size="sm" icon={ListChecks} onClick={onRevisions}>Price changes</Btn>
          {count > 0 && <Btn variant="ghost" size="sm" icon={Undo2} onClick={onDiscard}>Discard</Btn>}
          {/* Open orders reached: the save waits for the tick that confirms
              they take the new prices — or for this, which says they do not. */}
          {canEdit && blocked && onSaveKeep && (
            <Btn variant="ghost" size="sm" disabled={saving} onClick={onSaveKeep}
              title="Save the new prices; the open orders already placed keep the prices they were placed at">
              Save, orders unchanged
            </Btn>
          )}
          {canEdit && (
            <Btn size="sm" icon={Check} disabled={!count || !day || saving || !!blocked} onClick={onSave}
              title={!day && count ? "Pick the date the prices hold from" : blocked || undefined}>
              {saving ? "Saving…" : count ? `Save ${count} change${count === 1 ? "" : "s"}` : "Save"}
            </Btn>
          )}
        </div>
      </div>
      {count > 0 && (
        <div className="pl-status">
          <b>{count}</b> item{count === 1 ? "" : "s"} changed{hidden ? ` (${hidden} not shown by the filter)` : ""}.
          {!day && <span className="pl-need"> Pick the date the prices hold from to save.</span>}
          {day && blocked && <span className="pl-need"> {blocked}</span>}
          {" "}A new order takes the price in force on its own date; open orders from that date follow only when “apply” below is ticked. Invoices never move.
        </div>
      )}
    </Card>
  );
}

/* ---- Carrying the change onto orders already placed (V-7.10.2) ------------ */
/* Which open orders a change reaches, and whether the save must wait for the
   "apply" tick. The tick starts empty and clears itself whenever the orders
   reached change (another date, other items): a confirmation is for the
   orders it was given against, never carried over. */
function useReach({ day, itemIds, supplierItemIds = [], buyerId, canEdit }) {
  /* A new FOB (`itemIds`) reaches this buyer's open orders; a new purchase
     price (`supplierItemIds`) every buyer's. */
  const body = useMemo(() => (canEdit && day && (itemIds.length || supplierItemIds.length)
    ? {
      effective: day, item_ids: [...itemIds].sort(), supplier_item_ids: [...supplierItemIds].sort(),
      ...(buyerId ? { buyer_id: buyerId } : {}),
    } : null),
  [canEdit, day, itemIds.join("|"), supplierItemIds.join("|"), buyerId]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = usePriceReach(body);
  const [apply, setApplyNow] = useState(false);
  const pos = body ? q.data?.pos || [] : [];
  const olderPos = body ? q.data?.older || [] : [];
  const key = body && q.data ? `${body.effective}|${pos.map((p) => `${p.po}:${p.boxes}`).join(",")}|${olderPos.map((p) => `${p.po}:${p.boxes}`).join(",")}` : "";
  const [ticked, setTicked] = useState("");
  /* The open orders dated before the day keep their price unless this second
     tick says otherwise (V-7.18.1) — it clears with the first. */
  const [older, setOlderNow] = useState(false);
  useEffect(() => { if (ticked !== key) { setApplyNow(false); setOlderNow(false); } }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const setApply = (v) => { setApplyNow(v); if (!v) setOlderNow(false); setTicked(v || older ? key : ""); };
  const setOlder = (v) => { setOlderNow(v); setTicked(v || apply ? key : ""); };
  /* Still checking, or orders reached and not yet confirmed: nothing saves
     with the main button. */
  const blocked = !body ? ""
    : q.isLoading || q.isFetching && !q.data ? "Checking which open orders the new prices reach…"
      : pos.length && !apply ? "Tick “Apply the new prices…” below to confirm the open orders take them, or save with the orders unchanged."
        : !pos.length && olderPos.length && !older ? `The open orders dated before ${dmyNum(day)} keep their old price — and so will the invoices raised from them. Tick “Also apply them…” below, or save with the orders unchanged.`
          : "";
  const olderOn = !!(older && olderPos.length && (apply || !pos.length));
  return { body, q, apply: !!(apply && pos.length) || olderOn, older: olderOn, setApply, setOlder,
    ticked: !!(apply && pos.length), blocked, reached: pos.length > 0 || olderPos.length > 0 };
}

function ApplyToOrders({ day, itemIds, reach, canEdit }) {
  const { body, q, ticked: apply, setApply, older: olderOn, setOlder } = reach;
  if (!body || !canEdit) return null;
  const r = q.data || { pos: [], lines: 0, boxes: 0, older_pos: [], older: [] };
  const older = r.older_pos || [];
  const olderList = r.older || older.map((po) => ({ po, date: "", boxes: 0 }));
  const olderBoxes = r.older_boxes || 0;
  /* Open orders dated before the day: they keep their price unless this is
     ticked too — then they take the prices in force on that day (V-7.18.1). */
  const olderTick = older.length > 0 && (
    <label className="row" style={{ gap: 9, flexWrap: "nowrap", alignItems: "flex-start", cursor: r.pos.length && !apply ? "not-allowed" : "pointer", marginTop: r.pos.length ? 8 : 0, opacity: r.pos.length && !apply ? 0.55 : 1 }}>
      <input type="checkbox" checked={olderOn} disabled={!!r.pos.length && !apply} onChange={(e) => setOlder(e.target.checked)}
        style={{ width: 15, height: 15, accentColor: "var(--teal)", cursor: "inherit", marginTop: 2, flexShrink: 0 }} />
      <span>
        <b>Also apply them to the pending orders dated before {dmyNum(day)}.</b>
        <div style={{ marginTop: 3 }}>
          {olderBoxes ? <>{olderBoxes} box{olderBoxes === 1 ? "" : "es"} still outstanding across </> : null}
          <span className="row wrap" style={{ gap: 4, display: "inline-flex", verticalAlign: "middle" }}>
            {olderList.map((p) => <Pill key={p.po} tone="teal">{p.po}{p.date ? ` (${dmyNum(p.date)})` : ""}{p.boxes ? ` · ${p.boxes}` : ""}</Pill>)}
          </span>
        </div>
        <div style={{ marginTop: 4, color: "var(--muted)" }}>
          Ticked, they take the prices in force on {dmyNum(day)}. Left unticked, they keep the prices they were placed at,
          and Record packing asks which price to use when their boxes are invoiced.
        </div>
      </span>
    </label>
  );
  if (q.isLoading) return <Note tone="teal" icon={RefreshCw}>Checking which orders from {dmyNum(day)} are still open…</Note>;
  if (q.isError) return <Note tone="amber" icon={AlertTriangle}>Could not check the open orders — the prices still save, and every new order dated from {dmyNum(day)} uses them.</Note>;
  return (
    <Note tone="amber" icon={apply || !r.pos.length ? RefreshCw : AlertTriangle}>
      {r.pos.length ? (<div>
        <label className="row" style={{ gap: 9, flexWrap: "nowrap", alignItems: "flex-start", cursor: "pointer" }}>
          <input type="checkbox" checked={apply} onChange={(e) => setApply(e.target.checked)}
            style={{ width: 15, height: 15, accentColor: "var(--teal)", cursor: "pointer", marginTop: 2, flexShrink: 0 }} />
          <span>
            <b>Apply the new prices to the orders already placed from {dmyNum(day)}.</b>
            {!apply && <span className="pl-need"> Tick to confirm — the prices are not saved until you do, or choose “Save, orders unchanged”.</span>}
            <div style={{ marginTop: 3 }}>
              {r.boxes} box{r.boxes === 1 ? "" : "es"} still outstanding across{" "}
              <span className="row wrap" style={{ gap: 4, display: "inline-flex", verticalAlign: "middle" }}>
                {r.pos.map((p) => <Pill key={p.po} tone="amber">{p.po} ({dmyNum(p.date)}) · {p.boxes}</Pill>)}
              </span>
            </div>
            <div style={{ marginTop: 4, color: "var(--muted)" }}>
              Ticked, each is restated at the prices in force on its own date when you save — and a
              FOB set here, in Setup → Items or on the supplier list, whichever is dated latest, is the one it takes.
              Delivered boxes and invoices never move; every new order dated from {dmyNum(day)} takes the new prices either way.
            </div>
          </span>
        </label>
        {olderTick}
      </div>) : (
        <span>
          No open order dated from {dmyNum(day)} has {itemIds.length === 1 ? "this item" : "these items"} — every new order from that day takes the new prices.
          {olderTick && <div style={{ marginTop: 8 }}>{olderTick}</div>}
        </span>
      )}
    </Note>
  );
}

/* ---- History of one item on one list ------------------------------------- */
export function HistoryModal({ item, scope: scope0, buyerId, canEdit, onClose, supCode, switchable = false }) {
  const [scope, setScope] = useState(scope0);
  const params = scope === "buyer" ? { scope, buyer_id: buyerId } : undefined;
  const hq = usePriceHistory(item.id, params);
  const { restore } = usePriceMutations();
  const toast = useToast();
  const [ask, setAsk] = useState(null);
  const vs = hq.data?.versions || [];
  const curIdx = vs.findIndex((v) => v.current);
  const later = (v) => vs.filter((x) => x.active && (x.effective || "") + x.created_at > (v.effective || "") + v.created_at).length;

  const label = (v) => {
    if (v.mode === "baseline") return "The item master's own price";
    if (v.mode === "margin") return `Margin ${num(v.margin_pct, 1)}% over the supplier`;
    if (v.mode === "manual") return "Typed for this buyer";
    if (v.mode === "mirror") return "FOB from a buyer's price list";
    if (v.mode === "none") return "Back to the supplier's price";
    return "Set";
  };
  return (
    <Modal title={`Price history · ${item.gd || item.code}`} icon={History} onClose={onClose}>
      {switchable && (
        <div style={{ marginBottom: 10 }}>
          <Seg options={[["supplier", "Purchase price"], ["buyer", "This buyer's FOB"]]} value={scope} onChange={setScope} />
        </div>
      )}
      <p style={{ fontSize: 12.5, color: "var(--muted)", margin: "0 0 12px" }}>
        {descLine(item.description)} · {supCode(item.supplier_id)}{scope === "buyer" ? " · this buyer's list" : " · supplier list"}.
        Newest first. Going back to an earlier price withdraws the ones after it — they stay here, and can be put back from
        “Price changes”.
      </p>
      {hq.isLoading ? <Spinner label="Reading the history…" />
        : hq.error ? <ErrorState error={hq.error} onRetry={hq.refetch} />
          : !vs.length ? <Note tone="teal" icon={History}>No price has been set on this list for this item yet.</Note>
            : (
              <div className="pl-hist">
                {vs.map((v, i) => (
                  <div key={v.id} className={`pl-hrow${v.current ? " on" : ""}${v.active ? "" : " off"}`}>
                    <div className="pl-hdate">
                      {v.effective ? <b>from {dmyNum(v.effective)}</b> : <b>Original</b>}
                      <span>{v.mode === "baseline" ? "before any revision" : `set ${when(v.created_at)}${v.created_by ? ` · ${v.created_by}` : ""}`}</span>
                    </div>
                    <div className="pl-hfig">
                      <span>{rs(v.unit_value)} <i>{basisLabel(v.value_mode)}</i></span>
                      <span>{ds(v.unit_fob100)} <i>{basisLabel(v.fob_mode)}</i></span>
                      <span className="pl-hmode">{label(v)}{v.note ? ` · ${v.note}` : ""}</span>
                    </div>
                    <div className="pl-hact">
                      {v.current ? <Pill tone="green">In force</Pill>
                        : !v.active ? <Pill>Withdrawn{v.withdrawn_at ? ` ${when(v.withdrawn_at)}` : ""}</Pill>
                          : i < curIdx ? <Pill tone="amber">Later date</Pill> : <Pill>Earlier</Pill>}
                      {canEdit && !v.current && (ask === v.id ? (
                        <span className="row" style={{ gap: 6 }}>
                          <Btn size="sm" variant="ghost" onClick={() => setAsk(null)}>Cancel</Btn>
                          <Btn size="sm" icon={RotateCcw} disabled={restore.isPending}
                            onClick={() => restore.mutate(v.id, {
                              onSuccess: (r) => { setAsk(null); toast(`${item.gd || item.code}: back to the price ${v.effective ? `from ${dmyNum(v.effective)}` : "it had at first"}${r.withdrawn ? ` — ${r.withdrawn} later price${r.withdrawn === 1 ? "" : "s"} withdrawn` : ""}`); },
                            })}>
                            {restore.isPending ? "Going back…" : later(v) ? `Withdraw ${later(v)} later & go back` : "Use this price"}
                          </Btn>
                        </span>
                      ) : (
                        <Btn size="sm" variant="ghost" icon={RotateCcw} onClick={() => setAsk(v.id)}>Go back to this</Btn>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
    </Modal>
  );
}

/* ---- Every save of a list -------------------------------------------------- */
function RevisionsModal({ scope: scope0, buyerId, canEdit, onClose, switchable = false }) {
  const [scope, setScope] = useState(scope0);
  const rq = usePriceRevisions(scope === "buyer" ? { scope, buyer_id: buyerId } : { scope });
  const { withdraw, reinstate } = usePriceMutations();
  const toast = useToast();
  const [ask, setAsk] = useState(null);
  const revs = rq.data || [];
  const busy = withdraw.isPending || reinstate.isPending;
  const tone = { live: "green", partly: "amber", withdrawn: "" };
  const word = { live: "In the history", partly: "Partly gone back on", withdrawn: "Withdrawn" };
  return (
    <Modal title={scope === "buyer" ? "Price changes · this buyer" : "Price changes · suppliers"} icon={ListChecks} onClose={onClose}>
      {switchable && (
        <div style={{ marginBottom: 10 }}>
          <Seg options={[["supplier", "Purchase prices"], ["buyer", "This buyer's FOB"]]} value={scope} onChange={setScope} />
        </div>
      )}
      <p style={{ fontSize: 12.5, color: "var(--muted)", margin: "0 0 12px" }}>
        Every save, newest first. Withdraw one to go back to the prices before it — say January's after March's — and
        reinstate it to keep March's again. Orders and invoices already raised never move either way.
      </p>
      {rq.isLoading ? <Spinner label="Reading the price changes…" />
        : rq.error ? <ErrorState error={rq.error} onRetry={rq.refetch} />
          : !revs.length ? <Note tone="teal" icon={ListChecks}>Nothing has been saved on this list yet.</Note>
            : (
              <div className="pl-hist">
                {revs.map((r) => (
                  <div key={r.id} className={`pl-hrow${r.status === "withdrawn" ? " off" : ""}`}>
                    <div className="pl-hdate">
                      <b>from {dmyNum(r.effective)}</b>
                      <span>saved {when(r.created_at)}{r.created_by ? ` · ${r.created_by}` : ""}</span>
                    </div>
                    <div className="pl-hfig">
                      <span>{r.items} item{r.items === 1 ? "" : "s"}{r.status === "partly" ? ` · ${r.active} still on` : ""}</span>
                      {r.margin_pct != null && <span>margin {num(r.margin_pct, 1)}%</span>}
                      {r.note && <span className="pl-hmode">{r.note}</span>}
                      {r.your_ref && <span className="pl-hmode">Your Ref: {r.your_ref}</span>}
                    </div>
                    <div className="pl-hact">
                      <Pill tone={tone[r.status]}>{word[r.status]}</Pill>
                      {canEdit && (ask === r.id ? (
                        <span className="row" style={{ gap: 6 }}>
                          <Btn size="sm" variant="ghost" onClick={() => setAsk(null)}>Cancel</Btn>
                          {r.status !== "withdrawn" ? (
                            <Btn size="sm" variant="danger" icon={Undo2} disabled={busy}
                              onClick={() => withdraw.mutate(r.id, { onSuccess: () => { setAsk(null); toast(`Prices from ${dmyNum(r.effective)} withdrawn — ${r.items} item${r.items === 1 ? "" : "s"} back to the price before`); } })}>
                              {busy ? "Withdrawing…" : "Withdraw"}
                            </Btn>
                          ) : null}
                          {r.status !== "live" ? (
                            <Btn size="sm" icon={RotateCcw} disabled={busy}
                              onClick={() => reinstate.mutate(r.id, { onSuccess: () => { setAsk(null); toast(`Prices from ${dmyNum(r.effective)} reinstated`); } })}>
                              {busy ? "Reinstating…" : "Reinstate"}
                            </Btn>
                          ) : null}
                        </span>
                      ) : (
                        <Btn size="sm" variant="ghost" onClick={() => setAsk(r.id)}>
                          {r.status === "live" ? "Withdraw…" : r.status === "withdrawn" ? "Reinstate…" : "Withdraw / reinstate…"}
                        </Btn>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
    </Modal>
  );
}

/* ---- The filters ---------------------------------------------------------- */
function useFiltered(rows, sup, q, itemOf) {
  const dq = useDebounced(q, 150);
  return useMemo(() => {
    const s = dq.trim().toLowerCase();
    return rows.filter((r) => {
      if (sup && r.supplier_id !== sup) return false;
      if (!s) return true;
      const it = itemOf(r.item_id) || {};
      return `${r.gd} ${r.code} ${it.description || ""} ${it.oswin || ""} ${it.gl || ""}`.toLowerCase().includes(s);
    });
  }, [rows, sup, dq]); // eslint-disable-line react-hooks/exhaustive-deps
}

/* ---- The dashboard: the charges a piece is costed with, and the rates ----- */
/* [key, label, unit, what it is, a rate?] — the label stays one line; the
   unit and the explanation sit in its "i" (V-7.15.0). */
const DASH = [
  ["barcode_sheet", "Barcode cost", "₹ / sheet", "One sheet of barcode labels. Barcode / box = the sheets a box uses × this."],
  ["carton_price", "Carton cost", "₹ / box", "One carton. Left off for a supplier set to no cartons (Setup → Suppliers)."],
  ["transport_fcl", "Transportation", "₹ / container", "The freight for one container (₹25,000–30,000), added to the container's cost and shared by the boxes it holds."],
  ["other_fcl", "Other charges", "₹ / container — CHA etc.", "CHA and the other charges for one container (about ₹60,000), added to the container's cost and shared by the boxes it holds."],
  ["ex_rate", "Quoted exchange rate", "₹ / $ — buffer included", "The rate the FOB is quoted at: Calculated FOB = selling price ÷ this.", true],
  ["real_rate", "Current exchange rate", "₹ / $ — the market today", "Today's rate: Actual profit = final FOB × this − the exact cost.", true],
];
const dashNumbers = (d) => Object.fromEntries(DASH.map(([k]) => [k, Number(d?.[k]) || 0]));

function Dashboard({ saved, draft, setDraft, canEdit }) {
  const save = useSaveCostParams();
  const toast = useToast();
  const shown = draft || saved || {};
  const dirty = !!draft && DASH.some(([k]) => Number(draft[k]) !== Number(saved?.[k]));
  return (
    <Card pad>
      <div className="row wrap" style={{ justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <div className="card-title"><Sliders size={15} style={{ color: "var(--teal)" }} />Dashboard — what a piece is costed with</div>
        {dirty && canEdit && (
          <div className="row" style={{ gap: 8 }}>
            <Btn variant="ghost" size="sm" onClick={() => setDraft(null)}>Discard</Btn>
            <Btn size="sm" icon={Check} disabled={save.isPending}
              onClick={() => save.mutate(dashNumbers(shown), { onSuccess: () => { setDraft(null); toast("Dashboard saved — every estimate is worked at it"); } })}>
              {save.isPending ? "Saving…" : "Save dashboard"}
            </Btn>
          </div>
        )}
      </div>
      <div className="pc-dash">
        {DASH.map(([k, label, unit, about, rate]) => (
          <Field key={k} label={label} hint={<><b>{unit}</b><br />{about}</>}>
            <span className={rate ? "pc-rates" : undefined} style={{ display: "block" }}>
              <NumberInput decimal className="input-sm num-in" value={shown[k] ?? ""} disabled={!canEdit} aria-label={label}
                onChange={(v) => setDraft({ ...shown, [k]: v })} />
            </span>
          </Field>
        ))}
      </div>
      {dirty && <div className="pl-status">The estimates below already follow these figures — save them to keep them.</div>}
    </Card>
  );
}

const rs4 = (v) => `₹${num(v, 4)}`;
const rs2 = (v) => `₹${num(v, 2)}`;
const pctTxt = (v, d = 1) => (v == null ? "—" : `${v < 0 ? "−" : v > 0 ? "+" : ""}${num(Math.abs(v), d)}%`);
/* A signed amount: +$0.0100, −₹0.2500. */
const signedTxt = (v, unit, d = 4) => `${v < 0 ? "−" : v > 0 ? "+" : ""}${unit}${num(Math.abs(v), d)}`;
const toneOf = (v) => (v == null ? "" : v >= 0 ? "green" : "amber");
/* ₹ in an item's basis: four places a piece, two per 100. */
const rsIn = (v, mode) => (mode === "100" ? `₹${num(v, 2)}` : `₹${num(v, 4)}`);
const faint = <span style={{ color: "var(--faint)" }}>—</span>;

/* The revised working (V-7.15.0), step by step as the columns run. */
const PRICE_FORMULAS = [
  ["01 Base cost / box", "Purchase / box + barcode / box + carton / box. Purchase / box = the purchase price a piece × pieces per box (a price per 100 is ÷ 100 first); barcode / box = the sheets a box uses × ₹ a sheet; carton / box = ₹ a carton (none for a supplier set to no cartons)."],
  ["02 Container base", "Base cost / box × boxes per container (Setup → Items → Boxes per container — the box's volume stands in while it is blank)."],
  ["03 Container total", "Container base + transportation + other charges + commission. Commission = the supplier's % (Setup → Suppliers: Hansa 3 %, the others none) of the container's purchase value, purchase / box × boxes."],
  ["04 Cost / box", "Container total ÷ boxes per container."],
  ["05 Exact cost / pc", "Cost / box ÷ pieces per box."],
  ["06 Selling price ₹", "Exact cost × ( 1 + margin % )."],
  ["07 Calculated FOB $", "Selling price ÷ quoted exchange rate."],
  ["08 Final FOB $", "Typed, up to four places — or click the calculated FOB to take it."],
  ["09 Sale diff $", "Final FOB − the FOB in force (the “now” figure over the box); the same in % beneath."],
  ["10 Actual profit ₹", "Final FOB × current exchange rate − exact cost; in % of the cost beneath. Until a final FOB is typed, worked at the FOB in force."],
  ["Diff %", `( New purchase price − current ) ÷ current × 100 — a move of ${SUSPECT_PCT} % or more is flagged to check.`],
  ["Per pc · per 100", "Each item is worked in the basis set on it (Setup → Items → Purchase basis and FOB basis). The purchase price is typed in its purchase basis; box and container figures are per box and per container; the exact cost is a piece (and per 100 under it for an item sold by the hundred); the selling price, both FOBs, the sale difference and the actual profit are in the item's FOB basis — each marked per pc or per 100."],
  ["No boxes per container", "The container's charges cannot be shared out: the cost / box is the base cost plus the commission, and the row says to set the boxes."],
];

/* ============================================================================
   The list
   ========================================================================== */
function UnifiedPrices({ canEdit, sup, q, buyerId }) {
  const suppliers = useSuppliers().data || [];
  const buyers = useBuyers().data || [];
  const pq = usePriceCosting(buyerId);
  const paramsQ = useCostParams();
  const { saveUnified } = usePriceMutations();
  const toast = useToast();
  const [day, setDay] = useState("");
  const [note, setNote] = useState("");
  const [yourRef, setYourRef] = useState("");
  const [draft, setDraft] = useState({});        // item id → { uv, fob, margin } as typed
  const [dash, setDash] = useState(null);         // the dashboard as typed, unsaved
  const [marginAll, setMarginAll] = useState("");
  const [hist, setHist] = useState(null);
  const [revs, setRevs] = useState(false);
  const [err, setErr] = useState("");
  // The new FOBs are the items' own too, so Setup → Items shows them (V-7.18.5).
  const [toItem, setToItem] = useState(true);
  // …but for an item whose own price was changed on a later day: named after the save.
  const [kept, setKept] = useState(null);

  const sups = useMemo(() => Object.fromEntries(suppliers.map((x) => [x.id, x])), [suppliers]);
  const supCode = (id) => sups[id]?.code || "—";
  const rows = pq.data?.rows || [];
  const params = dash ? dashNumbers(dash) : (paramsQ.data || pq.data?.params || {});
  const itemOf = useMemo(() => {
    const m = Object.fromEntries(rows.map((r) => [r.item_id, r]));
    return (id) => m[id];
  }, [rows]);
  const shown = useFiltered(rows, sup, q, itemOf);

  /* What one row says now — the figures typed over the ones in force — and
     what that costs. */
  const work = (r) => {
    const d = draft[r.item_id] || {};
    const uvNew = figure(d.uv);
    const uv = uvNew ?? (Number(r.unit_value) || 0);
    const marginTyped = d.margin !== undefined;
    const margin = marginTyped ? figure(d.margin) : r.margin_pct;
    const fobNew = figure(d.fob);
    const fob = fobNew ?? (Number(r.unit_fob100) || 0);
    const est = priceEstimate(perPiece(uv, r.value_mode), r, params, {
      margin: margin ?? 0, finalFobPc: perPiece(fob, r.fob_mode),
    });
    /* The sale side reads in the item's FOB basis — per pc or per 100. */
    const fm = r.fob_mode;
    return {
      uvNew, uv, diff: uvNew != null ? pctChange(r.unit_value, uvNew) : null,
      margin, marginTyped, fobNew, fob, est, fm,
      selling: inBasis(est.selling, fm), calcFob: inBasis(est.fob_calc, fm),
      // 09 The sale moving: the final FOB against the FOB in force ($ and %).
      saleAmt: fobNew != null ? fobNew - (Number(r.unit_fob100) || 0) : null,
      saleDiff: fobNew != null ? pctChange(r.unit_fob100, fobNew) : null,
      // 10 What the final FOB really leaves, ₹ in the FOB basis.
      actual: est.actual == null ? null : inBasis(est.actual, fm),
    };
  };
  const change = (r) => {
    const d = draft[r.item_id];
    if (!d) return null;
    const out = {};
    const uv = figure(d.uv);
    if (uv != null && !sameFig(uv, r.unit_value)) out.unit_value = uv;
    const fob = figure(d.fob);
    if (fob != null && !sameFig(fob, r.unit_fob100)) out.unit_fob100 = fob;
    if (d.margin !== undefined) {
      const m = figure(d.margin);
      if (String(d.margin).trim() === "" && r.margin_pct != null) out.clear_margin = true;
      else if (m != null && (r.margin_pct == null || !sameFig(m, r.margin_pct))) out.margin_pct = m;
    }
    return Object.keys(out).length ? out : null;
  };
  const changes = useMemo(() => rows.map((r) => [r, change(r)]).filter(([, c]) => c), [rows, draft]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownIds = useMemo(() => new Set(shown.map((r) => r.item_id)), [shown]);
  const hiddenCount = changes.filter(([r]) => !shownIds.has(r.item_id)).length;
  const supIds = changes.filter(([, c]) => c.unit_value != null).map(([r]) => r.item_id);
  const fobIds = changes.filter(([, c]) => c.unit_fob100 != null).map(([r]) => r.item_id);
  const behind = changes.filter(([r, c]) => c.unit_value != null && day && r.price_from && day < r.price_from);
  const suspects = changes.filter(([r, c]) => c.unit_value != null && suspect(pctChange(r.unit_value, c.unit_value)));
  /* "Your Ref" is kept with the supplier's rate change — the new purchase
     prices — and printed on that supplier's POs dated from the day it holds
     from. A save with no new purchase price has nothing to keep it with, and
     used to drop it without a word (V-7.13.0). */
  const refTyped = !!yourRef.trim();
  const refSups = [...new Set(changes.filter(([, c]) => c.unit_value != null).map(([r]) => r.supplier_id))];
  const refOrphan = refTyped && !refSups.length;

  const set = (id, k, v) => setDraft((p) => ({ ...p, [id]: { ...p[id], [k]: v } }));
  const discard = () => { setDraft({}); setErr(""); };
  const reach = useReach({ day, itemIds: fobIds, supplierItemIds: supIds, buyerId, canEdit });
  const save = async (apply = reach.apply) => {
    setErr("");
    const res = await saveUnified.mutateAsync({
      bid: buyerId,
      body: {
        effective: day, note, your_ref: yourRef, apply_to_orders: !!apply, apply_to_older: !!(apply && reach.older),
        fob_to_item: toItem && fobIds.length > 0,
        rows: changes.map(([r, c]) => ({ item_id: r.item_id, ...c })),
      },
    });
    setDraft({});
    setYourRef("");
    setKept(res.item_fobs_kept?.length ? { codes: res.item_fobs_kept, day } : null);
    const bits = [res.purchase && `${res.purchase} purchase price${res.purchase === 1 ? "" : "s"}`,
      res.fob && `${res.fob} FOB${res.fob === 1 ? "" : "s"}${res.item_fobs ? " (Setup → Items too)" : ""}`, res.margins && `${res.margins} margin${res.margins === 1 ? "" : "s"}`].filter(Boolean);
    toast(res.changed
      ? `Saved — ${bits.join(", ")}, holding from ${dmyNum(day)}${repricedText(res)}`
      : "Nothing to save — those were already the figures on that day");
    return res;
  };
  const onSave = () => save().catch((e) => setErr(errorText(e).text));
  const onSaveKeep = () => save(false).catch((e) => setErr(errorText(e).text));
  const leave = useUnsaved({ count: changes.length, save, discard, canSave: !!day && !reach.blocked && !refOrphan, what: "price",
    blocked: reach.blocked && "Choose first whether the open orders take the new prices — the tick below the date, or “Save, orders unchanged”." });
  const applyMargin = () => {
    if (figure(marginAll) == null) return;
    setDraft((p) => {
      const n = { ...p };
      shown.forEach((r) => { n[r.item_id] = { ...n[r.item_id], margin: marginAll }; });
      return n;
    });
  };

  const basisTag = (mode) => <i className="pc-est">{basisLabel(mode)}</i>;
  const fig = (v, d = 2) => <span className="pc-fig">{d === 4 ? rs4(v) : rs2(v)}</span>;
  /* Box and container figures need a container to share; without one the
     container's own columns stay empty. */
  const boxed = (r) => Number(r.boxes_per_container) > 0 && Number(r.packing) > 0;
  /* Take the calculated FOB as the final one, rounded to four places. */
  const takeCalc = (r) => set(r.item_id, "fob", String(fourPlaces(work(r).calcFob)));
  const cols = [
    { key: "code", w: 108, label: "GD / item code", primary: true, render: (r) => (
      <span className="pl-cell pc-sup" title={r.code}>
        <Mono>{r.gd || r.code}</Mono>
        {r.code && r.code !== r.gd && <span className="pl-old">{r.code}</span>}
      </span>) },
    { key: "sup", w: 150, label: "Supplier", render: (r) => <span className="pc-sup" title={sups[r.supplier_id]?.name}>{sups[r.supplier_id]?.name || "—"}</span> },
    { key: "uv", label: "Purchase price ₹", align: "r",
      hint: "Typed in the item's purchase basis — per pc, or per 100 for an item bought by the hundred (Setup → Items → Purchase basis). The price in force is over the box.",
      render: (r) => {
        const w = work(r);
        return (
          <OldNew old={<>current <b>₹{num(r.unit_value, 2)}</b> <i>{basisLabel(r.value_mode)}</i></>} value={draft[r.item_id]?.uv ?? ""}
            placeholder={`new ₹ ${basisLabel(r.value_mode)}`} disabled={!canEdit} width={110} changed={w.uvNew != null && !sameFig(w.uvNew, r.unit_value)}
            onChange={(v) => set(r.item_id, "uv", v)} />
        );
      } },
    { key: "diff", w: 92, label: "Diff %", align: "r", hint: `New purchase price against the current one. ${SUSPECT_PCT} % or more is flagged to check the entry.`, render: (r) => {
      const { diff } = work(r);
      if (diff == null) return faint;
      return (
        <span>
          <Pill tone={suspect(diff) ? "amber" : diff > 0 ? "" : "green"}>{pctTxt(diff)}</Pill>
          {suspect(diff) && <span className="pc-warn">check the entry</span>}
        </span>
      );
    } },
    { key: "pcs", w: 76, label: "Pcs / box", align: "r", hint: "Pieces per box — Setup → Items.",
      render: (r) => (Number(r.packing) > 0 ? <span className="pc-fig">{num(r.packing, 0)}</span> : <span className="pc-warn">set pcs / box</span>) },
    { key: "pbox", label: "Purchase / box ₹", align: "r", hint: "Purchase price a piece × pieces per box.",
      render: (r) => fig(work(r).est.purchase_box) },
    { key: "bbox", label: "Barcode / box ₹", align: "r", hint: "Barcode sheets a box uses × ₹ a sheet (the dashboard's barcode cost).",
      render: (r) => (
        <span className="pc-fig">{rs2(work(r).est.barcode_box)}<i className="pc-est">{num(r.sheets_per_box, 3)} sheet{Number(r.sheets_per_box) === 1 ? "" : "s"}</i></span>) },
    { key: "cbox", label: "Carton / box ₹", align: "r", hint: "₹ a carton (the dashboard's carton cost) — none for a supplier set to no cartons.",
      render: (r) => (
        <span className="pc-fig">{rs2(work(r).est.carton_box)}{r.cartons === false && <i className="pc-est">no cartons</i>}</span>) },
    { key: "base", label: "Base cost / box ₹", align: "r", strong: true, hint: "01 — purchase / box + barcode / box + carton / box.",
      render: (r) => fig(work(r).est.base_box) },
    { key: "bpc", w: 100, label: "Boxes / container", align: "r",
      hint: "Setup → Items → Boxes per container. Marked “est.” where the box's volume stands in for a blank figure.",
      render: (r) => (
        <span className="pc-fig" title={r.boxes_per_container ? `${r.boxes_per_container} boxes × ${r.packing} pcs = ${num(r.boxes_per_container * r.packing, 0)} pcs a container` : "No boxes per container"}>
          {r.boxes_per_container ? num(r.boxes_per_container, 0) : "—"}
          {r.bpc_from === "volume" && <i className="pc-est">est. from volume</i>}
          {r.bpc_from === "none" && <span className="pc-warn">set boxes / container</span>}
        </span>) },
    { key: "cbase", label: "Container base ₹", align: "r", hint: "02 — base cost / box × boxes per container.",
      render: (r) => (boxed(r) ? fig(work(r).est.container_base) : faint) },
    { key: "freight", label: "Transport ₹", align: "r", hint: "Transportation for the container — the dashboard's figure.",
      render: (r) => (boxed(r) ? fig(work(r).est.freight) : faint) },
    { key: "otherc", label: "Other charges ₹", align: "r", hint: "CHA and the other charges for the container — the dashboard's figure.",
      render: (r) => (boxed(r) ? fig(work(r).est.other_fcl) : faint) },
    { key: "commission", label: "Commission ₹", align: "r",
      hint: "The supplier's % (Setup → Suppliers — Hansa 3 %) × the container's purchase value (purchase / box × boxes). With no boxes per container, the box's share.",
      render: (r) => {
        const e = work(r).est;
        return (
          <span className="pc-fig">{rs2(boxed(r) ? e.commission_fcl : (e.purchase_box * (Number(r.commission_pct) || 0)) / 100)}
            <i className="pc-est">{r.commission_pct ? `${num(r.commission_pct, 1)}%` : "none"}</i></span>
        );
      } },
    { key: "ctotal", label: "Container total ₹", align: "r", strong: true, hint: "03 — container base + transport + other charges + commission.",
      render: (r) => (boxed(r) ? fig(work(r).est.container_total) : faint) },
    { key: "costbox", label: "Cost / box ₹", align: "r", hint: "04 — container total ÷ boxes per container.",
      render: (r) => fig(work(r).est.cost_box) },
    { key: "cost", label: "Exact cost / pc ₹", align: "r", strong: true, hint: "05 — cost / box ÷ pieces per box. Per 100 beneath for an item sold by the hundred.",
      render: (r) => {
        const c = work(r).est.cost;
        return <span className="pc-fig">{rs4(c)}{r.fob_mode === "100" && <i className="pc-est">{rs2(c * 100)} per 100</i>}</span>;
      } },
    { key: "margin", label: "Margin %", align: "r", hint: "The profit wanted on top of the exact cost — the last one used for this buyer is over the box.", render: (r) => {
      const d = draft[r.item_id];
      return (
        <OldNew old={<>last <b>{r.margin_pct == null ? "—" : `${num(r.margin_pct, 1)}%`}</b></>} width={72} placeholder="%" disabled={!canEdit}
          value={d?.margin ?? ""} changed={!!change(r) && (change(r).margin_pct != null || change(r).clear_margin)}
          onChange={(v) => set(r.item_id, "margin", v)} />
      );
    } },
    { key: "sell", label: "Selling price ₹", align: "r", hint: "06 — exact cost × ( 1 + margin % ), in the item's FOB basis.",
      render: (r) => { const w = work(r); return <span className="pc-fig">{rsIn(w.selling, w.fm)}{basisTag(w.fm)}</span>; } },
    { key: "calc", label: "Calculated FOB $", align: "r", hint: "07 — selling price ÷ quoted exchange rate, in the item's FOB basis. Click it to take it as the final FOB.",
      render: (r) => {
        const w = work(r);
        return (
          <span>
            {canEdit
              ? <button type="button" className="pc-calc pc-take" title="Use this as the final FOB (four places)" onClick={() => takeCalc(r)}>${num(w.calcFob, 4)}</button>
              : <span className="pc-calc">${num(w.calcFob, 4)}</span>}
            {basisTag(w.fm)}
          </span>
        );
      } },
    { key: "fob", label: "Final FOB $", align: "r", hint: "08 — typed, up to four places, in the item's FOB basis. The FOB in force is over the box.",
      render: (r) => (
        <OldNew old={<>now <b>${num(r.unit_fob100, 4)}</b> <i>{basisLabel(r.fob_mode)} · {r.fob_own ? "this buyer" : "supplier's"}</i></>} width={100}
          placeholder="0.0000" disabled={!canEdit} value={draft[r.item_id]?.fob ?? ""}
          changed={change(r)?.unit_fob100 != null} onChange={(v) => set(r.item_id, "fob", fourDp(v))} />) },
    { key: "salediff", w: 104, label: "Sale diff $", align: "r", hint: "09 — final FOB − the FOB in force, in the item's FOB basis; in % beneath.",
      render: (r) => {
        const w = work(r);
        if (w.saleAmt == null) return faint;
        return (
          <span>
            <Pill tone={w.saleAmt >= 0 ? "green" : "amber"}>{signedTxt(w.saleAmt, "$")}</Pill>
            <i className="pc-est">{w.saleDiff == null ? basisLabel(w.fm) : `${pctTxt(w.saleDiff, 2)} · ${basisLabel(w.fm)}`}</i>
          </span>
        );
      } },
    { key: "actual", w: 112, label: "Actual profit ₹", align: "r",
      hint: "10 — final FOB × current exchange rate − exact cost, in the item's FOB basis; in % of the cost beneath. Until a final FOB is typed, worked at the FOB in force.",
      render: (r) => {
        const w = work(r);
        if (w.actual == null) return faint;
        return (
          <span>
            <Pill tone={toneOf(w.actual)}>{signedTxt(w.actual, "₹", w.fm === "100" ? 2 : 4)}</Pill>
            <i className="pc-est">{pctTxt(w.est.actual_pct)} · {basisLabel(w.fm)}</i>
          </span>
        );
      } },
    { key: "h", w: 52, label: "", render: (r) => (
      <span className="row" style={{ gap: 2 }}>
        <IconBtn bare icon={History} size={15} title="Price history" onClick={() => setHist(r)} />
        {draft[r.item_id] && <IconBtn bare icon={Undo2} size={14} title="Undo this row" onClick={() => setDraft((p) => { const n = { ...p }; delete n[r.item_id]; return n; })} />}
      </span>
    ) },
  ];

  const buyer = buyers.find((b) => b.id === buyerId);
  const bname = buyer ? (buyer.brand || buyer.name) : "";
  const supName = sup ? supCode(sup) : "All suppliers";
  const exportCols = [
    { h: "GD code", key: "gd", f: (r) => r.gd || r.code },
    { h: "Item code", key: "icode", f: (r) => r.code || "" },
    { h: "Supplier", key: "supplier", f: (r) => sups[r.supplier_id]?.name || "" },
    { h: "Purchase basis", key: "vm", f: (r) => basisLabel(r.value_mode) },
    { h: "Current purchase ₹", key: "old", t: "inr4", v: (r) => r.unit_value },
    { h: "New purchase ₹", key: "new", t: "inr4", v: (r) => work(r).uv },
    { h: "Difference %", key: "diff", t: "num1", v: (r) => work(r).diff ?? 0 },
    { h: "Pcs / box", key: "pcs", t: "int", v: (r) => Number(r.packing) || 0 },
    { h: "Purchase / box ₹", key: "pbox", t: "inr", v: (r) => work(r).est.purchase_box },
    { h: "Barcode / box ₹", key: "bbox", t: "inr", v: (r) => work(r).est.barcode_box },
    { h: "Carton / box ₹", key: "cbox", t: "inr", v: (r) => work(r).est.carton_box },
    { h: "01 Base cost / box ₹", key: "base", t: "inr", v: (r) => work(r).est.base_box },
    { h: "Boxes / container", key: "bpc", t: "int", v: (r) => Number(r.boxes_per_container) || 0 },
    { h: "02 Container base ₹", key: "cbase", t: "inr", v: (r) => work(r).est.container_base },
    { h: "Transport ₹", key: "freight", t: "inr", v: (r) => work(r).est.freight },
    { h: "Other charges ₹", key: "otherc", t: "inr", v: (r) => work(r).est.other_fcl },
    { h: "Commission %", key: "cpct", t: "num1", v: (r) => Number(r.commission_pct) || 0 },
    { h: "Commission ₹", key: "cm", t: "inr", v: (r) => work(r).est.commission_fcl },
    { h: "03 Container total ₹", key: "ctotal", t: "inr", v: (r) => work(r).est.container_total },
    { h: "04 Cost / box ₹", key: "costbox", t: "inr", v: (r) => work(r).est.cost_box },
    { h: "05 Exact cost / pc ₹", key: "cost", t: "inr4", v: (r) => work(r).est.cost },
    { h: "Margin %", key: "m", t: "num1", v: (r) => work(r).margin ?? 0 },
    { h: "FOB basis", key: "fm", f: (r) => basisLabel(r.fob_mode) },
    { h: "06 Selling price ₹", key: "sell", t: "inr4", v: (r) => work(r).selling },
    { h: "07 Calculated FOB $", key: "calc", t: "usd4", v: (r) => work(r).calcFob },
    { h: "Old FOB $", key: "oldfob", t: "usd4", v: (r) => Number(r.unit_fob100) || 0 },
    { h: "08 Final FOB $", key: "fob", t: "usd4", v: (r) => work(r).fob },
    { h: "09 Sale diff $", key: "saleamt", t: "usd4", v: (r) => work(r).fob - (Number(r.unit_fob100) || 0) },
    { h: "Sale diff %", key: "salediff", t: "num", v: (r) => pctChange(r.unit_fob100, work(r).fob) ?? 0 },
    { h: "10 Actual profit ₹", key: "act", t: "inr4", v: (r) => work(r).actual ?? 0 },
    { h: "Actual profit %", key: "actp", t: "num1", v: (r) => work(r).est.actual_pct ?? 0 },
  ];
  const title = `Price list — ${bname} · ${supName}`;
  const opts = {
    title,
    subtitle: `${supName} · quoted ₹${num(params.ex_rate, 2)}/$ · current ₹${num(params.real_rate, 2)}/$ · as on ${dmyNum(localToday())}`,
  };
  const file = `Price_list_${bname.replace(/[^A-Za-z0-9]+/g, "_")}${sup ? `_${supCode(sup).replace(/[^A-Za-z0-9]+/g, "")}` : ""}_${todayISO()}`;

  if (!buyerId) return <Note tone="teal" icon={Users}>Add a buyer under Setup → Buyers & suppliers to give them a price list.</Note>;
  return (
    <>
      <Dashboard saved={paramsQ.data || pq.data?.params} draft={dash} setDraft={setDash} canEdit={canEdit} />
      <SaveBar day={day} setDay={setDay} note={note} setNote={setNote} count={changes.length} hidden={hiddenCount}
        saving={saveUnified.isPending} canEdit={canEdit} onSave={onSave} onDiscard={discard} onRevisions={() => setRevs(true)}
        blocked={refOrphan && changes.length ? "Your Ref goes with a new purchase price — type the supplier's new price, or clear Your Ref."
          : changes.length ? reach.blocked : ""}
        onSaveKeep={reach.reached && !refOrphan ? onSaveKeep : undefined}
        extra={canEdit && (
          <>
            {/* The supplier's own reference for these rates — printed as "Your
                Ref" on every supplier PO dated from this day (V-7.10.1). */}
            <Field label="Your Ref" hint="Printed on the supplier PO from this date on">
              <Input className="input-sm" style={{ width: 220 }} value={yourRef} maxLength={300}
                onChange={(e) => setYourRef(e.target.value)} placeholder="e.g. Your E-mail Dt 06.02.2023" aria-label="Your Ref" />
            </Field>
            <Field label="Profit margin" hint="%, added on top of the exact cost — typed once here and applied to every item the filter shows. Each row's own Margin % can still be changed after.">
              <span className="row" style={{ gap: 6 }}>
                <NumberInput decimal className="input-sm num-in" style={{ width: 70 }} value={marginAll} onChange={setMarginAll} placeholder="0" aria-label="Margin % for every item shown" />
                <Percent size={14} style={{ color: "var(--faint)" }} aria-hidden />
                <Btn size="sm" variant="ghost" disabled={figure(marginAll) == null || !shown.length} onClick={applyMargin}>
                  Apply to {shown.length} item{shown.length === 1 ? "" : "s"}
                </Btn>
              </span>
            </Field>
          </>
        )} />
      {err && <Note tone="amber" icon={AlertTriangle}>{err}</Note>}
      {refOrphan && (
        <Note tone="amber" icon={AlertTriangle}>
          Your Ref “{yourRef.trim()}” is kept with a new purchase price, and no purchase price has been changed — so it would not be
          saved and no supplier PO would print it. Type the supplier's new purchase price beside it, or clear Your Ref.
        </Note>
      )}
      {refTyped && !refOrphan && (
        <Note tone="teal" icon={CalendarDays}>
          Your Ref “{yourRef.trim()}” will print on the supplier PO of {refSups.map(supCode).join(", ")} for every order dated
          {day ? ` from ${dmyNum(day)}` : " from the day the prices hold from"} on — orders dated before that day keep the reference they had.
        </Note>
      )}
      {changes.length > 0 && (supIds.length > 0 || fobIds.length > 0) && (
        <ApplyToOrders day={day} itemIds={[...new Set([...supIds, ...fobIds])]} reach={reach} canEdit={canEdit} />
      )}
      {kept && (
        <Note tone="amber" icon={Tags}>
          <b>Saved for {bname || "this buyer"}, but Setup → Items keeps its own FOB for {kept.codes.slice(0, 12).join(", ")}{kept.codes.length > 12 ? ` and ${kept.codes.length - 12} more` : ""}.</b>{" "}
          The price there was changed on a day after {dmyNum(kept.day)}, and the later price stands. To change it, open Edit item and type the FOB there.{" "}
          <Btn size="sm" variant="ghost" onClick={() => setKept(null)}>OK</Btn>
        </Note>
      )}
      {canEdit && fobIds.length > 0 && (
        <Note tone="teal" icon={Tags}>
          <label className="row" style={{ gap: 9, flexWrap: "nowrap", alignItems: "flex-start", cursor: "pointer" }}>
            <input type="checkbox" checked={toItem} onChange={(e) => setToItem(e.target.checked)}
              style={{ width: 15, height: 15, accentColor: "var(--teal)", marginTop: 2, flexShrink: 0 }} />
            <span>
              <b>Also set {fobIds.length === 1 ? "this FOB as the item's own" : `these ${fobIds.length} FOBs as the items' own`} in Setup → Items.</b>
              <div style={{ marginTop: 3, color: "var(--muted)" }}>
                Ticked, Edit item shows the new FOB, and a buyer with no FOB of their own takes it. A buyer who has one keeps it.
                Left unticked, the new FOB is {bname || "this buyer"}'s alone and Setup → Items keeps the old one.
              </div>
            </span>
          </label>
        </Note>
      )}
      {suspects.length > 0 && (
        <Note tone="amber" icon={AlertTriangle}>
          {suspects.length} new purchase price{suspects.length === 1 ? " moves" : "s move"} by {SUSPECT_PCT}% or more
          ({suspects.slice(0, 6).map(([r]) => r.gd || r.code).join(", ")}{suspects.length > 6 ? "…" : ""}) — check {suspects.length === 1 ? "it was" : "they were"} typed right.
        </Note>
      )}
      {behind.length > 0 && (
        <Note tone="amber" icon={CalendarDays}>
          {behind.length} of the changed item{behind.length === 1 ? " has" : "s have"} a later purchase price already in force. The figures typed
          here go into the history for orders dated from {dmyNum(day)} until that later date; the item master keeps the later price.
        </Note>
      )}
      <Card>
        <CardHead icon={Calculator} title={`${bname || "Buyer"} · ${shown.length} item${shown.length === 1 ? "" : "s"}`}
          hint="Worked box by box, then by the container, then a piece (steps 01–10, the ? beside). Box and container figures in ₹; the selling price, FOBs, sale difference and actual profit in each item's FOB basis — per pc or per 100, as set on the item.">
          <FormulaHelp title="How is a price costed?" rows={PRICE_FORMULAS} />
          <DownloadMenu name="price list" disabled={!shown.length}
            onExcel={() => downloadGridExcel(file, "Price list", exportCols, shown, opts)}
            onPDF={() => downloadGridPDF(title, exportCols, shown, opts)}
            onWord={() => downloadGridWord(file, title, exportCols, shown, opts)} />
        </CardHead>
        {pq.isLoading ? <Spinner label="Reading the prices…" />
          : pq.error ? <ErrorState error={pq.error} onRetry={pq.refetch} />
            : <DataTable serial columns={cols} rows={shown} rowKey={(r) => r.item_id} freeze={2} maxHeight={600}
              empty="No item matches the filter." />}
      </Card>
      {hist && <HistoryModal item={{ id: hist.item_id, gd: hist.gd, code: hist.code, supplier_id: hist.supplier_id, description: "" }}
        scope="supplier" buyerId={buyerId} switchable canEdit={canEdit} supCode={supCode} onClose={() => setHist(null)} />}
      {revs && <RevisionsModal scope="supplier" buyerId={buyerId} switchable canEdit={canEdit} onClose={() => setRevs(false)} />}
      {leave}
    </>
  );
}

/* ============================================================================
   The tab
   ========================================================================== */
export default function PriceListPanel({ canEdit }) {
  const suppliers = useSuppliers().data || [];
  const buyers = useBuyers().data || [];
  const [sup, setSup] = useState("");
  const [q, setQ] = useState("");
  const [buyerId, setBuyerId] = useState("");
  useEffect(() => {
    if (!buyerId && buyers.length) setBuyerId(buyers[0].id);
  }, [buyers, buyerId]);

  return (
    <div className="stack">
      <div className="tabbar">
        <Select className="tab-filter" value={buyerId} aria-label="Buyer"
          onChange={(e) => { const v = e.target.value; if (v !== buyerId) guardedLeave(() => setBuyerId(v)); }}>
          {buyers.map((b) => <option key={b.id} value={b.id}>{b.brand ? `${b.brand} — ${b.name}` : b.name}</option>)}
        </Select>
        <Select className="tab-filter" value={sup} onChange={(e) => setSup(e.target.value)} aria-label="Supplier">
          <option value="">All suppliers · every item</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
        </Select>
        <div style={{ width: 230, maxWidth: "100%" }}><SearchInput value={q} onChange={setQ} placeholder="Find an item…" /></div>
        <span className="grow" />
        <span style={{ fontSize: 11.5, color: "var(--faint)" }} className="row"><Tags size={13} /> Figure in force above each box · new one in it</span>
      </div>
      <UnifiedPrices key={buyerId} canEdit={canEdit} sup={sup} q={q} buyerId={buyerId} />
    </div>
  );
}
