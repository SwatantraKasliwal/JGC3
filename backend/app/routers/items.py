from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import require, active_user
from .. import models, schemas, calc, options, prices as P

router = APIRouter(prefix="/api/items", tags=["items"])

# Masters are reference data every page reads; only Setup may change them.
_read = active_user
_write = require("setup.items")


def _out(obj: models.Item) -> schemas.Item:
    """Attach the quantity-independent derived figure so the UI never has to
    re-implement the sticker rules."""
    row = schemas.Item.model_validate(obj)
    row.stickers_per_box = calc.stickers_per_box(obj)
    return row


def _like(q: str) -> str:
    """A LIKE pattern for what was typed, its own % and _ taken literally."""
    t = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{t}%"


def _closeness(it: models.Item, q: str) -> int:
    """0 the code typed in full, 1 a code starting with it, 2 a code holding
    it, 3 anything else — so the item asked for is at the top of the list."""
    want = "".join(q.split()).lower()
    codes = ["".join(str(c or "").split()).lower() for c in (it.gd, it.code, it.oswin, it.gl)]
    if want in codes:
        return 0
    if any(c.startswith(want) for c in codes):
        return 1
    return 2 if any(want in c for c in codes) else 3


@router.get("", response_model=list[schemas.Item], dependencies=[Depends(_read)])
def list_items(
    db: Session = Depends(get_db),
    supplier_id: str | None = Query(None, description="Only this supplier's range"),
    group: str | None = Query(None, description="Only this Group (Setup → Additional settings → Groups & order)"),
    q: str | None = Query(None, description="Match code, GD, OSWIN, description or barcode"),
):
    """The full item master, 285 rows out of the client's workbook.

    Filters are applied in SQL so the Setup table and the order screen can
    stay responsive on the whole range; with no filter the entire master is
    returned, ordered the way the workbook groups it."""
    query = db.query(models.Item)
    if supplier_id:
        query = query.filter(models.Item.supplier_id == supplier_id)
    if group:
        query = query.filter(models.Item.product_group == group)
    if q and q.strip():
        like = _like(q)
        squeezed = _like("".join(q.split()))
        # Searching "hansa" should find that supplier's range, not nothing —
        # so a supplier's code or name matches its items too.
        sup_ids = [s.id for s in db.query(models.Supplier).filter(or_(
            models.Supplier.code.ilike(like, escape="\\"), models.Supplier.name.ilike(like, escape="\\"),
        )).all()]
        # The item itself first: its codes ("PP 1515" finds PP1515), description,
        # bar code, HSN, Group or supplier. Its size band only when nothing else
        # matches — "Demo" used to bring every pipe whose
        # size band is called "… (demo)" ahead of the Demo items (V-7.18.5).
        has = lambda c, pat=like: c.ilike(pat, escape="\\")  # noqa: E731
        codes = (models.Item.code, models.Item.gd, models.Item.oswin, models.Item.gl)
        own = [has(c) for c in codes] + [has(func.replace(c, " ", ""), squeezed) for c in codes]
        own += [has(c) for c in (models.Item.description, models.Item.barcode, models.Item.hsn, models.Item.product_group)]
        if sup_ids:
            own.append(models.Item.supplier_id.in_(sup_ids))
        mine = query.filter(or_(*own))
        query = mine if mine.first() is not None else query.filter(has(models.Item.group))
    rows = query.order_by(models.Item.group, models.Item.gd, models.Item.code).all()
    # The order every list is read in: Setup → Additional settings → Groups &
    # order (group, sub-group, supplier, then size or code).
    rank = options.item_rank(db)
    rows.sort(key=(lambda it: (_closeness(it, q), rank(it))) if q and q.strip() else rank)
    return [_out(r) for r in rows]


@router.get("/grouped", dependencies=[Depends(_read)])
def grouped_items(
    db: Session = Depends(get_db),
    supplier_id: str | None = None,
    group: str | None = None,
    q: str | None = None,
):
    """The master keyed the way an order is placed: one product, then the
    suppliers who make it.

    The workbook keeps a sheet per supplier, so the same GD code appears once
    per supplier that supplies it. Order entry asks "how many pieces, from
    which supplier?", so the rows are folded back together here — one entry
    per GD code carrying a variant per supplier.
    """
    rows = list_items(db=db, supplier_id=supplier_id, group=group, q=q)
    groups: dict = {}
    for it in rows:
        key = (it.gd or it.code).strip().upper()
        g = groups.setdefault(key, {
            "key": key, "gd": it.gd or it.code, "code": it.code,
            "description": it.description, "group": it.group, "product_group": it.product_group,
            "uom": it.uom, "packing": it.packing, "variants": [],
        })
        g["variants"].append({
            "item_id": it.id, "supplier_id": it.supplier_id, "code": it.code,
            "packing": it.packing, "uom": it.uom, "volume": it.volume,
            "unit_value": it.unit_value, "unit_fob100": it.unit_fob100,
            "fob_mode": it.fob_mode, "source_sheet": it.source_sheet,
        })
        if not g["description"] and it.description:
            g["description"] = it.description
    out = list(groups.values())
    for g in out:
        # One packing figure is shown per product; flag it when the suppliers
        # box the same code differently so nobody assumes they match.
        packs = {v["packing"] for v in g["variants"]}
        g["mixed_packing"] = len(packs) > 1
    # Searched for, the nearest code comes first, as in the item table.
    near = {(it.gd or it.code).strip().upper(): 9 for it in rows}
    if q and q.strip():
        for it in rows:
            k = (it.gd or it.code).strip().upper()
            near[k] = min(near[k], _closeness(it, q))
    out.sort(key=lambda g: (near[g["key"]], g["gd"]))
    return out


@router.get("/groups", dependencies=[Depends(_read)])
def item_groups(db: Session = Depends(get_db)):
    """Each Group with how many items are in it (Setup → Additional settings →
    Groups, V-7.12.2): PP Extruded Pipes – BST, M/F, PP Moulded Fittings, …
    in the list's own order, then any an item holds that the list has not."""
    counts: dict[str, int] = {}
    for (pg,) in db.query(models.Item.product_group).all():
        key = " ".join(str(pg or "").split())
        counts[key] = counts.get(key, 0) + 1
    order = {v.lower(): n for n, v in enumerate(options.get_list(db, "product_groups"))}
    return [{"group": g, "count": c}
            for g, c in sorted(counts.items(), key=lambda kv: (not kv[0], order.get(kv[0].lower(), len(order)), kv[0].lower()))]


def _supplier_text(db: Session, supplier_id) -> str:
    sup = db.get(models.Supplier, supplier_id) if supplier_id else None
    return f"{sup.code or ''} {sup.name or ''}" if sup is not None else ""


@router.post("", response_model=schemas.Item, status_code=201, dependencies=[Depends(_write)])
def create_item(body: schemas.ItemCreate, db: Session = Depends(get_db)):
    data = body.model_dump()
    for key, field in (("product_groups", "product_group"), ("packaging_types", "packaging_type")):
        if data.get(field) is not None:
            data[field] = options.canon(db, key, data[field])
    # No Group picked: the one its supplier's range is in (V-7.12.2).
    if not data.get("product_group"):
        data["product_group"] = calc.default_product_group(
            _supplier_text(db, data.get("supplier_id")), data.get("group"), data.get("code") or data.get("gd"),
            data.get("sticker_rule"))
    # A Kiran, VP or Hansa item fills a container at 500 boxes unless told
    # otherwise (V-7.12.0); an Oswin item at its own figure off their sheet,
    # found by its GD code (V-7.15.0). Blank and 0 both mean "not told".
    if not data.get("boxes_per_container") and data.get("supplier_id"):
        sup_text = _supplier_text(db, data["supplier_id"])
        if sup_text:
            data["boxes_per_container"] = (calc.default_boxes(sup_text, data.get("gd"), data.get("code"))
                                           or data.get("boxes_per_container"))
    obj = models.Item(**data)
    db.add(obj)
    # Its Group and packaging join their lists if they are new (V-7.10.2).
    options.remember(db, "product_groups", obj.product_group)
    options.remember(db, "packaging_types", obj.packaging_type)
    db.commit()
    db.refresh(obj)
    return _out(obj)


@router.put("/{iid}", response_model=schemas.Item)
def update_item(iid: str, body: schemas.ItemUpdate, db: Session = Depends(get_db),
                user: models.User = Depends(_write)):
    obj = db.get(models.Item, iid)
    if not obj:
        raise HTTPException(404, "Item not found")
    before = P.master_prices(obj)
    edits = schemas.changes(body, schemas.Item)
    # A Group or packaging type typed in another case reads as the list has it.
    for key, field in (("product_groups", "product_group"), ("packaging_types", "packaging_type")):
        if edits.get(field) is not None:
            edits[field] = options.canon(db, key, edits[field])
    since = edits.pop("price_from", None) or P.today_iso()
    your_ref = edits.pop("price_ref", None) or ""
    edits.pop("price_set_at", None)
    after = {**before, **{k: edits[k] for k in P.FIELDS if k in edits}}
    after = {"unit_value": float(after["unit_value"] or 0), "value_mode": after["value_mode"] or "piece",
             "unit_fob100": float(after["unit_fob100"] or 0), "fob_mode": after["fob_mode"] or "100"}
    moved = any((abs(after[k] - before[k]) > 1e-9) if k in ("unit_value", "unit_fob100") else after[k] != before[k]
                for k in P.FIELDS)
    if moved:
        if since > P.today_iso():
            raise HTTPException(422, "The new price cannot hold from a day still to come — pick today or an earlier date.")
        if obj.price_from and since < obj.price_from:
            raise HTTPException(422, f"This item's price has held from {obj.price_from[8:10]}/{obj.price_from[5:7]}/{obj.price_from[:4]} — "
                                     "a change here holds from that day or later. An earlier price goes in on Other Reports → Price list.")
        # Lines too old to have kept a price of their own read the master:
        # they keep the figure they have printed until now.
        P.freeze_snapshots(db, [iid])
    for k, v in edits.items():
        if k not in P.FIELDS:
            setattr(obj, k, v)
    if "product_group" in edits:
        options.remember(db, "product_groups", obj.product_group)
    if "packaging_type" in edits:
        options.remember(db, "packaging_types", obj.packaging_type)
    if moved:
        # A price changed here is a revision on the price list, from `since`.
        P.record_setup_change(db, obj, before, after, since, (user.name or user.email or "").strip(), your_ref)
    db.commit()
    db.refresh(obj)
    return _out(obj)


@router.delete("/{iid}", status_code=204, dependencies=[Depends(_write)])
def delete_item(iid: str, db: Session = Depends(get_db)):
    obj = db.get(models.Item, iid)
    if not obj:
        return None
    # Deleting an item that an order or a packed invoice points at would break
    # that history — say so instead of letting the foreign key fail.
    orders = db.query(models.PurchaseOrderLine).filter_by(item_id=iid).count()
    packed = db.query(models.InvoiceLine).filter_by(item_id=iid).count()
    if orders or packed:
        raise HTTPException(409, f"{obj.code} is used on {orders} order line(s) and "
                                 f"{packed} packing line(s) — it cannot be deleted.")
    # The margins it was costed at (Price list) go with it.
    db.query(models.PriceMargin).filter_by(item_id=iid).delete(synchronize_session=False)
    db.delete(obj)
    db.commit()
    return None
