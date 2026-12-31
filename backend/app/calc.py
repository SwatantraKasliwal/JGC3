"""Business logic — the authoritative computations for the export system.

Faithful Python port of the derivations proven in prototype-2: box counts,
FIFO allocation of packed boxes against the oldest open order, the dashboard
balance matrix (doc 39), the PO roll-up (with completed suppliers dropped),
item-wise order detail (doc 37), invoice serial ranges and the dispatch → ship
status lifecycle. All functions operate on ORM objects and return plain dicts.
"""
import json
import math
import re
from datetime import datetime
from functools import lru_cache
from pathlib import Path


def boxes_for(qty, packing) -> int:
    packing = packing or 1
    return math.ceil((qty or 0) / packing) if packing else 0


# ============================================================================
# Item ranges — which of the client's master sheets an item belongs to
# ============================================================================
# The master workbook keeps one sheet per supplier range: Oswin's pipes, VP's
# and Hansa's PP fittings, their nylon (GRN) fittings, Kiran. The order every
# list is read in is no longer the ranges' (Setup → Additional settings →
# Groups & order, V-7.12.3 — see `item_rank` further down); a range still says
# which of the supplier's own books a line belongs on (the papers' PP and GRN
# tabs, Oswin's OSWIN CODE column).
#
# A supplier none of those ranges belong to (one added under Setup →
# Suppliers since) is a range of its own, "sup:<supplier id>".
#
# Mirrored in frontend/src/lib/sequence.js; keep the two in step.
RANGES = ("Oswin", "VP-PP", "Hansa-PP", "Hansa-GRN", "VP-GRN", "Kiran")

_KNOWN_RANGES = {k.lower(): k for k in RANGES}

SUPPLIER_RANGE = "sup:"

# Nominal pipe sizes: the master writes a bore either in millimetres ("15") or
# in inches ('1/2"', '1-1/4"'), and both have to sort as the same 15, 32 …
_INCH_TO_MM = {0.5: 15, 0.75: 20, 1.0: 25, 1.25: 32, 1.5: 40, 2.0: 50,
               2.5: 65, 3.0: 80, 4.0: 100}


def _code_range(code: str, grn: bool = False) -> str:
    """The known range a supplier code names, or "" for any other supplier."""
    code = str(code or "").strip().lower()
    if code.startswith("oswin"):
        return "Oswin"
    if code.startswith("vp"):
        return "VP-GRN" if grn else "VP-PP"
    if code.startswith("hansa"):
        return "Hansa-GRN" if grn else "Hansa-PP"
    if code.startswith("kiran"):
        return "Kiran"
    return ""


def range_key(item, supplier="") -> str:
    """Which range an item belongs to.

    The sheet the row was imported from says it outright; an item added by
    hand since has no sheet, so its supplier and its sticker rule (GRN = the
    nylon range) decide instead. `supplier` is the Supplier itself (or just
    its code): one no known range belongs to is a range of its own."""
    sheet = str(getattr(item, "source_sheet", "") or "").strip().lower()
    if sheet in _KNOWN_RANGES:
        return _KNOWN_RANGES[sheet]
    code = supplier if isinstance(supplier, str) else getattr(supplier, "code", "")
    grn = str(getattr(item, "sticker_rule", "") or "").lower() == "grn"
    known = _code_range(code, grn)
    if known:
        return known
    sid = None if isinstance(supplier, str) else getattr(supplier, "id", None)
    return SUPPLIER_RANGE + sid if sid else ""


def _num(text) -> float | None:
    """The number a master field holds. "nan" and "inf" are words, not sizes —
    one NaN in a sort key leaves the whole list in no order at all."""
    try:
        n = float(str(text).strip())
    except (TypeError, ValueError):
        return None
    return n if math.isfinite(n) else None


def bore_mm(item) -> float:
    """The pipe's bore in millimetres, from its size — or, failing that, from
    the "15 MM (1/2")" its size band is named. Unknown sorts last."""
    raw = str(getattr(item, "size", "") or "").strip()
    n = _num(raw)
    if n is not None:
        return n
    m = re.match(r'^\s*(\d+)(?:\s*[-\s.]\s*(\d+)\s*/\s*(\d+)|\s*/\s*(\d+))?\s*(?:"|in|inch)', raw, re.I)
    if m:
        whole = float(m.group(1))
        if m.group(2):                       # 1-1/4"
            inches = whole + float(m.group(2)) / float(m.group(3))
        elif m.group(4):                     # 1/2"
            inches = whole / float(m.group(4))
        else:                                # 2"
            inches = whole
        return float(_INCH_TO_MM.get(round(inches, 2), round(inches * 25.4)))
    g = re.search(r"(\d+(?:\.\d+)?)\s*MM", str(getattr(item, "group", "") or ""), re.I)
    return float(g.group(1)) if g else 1e9


# A pipe's GD code spells out what it is: PE 25 24 is 25 MM by 24 inches, and a
# PH after it is the same pipe cut to a round metric length.
_PIPE_CODE = re.compile(r"^([A-Z]+)[\s-]*(\d{2})(\d{2})[\s-]*(PH)?$")


def pipe_length(item) -> tuple:
    """Where a pipe sits among those of its bore: (nominal length, the code it
    shares with its PH twin, 0 plain / 1 PH).

    The plain pipe leads and its PH twin follows. The length in the master
    cannot decide that: up to 25 MM the plain ones are cut to inches and the
    PH ones to a round metric figure (PE2524 is 610 mm, PE2524PH 600 mm), so
    the twin sorted ahead of its own plain pipe — while from 32 MM up both are
    the same and the code settled it. The inches in the code are the same for
    both. A code that does not read as a length (PFH-1905 is five metres), or
    does not agree with the master's to within a tenth, goes by the master."""
    length = _num(getattr(item, "length", "")) or 0.0
    gd = str(getattr(item, "gd", "") or getattr(item, "code", "") or "").strip().upper()
    m = _PIPE_CODE.match(gd)
    if not m:
        return (length, gd, 0)
    inches = int(m.group(3))
    stem = m.group(1) + m.group(2) + m.group(3)
    ph = 1 if m.group(4) else 0
    if length and abs(inches * 25.4 - length) > length / 10:
        return (length, stem, ph)
    return (inches * 25.0, stem, ph)


# ============================================================================
# Master 2A / 7A — one ordered item line, worked out exactly as Masters.xlsx
# ============================================================================
# The workbook keeps one sheet per supplier range and the ranges agree on
# everything except the barcode sticker total. Kiran / Hansa-PP / VP-PP:
#
#   L  boxes        = K / G                        pieces ÷ pieces-per-box
#   M  volume       = L * 0.06                     (0.06 m³/box is in the sheet)
#   Q  nett kgs     = O * L                        R  gross kgs = P * L
#   T  bg/box       = G / F      U  p/box = G      V  stickers  = (U + T) * 1.1
#   W  labels       = L * V                        Y  sheets = ROUNDUP(W / X)
#   AB purchase ₹   = K * AA                       AE FOB $  = K * AD / 100
#   AG RBI ref ₹    = AE * rate                    AF rate ₹ = AG / K
#
# Hansa-GRN / VP-GRN are the same with the sticker total rounded:
#   T  stickers     = ROUND(SUM(R:S) * 1.1, 0)
#
# Oswin (7A) counts stickers per piece rather than per bag, adds 5 % spoilage
# and prices FOB per piece, not per hundred:
#   M  boxes        = L / H        P volume = M * O   (per-item m³/box)
#   T  stickers     = S + R        U labels = M * T * 1.05
#   V  sheets       = ROUNDUP(U / 125)   (110 for the hydro-tube block)
#   Y  purchase ₹   = X * L        AB FOB $ = L * AA
#
# The workbook also has per-row exceptions inside a range — VP-PP rows 9-11
# round like the GRN sheets, two rows multiply by 1 instead of 1.1, one Oswin
# row types its total in by hand. So the three knobs that actually vary are
# stored per item (`sticker_mult`, `sticker_round`, `stickers_fixed`) and
# `sticker_rule` is kept only to say which range a row came from.
# ============================================================================

STICKER_RULES = ("pp", "grn", "oswin")


def _round_half_up(x: float) -> float:
    """Excel ROUND(): halves go away from zero. Python's round() is banker's
    rounding and would disagree on exact halves — 3025 vs 3024 on GRC15."""
    return math.floor(x + 0.5) if x >= 0 else -math.floor(-x + 0.5)


def stickers_per_box(item) -> float:
    """Barcode stickers consumed by one box.

    A typed-in total (`stickers_fixed`) always wins — that is how the sheet
    overrides a row. Otherwise bag + piece stickers are scaled and, on the
    ranges that do so, rounded.
    """
    fixed = float(getattr(item, "stickers_fixed", 0) or 0)
    if fixed:
        return fixed
    base = float(item.bg_per_box or 0) + float(item.p_per_box or 0)
    mult = getattr(item, "sticker_mult", None)
    mult = 1.1 if mult is None else float(mult)
    total = base * mult
    return _round_half_up(total) if getattr(item, "sticker_round", False) else total


def prices_of(item, snapshot=None) -> dict:
    """The four price fields to work a line out with.

    A purchase-order line carries a snapshot of the prices the order was
    agreed at, so correcting an item in Setup does not silently restate an
    order already placed. A line written before snapshots existed — or one
    never given a price — has NULL there and falls back to the item master,
    which is exactly how the system behaved before.
    """
    def pick(field):
        if snapshot is None:
            return None
        return getattr(snapshot, field, None) if not isinstance(snapshot, dict) else snapshot.get(field)

    uv, vm = pick("unit_value"), pick("value_mode")
    uf, fm = pick("unit_fob100"), pick("fob_mode")
    return {
        "unit_value": float(item.unit_value or 0) if uv is None else float(uv or 0),
        "value_mode": (item.value_mode or "piece") if not vm else vm,
        "unit_fob100": float(item.unit_fob100 or 0) if uf is None else float(uf or 0),
        "fob_mode": (item.fob_mode or "100") if not fm else fm,
    }


def prices_differ(item, snapshot) -> bool:
    """True when a line's agreed prices no longer match the item master —
    i.e. the price was edited in Setup after the order was placed."""
    p = prices_of(item, snapshot)
    return (
        abs(p["unit_value"] - float(item.unit_value or 0)) > 1e-9
        or abs(p["unit_fob100"] - float(item.unit_fob100 or 0)) > 1e-9
        or p["value_mode"] != (item.value_mode or "piece")
        or p["fob_mode"] != (item.fob_mode or "100")
    )


def fob_usd(item, qty, prices=None) -> float:
    """FOB value of `qty`. `fob_mode` says what unit_fob100 is quoted in —
    per 100 pieces on the PP/GRN sheets, per piece (or metre) on Oswin."""
    p = prices or prices_of(item)
    unit = float(p["unit_fob100"] or 0)
    per_100 = (p["fob_mode"] or "100") == "100"
    return (qty or 0) * unit / 100 if per_100 else (qty or 0) * unit


def purchase_inr(item, qty, prices=None) -> float:
    """Purchase value of `qty`. `value_mode` mirrors `fob_mode`; every sheet
    in the current workbook quotes ₹ per piece (Oswin tubes: ₹ per metre)."""
    p = prices or prices_of(item)
    unit = float(p["unit_value"] or 0)
    return (qty or 0) * unit / 100 if (p["value_mode"] or "piece") == "100" else (qty or 0) * unit


def derive_line(item, qty, rbi=0.0, snapshot=None) -> dict:
    """Every derived figure of one master row, for `qty` pieces (or metres).

    `boxes_exact` is the workbook's own division and drives volume, weights
    and labels so the figures tally with Excel to the last decimal.
    `boxes` is that rounded up — you cannot ship 2.86 cartons — and is what
    packing, allocation and the balance register count in. `partial_box`
    flags the rows where the two differ so a short-filled carton is visible
    rather than silent.
    """
    qty = float(qty or 0)
    rbi = float(rbi or 0)
    packing = int(item.packing or 0)
    prices = prices_of(item, snapshot)

    boxes_exact = qty / packing if packing else 0.0
    boxes = math.ceil(boxes_exact) if boxes_exact else 0

    ttl = stickers_per_box(item)
    spoilage = float(getattr(item, "label_spoilage", 1.0) or 1.0)
    labels = boxes_exact * ttl * spoilage
    type_up = int(item.type_up or 0)
    sheets = math.ceil(labels / type_up) if type_up and labels else 0

    total_value_inr = purchase_inr(item, qty, prices)
    total_fob_usd = fob_usd(item, qty, prices)
    rbi_ref_inr = rbi * total_fob_usd

    return {
        "qty": qty,
        "uom": item.uom or "PCS",
        "rbi": rbi,
        "boxes_exact": boxes_exact,
        "boxes": boxes,
        "partial_box": abs(boxes - boxes_exact) > 1e-9,
        "vol_per_box": float(item.volume or 0),
        "vol_total": boxes_exact * float(item.volume or 0),
        "net_per_box": float(item.net_per_box or 0),
        "gross_per_box": float(item.gross_per_box or 0),
        "net_total": boxes_exact * float(item.net_per_box or 0),
        "gross_total": boxes_exact * float(item.gross_per_box or 0),
        "bg_per_box": float(item.bg_per_box or 0),
        "p_per_box": float(item.p_per_box or 0),
        "stickers_per_box": ttl,
        "label_spoilage": spoilage,
        "labels": labels,
        "type_up": type_up,
        "sheets": sheets,
        "unit_value": prices["unit_value"],
        "value_mode": prices["value_mode"],
        "total_value_inr": total_value_inr,
        "unit_fob": prices["unit_fob100"],
        "fob_mode": prices["fob_mode"],
        "total_fob_usd": total_fob_usd,
        # True when this line was agreed at a price the item no longer carries.
        "price_pinned": snapshot is not None and prices_differ(item, snapshot),
        "rbi_ref_inr": rbi_ref_inr,
        "rate": (rbi_ref_inr / qty) if qty else 0.0,
    }


def _serial(n: int) -> str:
    return str(max(0, int(n))).zfill(3)


def build_order_master(po, po_lines, items_by_id, rank=None) -> dict:
    """Master 2A — one buyer purchase order, item by item.

    The columns are the workbook's own: quantity, boxes, volume, nett and
    gross weight, barcode stickers and label sheets, purchase value, FOB and
    the RBI reference. Cartons are numbered straight through the order, so a
    line's serial range never overlaps the one before it.
    """
    rows_in = [r for r in po_lines if r.po == po and items_by_id.get(r.item_id)]
    # In the item sequence when one is given (see `item_rank`), else by GD code.
    rows_in.sort(key=(lambda r: rank(items_by_id[r.item_id])) if rank
                 else (lambda r: str(items_by_id[r.item_id].gd or "")))

    out, serial = [], 1
    for r in rows_in:
        it = items_by_id.get(r.item_id)
        if not it:
            continue
        d = derive_line(it, r.qty, r.rbi, snapshot=r)
        frm, to = serial, serial + d["boxes"] - 1
        serial += d["boxes"]
        out.append({
            "line_id": r.id, "item_id": it.id, "code": it.code, "gd": it.gd,
            "oswin": it.oswin, "gl": it.gl, "size": it.size, "length": it.length,
            "description": it.description, "barcode": it.barcode, "hsn": it.hsn,
            "packing": it.packing, "pack_unit": it.pack_unit,
            "supplier_id": it.supplier_id, "date": r.date, "buyer_id": r.buyer_id,
            # The packaging type chosen on this line, if any (V-7.10.2).
            "packaging": getattr(r, "packaging", None),
            "serial": f"{_serial(frm)}–{_serial(to)}" if d["boxes"] else "—",
            **d,
        })
    return {"po": po, "rows": out, "totals": _totals(out),
            "date": min((r.date for r in rows_in), default=None)}


def build_supplier_master(supplier_id, po_lines, items_by_id,
                          date_from=None, date_to=None, rank=None) -> dict:
    """Master 7A — what one supplier has to make, across every open order.

    Quantities for the same item on different purchase orders are added up
    and the orders listed together, because the supplier makes them in one
    run. Carton numbers are then allotted down the whole sheet.

    Two orders for the same item can have been agreed at different prices, so
    the money columns are summed line by line rather than re-derived from one
    unit price; the unit price shown is the latest order's.
    """
    groups: dict = {}
    for r in po_lines:
        it = items_by_id.get(r.item_id)
        if not it or it.supplier_id != supplier_id:
            continue
        if date_from and r.date < date_from:
            continue
        if date_to and r.date > date_to:
            continue
        g = groups.setdefault(it.id, {
            "it": it, "pos": [], "qty": 0, "rbi": r.rbi, "last": r,
            "value_inr": 0.0, "fob_usd": 0.0, "lines": 0,
        })
        if r.po not in g["pos"]:
            g["pos"].append(r.po)
        g["qty"] += (r.qty or 0)
        g["rbi"] = r.rbi          # the most recently seen rate for that item
        g["last"] = r
        g["lines"] += 1
        p = prices_of(it, r)
        g["value_inr"] += purchase_inr(it, r.qty, p)
        g["fob_usd"] += fob_usd(it, r.qty, p)

    out, serial = [], 1
    for g in sorted(groups.values(), key=(lambda x: rank(x["it"])) if rank
                    else (lambda x: str(x["it"].gd or x["it"].code))):
        it = g["it"]
        d = derive_line(it, g["qty"], g["rbi"], snapshot=g["last"])
        # Line-by-line money wins over the single-price derivation above.
        d["total_value_inr"] = g["value_inr"]
        d["total_fob_usd"] = g["fob_usd"]
        d["rbi_ref_inr"] = float(g["rbi"] or 0) * g["fob_usd"]
        d["rate"] = (d["rbi_ref_inr"] / d["qty"]) if d["qty"] else 0.0
        frm, to = serial, serial + d["boxes"] - 1
        serial += d["boxes"]
        out.append({
            "item_id": it.id, "code": it.code, "gd": it.gd, "oswin": it.oswin,
            "gl": it.gl, "size": it.size, "length": it.length,
            "description": it.description, "barcode": it.barcode, "hsn": it.hsn,
            "packing": it.packing, "pack_unit": it.pack_unit,
            "po": ", ".join(sorted(g["pos"])),
            "serial": f"{_serial(frm)}–{_serial(to)}" if d["boxes"] else "—",
            **d,
        })
    return {"supplier_id": supplier_id, "rows": out, "totals": _totals(out)}


_TOTAL_KEYS = ("qty", "boxes", "boxes_exact", "vol_total", "net_total", "gross_total",
               "labels", "sheets", "total_value_inr", "total_fob_usd", "rbi_ref_inr")


def _totals(rows: list) -> dict:
    return {k: sum(r.get(k) or 0 for r in rows) for k in _TOTAL_KEYS}


MASTER_FORMULAS = [
    ["Boxes", "Quantity ÷ pieces per box (rounded up for packing)"],
    ["Volume (m³)", "Boxes × volume per box"],
    ["Nett / Gross weight", "Boxes × nett (gross) kg per box"],
    ["Stickers per box", "( Bg per box + P per box ) × sticker multiplier"],
    ["Stickers per box · GRN range", "…rounded to a whole sticker"],
    ["Labels", "Boxes × stickers per box × label allowance (1.05 on Oswin)"],
    ["Sheets required", "RoundUp ( Labels ÷ labels per sheet )"],
    ["Purchase value (₹)", "Quantity × unit purchase price"],
    ["FOB value ($) · per 100 basis", "Quantity × unit FOB ÷ 100"],
    ["FOB value ($) · per piece basis", "Quantity × unit FOB"],
    ["RBI reference value (₹)", "RBI day rate × FOB value"],
    ["Rate (₹)", "RBI reference value ÷ Quantity"],
]


# ---------------- Invoice status lifecycle ----------------
def invoice_suppliers(inv) -> list:
    seen, out = set(), []
    for l in inv.lines:
        if l.supplier_id not in seen:
            seen.add(l.supplier_id)
            out.append(l.supplier_id)
    return out


def _vehicle_row_done(v) -> bool:
    return bool(v and v.get("vehicleNo") and v.get("source") and v.get("dest"))


def vehicle_done(inv) -> bool:
    if (inv.step_skip or {}).get("vehicle"):
        return True
    sups = invoice_suppliers(inv)
    v = inv.vehicles or {}
    return len(sups) > 0 and all(_vehicle_row_done(v.get(s)) for s in sups)


# ---------------- Mode of transport ----------------
# A shipment goes by sea (the default, and every invoice from before modes
# existed), by air, or by land. The mode decides what step 2 and step 3 of the
# shipment ask for and when they count as done: a sea shipment is "Ready to
# Ship" once its container and seal are in and "Shipped" with its BL; an air
# shipment once its airports are picked, and "Shipped" with its air waybill and
# flight. Land runs on the sea rules until a land document set is supplied.
# Mirrored in frontend/src/lib/modes.js — keep the two in step.
SHIP_MODES = ("water", "air", "land")
MAX_FLIGHTS = 6
MAX_SHIP_KEYS = 150
MAX_SHIP_TEXT = 2000


def ship_mode(ship) -> str:
    m = str((ship or {}).get("mode") or "").strip().lower()
    return m if m in SHIP_MODES else "water"


def _short(v, n: int) -> str:
    return re.sub(r"\s+", " ", str(v or "")).strip()[:n]


def clean_ship(ship) -> dict:
    """The `ship` block as it is stored: the mode one of SHIP_MODES (a stray
    value reads as sea rather than failing the save) and the flight legs a
    short list of {no, date}. Everything else is kept as typed."""
    if not isinstance(ship, dict):
        return {}
    # Every field is a short line of a paper: a runaway value is cut, not
    # stored — the documents print a few dozen characters of any of them.
    out = {}
    for k, v in list(ship.items())[:MAX_SHIP_KEYS]:
        out[str(k)[:40]] = v[:MAX_SHIP_TEXT] if isinstance(v, str) else v
    if "mode" in out:
        out["mode"] = ship_mode(out)
    if "flights" in out:
        legs = out.get("flights") if isinstance(out.get("flights"), list) else []
        out["flights"] = [
            {"no": _short(f.get("no"), 24), "date": _short(f.get("date"), 10)}
            for f in legs[:MAX_FLIGHTS] if isinstance(f, dict)
        ]
    return out


MAX_RATE = 1_000_000   # as schemas.Rate


def rate_of(v) -> float:
    """A ₹/$ rate as typed — number or text — or 0 when it is blank, not a
    number, not positive, or out of range."""
    try:
        n = float(v)
    except (TypeError, ValueError):
        return 0.0
    return n if math.isfinite(n) and 0 < n <= MAX_RATE else 0.0


def one_rate(rbi, ship, old_rbi=0.0, old_ship=None):
    """An invoice has one ₹/$ rate (V-7.18.3). It is asked in two places —
    `rbi` on record packing / Edit invoice and `ship.exRate` on the shipment
    details / 3-step shipment — and the papers once read only the second,
    falling back to a made-up 92.5, so a rate given on Edit invoice never
    reached them. Returns (rbi, ship) with the two in step: the one this save
    changed wins (`rbi` first when both did); a rate cleared or left out of
    the shipment block never wipes the invoice's rate — it is written back
    there. Unchanged on both sides, a pair that differs is left as stored: an
    older invoice keeps printing the rate its papers were issued at."""
    ship = dict(ship or {})
    new_rbi, new_ex = rate_of(rbi), rate_of(ship.get("exRate"))
    old_rbi, old_ex = rate_of(old_rbi), rate_of((old_ship or {}).get("exRate"))
    if new_rbi != old_rbi:
        rate = new_rbi
    elif new_ex and new_ex != old_ex:
        rate = new_ex
    elif new_rbi and not new_ex:
        rate = new_rbi
    else:
        if new_ex:
            ship["exRate"] = new_ex      # " 91.5 " typed → stored as the number
        return rbi, ship
    if rate:
        ship["exRate"] = rate
    else:
        ship.pop("exRate", None)
    return rate, ship


def has_flight(ship) -> bool:
    legs = (ship or {}).get("flights")
    return isinstance(legs, list) and any(isinstance(f, dict) and str(f.get("no") or "").strip() for f in legs)


def container_done(inv) -> bool:
    if (inv.step_skip or {}).get("container"):
        return True
    s = inv.ship or {}
    if ship_mode(s) == "air":
        return bool(s.get("pol") and s.get("pod"))
    return bool(s.get("container") and s.get("seal"))


def ship_step_done(inv) -> bool:
    if (inv.step_skip or {}).get("ship"):
        return True
    s = inv.ship or {}
    if ship_mode(s) == "air":
        return bool(s.get("awbNo") and s.get("awbDate") and s.get("airline") and has_flight(s))
    return bool(s.get("blNo") and s.get("blDate") and s.get("vessel"))


def invoice_status(inv) -> str:
    v, c, sh = vehicle_done(inv), container_done(inv), ship_step_done(inv)
    if v and c and sh:
        return "Shipped"
    if v and c:
        return "Ready to Ship"
    if v:
        return "Dispatched"
    return "Ready to dispatch"


# ---------------- Carton serials ----------------
# Each line's first carton number is allotted once, when the line joins the
# invoice, and stored on it (`serial_from`). Customs have the numbers from that
# moment, so they never move again: dropping an item the supplier could not
# send leaves its numbers unused (i1 = 1, i3 = 3 — not i3 = 2), and a line
# added later takes the numbers after the last one in use. Only changing the
# invoice's serial start moves them, all by the same amount, or an explicit
# "renumber", which allots them afresh.
def serial_base(inv) -> int:
    """The invoice's first carton number: its serial start, else the number in
    its shipping marks ("GDW 6001-…"), else 2001 — as the documents read it."""
    start = int(getattr(inv, "serial_start", 0) or 0)
    if start:
        return start
    m = re.search(r"(\d{3,})", str((getattr(inv, "ship", None) or {}).get("marks") or ""))
    return int(m.group(1)) if m else 2001


def line_serial_froms(lines, base: int) -> list:
    """Each line's first carton: the stored one, or — for a line that has none
    — the next number down the invoice, as it was always worked out."""
    out, nxt = [], base
    for l in lines:
        frm = l.serial_from if getattr(l, "serial_from", None) is not None else nxt
        out.append(frm)
        nxt = max(nxt, frm + int(l.boxes or 0))
    return out


def allot_serials(lines, base: int) -> int:
    """Number the lines straight through from `base`, in their order.
    Returns one past the last number given."""
    nxt = base
    for l in lines:
        l.serial_from = nxt
        nxt += int(l.boxes or 0)
    return nxt


def serial_next_of(inv) -> int:
    """One past the highest carton number the invoice has allotted."""
    base = serial_base(inv)
    ends = [f + int(l.boxes or 0) for l, f in zip(inv.lines, line_serial_froms(inv.lines, base))]
    return max([base, int(getattr(inv, "serial_next", 0) or 0)] + ends)


def lock_serials(lines, kept: dict, base: int, floor: int = 0) -> tuple:
    """Give each line its carton numbers, keeping the ones already allotted.

    `kept` maps item id → the first carton that line already has. Those lines
    keep it; a line new to the invoice takes the numbers from `floor` (one past
    the highest ever allotted) or past the highest now in use, whichever is
    later. Returns (clashes, next): the pairs of kept lines whose ranges now
    overlap — a line whose boxes grew into the next one's numbers, which the
    caller refuses — and one past the highest number now allotted.
    """
    locked = [l for l in lines if kept.get(l.item_id) is not None]
    for l in locked:
        l.serial_from = int(kept[l.item_id])
    spans = sorted(((l.serial_from, l.serial_from + int(l.boxes or 0) - 1, l)
                    for l in locked if int(l.boxes or 0) > 0), key=lambda x: (x[0], x[1]))
    clashes = [(a[2], b[2]) for a, b in zip(spans, spans[1:]) if b[0] <= a[1]]
    nxt = max([base, floor] + [l.serial_from + int(l.boxes or 0) for l in locked])
    for l in lines:
        if kept.get(l.item_id) is None:
            l.serial_from = nxt
            nxt += int(l.boxes or 0)
    return clashes, nxt


def invoice_serials(inv, items_by_id) -> list:
    froms = line_serial_froms(inv.lines, serial_base(inv))
    out = []
    for l, frm in zip(inv.lines, froms):
        boxes = int(l.boxes or 0)
        to = frm + boxes - 1
        out.append({
            "item_id": l.item_id,
            "supplier_id": l.supplier_id,
            "boxes": boxes,
            "from": frm,
            "to": to,
            "range": f"{frm}–{to}" if boxes else "—",
        })
    return out


# ---------------- Allocation ledger ----------------
# Boxes come off the order book two ways. FIFO: the oldest open order first.
# Custom PO: the packer names the orders on each line (`InvoiceLine.po_alloc`).
#
# Named boxes are given out first, whatever the invoice's date, and FIFO then
# walks what is left. Nothing else can decide who owns a named box: the save only
# accepts what the FIFO boxes left free, so taking it first leaves every FIFO
# invoice's trail as it was; and an invoice back-dated later cannot eat into it.
# Should a named order no longer have the room (its quantity was cut, it was
# deleted), the boxes it cannot take fall through to FIFO rather than vanish.
def compute_ledger(po_lines, invoices, items_by_id) -> dict:
    by_item: dict = {}
    for it_id, it in items_by_id.items():
        by_item[it_id] = {"item": it, "demands": []}
    for r in po_lines:
        it = items_by_id.get(r.item_id)
        if not it:
            continue
        ordered = boxes_for(r.qty, it.packing)
        by_item.setdefault(r.item_id, {"item": it, "demands": []})
        by_item[r.item_id]["demands"].append({
            "line_id": r.id, "line": r,
            "po": r.po, "date": r.date, "buyer_id": r.buyer_id, "qty": r.qty,
            "rbi": r.rbi, "ordered": ordered, "remaining": ordered, "allocated": 0,
            "invoices": set(), "cleared": {}, "supplier_id": it.supplier_id,
        })
    for b in by_item.values():
        # Oldest order first — and a stable tie-break, so two lines dated the
        # same day always allocate in the same sequence run after run.
        b["demands"].sort(key=lambda d: (d["date"], d["po"], d["line_id"]))
        b["excess"] = []

    # Invoices clear orders in the order they were packed. Two invoices dated
    # the same day are taken in the order they were entered, then by number —
    # a bare sort on the date left that to whatever order the database
    # returned them in, so which invoice "cleared" which order could change
    # between two reads of the same data.
    def _packed(inv):
        return (str(inv.date or ""), inv.created_at or datetime.min,
                str(inv.invoice_no or ""), str(inv.id or ""))

    def _clear(d, invoice_no, take):
        d["remaining"] -= take
        d["allocated"] += take
        d["invoices"].add(invoice_no)
        # The trail behind `allocated`: which invoice put how many boxes on
        # this order line. It is what lets a register kept by hand be
        # reconciled line by line against this one.
        d["cleared"][invoice_no] = d["cleared"].get(invoice_no, 0) + take

    ordered = sorted(invoices, key=_packed)
    receipts, pinned_any = [], False
    for inv in ordered:
        for l in inv.lines:
            left = int(l.boxes or 0)
            b = by_item.get(l.item_id)
            for pin in (getattr(l, "po_alloc", None) or []) if b else []:
                want = min(int(pin.get("boxes") or 0), left)
                for d in b["demands"]:
                    if want <= 0:
                        break
                    take = min(d["remaining"], want) if d["po"] == pin.get("po") else 0
                    if take > 0:
                        _clear(d, inv.invoice_no, take)
                        want -= take
                        left -= take
                        pinned_any = True
            receipts.append({"invoice_no": inv.invoice_no, "date": inv.date,
                             "item_id": l.item_id, "boxes": left})
    for rc in receipts:
        b = by_item.get(rc["item_id"])
        if not b:
            continue
        avail = rc["boxes"]
        for d in b["demands"]:
            if avail <= 0:
                break
            take = min(d["remaining"], avail)
            if take > 0:
                _clear(d, rc["invoice_no"], take)
                avail -= take
        if avail > 0:
            # Packed beyond everything on order for the item. Nothing is
            # invented to absorb it; it is reported, so it can be seen.
            b["excess"].append({"invoice_no": rc["invoice_no"], "date": rc["date"], "boxes": avail})
    if pinned_any:
        # Named boxes were given out first; the trail still reads oldest invoice
        # first, the way the boxes arrived.
        at = {inv.invoice_no: i for i, inv in reversed(list(enumerate(ordered)))}
        for b in by_item.values():
            for d in b["demands"]:
                d["cleared"] = dict(sorted(d["cleared"].items(), key=lambda kv: at.get(kv[0], 0)))
    return by_item


def invoice_po_legs(ledger) -> dict:
    """Invoice number → item id → the purchase orders that invoice's boxes
    cleared, oldest first: [{po, date, boxes}]. What the supplier papers
    (7 · Packing, 8 · Purchase, 9 · Sales) print in their PO column — the
    orders this delivery actually answers, not every order the item was ever on."""
    out: dict = {}
    for iid, b in ledger.items():
        for d in b["demands"]:
            for inv_no, boxes in (d.get("cleared") or {}).items():
                leg = {"po": d["po"], "date": d["date"], "boxes": boxes}
                # The packaging chosen on that order line, when one was (V-7.10.2).
                pack = getattr(d.get("line"), "packaging", None)
                if pack:
                    leg["packaging"] = pack
                out.setdefault(inv_no, {}).setdefault(iid, []).append(leg)
    return out


def open_by_po(ledger, item_ids=None) -> dict:
    """Item id → the orders still holding it, oldest first:
    [{po, date, buyer_id, open}]. An item no order holds has an empty list —
    so the caller can tell "nothing open" from "not asked about"."""
    out: dict = {}
    for iid in (ledger if item_ids is None else item_ids):
        rows: dict = {}
        for d in ledger.get(iid, {}).get("demands", []):
            if d["remaining"] <= 0:
                continue
            e = rows.setdefault(d["po"], {"po": d["po"], "date": d["date"],
                                          "buyer_id": d["buyer_id"], "open": 0, "packaging": None})
            e["open"] += d["remaining"]
            # The packaging chosen on that order (V-7.10.2) — its first line that names one.
            e["packaging"] = e["packaging"] or getattr(d.get("line"), "packaging", None)
        out[iid] = list(rows.values())
    return out


def pinned_demands(demands, pins) -> list:
    """An item's open demands cut down to the boxes a Custom PO line names on
    each, oldest first — what `invoiced_prices` prices that line against."""
    want: dict = {}
    for pin in pins or []:
        want[pin["po"]] = want.get(pin["po"], 0) + int(pin.get("boxes") or 0)
    out = []
    for d in demands:
        take = min(int(d.get("remaining") or 0), want.get(d["po"], 0))
        if take > 0:
            want[d["po"]] -= take
            out.append({**d, "remaining": take})
    return out


def cleared_list(demand) -> list:
    """A demand's allocation trail as [{invoice_no, boxes}], oldest invoice
    first the way the boxes arrived."""
    return [{"invoice_no": k, "boxes": v} for k, v in (demand.get("cleared") or {}).items()]


def _in_basis(value, mode, to) -> float:
    """A rate per piece or per 100 restated in the other basis."""
    if (mode == "100") == (to == "100"):
        return value
    return value * 100 if to == "100" else value / 100


def invoiced_prices(item, boxes, demands, spare=None) -> dict:
    """The prices to invoice `boxes` of `item` at.

    Boxes clear the oldest open order first, so the price they are invoiced at
    is the price those orders were agreed at — not whatever the item master
    says on the day the invoice is raised. Where a delivery spans two orders
    agreed at different prices, the unit price is the average weighted by the
    boxes each order takes, which makes the line total exactly the sum of the
    two parts — orders agreed in different bases (per piece, per 100) are first
    brought to the oldest order's (V-7.18.5). Boxes beyond anything on order
    are priced at `spare`, the price list on the invoice's date, or the item
    master when none is given.

    `demands` is the item's open demands, oldest first, each carrying the
    purchase-order line it came from — i.e. `compute_ledger(...)["demands"]`
    filtered to those still owing.
    """
    boxes = int(boxes or 0)
    base = spare or prices_of(item)
    if boxes <= 0:
        return dict(base)

    left = boxes
    val_sum = fob_sum = taken = 0.0
    modes = None
    for d in demands:
        if left <= 0:
            break
        take = min(int(d.get("remaining") or 0), left)
        if take <= 0:
            continue
        p = prices_of(item, d.get("line"))
        if modes is None:                      # the oldest order sets the basis
            modes = (p["value_mode"], p["fob_mode"])
        val_sum += take * _in_basis(p["unit_value"], p["value_mode"], modes[0])
        fob_sum += take * _in_basis(p["unit_fob100"], p["fob_mode"], modes[1])
        taken += take
        left -= take

    if not taken:
        return dict(base)

    vm, fm = modes
    # Anything over-packed beyond the order book is valued at today's price.
    if left > 0:
        val_sum += left * _in_basis(base["unit_value"], base["value_mode"], vm)
        fob_sum += left * _in_basis(base["unit_fob100"], base["fob_mode"], fm)
        taken += left

    return {
        "unit_value": val_sum / taken,
        "value_mode": vm,
        "unit_fob100": fob_sum / taken,
        "fob_mode": fm,
    }


def open_demands_by_item(po_lines, invoices, items_by_id) -> dict:
    """Item id → its still-open demands, oldest first. What the next packing
    will be allocated against."""
    ledger = compute_ledger(po_lines, invoices, items_by_id)
    return {
        iid: [d for d in b["demands"] if d["remaining"] > 0]
        for iid, b in ledger.items()
    }


def _po_dates(po_lines) -> dict:
    d = {}
    for r in po_lines:
        if r.po not in d or r.date < d[r.po]:
            d[r.po] = r.date
    return d


# ---------------- Dashboard matrix (doc 39) ----------------
RANGE_SPLIT = ("pp", "grn")


def item_range(item) -> str:
    """"grn" for the nylon (GRN) range, "pp" for everything else."""
    return "grn" if (getattr(item, "sticker_rule", "") or "").lower() == "grn" else "pp"


def build_balance_matrix(po_lines, invoices, items_by_id, suppliers, hidden_pos=None,
                         cntr_vol: float = 68.0) -> dict:
    """Balance orders, boxes and volume — suppliers down, purchase orders across.

    `hidden_pos` are orders somebody has cleared off the dashboard once they
    were fully delivered. They are hidden from this view only: the order, its
    lines and every report are untouched. The hiding also lasts only while the
    order stays empty — should boxes fall due on it again it comes straight
    back onto the board, rather than owing quietly off-screen.
    """
    ledger = compute_ledger(po_lines, invoices, items_by_id)
    po_date = _po_dates(po_lines)
    all_pos = sorted(po_date, key=lambda p: (po_date[p], p))

    # What each order still owes, so "nothing pending" is decided here rather
    # than by the browser reading a row of dashes.
    owed = {po: 0 for po in all_pos}
    for b in ledger.values():
        for d in b["demands"]:
            if d["remaining"] > 0 and d["po"] in owed:
                owed[d["po"]] += d["remaining"]

    asked = {str(x) for x in (hidden_pos or [])}
    hidden = [po for po in all_pos if po in asked and owed[po] <= 0]
    hidden_set = set(hidden)
    pos = [po for po in all_pos if po not in hidden_set]

    # Each cell also says how much of it is PP and how much GRN (the nylon
    # range) — the dashboard's simplified view (V-7.9.0). Everything that is
    # not GRN counts as PP: the PP fittings and Oswin's PP pipes.
    def cell():
        return {"boxes": 0, "vol": 0.0, "pp": {"boxes": 0, "vol": 0.0}, "grn": {"boxes": 0, "vol": 0.0}}

    def add(into, other):
        into["boxes"] += other["boxes"]
        into["vol"] += other["vol"]
        for k in RANGE_SPLIT:
            into[k]["boxes"] += other[k]["boxes"]
            into[k]["vol"] += other[k]["vol"]

    rows = []
    for s in suppliers:
        cells = {po: cell() for po in pos}
        for b in ledger.values():
            if b["item"].supplier_id != s.id:
                continue
            part = item_range(b["item"])
            for d in b["demands"]:
                if d["remaining"] > 0 and d["po"] in cells:
                    vol = d["remaining"] * (b["item"].volume or 0)
                    c = cells[d["po"]]
                    c["boxes"] += d["remaining"]
                    c["vol"] += vol
                    c[part]["boxes"] += d["remaining"]
                    c[part]["vol"] += vol
        tot = cell()
        for po in pos:
            add(tot, cells[po])
        if tot["boxes"] > 0:
            rows.append({
                "supplier": {"id": s.id, "code": s.code, "name": s.name},
                "cells": cells, "totBox": int(tot["boxes"]), "totVol": tot["vol"],
                "split": {k: tot[k] for k in RANGE_SPLIT},
            })

    totals = {"cells": {po: cell() for po in pos}, "totBox": 0, "totVol": 0.0}
    tot_split = cell()
    for po in pos:
        for r in rows:
            add(totals["cells"][po], r["cells"][po])
    for r in rows:
        totals["totBox"] += r["totBox"]
        totals["totVol"] += r["totVol"]
        for k in RANGE_SPLIT:
            tot_split[k]["boxes"] += r["split"][k]["boxes"]
            tot_split[k]["vol"] += r["split"][k]["vol"]
    totals["split"] = {k: tot_split[k] for k in RANGE_SPLIT}

    cntr_vol = float(cntr_vol or 68.0)
    containers = math.ceil(totals["totVol"] / cntr_vol) if totals["totVol"] else 0
    return {
        "pos": pos, "po_date": po_date, "rows": rows, "totals": totals,
        "cntr_vol": cntr_vol, "containers": containers,
        # The same figure undivided — 12.06 m³ over 30 reads 0.402, which is
        # how the CNTRS column on the dashboard states it.
        "containers_exact": (totals["totVol"] / cntr_vol) if totals["totVol"] else 0.0,
        # The orders with nothing left pending — the only ones that may be
        # cleared off the board — and those already cleared, so they can be
        # put back.
        "empty_pos": [po for po in pos if owed[po] <= 0],
        "hidden_pos": hidden,
    }


# ---------------- PO roll-up ----------------
def po_mode(detail, inv_mode: dict) -> str:
    """How an order travels. A purchase order carries no mode of its own — the
    invoice does (`ship.mode`) — so it is the mode most of its delivered boxes
    went by; an order nothing has been delivered against yet goes by sea, as
    every order did before modes existed. A tie goes to the later invoice."""
    boxes: dict = {}
    for d in detail:
        for c in d.get("cleared") or []:
            m = inv_mode.get(c.get("invoice_no"))
            if m:
                boxes[m] = boxes.get(m, 0) + int(c.get("boxes") or 0)
    if not boxes:
        return "water"
    last = {m: i for i, m in enumerate(inv_mode.values())}
    return max(boxes, key=lambda m: (boxes[m], last.get(m, -1)))


def build_po_list(po_lines, invoices, items_by_id, rank=None) -> list:
    ledger = compute_ledger(po_lines, invoices, items_by_id)
    # Each invoice's mode of transport, newest last (po_mode breaks a tie on it).
    inv_mode = {inv.invoice_no: ship_mode(inv.ship)
                for inv in sorted(invoices, key=lambda i: (i.date or "", i.created_at or datetime.min))}
    po_map: dict = {}
    for r in po_lines:
        po_map.setdefault(r.po, []).append(r)

    out = []
    for po, rows in po_map.items():
        date = min(r.date for r in rows)
        ordered = completed = pending = 0
        volume = 0.0
        pend_by_sup, detail = {}, []
        buyer_id = rows[0].buyer_id
        for r in rows:
            it = items_by_id.get(r.item_id)
            if not it:
                continue
            b = ledger.get(r.item_id)
            dem = None
            if b:
                # Matched on the line itself: one PO can carry the same item
                # twice on the same day, and (po, date) would conflate them.
                dem = next((d for d in b["demands"] if d["line_id"] == r.id), None)
            ordv = boxes_for(r.qty, it.packing)
            alloc = dem["allocated"] if dem else 0
            rem = dem["remaining"] if dem else ordv
            ordered += ordv
            completed += alloc
            pending += rem
            volume += ordv * (it.volume or 0)
            pend_by_sup[it.supplier_id] = pend_by_sup.get(it.supplier_id, 0) + rem
            detail.append({
                "line_id": r.id, "item_id": it.id, "gd": it.gd, "code": it.code,
                "description": it.description, "supplier_id": it.supplier_id,
                "qty": r.qty, "ordered": ordv, "completed": alloc, "pending": rem,
                "volume": ordv * (it.volume or 0),
                "packaging": getattr(r, "packaging", None),
                # Which invoices delivered against this line, and how many boxes
                # each — the FIFO trail, shown beside the line in the PO.
                "cleared": cleared_list(dem) if dem else [],
            })
        if rank:
            detail.sort(key=lambda d: rank(items_by_id[d["item_id"]]))
        # In the order their items stand on the order, so the list reads the same
        # after every restart rather than however a set happened to fall.
        suppliers = list(dict.fromkeys(d["supplier_id"] for d in detail))
        open_suppliers = [s for s in suppliers if pend_by_sup.get(s, 0) > 0]
        out.append({
            "po": po, "date": date, "buyer_id": buyer_id, "ordered": ordered,
            "completed": completed, "pending": pending, "volume": volume,
            "suppliers": suppliers, "open_suppliers": open_suppliers, "detail": detail,
            "mode": po_mode(detail, inv_mode),
        })
    out.sort(key=lambda p: (p["date"], p["po"]), reverse=True)
    return out


# ---------------- Item-wise order detail (doc 37) ----------------
def build_item_order_detail(po_lines, items_by_id, invoices=None, rank=None) -> dict:
    """The buyers' summary — one row per item, a column per purchase order.

    `recd` / `pending` come from the same FIFO ledger the packing screen and
    the balance register read, so the three can never disagree about how many
    boxes an item still owes.
    """
    po_date = _po_dates(po_lines)
    pos = sorted(po_date, key=lambda p: (po_date[p], p))
    ledger = compute_ledger(po_lines, invoices or [], items_by_id)
    by_item: dict = {}
    for r in po_lines:
        it = items_by_id.get(r.item_id)
        if not it:
            continue
        e = by_item.setdefault(it.id, {"it": it, "per_po": {}, "qty": 0})
        e["per_po"][r.po] = e["per_po"].get(r.po, 0) + (r.qty or 0)
        e["qty"] += (r.qty or 0)
    rows = []
    for e in by_item.values():
        it = e["it"]
        boxes = boxes_for(e["qty"], it.packing)
        dem = ledger.get(it.id, {}).get("demands", [])
        pending = sum(d["remaining"] for d in dem)
        recd = sum(d["allocated"] for d in dem)
        rows.append({
            "item_id": it.id, "gd": it.gd, "code": it.code, "size": it.size,
            "length": it.length, "packing": it.packing, "per_po": e["per_po"],
            "qty": e["qty"], "boxes": boxes, "recd": recd, "pending": pending,
            "supplier_id": it.supplier_id,
            "vol_per_box": it.volume or 0, "total_vol": boxes * (it.volume or 0),
            "net_per_box": it.net_per_box or 0, "net_total": boxes * (it.net_per_box or 0),
        })
    rows.sort(key=(lambda x: rank(items_by_id[x["item_id"]])) if rank else (lambda x: str(x["gd"])))
    return {"pos": pos, "po_date": po_date, "rows": rows}


# ---------------- Balance orders (docs 36–39) -------------------------------
# Other Reports → Balance Order, and the four papers of the same names:
#   38 · Buyer's Balance Order           mode "po"       pieces still owed, PO by PO
#   36 · Supplier Balance Order          mode "invoice"  pieces delivered, invoice by
#                                                        invoice, supplier by supplier
#   37 · Item Balance Order              mode "item"     item by item: ordered,
#                                                        received and still pending
#   39 · Boxes and Volume Balance Order  mode "boxes"    boxes still owed, PO by PO,
#                                                        with their volume and weight
#                                        mode "boxes_inv" the same by invoice: boxes
#                                                        delivered on each (V-7.18.1)
# Every one reads every purchase order and every invoice (V-7.18.0) — never
# just the one a paper happens to be opened on.
BALANCE_MODES = ("po", "invoice", "item", "boxes", "boxes_inv")


def build_supply_details(po_lines, invoices, items_by_id, mode="po",
                         supplier_id=None, date_from=None, date_to=None, rank=None,
                         ledger=None) -> dict:
    """One row per item (per supplier and item for `invoice`), one column per
    purchase order or invoice.

    The workbook's own shape: code, GD code, description, packing (unit / box),
    a column per document, then the totals. Boxes stay fractional exactly as
    the sheet's `=H6/E6` does, so a part-full carton reads as 0.71 rather than
    being rounded away.

    `mode="po"` with no date range lists only the orders still short and the
    pieces still owed on them — the live pending book. Give it a date range
    and it lists every order raised in that window at its ordered quantity,
    which is how the cleared history is read back. `mode="invoice"` lists the
    packing invoices and the pieces each supplier actually delivered on each.
    `mode="item"` lists, item by item, the pieces ordered on each still-open
    order (every order in the window, given a range) with what has been
    received and what is still pending. `mode="boxes"` lists the boxes still
    owed on each order, with their volume and weight; `mode="boxes_inv"` the
    boxes each supplier delivered on each invoice, with theirs.
    """
    if mode not in BALANCE_MODES:
        mode = "po"
    if ledger is None:
        ledger = compute_ledger(po_lines, invoices, items_by_id)

    def keep(sup) -> bool:
        return not supplier_id or sup == supplier_id

    def in_range(d) -> bool:
        if date_from and d < date_from:
            return False
        if date_to and d > date_to:
            return False
        return True

    ranged = bool(date_from or date_to)
    cols: dict = {}          # key -> date
    cells: dict = {}         # row key -> {col key: figure}
    seen: dict = {}          # row key -> (item, supplier_id)
    extra: dict = {}         # row key -> {"ordered": boxes, "recd": boxes, "pending": boxes}

    def put(rk, it, sup, col, date, n):
        cols.setdefault(col, date)
        seen[rk] = (it, sup)
        row = cells.setdefault(rk, {})
        row[col] = row.get(col, 0) + n

    if mode in ("invoice", "boxes_inv"):
        for inv in invoices:
            if not in_range(inv.date):
                continue
            for l in inv.lines:
                it = items_by_id.get(l.item_id)
                if not it:
                    continue
                # Who delivered it, as the invoice line says — an item can come
                # from more than one supplier.
                sup = l.supplier_id or it.supplier_id
                if not keep(sup):
                    continue
                n = int(l.boxes or 0) if mode == "boxes_inv" else int(l.boxes or 0) * int(it.packing or 0)
                if not n:
                    continue
                put(f"{sup}|{it.id}", it, sup, inv.invoice_no, inv.date, n)
    else:
        for b in ledger.values():
            it = b["item"]
            if not keep(it.supplier_id):
                continue
            pack = int(it.packing or 0)
            for d in b["demands"]:
                if ranged:
                    if not in_range(d["date"]):
                        continue
                elif d["remaining"] <= 0:
                    continue
                if mode == "po":
                    # Still owed: the boxes outstanding, back in pieces. A ranged
                    # read gives the order's own quantity.
                    n = int(d["qty"] or 0) if ranged else int(d["remaining"]) * pack
                elif mode == "item":
                    n = int(d["qty"] or 0)
                else:  # boxes
                    n = int(d["remaining"])
                if mode != "item" and not n:
                    continue
                if mode == "item" and not (n or d["ordered"]):
                    continue
                put(it.id, it, it.supplier_id, d["po"], d["date"], n)
                e = extra.setdefault(it.id, {"ordered": 0, "recd": 0, "pending": 0})
                e["ordered"] += int(d["ordered"] or 0)
                e["recd"] += int(d["ordered"] or 0) - int(d["remaining"] or 0)
                e["pending"] += int(d["remaining"] or 0)

    col_list = [{"key": k, "date": v} for k, v in
                sorted(cols.items(), key=lambda kv: (kv[1], kv[0]))]

    rows = []
    for rk, (it, sup) in seen.items():
        per = cells.get(rk, {})
        total = sum(per.values())
        box = int(it.packing or 0)
        vol = float(it.volume or 0)
        net = float(it.net_per_box or 0)
        gross = float(getattr(it, "gross_per_box", 0) or 0)
        row = {
            "key": rk, "item_id": it.id, "code": it.code, "gd": it.gd,
            "description": it.description, "supplier_id": sup,
            "unit": int(it.pack_unit or 0), "box": box,
            "per_col": per, "total": total,
            "vol_per_box": vol, "net_per_box": net, "gross_per_box": gross,
        }
        if mode in ("boxes", "boxes_inv"):
            row.update({"boxes": total, "volume": total * vol,
                        "net": total * net, "gross": total * gross})
        else:
            # The sheet's own division — deliberately not rounded up.
            boxes = (total / box) if box else 0.0
            row.update({"boxes": boxes, "volume": boxes * vol})
        if mode == "item":
            e = extra.get(rk, {"ordered": 0, "recd": 0, "pending": 0})
            row.update({
                "ordered_boxes": e["ordered"], "recd_boxes": e["recd"], "pending_boxes": e["pending"],
                "recd_pcs": e["recd"] * box, "pending_pcs": e["pending"] * box,
                "volume": e["pending"] * vol,
            })
        rows.append(row)

    def order_key(r):
        it = items_by_id[r["item_id"]]
        base = rank(it) if rank else (str(r["gd"] or ""), str(r["code"] or ""))
        return base
    rows.sort(key=order_key)
    if mode == "invoice":
        # Supplier by supplier, each in the item sequence (stable sort).
        rows.sort(key=lambda r: str(r["supplier_id"] or ""))

    totals = {
        "total": sum(r["total"] for r in rows),
        "boxes": sum(r["boxes"] for r in rows),
        "volume": sum(r["volume"] for r in rows),
        "per_col": {c["key"]: sum(r["per_col"].get(c["key"], 0) for r in rows)
                    for c in col_list},
    }
    for k in ("net", "gross", "ordered_boxes", "recd_boxes", "pending_boxes", "recd_pcs", "pending_pcs"):
        if rows and k in rows[0]:
            totals[k] = sum(r.get(k, 0) for r in rows)
    return {"mode": mode, "ranged": ranged, "cols": col_list, "rows": rows, "totals": totals}


def build_balance_orders(po_lines, invoices, items_by_id, rank=None) -> dict:
    """All four balance orders at once, over every order and invoice — what
    the papers 36–39 print (Setup → Document columns, the documents library)."""
    ledger = compute_ledger(po_lines, invoices, items_by_id)
    return {m: build_supply_details(po_lines, invoices, items_by_id, mode=m, rank=rank, ledger=ledger)
            for m in BALANCE_MODES}


# ---------------- Costing sheet ----------------
def compute_costing(line, p) -> dict:
    """Cost working for one costing row against the shared parameters.

    Mirrors the client's Excel column for column: purchase per box, barcode,
    inland transport and clearing spread over a container, then cost per piece
    against the FOB we sell at.
    """
    old = float(line.price_old or 0)
    cur = float(line.price_new or 0)
    box = int(line.box or 0)
    bf = int(line.boxes_fcl or 0)

    diff = cur - old
    diff_pct = (diff * 100 / old) if old else 0.0
    per_box = cur * box
    sheets = math.ceil(box / 125) if box else 0
    barcode_box = sheets * float(p.barcode_sheet or 0)
    # The carton itself — one per box, at the price set with the other
    # container-wide charges.
    carton_box = float(getattr(p, "carton_price", 0) or 0)
    transport_box = math.ceil(float(p.transport_fcl or 0) / bf) if bf else 0
    # floor(x + .5), not round(): Python's round() is banker's rounding and
    # would disagree with the client's sheet on exact halves.
    other_box = math.floor(float(p.other_fcl or 0) / bf + 0.5) if bf else 0
    total_box = per_box + barcode_box + carton_box + transport_box + other_box
    per_pc = (total_box / box) if box else 0.0
    fob_cost = (per_pc / float(p.ex_rate)) if p.ex_rate else 0.0

    fob_now = float(line.fob_now or 0)
    fob_old = float(line.fob_old or 0)
    fob_diff = fob_now - fob_old
    fob_pct = (fob_diff * 100 / fob_old) if fob_old else 0.0
    profit_pc = fob_now * float(p.real_rate or 0) - per_pc
    profit_pct = (profit_pc * 100 / per_pc) if per_pc else 0.0

    out = {
        "diff": diff, "diffPct": diff_pct, "perBox": per_box, "sheets": sheets,
        "barcodeBox": barcode_box, "cartonBox": carton_box,
        "transportBox": transport_box, "otherBox": other_box,
        "totalBox": total_box, "perPc": per_pc, "fobCost": fob_cost,
        "fobDiff": fob_diff, "fobPct": fob_pct, "profitPc": profit_pc, "profitPct": profit_pct,
    }
    # Divided by next to nothing, a percentage runs past what JSON can write.
    return {k: v if math.isfinite(v) else 0.0 for k, v in out.items()}


# One 20' container's usable volume — also what "boxes per FCL" defaults to
# when a costing line has not been given one.
CONTAINER_M3 = 68.0


def boxes_per_fcl(item) -> int:
    vol = float(getattr(item, "volume", 0) or 0)
    return int(CONTAINER_M3 // vol) if vol > 0 else 0


COSTING_FORMULAS = [
    ["Price difference (₹)", "New price − old price"],
    ["Difference %", "Difference × 100 ÷ old price"],
    ["Purchase / box (₹)", "New price × pcs per box"],
    ["Barcode sheets / box", "RoundUp ( pcs per box ÷ 125 )"],
    ["Barcode cost / box (₹)", "Sheets × ₹ per sheet"],
    ["Carton / box (₹)", "The carton price set with the container charges"],
    ["Transport / box (₹)", "RoundUp ( transport ₹/FCL ÷ boxes per FCL )"],
    ["Other charges / box (₹)", "Round ( other ₹/FCL ÷ boxes per FCL )"],
    ["Total cost / box (₹)", "Purchase + barcodes + carton + transport + other"],
    ["Cost / pc (₹)", "Total cost per box ÷ pcs per box"],
    ["Final sell price, FOB ($)", "Cost per pc ÷ exchange rate ₹/$"],
    ["FOB rise ($ · %)", "Sell now − sell old · ×100 ÷ old"],
    ["Profit / pc (₹)", "Sell now × realisation ₹/$ − cost per pc"],
    ["Profit %", "Profit per pc × 100 ÷ cost per pc"],
]


# ============================================================================
# Post Shipment → Costing (V-7.11.0) — what one container really cost
# ============================================================================
# One invoice is one container. Its lines are costed in the order the
# commercial invoice lists them (the item sequence, as every paper reads it):
#
#   Purchase value   = purchase rate × pieces          (as invoiced)
#   Barcode cost     = barcode sheets the line uses × ₹ per sheet
#   Carton cost      = boxes × ₹ per carton — none on a supplier whose goods
#                      are not packed in cartons (Setup → Suppliers, V-7.12.0)
#   Transport, Other / FCL, Bank, Tata AIG, COO
#                    = (container's charge ÷ container's pieces) × line's pieces
#                      — spread by pieces, never split evenly between lines
#   Commission       = purchase value × the supplier's % (Setup → Suppliers
#                      → Commission %; none if not set)
#   Total cost       = all of the above
#   Sales value ₹    = the line's FOB $ × the invoice's realisation rate
#   Profit           = sales value − total cost
#   Profit %         = profit ÷ PURCHASE value × 100 (not ÷ sales)
# ============================================================================

COST_CHARGES = ("barcode_sheet", "carton_price", "transport", "other", "bank", "insurance", "coo")
COST_INPUTS = COST_CHARGES + ("realization_rate",)
# Spread over the container by pieces.
COST_OVERHEADS = ("transport", "other", "bank", "insurance", "coo")


def _fin(x, default=0.0) -> float:
    try:
        v = float(x)
    except (TypeError, ValueError):
        return default
    return v if math.isfinite(v) else default


def costing_inputs(saved, params) -> dict:
    """The figures an invoice is costed with: what the invoice keeps, and for
    anything it has not been given, the price list's dashboard (barcode,
    carton, transport, other — per container) or nothing.

    The realisation rate is the invoice's own. Until it is entered the sales
    value is worked at the dashboard's current exchange rate, and
    `realization_set` says so."""
    saved = {k: v for k, v in (saved or {}).items() if v is not None}
    defaults = {
        "barcode_sheet": params.barcode_sheet, "carton_price": params.carton_price,
        "transport": params.transport_fcl, "other": params.other_fcl,
        "bank": 0.0, "insurance": 0.0, "coo": 0.0,
    }
    out = {k: max(0.0, _fin(saved.get(k, defaults[k]))) for k in COST_CHARGES}
    real = _fin(saved.get("realization_rate"), 0.0)
    out["realization_set"] = real > 0
    out["realization_rate"] = real if real > 0 else max(0.0, _fin(params.real_rate))
    out["saved"] = {k: saved[k] for k in COST_INPUTS if k in saved}
    return out


def _cartons_of(sup) -> bool:
    """Whether a supplier's goods are costed with a carton — unset is Yes."""
    return getattr(sup, "cartons", None) is not False


def invoice_costing(inv, items_by_id, inputs, commission=None, rank=None, suppliers_by_id=None) -> dict:
    """Every line of `inv` costed against `inputs` (costing_inputs), with the
    totals and a supplier-wise summary. `rank` is the item sequence's sort key
    (options.item_rank), which is what puts the lines in commercial-invoice
    order; `commission` is supplier id → %. A supplier set to no cartons
    (Setup → Suppliers) carries no carton cost."""
    commission = commission or {}
    suppliers_by_id = suppliers_by_id or {}
    rate = _fin(inputs.get("realization_rate"))

    lines = [(i, l, items_by_id.get(l.item_id)) for i, l in enumerate(inv.lines or [])]
    lines = [x for x in lines if x[2] is not None]

    def order(x):
        i, _, it = x
        try:
            return (0, rank(it), i) if rank else (0, (), i)
        except Exception:                       # an item the sequence cannot place
            return (1, (), i)
    lines.sort(key=order)

    base = []
    for _, l, it in lines:
        boxes = int(l.boxes or 0)
        pieces = boxes * int(it.packing or 0)
        prices = prices_of(it, l)
        d = derive_line(it, pieces, 0.0, l)
        sid = l.supplier_id or it.supplier_id
        base.append({
            "line_id": l.id, "item_id": it.id, "supplier_id": sid,
            "supplier": getattr(suppliers_by_id.get(sid), "name", "") or "",
            "supplier_code": getattr(suppliers_by_id.get(sid), "code", "") or "",
            "gd": it.gd or "", "code": it.code or "",
            "pieces": pieces, "boxes": boxes,
            "purchase_rate": (prices["unit_value"] / 100 if (prices["value_mode"] or "piece") == "100"
                              else prices["unit_value"]),
            "purchase": purchase_inr(it, pieces, prices),
            "fob_rate": (prices["unit_fob100"] / 100 if (prices["fob_mode"] or "100") == "100"
                         else prices["unit_fob100"]),
            "usd": fob_usd(it, pieces, prices),
            "sheets": int(d["sheets"]),
            # No labels-per-sheet on the item: its barcode cost cannot be worked out.
            "no_sheets": bool(pieces) and not int(it.type_up or 0),
            "commission_pct": float(commission.get(sid, 0.0) or 0.0),
            "cartons": _cartons_of(suppliers_by_id.get(sid)),
        })

    container_pcs = sum(r["pieces"] for r in base)
    rows = []
    for r in base:
        share = (r["pieces"] / container_pcs) if container_pcs else 0.0
        row = dict(r)
        row["barcode"] = r["sheets"] * inputs["barcode_sheet"]
        row["carton"] = r["boxes"] * inputs["carton_price"] if r["cartons"] else 0.0
        for k in COST_OVERHEADS:
            row[k] = inputs[k] * share
        row["commission"] = r["purchase"] * r["commission_pct"] / 100
        row["total_cost"] = (row["purchase"] + row["barcode"] + row["carton"]
                             + sum(row[k] for k in COST_OVERHEADS) + row["commission"])
        row["sales"] = r["usd"] * rate
        row["profit"] = row["sales"] - row["total_cost"]
        row["profit_pct"] = (row["profit"] * 100 / row["purchase"]) if row["purchase"] else 0.0
        rows.append({k: (v if not isinstance(v, float) or math.isfinite(v) else 0.0) for k, v in row.items()})

    return {
        "rows": rows,
        "totals": costing_totals(rows),
        "suppliers": costing_by_supplier(rows),
        "container": {"pieces": container_pcs, "boxes": sum(r["boxes"] for r in rows),
                      "sheets": sum(r["sheets"] for r in rows), "lines": len(rows)},
    }


COSTING_SUMS = ("pieces", "boxes", "sheets", "purchase", "usd", "barcode", "carton", *COST_OVERHEADS,
                "commission", "total_cost", "sales", "profit")


def costing_totals(rows) -> dict:
    """The Total row: every column summed, profit % worked on the summed
    purchase value (an average of the lines' percentages would weigh a small
    line like a large one)."""
    t = {k: sum(r[k] for r in rows) for k in COSTING_SUMS}
    t["profit_pct"] = (t["profit"] * 100 / t["purchase"]) if t["purchase"] else 0.0
    return t


def costing_by_supplier(rows) -> list:
    """The same totals per supplier, in the order the suppliers first appear."""
    out: dict = {}
    for r in rows:
        out.setdefault(r["supplier_id"], {"supplier_id": r["supplier_id"], "supplier": r["supplier"],
                                          "supplier_code": r["supplier_code"], "rows": []})["rows"].append(r)
    return [{**{k: v for k, v in s.items() if k != "rows"}, "lines": len(s["rows"]), **costing_totals(s["rows"])}
            for s in out.values()]


COSTING_REPORT_FORMULAS = [
    ["Purchase value (₹)", "Purchase rate × total pieces"],
    ["Barcode cost (₹)", "Barcode sheets the line uses × ₹ per sheet"],
    ["Carton cost (₹)", "Boxes × ₹ per carton — none for a supplier set to no cartons (Setup → Suppliers)"],
    ["Transport, Other / FCL, Bank, Tata AIG, COO (₹)", "( Container's charge ÷ container's pieces ) × the line's pieces"],
    ["Commission (₹)", "Purchase value × the supplier's % (Setup → Suppliers → Commission %)"],
    ["Total cost (₹)", "Purchase + barcode + carton + the five shared charges + commission"],
    ["Sales value (₹)", "The line's FOB value $ × the invoice's realisation rate"],
    ["Profit (₹)", "Sales value − total cost"],
    ["Profit %", "Profit ÷ purchase value × 100"],
]


# ============================================================================
# Other Reports → Price list (V-7.11.0) — what one piece is estimated to cost
# ============================================================================
# The container's charges are spread over a standard container of the item:
# its boxes per container (Setup → Items) times its pieces per box. Mirrored
# for live typing in frontend/src/lib/priceCosting.js — keep the two in step
# (backend/tests/test_v7110.py and scripts/test-unit.mjs check the same case).

# Suppliers whose goods fill a standard container at 500 boxes (V-7.12.0):
# Kiran, VP and Hansa — a new item of theirs starts at it, and migrate.py gave
# it once to every item of theirs that had none. Oswin's differ by the carton:
# each item's figure comes from their own sheet (V-7.15.0, oswin_boxes below).
STANDARD_BPC = 500
_STANDARD_BPC_RE = re.compile(r"\bkiran\b|\bhansa\b|\bvp\b|^vp", re.I)


def standard_boxes(supplier_text) -> int | None:
    """500 for a Kiran, VP or Hansa supplier (by its code or name), else None."""
    t = str(supplier_text or "").strip()
    if not t or re.search(r"oswin", t, re.I):
        return None
    return STANDARD_BPC if _STANDARD_BPC_RE.search(t) else None


# Oswin's boxes per container, item by item (V-7.15.0) — from the client's
# "Oswin Boxes per Container.xlsx" (app/data/oswin_boxes.json), as the sheet
# shows each figure: to no places. Found by GD code, else by item code, read
# without case, spaces or hyphens ("PFH-1305" = "pfh 1305").
OSWIN_BOXES_PATH = Path(__file__).resolve().parent / "data" / "oswin_boxes.json"


def _code_key(s) -> str:
    return re.sub(r"[^0-9a-z]", "", str(s or "").lower())


@lru_cache(maxsize=1)
def _oswin_boxes_table() -> tuple[dict, dict]:
    try:
        rows = json.loads(OSWIN_BOXES_PATH.read_text(encoding="utf-8")).get("items") or []
    except (OSError, ValueError):
        return {}, {}
    by_gd, by_code = {}, {}
    for r in rows:
        try:
            n = int(r.get("boxes") or 0)
        except (TypeError, ValueError):
            continue
        if n <= 0:
            continue
        if _code_key(r.get("gd")):
            by_gd[_code_key(r.get("gd"))] = n
        if _code_key(r.get("code")):
            by_code.setdefault(_code_key(r.get("code")), n)
    return by_gd, by_code


# The client's cost sheets (Docs/Jaikvin Process/Numbering/28-Cost-Sheets.xlsx,
# F20 = raw materials × n / 100): the direct cost of processing per supplier.
PROCESSING_PCT = (("oswin", 10.0), ("pushpam", 40.0), ("hansa", 8.0), ("kiran", 8.0), ("vp", 8.0))


def default_processing_pct(supplier_text) -> float | None:
    """The direct processing cost % the client's cost sheet gives a supplier,
    found in its code and name ("Oswin", "VPPlastics", "HANSA PLASTIC…"), or
    None for one the sheet does not name."""
    s = str(supplier_text or "").lower()
    for key, pct in PROCESSING_PCT:
        if re.search(rf"\b{key}", s):
            return pct
    return None


# V-7.18.4: the suppliers whose goods go in bundles as well as cartons, so
# whose packing shows the cartons-and-bundles break-up.
BUNDLE_SUPPLIERS = ("oswin", "pushpam")


def default_bundles(supplier_text) -> bool:
    """Whether a supplier's packing breaks its boxes into cartons and bundles
    when Setup has not said: Oswin and Pushpam yes, every other supplier no."""
    s = str(supplier_text or "").lower()
    return any(re.search(rf"\b{key}", s) for key in BUNDLE_SUPPLIERS)


def is_oswin(supplier_text) -> bool:
    return bool(re.search(r"oswin", str(supplier_text or ""), re.I))


def oswin_boxes(gd, code=None) -> int | None:
    """An Oswin item's boxes per container off their sheet, or None."""
    by_gd, by_code = _oswin_boxes_table()
    return by_gd.get(_code_key(gd)) or (by_code.get(_code_key(code)) if code else None) or None


def default_boxes(supplier_text, gd=None, code=None) -> int | None:
    """What a new item of this supplier fills a container with: 500 for Kiran,
    VP and Hansa, Oswin's own figure for the item, else None."""
    if is_oswin(supplier_text):
        return oswin_boxes(gd, code)
    return standard_boxes(supplier_text)


# ============================================================================
# The Group an item belongs to (V-7.12.2) — Setup → Additional settings → Groups & order
# ============================================================================
# What the goods ARE, as the client names its product lines. The list is
# editable (renamed, added to, taken off); these are what it starts with, and
# what an item of each supplier's range is given until somebody picks another
# on the item. Mirrored in frontend/src/lib/productGroups.js — keep in step.
PG_PIPES = "PP Extruded Pipes – BST, M/F"
PG_HYDRO = "Hydro Tubes (PFH)"
PG_PP = "PP Moulded Fittings"
PG_NYLON = "Nylon Moulded Fittings"
PG_PACKING = "Printed Paper Labels, Corrugated Boxes, Self Adhesive Tapes"
PRODUCT_GROUPS = [PG_PIPES, PG_HYDRO, PG_PP, PG_NYLON, PG_PACKING]


def default_product_group(supplier_text="", group="", code="", sticker_rule="") -> str:
    """The Group an item starts in, from its supplier and what the master
    already says of it:

      Oswin                       → PP Extruded Pipes – BST, M/F
        … its hydro tubes (PFH)   → Hydro Tubes (PFH)
      Kiran, VP, Hansa — PP range → PP Moulded Fittings
        … their GRN / nylon range → Nylon Moulded Fittings
      corrugated boxes (GD codes) → Printed Paper Labels, Corrugated Boxes, Self Adhesive Tapes

    "" when nothing says (no supplier, nothing to go on)."""
    g = str(group or "").strip().lower()
    c = str(code or "").strip().upper()
    sup = str(supplier_text or "").lower()
    if "corrugated" in g or "carton" in g or re.match(r"^GD\d", c) or "label" in g or "tape" in g:
        return PG_PACKING
    if "hydro" in g or c.startswith("PFH"):
        return PG_HYDRO
    if str(sticker_rule or "").lower() == "grn" or "grn" in g or "nylon" in g:
        return PG_NYLON
    if "moulded" in g:
        return PG_PP
    if "oswin" in sup or str(sticker_rule or "").lower() == "oswin" or re.search(r"\d\s*mm|pipe|tube|m/f", g):
        return PG_PIPES
    if re.search(r"\bkiran\b|\bhansa\b|\bvp\b|^vp", sup):
        return PG_PP
    return ""



# ============================================================================
# Groups & order (V-7.12.3) — the order every list and paper reads items in
# ============================================================================
# One board under Setup → Additional settings holds it all:
#
#   1. the Groups, top to bottom — the order they print in;
#   2. inside a group, its sub-groups in turn (Oswin's BST pipes, then the M/F
#      ones; the labels, then the boxes, then the tapes). An item goes in the
#      first sub-group one of whose words its code, GD code, size band or
#      description holds — anything else in the group's "everything else";
#   3. then its suppliers, in the order set for that group (Kiran, Hansa, VP);
#      a supplier not placed yet follows them, by name;
#   4. then by size and length (the pipes and tubes: bore, size band, length,
#      a plain pipe ahead of its PH twin) or A → Z by code (the fittings).
#
# It took the place of the supplier sequence and the item groups split inside
# each range. Stored with the Groups list itself (settings key
# "product_groups": {"values": [names…], "layout": {name: {…}}}); a group with
# nothing saved takes DEFAULT_LAYOUT's, else A → Z with no sub-groups.
# Mirrored in frontend/src/lib/sequence.js — keep the two in step: the server
# numbers cartons in this order, the browser prints the papers in it.
SORT_SIZE = "size"     # size, then length
SORT_CODE = "code"     # A → Z by code
SORTS = (SORT_SIZE, SORT_CODE)
REST_PART = "rest"

# Suppliers are named here by a word their code or name starts with — the
# saved layout keeps their ids.
DEFAULT_LAYOUT = {
    PG_PIPES: {"sort": SORT_SIZE, "suppliers": ["oswin"], "parts": [
        {"id": REST_PART, "name": "BST", "rest": True, "words": []},
        {"id": "mf", "name": "M/F", "words": ["PMF", "M X F", "M/F"]},
    ]},
    PG_HYDRO: {"sort": SORT_SIZE, "suppliers": ["oswin"], "parts": []},
    PG_PP: {"sort": SORT_CODE, "suppliers": ["kiran", "hansa", "vp"], "parts": []},
    PG_NYLON: {"sort": SORT_CODE, "suppliers": ["hansa", "vp"], "parts": []},
    PG_PACKING: {"sort": SORT_CODE, "suppliers": ["hansa", "pushpam"], "parts": [
        {"id": "labels", "name": "Printed Paper Labels", "words": ["LABEL", "PAPER"]},
        {"id": "boxes", "name": "Corrugated Boxes", "words": ["CORRUGATED", "CARTON", "BOX"]},
        {"id": "tapes", "name": "Self Adhesive Tapes", "words": ["TAPE"]},
        {"id": REST_PART, "name": "", "rest": True, "words": []},
    ]},
}

MAX_PARTS = 12
MAX_WORDS = 20


def _squash(text) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()


def _lookup(table, name):
    """A group's entry in {name: cfg}, whatever the case of its name."""
    if not isinstance(table, dict):
        return None
    key = _squash(name).lower()
    return next((v for k, v in table.items() if _squash(k).lower() == key), None)


def clean_parts(parts) -> list[dict]:
    """[{id, name, rest, words}] — named words in capitals, at most one
    "everything else" (put last when none was given), a sub-group with no words
    left out (nothing could fall into it)."""
    out, ids, has_rest = [], set(), False
    for p in (parts if isinstance(parts, list) else [])[:MAX_PARTS + 1]:
        if not isinstance(p, dict):
            continue
        rest = bool(p.get("rest"))
        if rest and has_rest:
            continue
        words = []
        if not rest:
            for w in (p.get("words") or [])[:MAX_WORDS] if isinstance(p.get("words"), list) else []:
                w = _squash(w).upper()[:40]
                if w and w not in words:
                    words.append(w)
            if not words:
                continue
        pid = REST_PART if rest else (re.sub(r"[^A-Za-z0-9_-]", "", str(p.get("id") or ""))[:24] or f"p{len(out)}")
        while pid in ids:
            pid = f"{pid[:20]}{len(out)}"
        ids.add(pid)
        has_rest = has_rest or rest
        out.append({"id": pid, "name": _squash(p.get("name"))[:60], "rest": rest, "words": words})
    if not has_rest:
        out.append({"id": REST_PART, "name": "", "rest": True, "words": []})
    return out


def _supplier_words(s) -> str:
    return f"{getattr(s, 'code', '') or ''} {getattr(s, 'name', '') or ''}".lower()


def resolve_suppliers(entries, suppliers) -> list[str]:
    """Supplier ids in the order a group lists them. An entry is a supplier's id
    or (DEFAULT_LAYOUT) a word its code or name starts with; one that names
    nobody is dropped."""
    out = []
    by_id = {s.id: s for s in suppliers if getattr(s, "id", None)}
    ordered = sorted(by_id.values(), key=lambda s: (str(getattr(s, "name", "") or getattr(s, "code", "") or "").lower(), s.id))
    for e in entries if isinstance(entries, list) else []:
        e = str(e or "").strip()
        if not e:
            continue
        if e in by_id:
            found = [e]
        else:
            pat = re.compile(r"\b" + re.escape(e.lower()))
            found = [s.id for s in ordered if pat.search(_supplier_words(s))]
        out += [sid for sid in found if sid not in out]
    return out


def resolve_layout(names, saved, suppliers) -> list[dict]:
    """The board as it stands: one entry per group on the list, in its order —
    {name, sort, suppliers: [ids], parts: [...]} — the saved setting where there
    is one, else DEFAULT_LAYOUT's, else A → Z with no sub-groups."""
    out = []
    for name in names or []:
        cfg = _lookup(saved, name) or _lookup(DEFAULT_LAYOUT, name) or {}
        sort = cfg.get("sort") if cfg.get("sort") in SORTS else SORT_CODE
        out.append({"name": name, "sort": sort,
                    "suppliers": resolve_suppliers(cfg.get("suppliers"), suppliers),
                    "parts": clean_parts(cfg.get("parts"))})
    return out


def default_layout(suppliers) -> list[dict]:
    return resolve_layout(PRODUCT_GROUPS, None, suppliers)


def supplier_text(supplier) -> str:
    return supplier if isinstance(supplier, str) else f"{getattr(supplier, 'code', '') or ''} {getattr(supplier, 'name', '') or ''}"


def item_group(item, supplier="") -> str:
    """The Group an item is listed under: its own, else its supplier's
    (default_product_group) — so an item nobody has placed yet still sits
    with its kind."""
    own = _squash(getattr(item, "product_group", ""))
    if own:
        return own
    return default_product_group(supplier_text(supplier), getattr(item, "group", ""),
                                 getattr(item, "code", "") or getattr(item, "gd", ""),
                                 getattr(item, "sticker_rule", ""))


def item_part(item, parts) -> int:
    """Which sub-group of its group an item falls in (its index in `parts`)."""
    text = _squash(" ".join(str(getattr(item, k, "") or "") for k in ("code", "gd", "group", "description"))).upper()
    for i, p in enumerate(parts):
        if not p.get("rest") and any(w and w in text for w in p.get("words") or []):
            return i
    return next((i for i, p in enumerate(parts) if p.get("rest")), len(parts))


def item_rank(item, supplier="", layout=None) -> tuple:
    """Sort key putting an item where Groups & order says it goes:

    (group, group not on the list, sub-group, supplier, supplier not placed,
     bore, size band, length, code shared with the PH twin, PH, GD code, code)

    `supplier` is the Supplier (or its code); `layout` is resolve_layout's."""
    groups = layout if layout is not None else default_layout([])
    name = item_group(item, supplier).lower()
    at = next((i for i, g in enumerate(groups) if g["name"].lower() == name), None)
    g = groups[at] if at is not None else {"sort": SORT_CODE, "suppliers": [], "parts": clean_parts([])}
    off = "" if at is not None else (name or "\uffff")
    part = item_part(item, g["parts"])
    sid = None if isinstance(supplier, str) else getattr(supplier, "id", None)
    order = g["suppliers"]
    if sid in order:
        s_at, s_name = order.index(sid), ""
    else:
        s_at = len(order)
        s_name = (supplier if isinstance(supplier, str)
                  else str(getattr(supplier, "name", "") or getattr(supplier, "code", "") or "")).lower()
    gd = str(getattr(item, "gd", "") or getattr(item, "code", "") or "")
    code = str(getattr(item, "code", "") or "")
    head = (at if at is not None else len(groups), off, part, s_at, s_name)
    if g["sort"] == SORT_SIZE:
        length, stem, ph = pipe_length(item)
        return head + (bore_mm(item), str(getattr(item, "group", "") or ""), length, stem, ph, gd, code)
    return head + (0.0, "", 0.0, gd, 0, gd, code)


def rank_by(suppliers, layout=None):
    """A sort key over items, given the suppliers they point at."""
    by_id = {s.id: s for s in suppliers}
    layout = layout if layout is not None else default_layout(suppliers)
    return lambda it: item_rank(it, by_id.get(getattr(it, "supplier_id", None), ""), layout)


def boxes_per_container(item) -> tuple:
    """(boxes, where from): the item's own figure, else what the box's volume
    gives (CONTAINER_M3 ÷ m³ per box), else nothing."""
    own = int(getattr(item, "boxes_per_container", 0) or 0)
    if own > 0:
        return own, "item"
    est = boxes_per_fcl(item)
    return (est, "volume") if est else (0, "none")


def sheets_per_box(item) -> float:
    """Barcode sheets one box uses: its stickers, allowance included, over the
    labels a sheet carries."""
    type_up = int(getattr(item, "type_up", 0) or 0)
    if not type_up:
        return 0.0
    return stickers_per_box(item) * float(getattr(item, "label_spoilage", 1.0) or 1.0) / type_up


def piece_cost(purchase_pc, item, params, commission_pct=0.0, cartons=True) -> dict:
    """The estimated cost of one piece, ₹ — worked box by box and container by
    container, as the office's sheet works it (V-7.15.0):

      01 base cost / box = purchase / box + barcode / box + carton / box
                           (no carton when the supplier packs without one)
      02 container base  = base cost / box × boxes per container
      03 container total = container base + freight + other charges
                           + commission (the supplier's % of the container's
                           purchase value)
      04 cost / box      = container total ÷ boxes per container
      05 exact cost / pc = cost / box ÷ pieces per box

    With no boxes per container the container's charges cannot be shared:
    the cost / box is the base cost plus the commission. The per-piece shares
    (barcode, carton, transport, other, commission) are the same figures over
    one piece. Mirrored in frontend/src/lib/priceCosting.js — keep in step."""
    purchase_pc = _fin(purchase_pc)
    pcs = int(getattr(item, "packing", 0) or 0)
    bpc, src = boxes_per_container(item)
    pct = _fin(commission_pct)
    out = {
        "purchase": purchase_pc, "pcs": pcs,
        "purchase_box": purchase_pc * pcs,
        "barcode_box": (sheets_per_box(item) * _fin(params.barcode_sheet)) if pcs else 0.0,
        "carton_box": _fin(params.carton_price) if pcs and cartons else 0.0,
        "boxes": bpc, "boxes_per_container": bpc, "bpc_from": src, "container_pcs": bpc * pcs,
    }
    out["base_box"] = out["purchase_box"] + out["barcode_box"] + out["carton_box"]          # 01
    out["container_base"] = out["base_box"] * bpc                                           # 02
    out["freight"] = _fin(params.transport_fcl) if bpc and pcs else 0.0
    out["other_fcl"] = _fin(params.other_fcl) if bpc and pcs else 0.0
    out["commission_fcl"] = out["purchase_box"] * bpc * pct / 100
    out["container_total"] = (out["container_base"] + out["freight"] + out["other_fcl"]
                              + out["commission_fcl"])                                     # 03
    out["cost_box"] = (out["container_total"] / bpc if bpc
                       else out["base_box"] + out["purchase_box"] * pct / 100)              # 04
    out["cost"] = out["cost_box"] / pcs if pcs else purchase_pc * (1 + pct / 100)          # 05
    out["barcode"] = out["barcode_box"] / pcs if pcs else 0.0
    out["carton"] = out["carton_box"] / pcs if pcs else 0.0
    out["transport"] = out["freight"] / out["container_pcs"] if out["container_pcs"] else 0.0
    out["other"] = out["other_fcl"] / out["container_pcs"] if out["container_pcs"] else 0.0
    out["commission"] = purchase_pc * pct / 100
    return out


def price_estimate(purchase_pc, item, params, commission_pct=0.0, margin_pct=0.0, final_fob_pc=None, cartons=True) -> dict:
    """The FOB a piece should sell at and the profit the FOB settled on really
    makes (V-7.15.0):

      06 selling price ₹  = exact cost × ( 1 + margin % )
      07 calculated FOB $ = selling price ÷ quoted ₹/$
      10 actual profit ₹  = final FOB × current ₹/$ − exact cost (and in % of it)

    Both FOBs are $ per piece."""
    c = piece_cost(purchase_pc, item, params, commission_pct, cartons)
    quoted, current = _fin(params.ex_rate), _fin(params.real_rate)
    c["selling"] = c["cost"] * (1 + _fin(margin_pct) / 100)
    c["fob_calc"] = (c["selling"] / quoted) if quoted else 0.0
    c["actual"] = (_fin(final_fob_pc) * current - c["cost"]) if final_fob_pc is not None else None
    c["actual_pct"] = (c["actual"] * 100 / c["cost"]) if c["actual"] is not None and c["cost"] else None
    return c
