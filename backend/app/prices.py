"""Dated prices — what Other Reports → Price list keeps (V-7.9.0).

Two lists share one history (models.PriceVersion):

  supplier   the purchase price (₹) and FOB ($) of every item, with its basis.
             The newest one in force is what the item master carries, so
             Setup, the documents and every screen read it as before.
  buyer      what one buyer is sold at: the supplier's price marked up by a
             margin, or figures typed for that buyer. With no buyer price an
             order is placed at the supplier's FOB, exactly as before.

Every save names the date its prices hold from. An order is placed at the
prices in force on the order's own date, so a price agreed in April and typed
in in June still prices an order back-dated to May, and an order back-dated to
March keeps March's. Nothing already on the book moves: each order line and
invoice line keeps the price it was placed or invoiced at (`freeze_snapshots`
first makes that true of the oldest lines, which kept no copy of their own) —
unless the save asks to apply the change to the orders placed from its date
(`reprice_orders`, V-7.10.2): those still open are restated at their own
date's prices; delivered boxes keep what they were invoiced at. The save may
also ask for the open orders dated before it (`apply_to_older`, V-7.18.1):
those take the prices in force on the change's date.
"""
import math
from datetime import datetime

from sqlalchemy import bindparam, text

from . import calc, models
from .timeutil import local_date

# A FOB saved on a buyer's price list and shown on the item too (V-7.18.5). It
# moves the item's own FOB, never the FOB another buyer has agreed, and is no
# new purchase price list.
MIRROR = "mirror"

FIELDS = ("unit_value", "value_mode", "unit_fob100", "fob_mode")
BASES = ("piece", "100", "custom")


def today_iso() -> str:
    return local_date(datetime.utcnow()).isoformat()


def round_to(x: float, places: int) -> float:
    """Half up, to `places` decimals — the same arithmetic the browser does
    (lib/prices.js · roundTo), so a margin worked out on screen is the figure
    that saves."""
    f = 10 ** places
    return math.floor(float(x or 0) * f + 0.5 + 1e-9) / f


def marked_up(base: dict, margin_pct: float) -> dict:
    """The supplier's price on a day, plus `margin_pct` percent — ₹ to the
    paisa, $ to four places, as the item form takes them."""
    k = 1 + float(margin_pct or 0) / 100
    return {
        "unit_value": round_to(base["unit_value"] * k, 2),
        "value_mode": base["value_mode"],
        "unit_fob100": round_to(base["unit_fob100"] * k, 4),
        "fob_mode": base["fob_mode"],
    }


def master_prices(item) -> dict:
    return {
        "unit_value": float(item.unit_value or 0),
        "value_mode": item.value_mode or "piece",
        "unit_fob100": float(item.unit_fob100 or 0),
        "fob_mode": item.fob_mode or "100",
    }


def _of(v, fallback: dict | None = None) -> dict:
    fb = fallback or {"unit_value": 0.0, "value_mode": "piece", "unit_fob100": 0.0, "fob_mode": "100"}
    return {
        "unit_value": fb["unit_value"] if v.unit_value is None else float(v.unit_value),
        "value_mode": v.value_mode or fb["value_mode"],
        "unit_fob100": fb["unit_fob100"] if v.unit_fob100 is None else float(v.unit_fob100),
        "fob_mode": v.fob_mode or fb["fob_mode"],
    }


def _key(v):
    return (v.effective or "", v.created_at or datetime.min, v.id or "")


def pick(versions, on: str | None = None):
    """The version in force on `on` (an ISO date): the latest active one dated
    on or before it. `None` asks for the newest of all."""
    best = None
    for v in versions:
        if not v.active or (on is not None and (v.effective or "") > on):
            continue
        if best is None or _key(v) > _key(best):
            best = v
    return best


def supplier_price(item, versions, on: str | None = None) -> dict:
    """The purchase price and FOB of `item` on `on`. An item never revised
    has no versions and reads its master, whatever the date."""
    v = pick(versions, on)
    return _of(v, master_prices(item)) if v is not None else master_prices(item)


def price_list_date(versions, on: str, value=None, field: str = "unit_value") -> str | None:
    """The date of the supplier price list an order line dated `on` is priced
    from: the version in force that day — or, when the line was repriced later
    (Setup → Items → apply to pending orders) and no longer matches it, the
    newest version carrying the line's figure. `field` is the figure matched:
    the purchase price (Purchase) or the FOB (Sales). None for an item never
    revised (its prices came in with the master and carry no date)."""
    def same(x):
        f = getattr(x, field, None)
        return f is not None and abs(float(f) - float(value)) <= 1e-9
    if field == "unit_value":
        versions = [x for x in versions if x.mode != MIRROR]
    v = pick(versions, on)
    if value is not None and (v is None or not same(v)):
        hits = [x for x in versions if x.active and same(x)]
        if hits:
            v = max(hits, key=_key)
    return (v.effective or None) if v is not None else None


def fob_list_date(sup_versions, buyer_versions, on: str, unit_fob100=None) -> str | None:
    """The date of our own price list — the FOB an order line was sold at
    (Sales heads its figures with it, V-7.10.0). Where the buyer has a price
    list in force that day it is that list's date; a margin over the supplier's
    price moves with the supplier's list too, so the later of the two. Without
    one the FOB is the supplier list's (Setup → Items, Price list)."""
    b = buyer_version(sup_versions or [], buyer_versions or [], on)
    if b is not None:
        days = [b.effective or ""]
        if b.mode != "manual":
            days.append(price_list_date(sup_versions, on) or "")
        return max(days) or None
    return price_list_date(sup_versions, on, unit_fob100, "unit_fob100")


def _same_fob(a, b) -> bool:
    fa, fb = a.unit_fob100, b.unit_fob100
    return ((fa is None) == (fb is None) and (fa is None or abs(float(fa) - float(fb)) <= 1e-9)
            and (a.fob_mode or "100") == (b.fob_mode or "100"))


def fob_change(sup_versions, on: str | None = None):
    """The supplier-list version in force on `on` that last moved the FOB:
    a save that changed only the purchase price does not count. None when
    the FOB never moved after the master's figure (V-7.18.1)."""
    live = sorted((v for v in sup_versions if v.active and (on is None or (v.effective or "") <= on)), key=_key)
    last, prev = None, None
    for v in live:
        if prev is None:
            last = v if v.mode != "baseline" else None
        elif v.mode != MIRROR and not _same_fob(v, prev):
            last = v
        prev = v
    return last


def buyer_version(sup_versions, buyer_versions, on: str | None = None):
    """The buyer's own price in force on `on`, or None. A typed buyer FOB
    gives way to a later FOB set on the supplier list or in Setup → Items:
    the newest dated FOB is the one an order takes (V-7.18.1). Before this,
    once the Price list had saved a buyer FOB, a FOB changed in Setup never
    reached that buyer's orders. A margin follows the supplier's price anyway."""
    v = pick(buyer_versions, on)
    if v is None or v.mode == "none":
        return None
    if v.mode == "manual":
        f = fob_change(sup_versions, on)
        if f is not None and _key(f) > _key(v):
            return None
    return v


def buyer_price(item, sup_versions, buyer_versions, on: str | None = None) -> dict | None:
    """What the buyer is sold `item` at on `on` — None when no buyer price is
    in force (the order then takes the supplier's FOB)."""
    v = buyer_version(sup_versions, buyer_versions, on)
    if v is None:
        return None
    base = supplier_price(item, sup_versions, on)
    if v.mode == "manual":
        return _of(v, base)
    return marked_up(base, v.margin_pct)


def _load(db, scope: str, item_ids, buyer_id: str | None = None) -> dict:
    ids = list({i for i in item_ids if i})
    if not ids:
        return {}
    q = db.query(models.PriceVersion).filter(models.PriceVersion.scope == scope,
                                             models.PriceVersion.item_id.in_(ids))
    if scope == "buyer":
        q = q.filter(models.PriceVersion.buyer_id == buyer_id)
    out: dict = {}
    for v in q.all():
        out.setdefault(v.item_id, []).append(v)
    return out


def order_prices(db, items_by_id: dict, buyer_id: str | None, on: str) -> dict:
    """item id → the four prices an order line dated `on` for `buyer_id` is
    placed at: the supplier's purchase price, and the buyer's FOB where the
    buyer has one (else the supplier's). Two queries, whatever the count."""
    ids = list(items_by_id)
    sup = _load(db, "supplier", ids)
    buy = _load(db, "buyer", ids, buyer_id) if buyer_id else {}
    out = {}
    for iid, it in items_by_id.items():
        s = supplier_price(it, sup.get(iid, []), on)
        b = buyer_price(it, sup.get(iid, []), buy.get(iid, []), on) if buyer_id else None
        out[iid] = {
            "unit_value": s["unit_value"], "value_mode": s["value_mode"],
            "unit_fob100": b["unit_fob100"] if b else s["unit_fob100"],
            "fob_mode": b["fob_mode"] if b else s["fob_mode"],
        }
    return out


def differs(target: dict, snapshot) -> bool:
    """True when a line's agreed prices are not `target` (calc.prices_of reads
    the snapshot the way the documents do)."""
    get = (lambda f: snapshot.get(f)) if isinstance(snapshot, dict) else (lambda f: getattr(snapshot, f, None))
    uv, uf = get("unit_value"), get("unit_fob100")
    return (
        uv is None or abs(float(uv) - target["unit_value"]) > 1e-9
        or uf is None or abs(float(uf) - target["unit_fob100"]) > 1e-9
        or (get("value_mode") or "piece") != target["value_mode"]
        or (get("fob_mode") or "100") != target["fob_mode"]
    )


# ---------------------------------------------------------------------------
# Keeping what is already on the book where it is
# ---------------------------------------------------------------------------
def freeze_snapshots(db, item_ids) -> None:
    """Before an item master price moves: give every order line and invoice
    line of these items that kept no price of its own (rows from before the
    snapshot columns, which read the master) the figures it reads today.

    Without this an invoice raised in 2025 would quietly reprint at the new
    price. One statement per table, whatever the number of items."""
    ids = list({i for i in item_ids if i})
    if not ids:
        return
    for table in ("po_lines", "invoice_lines"):
        sub = lambda col: f"(SELECT i.{col} FROM items i WHERE i.id = {table}.item_id)"  # noqa: E731
        stmt = text(f"""
            UPDATE {table} SET
              unit_value = CASE WHEN unit_value IS NULL THEN COALESCE({sub('unit_value')}, 0) ELSE unit_value END,
              value_mode = CASE WHEN value_mode IS NULL OR value_mode = ''
                                THEN COALESCE(NULLIF({sub('value_mode')}, ''), 'piece') ELSE value_mode END,
              unit_fob100 = CASE WHEN unit_fob100 IS NULL THEN COALESCE({sub('unit_fob100')}, 0) ELSE unit_fob100 END,
              fob_mode = CASE WHEN fob_mode IS NULL OR fob_mode = ''
                              THEN COALESCE(NULLIF({sub('fob_mode')}, ''), '100') ELSE fob_mode END
            WHERE item_id IN :ids
              AND (unit_value IS NULL OR value_mode IS NULL OR value_mode = ''
                   OR unit_fob100 IS NULL OR fob_mode IS NULL OR fob_mode = '')
        """).bindparams(bindparam("ids", expanding=True))
        db.execute(stmt, {"ids": ids})


def ensure_baselines(db, items: list, versions_by_item: dict, who: str = "") -> None:
    """An item's first revision is preceded by what the master said until then,
    so "go back" can always reach the original figures."""
    now = datetime.utcnow()
    for it in items:
        if versions_by_item.get(it.id):
            continue
        p = master_prices(it)
        v = models.PriceVersion(
            scope="supplier", item_id=it.id, effective="", mode="baseline", active=True,
            created_at=it.price_set_at or now, created_by=who or "Item master",
            **p,
        )
        db.add(v)
        versions_by_item[it.id] = [v]


def mirror_fobs(db, revision, changes, day: str, now, who: str) -> tuple:
    """Carry FOBs just saved for one buyer onto the items themselves, so Setup →
    Items shows the figure the price list does (V-7.18.5). `changes` is
    [(item, prices)]. Filed under the buyer's own save, so withdrawing that
    takes both back. An item with a later price of its own keeps it. Returns the
    items moved and the items that kept a later price; the caller refreshes the
    masters and says which were kept."""
    ids = [it.id for it, _ in changes]
    versions = _load(db, "supplier", ids)
    todo, kept = [], []
    for it, new in changes:
        vs = versions.get(it.id, [])
        if any(v.active and (v.effective or "") > day for v in vs):
            if abs((it.unit_fob100 or 0) - new["unit_fob100"]) > 1e-9:
                kept.append(it.id)
            continue
        was = supplier_price(it, vs, day)
        if abs(was["unit_fob100"] - new["unit_fob100"]) < 1e-9 and was["fob_mode"] == new["fob_mode"]:
            continue
        todo.append((it, {**was, "unit_fob100": new["unit_fob100"], "fob_mode": new["fob_mode"]}))
    if not todo:
        return [], kept
    freeze_snapshots(db, [it.id for it, _ in todo])
    ensure_baselines(db, [it for it, _ in todo], versions)
    for it, p in todo:
        db.add(models.PriceVersion(revision_id=revision.id, scope="supplier", item_id=it.id, effective=day,
                                   mode=MIRROR, active=True, created_at=now, created_by=who, **p))
    return [it.id for it, _ in todo], kept


def refresh_masters(db, item_ids) -> None:
    """Write the supplier price now in force back onto the item master — one
    statement, whatever the number of items (each query is a round trip to
    the hosted database)."""
    ids = list({i for i in item_ids if i})
    if not ids:
        return
    db.flush()
    pick_sql = ("(SELECT v.{col} FROM price_versions v WHERE v.item_id = items.id AND v.scope = 'supplier' "
                "AND v.active = :yes ORDER BY v.effective DESC, v.created_at DESC, v.id DESC LIMIT 1)")
    cols = {c: pick_sql.format(col=c) for c in FIELDS}
    cols["price_from"] = pick_sql.format(col="effective")
    cols["price_set_at"] = pick_sql.format(col="created_at")
    sets = ",\n".join(f"{c} = {s}" for c, s in cols.items() if c not in ("price_from", "price_set_at"))
    # The baseline holds no date of its own: back to it, the item reads as
    # never revised.
    sets += (f",\nprice_from = NULLIF({cols['price_from']}, '')"
             f",\nprice_set_at = CASE WHEN {pick_sql.format(col='mode')} = 'baseline' THEN NULL ELSE {cols['price_set_at']} END")
    stmt = text(f"""
        UPDATE items SET {sets}
        WHERE id IN :ids AND EXISTS (SELECT 1 FROM price_versions v WHERE v.item_id = items.id
                                     AND v.scope = 'supplier' AND v.active = :yes)
    """).bindparams(bindparam("ids", expanding=True))
    db.execute(stmt, {"ids": ids, "yes": True})
    db.expire_all()


def record_setup_change(db, item, before: dict, after: dict, since: str, who: str, your_ref: str = "") -> None:
    """A price changed in Setup → Items is a revision too, holding from
    `since`, so the price list and its history never disagree with the
    master — which then reads whatever is in force (refresh_masters)."""
    versions = _load(db, "supplier", [item.id]).get(item.id, [])
    if not versions:
        db.add(models.PriceVersion(
            scope="supplier", item_id=item.id, effective="", mode="baseline", active=True,
            created_at=item.price_set_at or datetime.utcnow(), created_by="Item master", **before,
        ))
    now = datetime.utcnow()
    rev = models.PriceRevision(scope="supplier", effective=since, note="Setup → Items",
                               your_ref=(your_ref or "").strip(), created_at=now, created_by=who)
    db.add(rev)
    db.flush()
    db.add(models.PriceVersion(
        revision_id=rev.id, scope="supplier", item_id=item.id, effective=since, mode="set", active=True,
        created_at=now, created_by=who, **after,
    ))
    refresh_masters(db, [item.id])


def supplier_refs(db) -> list[dict]:
    """Every "Your Ref" given with a supplier rate change, against each supplier
    whose prices it moved and the day it holds from (V-7.10.1). A withdrawn
    change no longer counts. The supplier PO prints the latest one dated on or
    before the order."""
    revs = db.query(models.PriceRevision).filter(models.PriceRevision.scope == "supplier",
                                                 models.PriceRevision.your_ref.isnot(None),
                                                 models.PriceRevision.your_ref != "").all()
    if not revs:
        return []
    ids = [r.id for r in revs]
    rows = (db.query(models.PriceVersion.revision_id, models.Item.supplier_id)
            .join(models.Item, models.Item.id == models.PriceVersion.item_id)
            .filter(models.PriceVersion.revision_id.in_(ids), models.PriceVersion.active.is_(True)).all())
    sups: dict = {}
    for rid, sid in rows:
        if sid:
            sups.setdefault(rid, set()).add(sid)
    out = []
    for r in revs:
        for sid in sorted(sups.get(r.id, ())):
            out.append({"supplier_id": sid, "effective": r.effective, "your_ref": r.your_ref,
                        "created_at": r.created_at.isoformat() if r.created_at else ""})
    return sorted(out, key=lambda x: (x["supplier_id"], x["effective"], x["created_at"]))


# ---------------------------------------------------------------------------
# Carrying a new price onto orders already placed (V-7.10.2)
# ---------------------------------------------------------------------------
def pending_lines(db) -> dict:
    """line id → boxes still outstanding, by the same FIFO ledger the packing
    screen allocates against. A line with nothing outstanding is delivered:
    its invoices, customs papers and bank documents must not move."""
    items = {i.id: i for i in db.query(models.Item).all()}
    ledger = calc.compute_ledger(db.query(models.PurchaseOrderLine).all(),
                                 db.query(models.Invoice).all(), items)
    return {d["line_id"]: d["remaining"] for b in ledger.values() for d in b["demands"] if d["remaining"] > 0}


def _reach(db, item_ids, since: str | None, buyer_id: str | None = None):
    """The order lines a price change reaches: still open, of these items, dated
    on or after `since` (every open one when None), of `buyer_id` when given."""
    ids = {i for i in item_ids if i}
    if not ids:
        return [], {}
    open_ = pending_lines(db)
    q = db.query(models.PurchaseOrderLine).filter(models.PurchaseOrderLine.item_id.in_(list(ids)))
    if buyer_id:
        q = q.filter(models.PurchaseOrderLine.buyer_id == buyer_id)
    rows = [r for r in q.all() if r.id in open_ and (since is None or (r.date or "") >= since)]
    return rows, open_


def _reach_both(db, item_ids, since, buyer_id=None, supplier_item_ids=()):
    """`item_ids` reach `buyer_id`'s orders (every buyer's when None);
    `supplier_item_ids` — a new purchase price on the unified price list
    (V-7.11.0) — reach every buyer's."""
    rows, open_ = _reach(db, item_ids, since, buyer_id)
    if supplier_item_ids:
        more, open2 = _reach(db, supplier_item_ids, since, None)
        open_ = {**open_, **open2}
        seen = {r.id for r in rows}
        rows = rows + [r for r in more if r.id not in seen]
    return rows, open_


def orders_reached(db, item_ids, since: str | None, buyer_id: str | None = None,
                   supplier_item_ids=()) -> dict:
    """What the "apply to orders" tick shows before saving: each open order a
    change dated `since` reaches, with its date, lines and boxes outstanding —
    and how many open orders of these items are older and keep their price."""
    rows, open_ = _reach_both(db, item_ids, since, buyer_id, supplier_item_ids)
    by_po: dict = {}
    for r in rows:
        e = by_po.setdefault(r.po, {"po": r.po, "date": r.date, "lines": 0, "boxes": 0})
        e["lines"] += 1
        e["boxes"] += open_.get(r.id, 0)
        e["date"] = min(e["date"], r.date)
    older, open_all = _reach_both(db, item_ids, None, buyer_id, supplier_item_ids)
    old_by_po: dict = {}
    for r in older:
        if since and (r.date or "") < since:
            e = old_by_po.setdefault(r.po, {"po": r.po, "date": r.date, "lines": 0, "boxes": 0})
            e["lines"] += 1
            e["boxes"] += open_all.get(r.id, 0)
            e["date"] = min(e["date"], r.date)
    pos = sorted(by_po.values(), key=lambda e: (e["date"], e["po"]))
    # The open orders dated before `since`: they keep their price unless the
    # save also says `apply_to_older` (V-7.18.1).
    older_list = sorted(old_by_po.values(), key=lambda e: (e["date"], e["po"]))
    return {"pos": pos, "lines": sum(e["lines"] for e in pos), "boxes": sum(e["boxes"] for e in pos),
            "older_pos": sorted(old_by_po), "older": older_list,
            "older_boxes": sum(e["boxes"] for e in older_list)}


def reprice_orders(db, item_ids, since: str | None, buyer_id: str | None = None,
                   on_line_date: bool = True, older: bool = False) -> dict:
    """Restate the open order lines a price change reaches at the prices the
    lists now give them: each at the prices in force on its own date (or today,
    `on_line_date=False`, the older Setup behaviour). With `older` the open
    lines dated before `since` move too, to the prices in force on `since` —
    the change itself (V-7.18.1). Lines already right are left alone; delivered
    lines are never touched. Does not commit."""
    rows, _ = _reach(db, item_ids, None if older else since, buyer_id)
    if not rows:
        return {"updated": 0, "pos": []}
    items = {i.id: i for i in db.query(models.Item).filter(
        models.Item.id.in_(list({r.item_id for r in rows}))).all()}
    sup = _load(db, "supplier", list(items))
    buy = {b: _load(db, "buyer", list(items), b) for b in {r.buyer_id for r in rows if r.buyer_id}}
    today = today_iso()
    updated, pos = 0, set()
    for r in rows:
        it = items.get(r.item_id)
        if not it:
            continue
        on = r.date if on_line_date else today
        if since and (on or "") < since:
            on = since
        s = supplier_price(it, sup.get(it.id, []), on)
        b = buyer_price(it, sup.get(it.id, []), buy.get(r.buyer_id, {}).get(it.id, []), on) if r.buyer_id else None
        t = {"unit_value": s["unit_value"], "value_mode": s["value_mode"],
             "unit_fob100": b["unit_fob100"] if b else s["unit_fob100"],
             "fob_mode": b["fob_mode"] if b else s["fob_mode"]}
        if not differs(t, r):
            continue
        r.unit_value, r.value_mode = t["unit_value"], t["value_mode"]
        r.unit_fob100, r.fob_mode = t["unit_fob100"], t["fob_mode"]
        updated += 1
        pos.add(r.po)
    return {"updated": updated, "pos": sorted(pos)}

