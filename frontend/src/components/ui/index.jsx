import { Fragment, forwardRef, useEffect, useMemo, useRef, useState } from "react";
import {
  X, Pencil, Inbox, AlertTriangle, Eye, EyeOff, Check, Circle,
  HelpCircle, Info as InfoIcon, Search, ChevronRight,
} from "lucide-react";
import { passwordRules } from "../../lib/password.js";
import { splitAside } from "../../lib/labels.js";
import { useIsMobile } from "../../lib/useIsMobile.js";
import { Select as AppSelect, DateInput as AppDateInput, XScroll as AppXScroll } from "./pickers.jsx";
import { ShipLoader, ShipSpin } from "./ShipLoader.jsx";

/* The loading mark is a ship under way (ShipLoader.jsx): the full scene where
   a page or a list is coming in, the small ship wherever a circle used to turn. */
export { ShipLoader, ShipSpin };

/* The app's own dropdown, calendar and top scrollbar — see pickers.jsx. */
export const Select = AppSelect;
export const DateInput = AppDateInput;
export const XScroll = AppXScroll;

/* ============================================================
   Shared UI atoms. Styling lives in src/index.css (the design
   system carried over from the prototype). Components stay thin.
   ============================================================ */

export function Btn({ children, onClick, variant = "primary", icon: Icon, iconRight: IconR, disabled, size, title, type = "button" }) {
  const cls = ["btn", `btn-${variant}`, size === "sm" ? "btn-sm" : size === "lg" ? "btn-lg" : ""].filter(Boolean).join(" ");
  const s = size === "sm" ? 14 : size === "lg" ? 17 : 15;
  return (
    <button type={type} className={cls} onClick={onClick} disabled={disabled} title={title}>
      {Icon && <Icon size={s} strokeWidth={2.3} />}
      {children}
      {IconR && <IconR size={s} strokeWidth={2.3} />}
    </button>
  );
}

export const IconBtn = ({ icon: Icon, onClick, title, bare, size = 16 }) => (
  <button className={`icon-btn${bare ? " bare" : ""}`} onClick={onClick} title={title} aria-label={title}>
    <Icon size={size} strokeWidth={2.2} />
  </button>
);

export const EditBtn = ({ onClick }) => <IconBtn bare icon={Pencil} size={14} onClick={onClick} title="Edit" />;

export const Card = ({ children, pad, className = "", style }) => (
  <div className={`card${pad ? " card-pad" : ""} ${className}`} style={style}>{children}</div>
);
export const CardHead = ({ icon: Icon, title, hint, children }) => (
  <div className="card-head">
    <div className="card-title">{Icon && <Icon size={15} style={{ color: "var(--teal)" }} />}{title}{hint && <Info>{hint}</Info>}</div>
    {children && <div className="row wrap" style={{ gap: 8 }}>{children}</div>}
  </div>
);

/* The Jaikvin Global mark — the globe and arrow, on a white tile so the dark
   arrow still reads against the navy bar. `size` is the tile's side in px. */
export const BrandMark = ({ size = 36 }) => (
  <div className="brand-mark" style={size === 36 ? undefined : { width: size, height: size, borderRadius: Math.round(size * 0.26) }}>
    <img src="/brand-logo.png" alt="Jaikvin Global" draggable={false} />
  </div>
);
export const Eyebrow = ({ children }) => <div className="eyebrow">{children}</div>;
export const Mono = ({ children }) => <span className="mono">{children}</span>;
export const Pill = ({ children, tone = "" }) => <span className={`pill${tone ? " pill-" + tone : ""}`}>{children}</span>;

export const Note = ({ tone = "teal", icon: Icon, children }) => (
  <div className={`note note-${tone}`}>{Icon && <Icon size={15} style={{ flexShrink: 0, marginTop: 1 }} />}<div>{children}</div></div>
);

/* Hover-to-explain "i" — how the jargon (FIFO, 2A, RBI rate…) gets taught
   without a manual. It sits beside a label, a card, a step or a window's
   title; the help behind it shows on hover (or on focus, for the keyboard and
   for touch), so the screens carry the figures and the explaining waits to be
   asked for (V-7.12.1). */
export function Info({ children }) {
  // Centred on the icon normally; flipped to hug whichever edge it is near, so
  // the bubble is never cut off by the window or card it sits in, or by a
  // phone's screen — and opened downwards where there is too little room
  // above it (a title, the first row of a form) to show it whole.
  const [side, setSide] = useState("mid");
  const [down, setDown] = useState(false);
  const ref = useRef(null);
  const place = () => {
    const el = ref.current;
    const body = el?.querySelector(".tip-body");
    if (!el || !body) return;
    const r = el.getBoundingClientRect();
    // The bubble's real size on screen — a scaled window or a zoomed page
    // makes any guess wrong — measured unseen, then hidden again.
    body.style.visibility = "hidden"; body.style.display = "block";
    const b = body.getBoundingClientRect();
    body.style.display = ""; body.style.visibility = "";
    // What it must fit inside: the nearest box that clips (a window, a card,
    // a scrolling table), or else the screen.
    let box = { top: 0, left: 0, right: window.innerWidth };
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX !== "visible" || cs.overflowY !== "visible") { box = p.getBoundingClientRect(); break; }
    }
    const left = Math.max(box.left, 0) + 6;
    const right = Math.min(box.right, window.innerWidth) - 6;
    const mid = r.left + r.width / 2;
    setSide(mid - b.width / 2 < left ? (r.left + b.width <= right ? "start" : "end")
      : mid + b.width / 2 > right ? "end" : "mid");
    setDown(r.top - Math.max(box.top, 0) < b.height + 10);
  };
  return (
    <span ref={ref} className={`tip tip-${side}${down ? " tip-down" : ""}`} onMouseEnter={place} onFocus={place}>
      {/* Inside a label, a click on the "i" must not tick its box or toggle
          what the label wraps — it only shows the help. */}
      <span className="tip-trigger" tabIndex={0} role="button" aria-label="More information"
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}><InfoIcon size={13} /></span>
      <span className="tip-body">{children}</span>
    </span>
  );
}

/* The bracket after a label goes into its "i" (lib/labels.js, V-7.15.0).
   Returns [label, hint]: the aside first, in bold, then any hint given. */
export function splitLabel(label, hint) {
  const { name, aside } = splitAside(label);
  if (!aside) return [label, hint];
  return [name, hint ? <><b>{aside}</b><br />{hint}</> : aside];
}

export const Field = ({ label, hint, children, style }) => {
  const [name, help] = splitLabel(label, hint);
  return (
    <label className="field" style={style}>
      {label && <div className="label">{name}{help && <Info>{help}</Info>}</div>}
      {children}
    </label>
  );
};

export const SearchInput = ({ value, onChange, placeholder = "Search…", style }) => (
  <div className="searchwrap" style={style}>
    <Search size={15} />
    <input className="input" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
  </div>
);

/* Forwards its ref so a caller can focus the box — the passcode step puts the
   cursor there on arrival and again after a wrong code.

   A `type="date"` box is the app's own calendar rather than the browser's: it
   takes and gives the same yyyy-mm-dd value, so every date field in the app
   uses it without a change at the call site. */
export const Input = forwardRef((props, ref) => {
  if (props.type === "date") {
    const { type, className, value, onChange, style, placeholder, disabled, min, max } = props;
    return (
      <AppDateInput value={value} onChange={onChange} className={className || ""} style={style}
        placeholder={placeholder} disabled={disabled} min={min} max={max} aria-label={props["aria-label"]} />
    );
  }
  return <input {...props} ref={ref} className={`input ${props.className || ""}`} />;
});
Input.displayName = "Input";

/* A quantity box with no stepper.

   The figures typed into these run to five digits — 20,000 pieces, 1,030
   boxes — so the up/down arrows were never how anybody entered one, and they
   cost a third of the field's width. Worse, a `type="number"` box rewrites
   itself when the wheel rolls over it while focused, which on a long order
   form is a silent wrong quantity. So: a text box that accepts digits only.

   `onChange` is handed the cleaned string, not the event. */
export const NumberInput = forwardRef(({ value, onChange, decimal = false, ...p }, ref) => {
  const clean = (raw) => {
    const s = String(raw);
    return decimal
      ? s.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1")
      : s.replace(/[^\d]/g, "");
  };
  return (
    <Input {...p} ref={ref} type="text" inputMode={decimal ? "decimal" : "numeric"}
      autoComplete="off" value={value ?? ""} onChange={(e) => onChange(clean(e.target.value))} />
  );
});
NumberInput.displayName = "NumberInput";

/* A password box with an eye to reveal what was typed — the only way to catch
   a typo in a field the browser masks. Reveal is per-field and resets on
   every mount, so nothing stays readable after the form is left. */
export function PasswordInput({ value, onChange, placeholder = "••••••••", onKeyDown, autoComplete }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="pw-in">
      <input
        className="input"
        type={shown ? "text" : "password"}
        value={value}
        onChange={onChange}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        autoComplete={autoComplete}
      />
      <button
        type="button"
        className="pw-eye"
        onClick={() => setShown((s) => !s)}
        title={shown ? "Hide password" : "Show password"}
        aria-label={shown ? "Hide password" : "Show password"}
        aria-pressed={shown}
        tabIndex={-1}
      >
        {shown ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </span>
  );
}

/* The password rule, ticking itself off as the box is typed into. Shown while
   a password is being *set* — never on a sign-in box, where listing the rules
   would only tell a stranger what to try. `identity` is the name and email on
   the account, so the "not your own name" rule can check against them. */
export function PasswordRules({ value, identity, show = true }) {
  const rules = useMemo(() => passwordRules(value, identity), [value, identity]);
  if (!show) return null;
  return (
    <ul className="pw-rules">
      {rules.map((r) => (
        <li key={r.label} className={r.ok ? "ok" : ""}>
          {r.ok ? <Check size={12} /> : <Circle size={12} />}
          <span>{r.label}</span>
        </li>
      ))}
    </ul>
  );
}

export const Seg = ({ options, value, onChange }) => (
  <div className="seg">
    {options.map((o) => {
      const [k, label, Icon] = Array.isArray(o) ? o : [o.k, o.label, o.icon];
      return (
        <button key={k} className={value === k ? "on" : ""} onClick={() => onChange(k)}>
          {Icon && <Icon size={14} />} {label}
        </button>
      );
    })}
  </div>
);

export const Empty = ({ icon: Icon = Inbox, title, children, action }) => (
  <div className="empty">
    <div className="ei"><Icon size={21} /></div>
    <h4>{title}</h4>
    {children && <p>{children}</p>}
    {action}
  </div>
);

export const Stat = ({ icon: Icon, value, label, sub, tone }) => (
  <div className="stat">
    <div className="stat-i" style={tone === "amber" ? { background: "var(--amber-bg)", color: "var(--amber-ink)" } : tone === "green" ? { background: "var(--green-bg)", color: "var(--green-ink)" } : undefined}>
      <Icon size={17} strokeWidth={2.2} />
    </div>
    <div className="stat-v">{value}</div>
    <div className="stat-l">{label}</div>
    {sub && <div className="stat-s">{sub}</div>}
  </div>
);

export const Spinner = ({ label = "Loading…", size }) => <ShipLoader label={label} size={size} />;

/* What went wrong, said the way it went wrong: no connection, a server that
   did not answer, a record that is not there, a right the account lacks, or
   the server's own message — rather than one "could not load" for all five. */
export function errorText(error) {
  const status = error?.status;
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  const msg = String(error?.message || error || "").replace(/\.$/, "");
  if (offline) return { title: "You are offline", text: "Check the internet connection, then retry." };
  if (!status) return { title: "Could not reach the server", text: "The request got no answer — the server may be starting up, or the connection dropped. Retry in a moment." };
  if (status === 404) return { title: "Not found", text: msg || "It may have been deleted or renamed." };
  if (status === 403) return { title: "Not allowed", text: msg || "Your account does not have access to this. Ask the admin under Setup → Users." };
  if (status >= 500) return { title: "The server ran into a problem", text: msg || "Retry in a moment; if it keeps happening, tell the admin." };
  return { title: "Could not load this", text: msg || "The request was refused." };
}

export const ErrorState = ({ error, onRetry, title }) => {
  const e = errorText(error);
  return (
    <Empty icon={AlertTriangle} title={title || e.title} action={onRetry && <Btn size="sm" onClick={() => onRetry()}>Retry</Btn>}>
      {e.text}
    </Empty>
  );
};

/* A list that comes from the server, in the one order of states every list
   in the app goes through: loading until the first answer arrives — never
   "nothing matches" before the search has even run — then the error if it
   failed, then `empty` only once an answer has actually come back empty.
   While a changed filter or search is fetching, the previous answer stays on
   screen, dimmed, under a "Searching…" line, instead of flashing empty.
   `count` is how many rows the answer gave (after any filtering of its own);
   `pending` is true while a typed search has not been sent yet (debounced). */
export function ResultState({ query, count, pending = false, loading = "Loading…", busy = "Searching…", empty, children }) {
  if (query.isError && query.data === undefined) return <ErrorState error={query.error} onRetry={query.refetch} />;
  if (query.data === undefined) return <Spinner label={loading} />;
  if (query.isPlaceholderData || pending) {
    if (!count) return <Spinner label={busy} />;
    return (
      <div className="results-stale" aria-busy="true">
        <div className="results-busy" role="status"><ShipSpin size={16} /> {busy}</div>
        {children}
      </div>
    );
  }
  if (!count) return empty;
  return children;
}

/* Modal — a centred panel at ~75% width with enlarged type (see .modal in CSS).
   `size="sm"` narrows it to a column: right for a question with a short answer,
   where the full width would leave a confirmation stranded in white space. */
export function Modal({ title, icon: Icon, hint, onClose, children, footer, size, className = "" }) {
  useEffect(() => {
    const h = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="backdrop" onClick={onClose}>
      <div className={`modal${size === "sm" ? " modal-sm" : ""}${className ? ` ${className}` : ""}`} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{Icon && <Icon size={17} style={{ color: "var(--teal)" }} />}{title}{hint && <Info>{hint}</Info>}</h3>
          <IconBtn bare icon={X} size={18} onClick={onClose} title="Close" />
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/* Slide-over sheet — used by the guided "new order" / "record packing" flows,
   which are too tall for a centred modal. */
export function Drawer({ title, subtitle, icon: Icon, onClose, children, footer }) {
  useEffect(() => {
    const h = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h3>{Icon && <Icon size={17} style={{ color: "var(--teal)" }} />}{title}{subtitle && <Info>{subtitle}</Info>}</h3>
          </div>
          <IconBtn bare icon={X} size={18} onClick={onClose} title="Close" />
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/* Numbered step header used inside the guided sheets. */
export const Step = ({ n, title, hint }) => (
  <div className="row" style={{ gap: 10, marginBottom: 10 }}>
    <span className="rail-num" style={{ width: 24, height: 24, fontSize: 11, background: "var(--brand)", color: "#fff" }}>{n}</span>
    <div style={{ fontSize: 13.5, fontWeight: 650, color: "var(--ink)", display: "inline-flex", alignItems: "center", gap: 2 }}>
      {title}{hint && <Info>{hint}</Info>}
    </div>
  </div>
);

/* The running totals at the foot of a guided sheet — one figure a line, the
   way the office reads them out: "Pieces : 3,000". The labels stay quiet and
   the figures carry the weight. `empty` is what shows before anything is
   entered. */
export const FootStats = ({ items, empty }) => (
  items?.length
    ? (
      <dl className="foot-stats">
        {items.map(({ label, value }) => (
          <Fragment key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </Fragment>
        ))}
      </dl>
    )
    : <span style={{ fontSize: 12, color: "var(--muted)" }}>{empty}</span>
);

/* DataTable — one table for the whole app.
   columns: { key, label, align:'r', w, render(row,i), strong }
   freeze:  how many leading columns stay pinned while you scroll sideways.
            Frozen columns need a `w`; FREEZE_W is the fallback.
   serial:  prepend a "#" column numbering the rows on screen. It counts what
            is displayed, so it renumbers when a filter narrows the list —
            that is what makes it useful for reading a long table aloud.
            It is part of the frozen block and of any footer span.

   On a phone the same columns are rendered as one card per row instead: a wide
   table dragged sideways under a thumb is unreadable, and every screen in this
   app is a table. Two optional column flags steer that and change nothing on a
   desktop:
     primary     — this column is the card's heading (default: the first one)
     hideOnMobile — leave this column out of the card entirely

   section(row, index) → a heading, or null: a full-width band above that row,
   the way a list breaks into blocks (Oswin, then Oswin · PMF …). `index` counts
   the whole list, not the page.

   An empty table says why: `loading` (the rows are still on their way),
   `error` (with `onRetry`), or `empty` — never "nothing to show" while the
   answer has not come back yet. */
const FREEZE_W = 120;

const SERIAL_COL = {
  key: "_sr", label: "#", w: 52, align: "r",
  render: (_r, i) => <span style={{ color: "var(--faint)" }}>{i + 1}</span>,
};

/* Page sizes offered under a long table. "All" is kept because the client
   often wants the whole sheet on screen to read it aloud. */
const PAGE_SIZES = [25, 50, 100, 0];
const sizeLabel = (n) => (n ? String(n) : "All");

export function DataTable({
  columns, rows, rowKey, freeze = 0, serial = false, onRowClick, footer, maxHeight,
  paginate = false, pageSize: initialPageSize = 25,
  section, loading = false, error = null, onRetry, empty = "Nothing to show yet.",
}) {
  const mobile = useIsMobile();
  const [size, setSize] = useState(initialPageSize);
  const [page, setPage] = useState(0);
  const total = rows.length;
  const pages = paginate && size ? Math.max(1, Math.ceil(total / size)) : 1;

  // A filter that shortens the list must not strand you on a page that no
  // longer exists.
  useEffect(() => { if (page > pages - 1) setPage(0); }, [pages, page]);

  const shown = useMemo(() => {
    if (!paginate || !size) return rows;
    const from = Math.min(page, pages - 1) * size;
    return rows.slice(from, from + size);
  }, [rows, paginate, size, page, pages]);

  const first = paginate && size ? Math.min(page, pages - 1) * size : 0;

  /* The row numbers keep counting across pages — row 26 is row 26, not row 1
     of page two. */
  const cols = useMemo(
    () => (serial
      ? [{ ...SERIAL_COL, render: (_r, i) => <span style={{ color: "var(--faint)" }}>{first + i + 1}</span> }, ...columns]
      : columns),
    [columns, serial, first],
  );
  const n = Math.min(serial ? freeze + 1 : freeze, cols.length);

  const offsets = useMemo(() => {
    const o = [];
    let acc = 0;
    for (let i = 0; i < n; i++) { o.push(acc); acc += cols[i]?.w || FREEZE_W; }
    return o;
  }, [cols, n]);

  const frz = (i) => {
    if (i >= n) return undefined;
    const w = cols[i].w || FREEZE_W;
    return { left: offsets[i], minWidth: w, maxWidth: w, width: w };
  };
  const cls = (i) => [
    cols[i].align === "r" ? "r" : "",
    i < n ? "frz" : "",
    i === n - 1 ? "frz-last" : "",
    cols[i].strong ? "strong" : "",
  ].filter(Boolean).join(" ");

  // The serial column shifts every footer cell one to the right; widening the
  // first span keeps a caller's footer aligned without it knowing.
  const foot = useMemo(() => {
    if (!footer || !serial) return footer;
    const [first, ...rest] = footer;
    return [{ ...first, span: (first.span || 1) + 1 }, ...rest];
  }, [footer, serial]);

  const pager = paginate && total > PAGE_SIZES[0] && (
    <div className="pager">
      <span className="pager-count">
        {size
          ? <>Showing <b>{first + 1}–{Math.min(first + size, total)}</b> of <b>{total}</b></>
          : <>Showing all <b>{total}</b></>}
      </span>
      <span className="grow" />
      <span className="pager-sizes">
        Rows
        {PAGE_SIZES.map((v) => (
          <button key={v} type="button" className={size === v ? "on" : ""}
            onClick={() => { setSize(v); setPage(0); }}>{sizeLabel(v)}</button>
        ))}
      </span>
      {size > 0 && pages > 1 && (
        <span className="pager-nav">
          <button type="button" disabled={page <= 0} onClick={() => setPage(0)} title="First page">«</button>
          <button type="button" disabled={page <= 0} onClick={() => setPage((p) => p - 1)}>Prev</button>
          <span className="pager-at">Page {Math.min(page, pages - 1) + 1} of {pages}</span>
          <button type="button" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>Next</button>
          <button type="button" disabled={page >= pages - 1} onClick={() => setPage(pages - 1)} title="Last page">»</button>
        </span>
      )}
    </div>
  );

  /* A table footer is positional — "Total" spanning four columns, then a value
     per column after it. On a card there are no columns to line up under, so
     each value is paired with the label of the column it was sitting in. */
  const mobileTotals = useMemo(() => {
    if (!mobile || !foot) return null;
    let idx = 0;
    let title = "Total";
    const out = [];
    foot.forEach((f, i) => {
      const span = f.span || 1;
      if (i === 0 && span > 1) title = f.v;
      else if (f.v !== "" && f.v !== undefined && f.v !== null) out.push({ label: cols[idx]?.label, v: f.v });
      idx += span;
    });
    return out.length ? { title, rows: out } : null;
  }, [mobile, foot, cols]);

  const headOf = (r, ri) => (section ? section(r, first + ri) : null);
  const emptyNote = loading
    ? <span className="row" style={{ justifyContent: "center", gap: 8 }}><ShipSpin size={18} /> Loading…</span>
    : error
      ? <span className="stack-sm" style={{ alignItems: "center" }}>
        <span style={{ color: "var(--amber-ink)", fontWeight: 600 }}>{errorText(error).title}</span>
        <span>{errorText(error).text}</span>
        {onRetry && <Btn size="sm" variant="ghost" onClick={() => onRetry()}>Retry</Btn>}
      </span>
      : empty;

  /* Phones get the same rows as cards. The serial number becomes the card's
     corner index rather than a column, and a right-aligned column keeps its
     right alignment as the value side of the pair. */
  if (mobile) {
    const body = cols.filter((c) => c.key !== "_sr" && !c.hideOnMobile);
    const head = body.find((c) => c.primary) || body[0];
    const rest = body.filter((c) => c !== head);
    return (
      <>
        <div className="dt-cards">
          {shown.map((r, ri) => (
            <Fragment key={rowKey ? rowKey(r, ri) : ri}>
            {headOf(r, ri) && <div className="dt-sec-card">{headOf(r, ri)}</div>}
            <div
              className={`dt-card${onRowClick ? " click" : ""}`}
              onClick={onRowClick ? () => onRowClick(r) : undefined}>
              <div className="dt-card-head">
                <span className="dt-card-title">{head?.render ? head.render(r, ri) : r[head?.key]}</span>
                {serial && <span className="dt-card-n">#{first + ri + 1}</span>}
              </div>
              <dl className="dt-card-body">
                {rest.map((c) => {
                  const v = c.render ? c.render(r, ri) : r[c.key];
                  if (v === null || v === undefined || v === "") return null;
                  return (
                    <div key={c.key} className="dt-pair">
                      <dt>{c.label}</dt>
                      <dd className={c.align === "r" ? "r" : ""}>{v}</dd>
                    </div>
                  );
                })}
              </dl>
            </div>
            </Fragment>
          ))}
          {!rows.length && <div className="dt-empty">{emptyNote}</div>}
          {mobileTotals && rows.length > 0 && (
            <div className="dt-card dt-card-total">
              <div className="dt-card-head"><span className="dt-card-title">{mobileTotals.title}</span></div>
              <dl className="dt-card-body">
                {mobileTotals.rows.map((t, i) => (
                  <div key={i} className="dt-pair"><dt>{t.label}</dt><dd className="r">{t.v}</dd></div>
                ))}
              </dl>
            </div>
          )}
        </div>
        {pager}
      </>
    );
  }

  return (
    <>
    <AppXScroll className="tbl-wrap" style={maxHeight ? { maxHeight } : undefined} deps={[shown.length, cols.length]}>
      <table className="tbl">
        <thead><tr>{cols.map((c, i) => {
          /* A column's own `hint`, or the bracket in its label, shows as an
             "i" beside the heading (V-7.15.0). */
          const [name, help] = splitLabel(c.label, c.hint);
          return <th key={c.key} className={cls(i)} style={frz(i)}>{name}{help && <Info>{help}</Info>}</th>;
        })}</tr></thead>
        <tbody>
          {shown.map((r, ri) => (
            <Fragment key={rowKey ? rowKey(r, ri) : ri}>
              {headOf(r, ri) && (
                <tr className="dt-sec"><td colSpan={cols.length}><span className="dt-sec-label">{headOf(r, ri)}</span></td></tr>
              )}
              <tr className={onRowClick ? "click" : ""} onClick={onRowClick ? () => onRowClick(r) : undefined}>
                {cols.map((c, i) => <td key={c.key} className={cls(i)} style={frz(i)}>{c.render ? c.render(r, ri) : r[c.key]}</td>)}
              </tr>
            </Fragment>
          ))}
          {!rows.length && <tr><td colSpan={cols.length} style={{ textAlign: "center", padding: "34px 12px", color: "var(--faint)" }}>{emptyNote}</td></tr>}
        </tbody>
        {foot && rows.length > 0 && <tfoot><tr>{foot.map((f, i) => <td key={i} colSpan={f.span} className={f.align === "r" ? "r" : ""}>{f.v}</td>)}</tr></tfoot>}
      </table>
    </AppXScroll>
    {pager}
    </>
  );
}

/* "How is this calculated?" — a round "?" that opens the heading and the
   formulas in a popup. `rows` is [figure, formula] pairs. */
export function FormulaHelp({ title, intro, rows }) {
  const [open, setOpen] = useState(false);
  if (!rows?.length) return null;
  return (
    <>
      <button type="button" className="help-q" onClick={() => setOpen(true)} title={title} aria-label={title}>?</button>
      {open && (
        <Modal size="sm" className="formula-modal" title={title} icon={HelpCircle} onClose={() => setOpen(false)}
          footer={<><span /><Btn size="sm" variant="ghost" onClick={() => setOpen(false)}>Close</Btn></>}>
          {intro && <p className="formula-intro">{intro}</p>}
          <dl className="formula-list">
            {rows.map(([f, formula]) => (
              <div key={f} className="formula-row">
                <dt>{f}</dt>
                <dd>{formula}</dd>
              </div>
            ))}
          </dl>
        </Modal>
      )}
    </>
  );
}

/* The same "?", at the foot of a page — where the old collapsible panel sat. */
export const FormulaPanel = (props) => (
  props.rows?.length ? <div className="help-foot"><FormulaHelp {...props} /></div> : null
);

export const ActionCard = ({ icon: Icon, tone = "teal", title, children, onClick }) => (
  <button className="action" onClick={onClick}>
    <span className="action-i" style={{ background: `var(--${tone}-bg)`, color: `var(--${tone}-ink)` }}><Icon size={17} strokeWidth={2.2} /></span>
    <span className="grow">
      <h5>{title}</h5>
      <p>{children}</p>
    </span>
    <ChevronRight size={16} style={{ color: "var(--faint)", marginTop: 8 }} />
  </button>
);
