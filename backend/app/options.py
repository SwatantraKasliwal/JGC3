"""Setup → Additional settings — the short lists the shipment forms pick from.

Five of them are plain lists of words (terms of delivery, packaging types,
terms of payment, ports of loading, ports a buyer is shipped to) and one is a
list of records (the bank accounts export proceeds are routed through). All
of them live in the `settings` table, one key each, because they are a few
dozen short strings the client edits in the UI — not something worth a table
and a migration apiece.

A few more keys sit here for the same reason: the item master's column layout
(which columns Setup → Items shows, and therefore which item fields the
reports and downloads carry), and Groups & order (V-7.12.3) — the Groups list
itself plus, for each group, its sub-groups, its suppliers' order and how it
sorts: the one order every list, report and paper reads items in.

A list nobody has saved yet is not empty: it is offered pre-filled from the
values the shipments already use, so the first dropdown anybody opens carries
the terms and ports already typed on the existing invoices.
"""
from __future__ import annotations

import re

from fastapi import HTTPException
from sqlalchemy.orm import Session

from . import calc, models

# key -> (label, the value offered when nothing has been saved and nothing is in use yet)
LISTS: dict[str, tuple[str, list[str]]] = {
    "terms_delivery": ("Terms of delivery", ["FOB MUMBAI"]),
    "packaging_types": ("Packaging types", ["Cartons"]),
    "terms_payment": ("Terms of payment", ["D.P.SIGHT DRAFT"]),
    "ports_loading": ("Port of loading", ["NHAVA SHEVA-MUMBAI (INDIA)"]),
    "ports_ship_to": ("Ship to port", []),
    # The Group an item belongs to (Setup → Items → Group, V-7.12.2): PP
    # Extruded Pipes – BST, M/F, Hydro Tubes (PFH), PP Moulded Fittings, Nylon
    # Moulded Fittings, Printed Paper Labels, Corrugated Boxes, Self Adhesive
    # Tapes — editable, added to and taken off under Setup → Additional
    # settings → Groups & order, in the order they print (V-7.12.3); the row
    # keeps each group's layout beside the names (see get_layout). Offered as a
    # dropdown on the item form; a renamed group follows onto every item in it.
    # It took the place of the old list of size bands ("groups", V-7.10.2),
    # which the items still carry as their Size band.
    "product_groups": ("Groups", list(calc.PRODUCT_GROUPS)),
}

BANKS_KEY = "banks"
COLUMNS_KEY = "item_columns"
DOC_COLUMNS_KEY = "doc_columns"
GROUPS_KEY = "product_groups"
PACK_RULE_KEY = "packaging_rule"

MAX_ENTRIES = 200
MAX_TEXT = 200

# Indian Financial System Code: four letters (the bank), a zero, six letters or
# digits (the branch).
IFSC_RE = re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$")


def _rows(db: Session) -> dict:
    """Every settings row, read once per request (session) and kept: a page
    asks for half a dozen keys at once, and each separate read is a round trip
    to a database that can be a third of a second away."""
    if "settings_rows" not in db.info:
        db.info["settings_rows"] = {r.key: r for r in db.query(models.Setting).all()}
    return db.info["settings_rows"]


def _row(db: Session, key: str):
    return _rows(db).get(key)


def _save(db: Session, key: str, value) -> None:
    row = _row(db, key)
    if row:
        row.value = value
    else:
        row = models.Setting(key=key, value=value)
        db.add(row)
        _rows(db)[key] = row
    db.commit()


def _suppliers(db: Session) -> list:
    """The suppliers, read once per request: Groups & order and the sort key
    both need them."""
    if "option_suppliers" not in db.info:
        db.info["option_suppliers"] = db.query(models.Supplier).all()
    return db.info["option_suppliers"]


def _sources(db: Session) -> tuple:
    """The invoices and buyers the unsaved lists are pre-filled from — read
    once for all of them rather than once a list."""
    if "option_sources" not in db.info:
        db.info["option_sources"] = (
            db.query(models.Invoice).order_by(models.Invoice.date).all(),
            db.query(models.Buyer).all(),
        )
    return db.info["option_sources"]


def clean_list(values) -> list[str]:
    """Trimmed, de-duplicated (case-insensitively, first spelling wins), with
    blanks dropped — the same list however carelessly it was typed."""
    out, seen = [], set()
    for v in values or []:
        text = re.sub(r"\s+", " ", str(v or "")).strip()[:MAX_TEXT]
        if not text or text.lower() in seen:
            continue
        seen.add(text.lower())
        out.append(text)
    return out[:MAX_ENTRIES]


def _in_use(db: Session, key: str) -> list[str]:
    """The values already typed on shipments (and buyers / items), for a list
    that has never been saved."""
    ship_field = SHIP_FIELDS.get(key)
    found: list[str] = []
    invoices, buyers = _sources(db) if ship_field else ([], [])
    for inv in invoices:
        v = (inv.ship or {}).get(ship_field)
        if v:
            found.append(v)
    if key == "ports_ship_to":
        found += [b.ship_to for b in buyers if b.ship_to]
        for b in buyers:
            found += list(b.ports or [])
    if key == "packaging_types":
        found += [i[0] for i in db.query(models.Item.packaging_type).distinct().all() if i[0]]
    if key == "product_groups":
        found += sorted({i[0] for i in db.query(models.Item.product_group).distinct().all() if i[0] and str(i[0]).strip()},
                        key=lambda v: str(v).lower())
    return found


def get_list(db: Session, key: str) -> list[str]:
    row = _row(db, key)
    if row is not None:
        return clean_list((row.value or {}).get("values", []))
    _, fallback = LISTS[key]
    return clean_list(fallback + _in_use(db, key))


# ---------- the mode of transport each entry serves ----------
# A port of loading, a ship-to port and a term of delivery each serve one or
# more modes — Sahar Air Cargo is an airport, Nhava Sheva a sea port — so a
# shipment offers only the entries ticked for its own mode. Stored beside the
# values as { entry: ["air", "water", …] }. An entry with nothing stored was
# added before modes existed; it reads as sea (what every shipment until now
# was) and Setup flags it so its modes can be confirmed.
MODE_LISTS = ("terms_delivery", "ports_loading", "ports_ship_to")


def clean_modes(modes, values: list[str]) -> dict[str, list[str]]:
    """{entry: [mode, …]} for the entries on the list only, in their own
    spelling, each a set of known modes in a fixed order. An empty set is
    dropped — the entry is then unconfirmed, not unusable."""
    canon = {v.lower(): v for v in values}
    out: dict[str, list[str]] = {}
    for k, ms in (modes or {}).items() if isinstance(modes, dict) else []:
        name = canon.get(re.sub(r"\s+", " ", str(k or "")).strip().lower())
        if not name or not isinstance(ms, (list, tuple)):
            continue
        picked = {str(m or "").strip().lower() for m in ms}
        kept = [m for m in calc.SHIP_MODES if m in picked]
        if kept:
            out[name] = kept
    return out


def get_modes(db: Session, key: str) -> dict[str, list[str]]:
    if key not in MODE_LISTS:
        return {}
    row = _row(db, key)
    return clean_modes((row.value or {}).get("modes") if row else None, get_list(db, key))


# The field of an invoice's `ship` block each list fills in.
SHIP_FIELDS = {"terms_delivery": "terms", "terms_payment": "payment",
               "ports_loading": "pol", "ports_ship_to": "pod"}


def _open_invoices(db: Session) -> list:
    """The invoices whose papers may still change. A shipped one is history:
    its customs and bank documents went out with what they say now."""
    return [i for i in db.query(models.Invoice).all() if calc.invoice_status(i) != "Shipped"]


def _carry(db: Session, key: str, before: list[str], kept: list[str], renames: dict) -> None:
    """A list entry is copied onto what picked it, so correcting or removing it
    has to reach those copies — or the buyer keeps offering a port that is gone
    and the open invoice shows its term as "not on the list".

    A renamed entry follows onto buyers, items and open invoices. A removed port
    comes off the buyers it was on. What an invoice already picked is left when
    an entry is merely removed — the form still shows it and saves it."""
    now = {v.lower() for v in kept}
    renamed = {str(a).lower(): str(b) for a, b in (renames or {}).items()
               if a and b and str(b).lower() in now and str(a) != str(b)}
    gone = {v.lower() for v in before} - now - set(renamed)
    if not renamed and not gone:
        return
    if key == "ports_ship_to":
        for b in db.query(models.Buyer).all():
            ports = clean_list(renamed.get(p.lower(), p) for p in (b.ports or []) if p.lower() not in gone)
            ship_to = str(b.ship_to or "")
            if ship_to.lower() in renamed:
                ship_to = renamed[ship_to.lower()]
            elif ship_to.lower() in gone and ports:
                ship_to = ports[0]
            if ports != list(b.ports or []) or ship_to != (b.ship_to or ""):
                b.ports, b.ship_to = ports, ship_to
    if key == "product_groups" and renamed:
        for it in db.query(models.Item).filter(models.Item.product_group.isnot(None)).all():
            new = renamed.get(str(it.product_group).strip().lower())
            if new:
                it.product_group = new
    if key == "packaging_types" and renamed:
        for it in db.query(models.Item).filter(models.Item.packaging_type.isnot(None)).all():
            new = renamed.get(str(it.packaging_type).lower())
            if new:
                it.packaging_type = new
        # The type picked on order lines and on the lines of open invoices
        # follows too, and so does its length under Packaging by length.
        for r in db.query(models.PurchaseOrderLine).filter(models.PurchaseOrderLine.packaging.isnot(None)).all():
            new = renamed.get(str(r.packaging).lower())
            if new:
                r.packaging = new
        for inv in _open_invoices(db):
            for l in inv.lines:
                new = renamed.get(str(l.packaging or "").lower())
                if new:
                    l.packaging = new
        row = _row(db, PACK_RULE_KEY)
        if row is not None:
            rules = [{**r, "type": renamed.get(str(r.get("type") or "").lower(), r.get("type"))}
                     for r in ((row.value or {}).get("rules") or []) if isinstance(r, dict)]
            row.value = {"rules": rules}
    field = SHIP_FIELDS.get(key)
    if field and renamed:
        for inv in _open_invoices(db):
            new = renamed.get(str((inv.ship or {}).get(field) or "").lower())
            if new:
                inv.ship = {**inv.ship, field: new}


def save_list(db: Session, key: str, values, renames: dict | None = None, modes: dict | None = None) -> list[str]:
    before = get_list(db, key)
    kept = clean_list(values)
    value = {"values": kept}
    if key in MODE_LISTS:
        if modes is None:
            # Nothing said about modes: each entry keeps its own, and a
            # corrected spelling takes the modes the old one had.
            had = get_modes(db, key)
            moved = {str(b): had[a] for a, b in (renames or {}).items() if a in had and b}
            modes = {**had, **moved}
        value["modes"] = clean_modes(modes, kept)
    if key == GROUPS_KEY:
        # The Groups list carries each group's layout (Groups & order): a
        # renamed group keeps its own, a removed one drops it.
        value["layout"] = _carried_layout(db, kept, renames or {})
    _carry(db, key, before, kept, renames or {})
    _save(db, key, value)
    return kept


# ---------- banks ----------

def get_banks(db: Session) -> list[dict]:
    row = _row(db, BANKS_KEY)
    return list((row.value or {}).get("banks", [])) if row else []


def save_banks(db: Session, banks: list[dict]) -> list[dict]:
    _save(db, BANKS_KEY, {"banks": banks})
    return banks


def bank_lines(b: dict) -> dict:
    """What a bank account prints as on the papers. Mirrors `bankLines` in
    frontend/src/features/shipments/ShipTermsFields.jsx — keep the two in step."""
    branch = str(b.get("branch") or "").strip()
    name = str(b.get("bank_name") or "").strip()
    tail = "" if re.search(r"branch$", branch, re.I) else " BRANCH"
    bank = f"{name}, {branch}{tail}" if branch else name
    town = re.sub(r"\s*branch$", "", branch, flags=re.I)
    where = ", ".join(x for x in (town, str(b.get("city") or "").strip(), str(b.get("state") or "").strip()) if x)
    return {"bank": bank, "bankAddr": f"{where} (INDIA)" if where else "",
            "bankAccount": b.get("account_no") or "", "bankIfsc": b.get("ifsc") or ""}


def carry_bank(db: Session, bank: dict) -> None:
    """A corrected account reaches the open invoices routed through it — they
    hold a copy of its printed lines. Shipped invoices keep what they went out with."""
    for inv in _open_invoices(db):
        if (inv.ship or {}).get("bankId") == bank["id"]:
            inv.ship = {**inv.ship, **bank_lines(bank)}


# ---------- the item master's column layout ----------

def get_item_columns(db: Session) -> dict:
    row = _row(db, COLUMNS_KEY)
    return dict(row.value or {}) if row else {"cols": None}


def save_item_columns(db: Session, cols: list[dict] | None) -> dict:
    value = {"cols": cols}
    _save(db, COLUMNS_KEY, value)
    return value


# ---------- the documents' hidden and deleted columns ----------

DOC_COLUMN_MODES = ("hide", "delete")


def get_doc_columns(db: Session) -> dict:
    row = _row(db, DOC_COLUMNS_KEY)
    return {"rules": list((row.value or {}).get("rules", []))} if row else {"rules": []}


def save_doc_columns(db: Session, rules: list[dict]) -> dict:
    """One rule per document and column; the last one given wins."""
    kept: dict[tuple[str, str], dict] = {}
    for r in rules or []:
        doc = str(r.get("doc") or "").strip()[:8]
        key = re.sub(r"\s+", " ", str(r.get("key") or "")).strip()[:MAX_TEXT]
        mode = str(r.get("mode") or "")
        if not doc or not key or mode not in DOC_COLUMN_MODES:
            continue
        label = re.sub(r"\s+", " ", str(r.get("label") or key)).strip()[:MAX_TEXT]
        kept[(doc, key)] = {"doc": doc, "key": key, "label": label, "mode": mode}
    value = {"rules": list(kept.values())[:2000]}
    _save(db, DOC_COLUMNS_KEY, value)
    return value


# ---------- Groups & order (V-7.12.3) ----------
#
# One board for what used to be three: the Groups list, the supplier sequence
# and the item groups each range was split into. The order of the list is the
# order the groups print in; beside it, per group, its sub-groups, the order of
# its suppliers and how it sorts (calc.item_rank). Kept in the Groups list's
# own settings row, so a group renamed from anywhere — the board, or the "+"
# on the item form — keeps its layout.

def _saved_layout(db: Session) -> dict | None:
    row = _row(db, GROUPS_KEY)
    layout = (row.value or {}).get("layout") if row is not None else None
    return layout if isinstance(layout, dict) else None


def _carried_layout(db: Session, kept: list[str], renames: dict) -> dict:
    """The saved layout cut to the groups on `kept`, renamed ones under their
    new name. A group that never had one saved keeps taking the default."""
    saved = _saved_layout(db) or {}
    back = {str(b).strip().lower(): a for a, b in (renames or {}).items() if a and b}
    out = {}
    for name in kept:
        cfg = calc._lookup(saved, back.get(name.lower(), name)) or calc._lookup(saved, name)
        if cfg is not None:
            out[name] = cfg
    return out


def get_layout(db: Session) -> list[dict]:
    """[{name, sort, suppliers: [ids], parts: [...]}] in print order — what
    calc.item_rank reads, and what the browser sorts the papers with."""
    return calc.resolve_layout(get_list(db, GROUPS_KEY), _saved_layout(db), _suppliers(db))


def save_layout(db: Session, groups: list[dict], moves: dict | None = None) -> list[dict]:
    """The whole board, as it should stand. Each group: {name, was (its name
    before, when renamed), sort, suppliers: [ids], parts: [...]}. `moves` is
    {removed group: group its items go to}; a removed group not in it stays on
    its items, listed last, until they are changed."""
    names, seen = [], set()
    for g in groups:
        name = re.sub(r"\s+", " ", str(g.get("name") or "")).strip()[:MAX_TEXT]
        if not name:
            raise HTTPException(400, "Every group needs a name")
        if name.lower() in seen:
            raise HTTPException(400, f"Two groups are both called “{name}” — rename one")
        seen.add(name.lower())
        names.append(name)
    if len(names) > MAX_ENTRIES:
        raise HTTPException(400, f"At most {MAX_ENTRIES} groups")
    known = {s.id for s in _suppliers(db)}
    renames = {}
    layout = {}
    for name, g in zip(names, groups):
        was = re.sub(r"\s+", " ", str(g.get("was") or "")).strip()
        if was and was != name:
            renames[was] = name
        sort = g.get("sort") if g.get("sort") in calc.SORTS else calc.SORT_CODE
        sups = []
        for sid in g.get("suppliers") or []:
            if sid in known and sid not in sups:
                sups.append(sid)
        layout[name] = {"sort": sort, "suppliers": sups, "parts": calc.clean_parts(g.get("parts"))}
    lower = {n.lower(): n for n in names}
    for a, b in (moves or {}).items():
        a = re.sub(r"\s+", " ", str(a or "")).strip()
        target = lower.get(re.sub(r"\s+", " ", str(b or "")).strip().lower())
        if a and target and a.lower() not in lower:
            renames[a] = target
    before = get_list(db, GROUPS_KEY)
    _carry(db, GROUPS_KEY, before, names, renames)
    _save(db, GROUPS_KEY, {"values": names, "layout": layout})
    return get_layout(db)


def item_rank(db: Session):
    """The sort key every list of items is put in order with."""
    return calc.rank_by(_suppliers(db), get_layout(db))


# ---------- packaging by length (V-7.10.2) ----------
#
# Each packaging type on the list may carry a length: goods longer than it
# travel in that type. Several types may carry one at once (Bundle above 1000
# mm, a crate above 3000 mm); an item past more than one goes in the type of
# the longest it passes. Everything else goes as its item says (Setup → Items
# → Packaging), Cartons unless set. A line on an order or an invoice can still
# name another type for itself. The rules are read by the browser
# (frontend/src/lib/packaging.js), which prints the documents.

MAX_LENGTH_MM = 100000
MAX_PACK_TEXT = 60


def _num_mm(v):
    try:
        mm = float(v)
    except (TypeError, ValueError):
        return None
    if mm != mm or mm <= 0 or mm > MAX_LENGTH_MM:
        return None
    return int(mm) if mm.is_integer() else mm


def _rule_suppliers(v, known: set[str] | None):
    """A rule's suppliers (V-7.18.3): the supplier ids it is kept to, or None
    for every supplier — absent, null, or not a list. `known`, when given,
    drops ids no longer on Setup → Suppliers. A list left empty is returned
    empty: the rule then reaches nobody and is dropped."""
    if not isinstance(v, list):
        return None
    out = []
    for x in v[:MAX_ENTRIES]:
        sid = str(x or "").strip()[:64]
        if sid and sid not in out and (known is None or sid in known):
            out.append(sid)
    return out


def clean_pack_rules(value, types: list[str], known_suppliers: set[str] | None = None) -> list[dict]:
    """[{"type": <a packaging type, in the list's spelling>, "above_mm": n,
    "suppliers": [ids]}], one per type, shortest length first. Accepts the list
    itself, {"rules": [...]}, or a single {"type", "above_mm"}. A type no
    longer on the list, or a length that is not a number above nil, is
    dropped. "suppliers" (V-7.18.3) keeps the length to those suppliers' items;
    a rule without it holds for every supplier, one with none ticked is
    dropped."""
    if isinstance(value, dict) and isinstance(value.get("rules"), list):
        raw = value["rules"]
    elif isinstance(value, list):
        raw = value
    elif isinstance(value, dict) and value.get("type"):
        raw = [value]
    else:
        raw = []
    canon = {re.sub(r"\s+", " ", t).strip().lower(): t for t in types}
    kept: dict[str, dict] = {}
    for r in raw[:MAX_ENTRIES]:
        if not isinstance(r, dict):
            continue
        name = canon.get(re.sub(r"\s+", " ", str(r.get("type") or "")).strip().lower())
        mm = _num_mm(r.get("above_mm"))
        sups = _rule_suppliers(r.get("suppliers"), known_suppliers)
        if name and mm is not None and sups != []:
            kept[name.lower()] = {"type": name, "above_mm": mm, **({"suppliers": sups} if sups is not None else {})}
    return sorted(kept.values(), key=lambda x: (x["above_mm"], x["type"].lower()))


def get_pack_rules(db: Session) -> list[dict]:
    row = _row(db, PACK_RULE_KEY)
    return clean_pack_rules(row.value if row else None, get_list(db, "packaging_types"))


def save_pack_rules(db: Session, rules) -> list[dict]:
    known = {s.id for s in db.query(models.Supplier.id).all()}
    _save(db, PACK_RULE_KEY, {"rules": clean_pack_rules(rules, get_list(db, "packaging_types"), known)})
    return get_pack_rules(db)


def pack_name(db: Session, value, keep: str | None = None) -> str | None:
    """A line's packaging as stored: a type on the list, in the list's own
    spelling — or None for "as set". A type since taken off the list is still
    accepted where the line already had it (`keep`), so an edit that sends it
    back is not refused. Anything else is refused."""
    v = re.sub(r"\s+", " ", str(value or "")).strip()
    if not v:
        return None
    for t in get_list(db, "packaging_types"):
        if t.lower() == v.lower():
            return t
    if keep and str(keep).strip().lower() == v.lower():
        return keep
    raise HTTPException(422, f"Packaging “{v[:MAX_PACK_TEXT]}” is not on Setup → Additional settings → Packaging types")


def canon(db: Session, key: str, value):
    """`value` in the list's own spelling when the list has it (any case,
    any spacing) — so "pp" saved on an item reads PP, the same band on every
    paper as the other PP items. Anything else comes back trimmed."""
    if value is None:
        return None
    text = re.sub(r"\s+", " ", str(value)).strip()
    for v in get_list(db, key):
        if v.lower() == text.lower():
            return v
    return text


def remember(db: Session, key: str, value) -> None:
    """A Group or packaging type an item was saved with, joined onto its list
    when the list has been saved and does not have it yet — so an item added
    from the master workbook, or through the API, still shows up under Setup
    → Additional settings, and in every dropdown that reads the list. A list
    never saved is worked out from the items anyway. Does not commit."""
    text = re.sub(r"\s+", " ", str(value or "")).strip()
    row = _row(db, key)
    if not text or row is None:
        return
    values = clean_list((row.value or {}).get("values", []))
    if any(v.lower() == text.lower() for v in values):
        return
    row.value = {**(row.value or {}), "values": clean_list(values + [text])}



# ---------- supplier commission (V-7.11.0, kept on the supplier since V-7.12.0) ----------
#
# The buying commission on a supplier's goods, in percent of the purchase
# value. Post Shipment → Costing charges it on every invoice line of that
# supplier; the price list adds it to the cost of a piece. It used to be a board
# under Setup → Additional settings; it is now Setup → Suppliers → Commission %
# (Supplier.commission_pct), and migrate.py carried the board over once. The
# board's reads and its PUT stay, reading and writing the suppliers' own figure,
# so nothing that called them breaks.

MAX_COMMISSION_PCT = 100.0


def clean_commission(rows, supplier_ids) -> list[dict]:
    """[{supplier_id, pct}] — suppliers that exist, each once (the first entry
    wins), a percentage from 0 to 100, in the order given."""
    out, seen = [], set()
    for r in (rows or [])[:MAX_ENTRIES]:
        if not isinstance(r, dict):
            continue
        sid = str(r.get("supplier_id") or "")
        try:
            pct = float(r.get("pct"))
        except (TypeError, ValueError):
            continue
        if sid not in supplier_ids or sid in seen or pct != pct or not 0 <= pct <= MAX_COMMISSION_PCT:
            continue
        seen.add(sid)
        out.append({"supplier_id": sid, "pct": round(pct, 4)})
    return out


def get_commission(db: Session) -> list[dict]:
    """The suppliers that carry a commission, each with its %."""
    return [{"supplier_id": s.id, "pct": float(s.commission_pct)}
            for s in sorted(_suppliers(db), key=lambda x: (x.code or "").lower())
            if s.commission_pct is not None]


def save_commission(db: Session, rows) -> list[dict]:
    """The whole board as it should stand: the suppliers named take their %,
    every other supplier none."""
    sups = _suppliers(db)
    board = {r["supplier_id"]: r["pct"] for r in clean_commission(rows, {s.id for s in sups})}
    for s in sups:
        s.commission_pct = board.get(s.id)
    db.commit()
    return get_commission(db)


def commission_map(db: Session) -> dict:
    """supplier id → commission %, for the suppliers that carry one."""
    return {r["supplier_id"]: r["pct"] for r in get_commission(db)}


def carton_map(db: Session) -> dict:
    """supplier id → whether its goods are costed with a carton (Setup →
    Suppliers → Cartons, V-7.12.0). Unset is Yes."""
    return {s.id: s.cartons is not False for s in _suppliers(db)}


# ---------- statutory details (V-7.12.0) ----------
#
# Setup → Statutory details: the exporter's own registration numbers, which
# every paper that names the exporter prints from here — PAN, GSTIN, IEC, the
# LUT with its date, the RCMC with its date, and the MSME (Udyam) number.
# Never saved, they are the numbers the papers have always carried.

STATUTORY_KEY = "statutory"
STATUTORY_FIELDS = ("pan", "gstin", "gstin_since", "iec", "lut_no", "lut_date", "rcmc_no", "rcmc_date", "msme_no")
STATUTORY_DEFAULTS = {
    "pan": "AVIPS4808H", "gstin": "27AVIPS4808H1Z8", "gstin_since": "20.01.2021", "iec": "AVIPS4808H",
    "lut_no": "", "lut_date": "", "rcmc_no": "", "rcmc_date": "", "msme_no": "",
}
MAX_STATUTORY_LEN = 80


def clean_statutory(body) -> dict:
    body = body if isinstance(body, dict) else {}
    out = {}
    for k in STATUTORY_FIELDS:
        v = body.get(k)
        v = "" if v is None else str(v)
        v = " ".join(v.replace("\x00", "").split())[:MAX_STATUTORY_LEN]
        if k in ("pan", "gstin", "iec"):
            v = v.upper()
        out[k] = v
    return out


def get_statutory(db: Session) -> dict:
    row = _row(db, STATUTORY_KEY)
    if row is None:
        return dict(STATUTORY_DEFAULTS)
    saved = (row.value or {}).get("values") or {}
    return {k: str(saved.get(k, STATUTORY_DEFAULTS[k]) or "") for k in STATUTORY_FIELDS}


def save_statutory(db: Session, body) -> dict:
    _save(db, STATUTORY_KEY, {"values": clean_statutory(body)})
    return get_statutory(db)
