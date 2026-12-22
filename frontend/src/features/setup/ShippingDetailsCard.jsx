import { useEffect, useMemo, useRef, useState } from "react";
import {
  Package, Truck, Droplet, Plane, Globe, Plus, Trash2, Check, X, RotateCcw, AlertTriangle,
} from "lucide-react";
import { Card, CardHead, Btn, Input, Pill, Mono, Note, NumberInput, Info } from "../../components/ui/index.jsx";
import { ShipSpin } from "../../components/ui/ShipLoader.jsx";
import { useSaveList, useItems, useSuppliers } from "../../api/hooks.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import { MODES } from "../../lib/modes.js";
import { cleanRules, isBundleName, ownPack, rulePack, samePack } from "../../lib/packaging.js";

/* Setup → Additional settings → Shipping Details (V-7.18.3): one table in
   place of the separate cards for Terms of delivery, Port of loading, Ship to
   port, Packaging types and Packaging by length.

   Services — each entry on its own numbered row with the modes of transport it
   serves ticked under Water / Air / Land; a shipment offers only the entries
   ticked for its mode. A row's text is corrected in place (saved when the box
   is left or Enter is pressed, and carried onto unshipped invoices as before);
   a tick saves at once; + Add opens a new row, saved once it has a name and a
   mode.

   Packaging — the packaging types, each with an optional length ("By length":
   goods longer than it travel in that type) and the suppliers that length
   holds for. All suppliers ticked means every supplier, including ones added
   later; untick some and the length reaches only the others' items — on the
   papers, the packing lists and the supplier reports alike (lib/packaging.js
   rulePack). Lengths and suppliers are saved together with Save packaging, as
   Save lengths did, after a preview of the items they move. */

const SERVICES = [
  { key: "terms_delivery", title: "Terms of delivery", eg: ["e.g. FOB Mumbai", "e.g. CIF", "e.g. DDP"],
    hint: "Offered on the shipment details and on record packing, for the modes ticked. A corrected entry follows onto unshipped invoices." },
  { key: "ports_loading", title: "Port of loading", eg: ["e.g. Nhava Sheva", "e.g. Mumbai Port", "e.g. Chennai Port"],
    hint: "Where the goods are loaded — a sea port, an air cargo terminal or a land border. Offered on shipments of the modes ticked." },
  { key: "ports_ship_to", title: "Ship to port", eg: ["e.g. Singapore", "e.g. Dubai", "e.g. Rotterdam"],
    hint: "Offered on shipments of the modes ticked — a buyer's own ports (Setup → Buyers) come first. Removing one takes it off the buyers too." },
];
const MODE_ICON = { water: Droplet, air: Plane, land: Globe };

const Spin = ({ size = 13 }) => <ShipSpin size={size + 2} />;
const SpinIcon = ({ size }) => <ShipSpin size={(size || 15) + 2} />;
const tidy = (s) => String(s || "").trim().replace(/\s+/g, " ");
const flip = (list, k) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);
const ordered = (list) => MODES.map((m) => m.k).filter((k) => list.includes(k));

/* A tick box in a table cell. `busy` turns it into the saving circle. */
function Tick({ checked, onChange, disabled, label, busy, title }) {
  if (busy) return <span className="sd-tick-busy" role="status" aria-label={`Saving ${label}`}><Spin size={12} /></span>;
  return (
    <input type="checkbox" className="sd-check" checked={checked} disabled={disabled} aria-label={label} title={title || label}
      onChange={onChange} />
  );
}

/* A text box that saves when it is left (or on Enter) and goes back to the
   saved text on Escape or when the save is refused. */
function InlineText({ value, onCommit, disabled, className = "", placeholder, label, autoFocus, onCancel }) {
  const [text, setText] = useState(value);
  const cancelled = useRef(false);
  useEffect(() => setText(value), [value]);
  const done = () => {
    if (cancelled.current) { cancelled.current = false; setText(value); return; }
    const t = tidy(text);
    if (t === value) { if (text !== value) setText(value); return; }
    if (onCommit(t) === false) setText(value);
  };
  return (
    <Input className={`input-sm ${className}`} value={text} disabled={disabled} placeholder={placeholder} aria-label={label} autoFocus={autoFocus}
      onChange={(e) => setText(e.target.value)} onBlur={done}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") { cancelled.current = true; onCancel?.(); e.currentTarget.blur(); }
      }} />
  );
}

/* ---------------- Services: one list per section of the table ---------------- */

function ServiceSection({ cfg, values, modes, first }) {
  const toast = useToast();
  const saveList = useSaveList();
  const [saving, setSaving] = useState(null);   // { kind, v, k, i }
  const [err, setErr] = useState("");
  const [askAt, setAskAt] = useState(-1);
  const [draft, setDraft] = useState(null);     // { text, modes } — the row being added
  /* One save at a time: each sends the whole list, and a second sent before
     the first is back would overwrite it (and swallow its "done"). A ref, not
     state, so a blur fired while the row is being re-rendered cannot slip in. */
  const inflight = useRef(false);
  const busy = !!saving;

  const modesOf = (v) => (modes?.[v]?.length ? modes[v] : []);
  const unset = values.filter((v) => !modesOf(v).length);
  const has = (text, except = -1) => values.some((v, i) => i !== except && v.toLowerCase() === text.toLowerCase());
  const shownModes = (v) => (saving?.kind === "mode" && saving.v === v ? saving.next
    : saving?.kind === "confirm" && !modesOf(v).length ? ["water"]
      : modesOf(v).length ? modesOf(v) : ["water"]);

  const commit = (what, next, done, renames, nextModes) => {
    if (inflight.current) return;
    inflight.current = true;
    setSaving(what);
    setErr("");
    saveList.mutate({ key: cfg.key, values: next, renames, modes: nextModes || modes }, {
      onSuccess: () => done?.(),
      onError: (e) => setErr(e.message),
      onSettled: () => { inflight.current = false; setSaving(null); },
    });
  };

  const rename = (i, text) => {
    if (busy || inflight.current) return false;
    if (!text) { setErr(`An entry cannot be blank — use the bin to remove “${values[i]}”.`); return false; }
    if (has(text, i)) { setErr(`“${text}” is already on the list.`); return false; }
    const nextModes = { ...modes };
    if (nextModes[values[i]]) { nextModes[text] = nextModes[values[i]]; delete nextModes[values[i]]; }
    commit({ kind: "edit", i }, values.map((v, j) => (j === i ? text : v)), () => toast(`${cfg.title}: “${values[i]}” → “${text}”`),
      { [values[i]]: text }, nextModes);
    return true;
  };
  /* An entry with nothing confirmed counts as Water, so the first tick on it
     starts from Water as shown. The last mode cannot be taken off. */
  const toggle = (v, k) => {
    if (busy) return;
    const cur = modesOf(v).length ? modesOf(v) : ["water"];
    const next = ordered(modesOf(v).length ? flip(cur, k) : (k === "water" ? ["water"] : [...cur, k]));
    if (!next.length) { setErr(`“${v}” must serve at least one mode of transport.`); return; }
    commit({ kind: "mode", v, k, next }, values, () => toast(`${v}: ${next.map((x) => MODES.find((m) => m.k === x).label).join(" + ")}`),
      undefined, { ...modes, [v]: next });
  };
  const remove = (i) => {
    if (busy) return;
    const nextModes = { ...modes };
    delete nextModes[values[i]];
    commit({ kind: "remove", i }, values.filter((_, j) => j !== i), () => { setAskAt(-1); toast(`${cfg.title}: “${values[i]}” removed`); }, undefined, nextModes);
  };
  const confirmWater = () => {
    if (busy) return;
    commit({ kind: "confirm" }, values, () => toast(`${cfg.title}: ${unset.length} entr${unset.length === 1 ? "y" : "ies"} confirmed as Water`),
      undefined, { ...modes, ...Object.fromEntries(unset.map((v) => [v, ["water"]])) });
  };
  /* The new row is saved once it has both a name and a mode — whichever comes last. */
  const tryAdd = (d) => {
    const text = tidy(d.text);
    if (!text || !d.modes.length || inflight.current) return;
    if (has(text)) { setErr(`“${text}” is already on the list.`); return; }
    commit({ kind: "add" }, [...values, text], () => { setDraft(null); toast(`${cfg.title}: “${text}” added`); }, undefined,
      { ...modes, [text]: ordered(d.modes) });
  };

  const eg = (n) => cfg.eg[n % cfg.eg.length];
  return (
    <tbody className={`sd-sec${first ? " first" : ""}`}>
      <tr className="sd-sec-head">
        <th colSpan={6} scope="rowgroup">
          <span className="sd-sec-title">{cfg.title}<Info>{cfg.hint}</Info></span>
          {busy && <span className="opt-saving" role="status"><Spin /> Saving…</span>}
        </th>
      </tr>
      {(unset.length > 0 || err) && (
        <tr className="sd-note-row"><td colSpan={6}>
          {unset.length > 0 && (
            <Note tone="amber" icon={AlertTriangle}>
              {unset.length === 1 ? "One entry was" : `${unset.length} entries were`} added before modes of transport existed
              and count as <b>Water</b> until confirmed.{" "}
              <button type="button" className="btn btn-quiet btn-sm" style={{ height: 22, padding: "0 6px" }} disabled={busy} onClick={confirmWater}>
                {saving?.kind === "confirm" ? <><Spin size={12} /> Confirming…</> : `Confirm ${unset.length === 1 ? "it" : "all"} as Water`}
              </button>
            </Note>
          )}
          {err && <Note tone="amber" icon={AlertTriangle}>{err}</Note>}
        </td></tr>
      )}
      {values.map((v, i) => (
        <tr key={`${v}:${i}`} className="sd-row">
          <td className="sd-n">{i + 1}.</td>
          {askAt === i ? (
            <td colSpan={4} className="sd-ask">
              <span>Remove “{v}”?</span>
              <Btn size="sm" variant="danger" icon={saving?.kind === "remove" ? SpinIcon : Trash2} disabled={busy} onClick={() => remove(i)}>
                {saving?.kind === "remove" ? "Removing…" : "Remove"}
              </Btn>
              <Btn size="sm" variant="ghost" disabled={busy} onClick={() => setAskAt(-1)}>Keep</Btn>
            </td>
          ) : (
            <>
              <td className="sd-text">
                <InlineText value={v} disabled={busy} label={`${cfg.title} ${i + 1}`} placeholder={eg(i)} onCommit={(t) => rename(i, t)} />
                {!modesOf(v).length && saving?.kind !== "confirm" && <span className="opt-unset" title="Added before modes existed — counted as Water until confirmed">mode?</span>}
                {saving?.kind === "edit" && saving.i === i && <Spin />}
              </td>
              {MODES.map((m) => (
                <td key={m.k} className="sd-mode">
                  <Tick checked={shownModes(v).includes(m.k)} disabled={busy} label={`${v} — ${m.label}`}
                    busy={saving?.kind === "mode" && saving.v === v && saving.k === m.k}
                    title={`${shownModes(v).includes(m.k) ? "Untick" : "Tick"} ${m.label} — ${m.long}`}
                    onChange={() => toggle(v, m.k)} />
                </td>
              ))}
            </>
          )}
          <td className="sd-act">
            {askAt !== i && (
              <button type="button" className="icon-btn bare" title={`Remove “${v}”`} disabled={busy} onClick={() => setAskAt(i)}><Trash2 size={14} /></button>
            )}
          </td>
        </tr>
      ))}
      {draft && (
        <tr className="sd-row sd-draft">
          <td className="sd-n">{values.length + 1}.</td>
          <td className="sd-text">
            <Input className="input-sm" autoFocus value={draft.text} placeholder={eg(values.length)} readOnly={busy}
              aria-label={`New ${cfg.title.toLowerCase()}`}
              onChange={(e) => setDraft((d) => ({ ...d, text: e.target.value }))}
              onBlur={() => tryAdd(draft)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setDraft(null);
                if (e.key === "Enter") {
                  if (!draft.modes.length && tidy(draft.text)) setErr(`Tick the mode of transport “${tidy(draft.text)}” serves — Water, Air or Land.`);
                  else tryAdd(draft);
                }
              }} />
            {saving?.kind === "add" && <Spin />}
          </td>
          {MODES.map((m) => (
            <td key={m.k} className="sd-mode">
              <Tick checked={draft.modes.includes(m.k)} disabled={busy} label={`New entry — ${m.label}`}
                onChange={() => { const d = { ...draft, modes: flip(draft.modes, m.k) }; setDraft(d); tryAdd(d); }} />
            </td>
          ))}
          <td className="sd-act">
            <button type="button" className="icon-btn bare" title="Discard this row" disabled={busy} onClick={() => setDraft(null)}><X size={14} /></button>
          </td>
        </tr>
      )}
      <tr className="sd-add-row">
        <td colSpan={6}>
          <Btn size="sm" icon={Plus} disabled={busy || !!draft} onClick={() => { setErr(""); setDraft({ text: "", modes: [] }); }}>Add</Btn>
          {draft && <span className="sd-hint">Type it, then tick the modes it serves — it is saved once it has both.</span>}
        </td>
      </tr>
    </tbody>
  );
}

/* ---------------- Packaging: types, lengths and the suppliers they hold for ---------------- */

function PackagingTable({ types, rules, counts, m }) {
  const toast = useToast();
  const saveList = useSaveList();
  const items = useItems().data;
  const suppliers = useSuppliers().data || [];
  const supIds = suppliers.map((s) => s.id);
  const supName = (id) => suppliers.find((s) => s.id === id)?.code || "a supplier no longer listed";

  const saved = useMemo(() => cleanRules(rules, types), [rules, types]);
  const ruleOf = (t) => saved.find((r) => samePack(r.type, t));
  const fromSaved = () => ({
    mm: Object.fromEntries(types.map((t) => [t, ruleOf(t) ? String(ruleOf(t).above_mm) : ""])),
    sups: Object.fromEntries(types.map((t) => [t, ruleOf(t)?.suppliers || null])),
  });
  const [d, setD] = useState(fromSaved);
  const sig = JSON.stringify(saved) + types.join("|");
  useEffect(() => setD(fromSaved()), [sig]); // eslint-disable-line react-hooks/exhaustive-deps

  // The list itself — adding, correcting or removing a type.
  const [saving, setSaving] = useState(null);
  const [err, setErr] = useState("");
  const [askAt, setAskAt] = useState(-1);
  const [adding, setAdding] = useState(null);   // the new type's name while typed
  const inflight = useRef(false);               // one list save at a time, as above
  const listBusy = !!saving;

  const typed = types.map((t) => {
    const raw = String(d.mm[t] ?? "").trim();
    const n = Number(raw);
    const sups = d.sups[t] ?? null;   // null = every supplier
    return { type: t, raw, ok: raw === "" || (Number.isFinite(n) && n > 0 && n <= 100000), mm: raw === "" ? null : n, sups };
  });
  const bad = typed.filter((x) => !x.ok);
  const nobody = typed.filter((x) => x.ok && x.mm != null && x.sups && !x.sups.some((id) => supIds.includes(id)));
  const draft = typed.filter((x) => x.ok && x.mm != null).map((x) => ({ type: x.type, above_mm: x.mm, ...(x.sups ? { suppliers: x.sups } : {}) }));
  const dirty = JSON.stringify(cleanRules(draft)) !== JSON.stringify(saved);
  const ruleBusy = m.savePackRules.isPending;
  // A list change re-reads the lengths, so it waits while lengths are unsaved.
  const lock = listBusy || ruleBusy || dirty;
  const lockWhy = dirty ? "Save or undo the lengths first" : undefined;

  const ticked = (x, id) => x.mm != null && (x.sups == null || x.sups.includes(id));
  const toggleSup = (x, id) => {
    const cur = x.sups == null ? supIds : x.sups.filter((s) => supIds.includes(s));
    const next = flip(cur, id);
    setD((p) => ({ ...p, sups: { ...p.sups, [x.type]: supIds.every((s) => next.includes(s)) ? null : next } }));
  };
  const setMm = (t, v) => setD((p) => ({ ...p, mm: { ...p.mm, [t]: v } }));

  /* What the lengths as typed would do to the master: per type, the items it
     would take, and how many of those that changes. */
  const reach = useMemo(() => {
    if (!items) return null;
    const out = {};
    items.forEach((i) => {
      const t = rulePack(i, draft);
      if (!t) return;
      const e = (out[t.toLowerCase()] ||= { all: 0, moved: [] });
      e.all += 1;
      if (!samePack(ownPack(i), t)) e.moved.push(i);
    });
    return out;
  }, [items, JSON.stringify(draft)]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveRules = () => m.savePackRules.mutate(draft, {
    onSuccess: () => toast(draft.length
      ? `Packaging saved — ${draft.map((r) => `${r.type} above ${r.above_mm} mm${r.suppliers ? ` (${r.suppliers.map(supName).join(", ")})` : ""}`).join("; ")}`
      : "Packaging lengths cleared — every item goes as Setup → Items says"),
  });

  const commitList = (what, next, done, renames) => {
    if (inflight.current) return;
    inflight.current = true;
    setSaving(what);
    setErr("");
    saveList.mutate({ key: "packaging_types", values: next, renames }, {
      onSuccess: () => done?.(),
      onError: (e) => setErr(e.message),
      onSettled: () => { inflight.current = false; setSaving(null); },
    });
  };
  const has = (text, except = -1) => types.some((v, i) => i !== except && v.toLowerCase() === text.toLowerCase());
  const rename = (i, text) => {
    if (lock || inflight.current) return false;
    if (!text) { setErr(`A type cannot be blank — use the bin to remove “${types[i]}”.`); return false; }
    if (has(text, i)) { setErr(`“${text}” is already on the list.`); return false; }
    commitList({ kind: "edit", i }, types.map((v, j) => (j === i ? text : v)), () => toast(`Packaging: “${types[i]}” → “${text}”`), { [types[i]]: text });
    return true;
  };
  const remove = (i) => {
    if (lock) return;
    if (types.length === 1) { setErr("Keep at least one packaging type."); return; }
    commitList({ kind: "remove", i }, types.filter((_, j) => j !== i), () => { setAskAt(-1); toast(`Packaging: “${types[i]}” removed`); });
  };
  const add = () => {
    const text = tidy(adding);
    if (!text) { setAdding(null); return; }
    if (lock || inflight.current) return;
    if (has(text)) { setErr(`“${text}” is already on the list.`); return; }
    commitList({ kind: "add" }, [...types, text], () => { setAdding(null); toast(`Packaging: “${text}” added`); });
  };
  const used = (t) => (counts ? counts[String(t).toLowerCase()] || 0 : null);
  const cols = 4 + suppliers.length;

  return (
    <>
      <div className="sd-scroll">
        <table className="sd-table sd-pack">
          <thead>
            <tr>
              <th className="sd-n" scope="col"><span className="sr-only">No.</span></th>
              <th scope="col" className="sd-types">
                Types
                {listBusy && <span className="opt-saving" role="status" style={{ marginLeft: 8 }}><Spin /> Saving…</span>}
              </th>
              <th scope="col" className="sd-len">
                By length
                <Info>Goods longer than a type's length travel in that type. Several types can have one — the longest length an item passes wins. Leave it blank and the type is not used by length; items within every length go as Setup → Items says (Cartons unless set). A line on an order or an invoice can still be set otherwise, under the line itself.</Info>
              </th>
              {suppliers.map((s) => (
                <th key={s.id} scope="col" className="sd-sup" title={s.name}>{s.code}</th>
              ))}
              <th className="sd-act" scope="col"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody>
            {typed.map((x, i) => {
              const r = reach?.[x.type.toLowerCase()];
              return [
                <tr key={x.type} className="sd-row">
                  <td className="sd-n">{i + 1}.</td>
                  {askAt === i ? (
                    <td colSpan={2 + suppliers.length} className="sd-ask">
                      <span>Remove “{x.type}”?{used(x.type) > 0 && <span className="grp-sub"> {used(x.type)} item{used(x.type) === 1 ? " keeps" : "s keep"} it until changed on the item.</span>}</span>
                      <Btn size="sm" variant="danger" icon={saving?.kind === "remove" ? SpinIcon : Trash2} disabled={lock} onClick={() => remove(i)}>
                        {saving?.kind === "remove" ? "Removing…" : "Remove"}
                      </Btn>
                      <Btn size="sm" variant="ghost" disabled={listBusy} onClick={() => setAskAt(-1)}>Keep</Btn>
                    </td>
                  ) : (
                    <>
                      <td className="sd-types">
                        <span className="sd-type-cell" title={lockWhy}>
                          <InlineText className="sd-name-in" value={x.type} disabled={lock} label={`Packaging type ${i + 1}`} onCommit={(t) => rename(i, t)} />
                          {saving?.kind === "edit" && saving.i === i && <Spin />}
                          {isBundleName(x.type) && <Pill tone="amber">bundles on the papers</Pill>}
                          {counts && <span className="grp-sub" title="Items in Setup → Items that have it">{used(x.type) || "no"} item{used(x.type) === 1 ? "" : "s"}</span>}
                        </span>
                      </td>
                      <td className="sd-len">
                        <span className="sd-len-in">
                          <NumberInput decimal className={`input-sm num-in${x.ok ? "" : " bad"}`} value={d.mm[x.type] ?? ""} disabled={ruleBusy}
                            onChange={(v) => setMm(x.type, v)} placeholder="—" aria-label={`Length above, in mm, for ${x.type}`} />
                          <span className="sd-unit">mm</span>
                        </span>
                      </td>
                      {suppliers.map((s) => (
                        <td key={s.id} className="sd-sup">
                          <Tick checked={ticked(x, s.id)} disabled={x.mm == null || !x.ok || ruleBusy}
                            label={`${x.type} by length — ${s.code}`}
                            title={x.mm == null ? `Give ${x.type} a length first` : `${ticked(x, s.id) ? "Untick" : "Tick"} ${s.code}: ${x.type} above ${x.mm} mm ${ticked(x, s.id) ? "holds" : "will hold"} for ${s.name}'s items`}
                            onChange={() => toggleSup(x, s.id)} />
                        </td>
                      ))}
                    </>
                  )}
                  <td className="sd-act">
                    {askAt !== i && (
                      <button type="button" className="icon-btn bare" title={lockWhy || `Remove “${x.type}”`} disabled={lock} onClick={() => setAskAt(i)}><Trash2 size={14} /></button>
                    )}
                  </td>
                </tr>,
                x.mm != null && x.ok && reach ? (
                  <tr key={`${x.type}:reach`} className="sd-reach-row">
                    <td />
                    <td colSpan={cols - 1} className="pk-reach">
                      {r ? (
                        <>
                          {r.all} item{r.all === 1 ? "" : "s"}{r.moved.length ? <> · <b>{r.moved.length}</b> change to {x.type}</> : ""}
                          {x.sups && <> · {x.sups.filter((id) => supIds.includes(id)).map(supName).join(", ") || "no supplier"} only</>}
                          {r.moved.length > 0 && (
                            <span className="row wrap" style={{ gap: 4, marginTop: 4 }}>
                              {r.moved.slice(0, 8).map((it) => <Pill key={it.id}><Mono>{it.gd || it.code}</Mono> · {it.length}</Pill>)}
                              {r.moved.length > 8 && <Pill>+{r.moved.length - 8} more</Pill>}
                            </span>
                          )}
                        </>
                      ) : <>No item of {x.sups ? "the suppliers ticked" : "any supplier"} is longer — or a longer type takes them.</>}
                    </td>
                  </tr>
                ) : null,
              ];
            })}
            {adding != null && (
              <tr className="sd-row sd-draft">
                <td className="sd-n">{types.length + 1}.</td>
                <td className="sd-types" colSpan={2 + suppliers.length}>
                  <span className="sd-type-cell">
                    <Input className="input-sm" autoFocus value={adding} placeholder="e.g. Crate" readOnly={listBusy} aria-label="New packaging type"
                      onChange={(e) => setAdding(e.target.value)} onBlur={add}
                      onKeyDown={(e) => { if (e.key === "Enter") add(); if (e.key === "Escape") setAdding(null); }} />
                    {saving?.kind === "add" && <Spin />}
                  </span>
                </td>
                <td className="sd-act">
                  <button type="button" className="icon-btn bare" title="Discard this row" disabled={listBusy} onClick={() => setAdding(null)}><X size={14} /></button>
                </td>
              </tr>
            )}
            <tr className="sd-add-row">
              <td colSpan={cols}>
                <span className="row wrap" style={{ gap: 8, alignItems: "center" }}>
                  <Btn size="sm" icon={Plus} disabled={lock || adding != null} title={lockWhy} onClick={() => { setErr(""); setAdding(""); }}>Add</Btn>
                  {dirty && (
                    <>
                      <Btn size="sm" icon={ruleBusy ? SpinIcon : Check} disabled={bad.length > 0 || nobody.length > 0 || ruleBusy} onClick={saveRules}>
                        {ruleBusy ? "Saving…" : "Save packaging"}
                      </Btn>
                      <Btn size="sm" variant="ghost" icon={RotateCcw} disabled={ruleBusy} onClick={() => setD(fromSaved())}>Undo</Btn>
                    </>
                  )}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {err && <Note tone="amber" icon={AlertTriangle}>{err}</Note>}
      {bad.length > 0 && <Note tone="amber" icon={AlertTriangle}>Give {bad.map((x) => x.type).join(", ")} a length in mm — a number above 0 — or leave it blank.</Note>}
      {nobody.length > 0 && <Note tone="amber" icon={AlertTriangle}>Tick at least one supplier for {nobody.map((x) => x.type).join(", ")}, or clear its length.</Note>}
      <Note tone="teal" icon={Package}>
        {saved.length
          ? <>In force: {saved.slice().sort((a, b) => a.above_mm - b.above_mm).map((r, k) => (
            <span key={r.type}>{k ? "; " : ""}longer than <b>{r.above_mm} mm</b> → <b>{r.type}</b>
              {r.suppliers ? <> for {r.suppliers.map(supName).join(", ")}</> : <> for every supplier</>}</span>
          ))}.</>
          : <>No length set — every item goes as Setup → Items says (Cartons unless set).</>}
      </Note>
    </>
  );
}

export default function ShippingDetailsCard({ o, m, packCounts }) {
  return (
    <Card className="opt-card opt-wide sd-card">
      <CardHead icon={Package} title="Shipping Details"
        hint="The lists the shipment forms pick from — terms of delivery, ports of loading and ship-to ports, with the modes of transport each serves — and the packaging types with the lengths and suppliers they apply to." />
      <div className="opt-body">
        <div className="sd-block">
          <div className="sd-scroll">
            <table className="sd-table sd-services">
              <thead>
                <tr>
                  <th scope="col" colSpan={2} className="sd-block-title">
                    <span><Truck size={16} /> Services <Info>Tick the modes of transport each entry serves — a shipment offers only the entries ticked for its own mode.</Info></span>
                  </th>
                  {MODES.map((md) => {
                    const Icon = MODE_ICON[md.k];
                    return <th key={md.k} scope="col" className="sd-mode" title={md.long}><span><Icon size={15} /> {md.label}</span></th>;
                  })}
                  <th className="sd-act" scope="col"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              {SERVICES.map((cfg, k) => (
                <ServiceSection key={cfg.key} cfg={cfg} first={k === 0} values={o[cfg.key] || []} modes={o.modes?.[cfg.key] || {}} />
              ))}
            </table>
          </div>
        </div>
        <div className="sd-block">
          <div className="sd-block-head"><Package size={16} /> Packaging
            <Info>What an item travels in — picked on each item (every existing item is in Cartons). Give a type a length and goods longer than it travel in that type; tick the suppliers that length holds for. All ticked means every supplier, including ones added later.</Info>
          </div>
          <div className="sd-pack-body">
            <PackagingTable types={o.packaging_types || ["Cartons"]} rules={o.packaging_rules} counts={packCounts} m={m} />
          </div>
        </div>
      </div>
    </Card>
  );
}
