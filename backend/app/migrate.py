"""Additive schema migrations run at startup.

`Base.metadata.create_all` creates missing *tables* but never missing
*columns*, so a deployed database would keep the old shape after a model
gains a field. This walks the models, compares them against the live
columns and issues `ALTER TABLE … ADD COLUMN` for whatever is absent.

Additive only — nothing is dropped, renamed or retyped, so it is safe to run
on every boot and safe to run twice. Anything beyond adding a column (a real
type change, a backfill with logic) belongs in Alembic.
"""
import json
import logging
import re

from sqlalchemy import inspect, text
from sqlalchemy.schema import CreateColumn

from .database import Base, engine

log = logging.getLogger(__name__)

# Columns the ORM defaults for, but which existing rows must be given a value
# for too — otherwise old rows read back as NULL and the calculations see None.
BACKFILL = {
    "items": {
        "pack_unit": "0",
        "sticker_mult": "1.1",
        "sticker_round": "false",
        "stickers_fixed": "0",
        "label_spoilage": "1.0",
        "sticker_rule": "'pp'",
        "uom": "'PCS'",
        "source_sheet": "''",
        # Every item in the master travelled in cartons before packaging types
        # existed, so that is what the existing rows are given.
        "packaging_type": "'Cartons'",
    },
    # Accounts that pre-date email verification start out unverified — their
    # owner proves the address on the next sign-in, exactly like a new user.
    #
    # token_version starts at 1 rather than NULL so the claim comparison has
    # something to match; every session issued before the column existed is
    # rejected once, which is the intended effect of turning revocation on.
    # The lockout counters start clean — nobody is locked out by an upgrade.
    "users": {
        "email_verified": "false",
        "otp_attempts": "0",
        "token_version": "1",
        "failed_attempts": "0",
        "hard_locked": "false",
        "must_change_password": "false",
    },
    "suppliers": {"addr": "''", "pin": "''", "state": "''", "your_reference": "''", "gst_office": "''"},
    "buyers": {
        "our_reference": "''", "tagline": "''", "ac_code": "''", "abn": "''", "acn": "''",
        "tel": "''", "fax": "''", "web": "''", "email": "''", "po_box": "''", "logo": "''",
        "signature": "''", "stamp": "''",
    },
    "invoices": {"allocation": "'fifo'"},   # every invoice so far cleared oldest-first
    "transports": {"supplier_ids": None},   # JSON — leave NULL, read as []
    # buyers.ports is JSON too — NULL reads back as [] (schemas.BuyerBase).
    # suppliers.gst_pct is deliberately absent: NULL means "not set", and the
    # documents then use the rate the HSN code implies, exactly as before.
    # users.first_name / last_name are split out of `name` in Python below.
    # invoice_lines.position is filled in Python below, in the order the lines
    # have always been read back in.
    # po_lines price columns are deliberately absent: NULL is meaningful there
    # ("no snapshot — read the item master"), so they must not be backfilled.
    # users.password_history is JSON — leave NULL, which reads back as [].
}

# The one thing this module removes rather than adds.
#
# `users.password_enc` held a reversible copy of every password, so an admin
# could read one back. It is gone: the column is dropped here, and the reveal
# endpoint with it. Until the column goes, a database dump stays a plaintext
# credential dump for anyone who also has the key — so this runs on every
# boot, not once, and stays in place long after the last deployment has done
# it. Dropping a column that no longer exists is not an error.
DROPPED_COLUMNS = {"users": ["password_enc"]}


def _drop_retired_columns(conn, insp, live_tables: set[str]) -> list[str]:
    dropped: list[str] = []
    for table, columns in DROPPED_COLUMNS.items():
        if table not in live_tables:
            continue
        have = {c["name"] for c in insp.get_columns(table)}
        for name in columns:
            if name not in have:
                continue
            # SQLite gained DROP COLUMN in 3.35; on anything older this raises
            # and the boot should not fail over it, so the error is logged and
            # the column stays until the database is upgraded.
            try:
                conn.execute(text(f'ALTER TABLE "{table}" DROP COLUMN "{name}"'))
                dropped.append(f"{table}.{name}")
            except Exception:  # noqa: BLE001 — an un-droppable column must not stop the app
                log.exception("could not drop retired column %s.%s", table, name)
    return dropped


def _backfill_user_names(conn) -> int:
    """Split the one-box `name` of accounts made before first/last name existed.

    The first word becomes the first name and the rest the last name — the
    same split the top bar would otherwise have to guess at on every page.
    """
    rows = conn.execute(text(
        'SELECT id, name FROM users WHERE first_name IS NULL OR last_name IS NULL'
    )).all()
    for uid, name in rows:
        parts = str(name or "").strip().split()
        conn.execute(
            text('UPDATE users SET first_name = :f, last_name = :l WHERE id = :id'),
            {"f": parts[0] if parts else "", "l": " ".join(parts[1:]), "id": uid},
        )
    return len(rows)


# The column each database keeps rows in physical order by — what an
# un-ordered SELECT hands back, and so the order invoice lines were displayed,
# numbered and printed in before `position` existed.
_PHYSICAL_ORDER = {"postgresql": "ctid", "sqlite": "rowid"}


def _backfill_line_positions(conn, dialect_name: str) -> int:
    """Give every invoice line without a `position` the place it already had.

    Carton serial numbers run down an invoice's lines in order, and until now
    that order was whatever the database returned. Shipped paperwork was
    printed in that order, so it is frozen exactly as it stood — nothing about
    an existing invoice's serial ranges moves. Only new invoices are written in
    the item sequence.
    """
    phys = _PHYSICAL_ORDER.get(dialect_name)
    tail = f", {phys}" if phys else ""
    invoices = [r[0] for r in conn.execute(text(
        'SELECT DISTINCT invoice_id FROM invoice_lines WHERE "position" IS NULL'
    ))]
    done = 0
    for inv_id in invoices:
        ids = [r[0] for r in conn.execute(text(
            'SELECT id FROM invoice_lines WHERE invoice_id = :i '
            f'ORDER BY CASE WHEN "position" IS NULL THEN 1 ELSE 0 END, "position"{tail}'
        ), {"i": inv_id})]
        for pos, lid in enumerate(ids):
            conn.execute(text('UPDATE invoice_lines SET "position" = :p WHERE id = :id'),
                         {"p": pos, "id": lid})
        done += len(ids)
    return done


def _backfill_line_serials(conn) -> int:
    """Store the carton numbers every existing line already prints with.

    Until `serial_from` existed the numbers were counted down the lines from
    the invoice's serial start (or the number in its shipping marks, or 2001)
    every time they were shown. That count is written down once, here, so the
    paperwork already issued keeps exactly the numbers it carries — and from
    now on removing a line no longer shifts the ones after it.
    """
    # Read in two queries and written back one statement per invoice: the
    # database can be an ocean away (Neon, us-east-2 — ~0.3 s a round trip),
    # and a statement per line held the tables locked for minutes at startup.
    pending = {r[0] for r in conn.execute(text(
        "SELECT DISTINCT invoice_id FROM invoice_lines WHERE serial_from IS NULL"
    ))}
    if not pending:
        return 0
    heads = {r[0]: r[1:] for r in conn.execute(text("SELECT id, serial_start, ship FROM invoices"))
             if r[0] in pending}
    lines: dict = {}
    for r in conn.execute(text(
        'SELECT invoice_id, id, boxes, serial_from FROM invoice_lines '
        'ORDER BY invoice_id, CASE WHEN "position" IS NULL THEN 1 ELSE 0 END, "position", id'
    )):
        if r[0] in heads:
            lines.setdefault(r[0], []).append(r[1:])
    done = 0
    for inv_id, (start, ship) in heads.items():
        if isinstance(ship, str):
            try:
                ship = json.loads(ship)
            except ValueError:
                ship = {}
        m = re.search(r"(\d{3,})", str((ship or {}).get("marks") or ""))
        nxt = int(start or 0) or (int(m.group(1)) if m else 2001)
        fill = {}
        for lid, boxes, frm in lines.get(inv_id, []):
            if frm is None:
                frm = fill[lid] = nxt
            nxt = max(nxt, frm + int(boxes or 0))
        if not fill:
            continue
        ids = list(fill)
        params = {f"i{n}": lid for n, lid in enumerate(ids)}
        params.update({f"f{n}": fill[lid] for n, lid in enumerate(ids)})
        cases = " ".join(f"WHEN :i{n} THEN :f{n}" for n in range(len(ids)))
        conn.execute(text(
            f"UPDATE invoice_lines SET serial_from = CASE id {cases} END "
            f"WHERE id IN ({', '.join(f':i{n}' for n in range(len(ids)))})"
        ), params)
        done += len(ids)
    return done


from .calc import STANDARD_BPC, standard_boxes, default_processing_pct, default_bundles  # noqa: E402  (V-7.12.0, V-7.18.3, V-7.18.4)


def _done(conn, key: str) -> bool:
    return conn.execute(text("SELECT 1 FROM settings WHERE key = :k"), {"k": key}).first() is not None


def _mark_done(conn, key: str) -> None:
    conn.execute(text("INSERT INTO settings (key, value, updated_at) VALUES (:k, :v, CURRENT_TIMESTAMP)"),
                 {"k": key, "v": json.dumps({"done": True})})


def _backfill_supplier_commission(conn) -> int:
    """Carry Setup → Additional settings → Supplier commission onto the
    suppliers themselves (V-7.12.0), once. A board never saved stood for Hansa
    at 3 %, so that is what is carried over then."""
    key = "migr_v7120_commission"
    if _done(conn, key):
        return 0
    row = conn.execute(text("SELECT value FROM settings WHERE key = 'supplier_commission'")).first()
    sups = conn.execute(text("SELECT id, code, name, commission_pct FROM suppliers")).all()
    rows = []
    if row is None:
        rows = [{"supplier_id": sid, "pct": 3.0} for sid, code, name, _ in sups
                if "hansa" in f"{name or ''} {code or ''}".lower()]
    else:
        val = row[0]
        if isinstance(val, str):
            try:
                val = json.loads(val)
            except ValueError:
                val = {}
        rows = (val or {}).get("rows") or []
    if not sups:
        return 0                     # nothing to carry yet — try again next boot
    have = {sid: pct for sid, _, _, pct in sups}
    done = 0
    for r in rows:
        sid = str((r or {}).get("supplier_id") or "")
        try:
            pct = float(r.get("pct"))
        except (TypeError, ValueError, AttributeError):
            continue
        if sid in have and have[sid] is None and 0 <= pct <= 100:
            conn.execute(text("UPDATE suppliers SET commission_pct = :p WHERE id = :i"), {"p": pct, "i": sid})
            done += 1
    _mark_done(conn, key)
    return done


def _backfill_processing_pct(conn) -> int:
    """Give each supplier the direct processing cost % the client's cost sheets
    use (V-7.18.3) — Oswin 10, VP / Hansa / Kiran 8, Pushpam 40 — once, and
    only where none is set. A supplier the sheets do not name stays unset."""
    key = "migr_v7183_processing_pct"
    if _done(conn, key):
        return 0
    sups = conn.execute(text("SELECT id, code, name, processing_pct FROM suppliers")).all()
    if not sups:
        return 0                     # nothing to fill yet — try again next boot
    done = 0
    for sid, code, name, have in sups:
        pct = default_processing_pct(f"{code or ''} {name or ''}")
        if have is None and pct is not None:
            conn.execute(text("UPDATE suppliers SET processing_pct = :p WHERE id = :i"), {"p": pct, "i": sid})
            done += 1
    _mark_done(conn, key)
    return done


def _backfill_bundles(conn) -> int:
    """Setup → Suppliers → Bundles (V-7.18.4), filled once where unset: Yes
    for Oswin and Pushpam, No for every other supplier."""
    key = "migr_v7184_bundles"
    if _done(conn, key):
        return 0
    sups = conn.execute(text("SELECT id, code, name, bundles FROM suppliers")).all()
    if not sups:
        return 0                     # nothing to fill yet — try again next boot
    done = 0
    for sid, code, name, have in sups:
        if have is None:
            conn.execute(text("UPDATE suppliers SET bundles = :b WHERE id = :i"),
                         {"b": default_bundles(f"{code or ''} {name or ''}"), "i": sid})
            done += 1
    _mark_done(conn, key)
    return done


def _backfill_buyer_scans(conn) -> int:
    """The buyer's signature and round stamp (V-7.18.4), filled once from the
    seed for a buyer that has neither — Corecomp's, as they sign their order.
    Anything already uploaded in Setup stands."""
    key = "migr_v7184_buyer_scans"
    if _done(conn, key):
        return 0
    buyers = conn.execute(text("SELECT id, name, signature, stamp FROM buyers")).all()
    if not buyers:
        return 0                     # nothing to fill yet — try again next boot
    from .masters_import import load_seed
    seed = {(b.get("name") or "").strip().lower(): b for b in load_seed().get("buyers", [])}
    done = 0
    for bid, name, sig, stamp in buyers:
        row = seed.get((name or "").strip().lower())
        if not row:
            continue
        for col, have in (("signature", sig), ("stamp", stamp)):
            if not have and row.get(col):
                conn.execute(text(f"UPDATE buyers SET {col} = :v WHERE id = :i"), {"v": row[col], "i": bid})
                done += 1
    _mark_done(conn, key)
    return done


def _backfill_standard_boxes(conn) -> int:
    """Kiran, VP and Hansa items with no boxes per container are given 500,
    once (V-7.12.0) — a figure cleared on purpose later stays cleared."""
    key = "migr_v7120_boxes_per_container"
    if _done(conn, key):
        return 0
    if conn.execute(text("SELECT 1 FROM items LIMIT 1")).first() is None:
        return 0                     # an empty master — the item forms default it
    sups = conn.execute(text("SELECT id, code, name FROM suppliers")).all()
    ids = [sid for sid, code, name in sups if standard_boxes(code) or standard_boxes(name)]
    done = 0
    for sid in ids:
        done += conn.execute(text(
            "UPDATE items SET boxes_per_container = :n WHERE supplier_id = :s AND boxes_per_container IS NULL"
        ), {"n": STANDARD_BPC, "s": sid}).rowcount or 0
    _mark_done(conn, key)
    return done


from .calc import default_product_group  # noqa: E402  (V-7.12.2)


def _backfill_product_groups(conn) -> int:
    """Every item without a Group is given its supplier's, once (V-7.12.2):
    Oswin's pipes PP Extruded Pipes – BST, M/F and its hydro tubes Hydro Tubes
    (PFH); Kiran, VP and Hansa's PP range PP Moulded Fittings and their GRN
    range Nylon Moulded Fittings; the corrugated boxes Printed Paper Labels,
    Corrugated Boxes, Self Adhesive Tapes. A Group changed on the item later
    is never touched again."""
    key = "migr_v7122_product_groups"
    if _done(conn, key):
        return 0
    if conn.execute(text("SELECT 1 FROM items LIMIT 1")).first() is None:
        return 0                     # an empty master — the import and the forms give it
    sups = {sid: f"{code or ''} {name or ''}" for sid, code, name in
            conn.execute(text("SELECT id, code, name FROM suppliers")).all()}
    rows = conn.execute(text(
        "SELECT id, supplier_id, \"group\", code, gd, sticker_rule FROM items "
        "WHERE product_group IS NULL OR TRIM(product_group) = ''")).all()
    done = 0
    for iid, sid, group, code, gd, rule in rows:
        pg = default_product_group(sups.get(sid, ""), group, code or gd, rule)
        if pg:
            conn.execute(text("UPDATE items SET product_group = :p WHERE id = :i"), {"p": pg, "i": iid})
            done += 1
    _mark_done(conn, key)
    return done


from .calc import is_oswin, oswin_boxes  # noqa: E402  (V-7.15.0)


def _backfill_oswin_boxes(conn) -> int:
    """Every Oswin item takes its boxes per container off the client's sheet
    (Docs/Oswin Boxes per Container.xlsx → app/data/oswin_boxes.json), once
    (V-7.15.0) — found by GD code, else by item code. The sheet is the
    figure: an item it names is set to it, whatever it held (Oswin's items
    had none — the box's volume stood in). Items the sheet does not name (the
    plain pipes, the black tubing) are left as they are. One statement, so a
    hosted database is not asked a hundred times."""
    key = "migr_v7150_oswin_boxes"
    if _done(conn, key):
        return 0
    if conn.execute(text("SELECT 1 FROM items LIMIT 1")).first() is None:
        return 0                     # an empty master — the import gives it
    sids = [sid for sid, code, name in conn.execute(text("SELECT id, code, name FROM suppliers")).all()
            if is_oswin(f"{code or ''} {name or ''}")]
    moves = []
    for sid in sids:
        for iid, gd, code, have in conn.execute(text(
                "SELECT id, gd, code, boxes_per_container FROM items WHERE supplier_id = :s"), {"s": sid}).all():
            n = oswin_boxes(gd, code)
            if n and n != (have or 0):
                moves.append((iid, n))
    if moves:
        params, whens = {}, []
        for k, (iid, n) in enumerate(moves):
            params[f"i{k}"], params[f"n{k}"] = iid, n
            whens.append(f"WHEN :i{k} THEN :n{k}")
        ids = ", ".join(f":i{k}" for k in range(len(moves)))
        conn.execute(text(f"UPDATE items SET boxes_per_container = CASE id {' '.join(whens)} END "
                          f"WHERE id IN ({ids})"), params)
    _mark_done(conn, key)
    return len(moves)


def run_migrations() -> list[str]:
    """Add every model column the database is missing. Returns what it did."""
    applied: list[str] = []
    insp = inspect(engine)
    live_tables = set(insp.get_table_names())
    dialect = engine.dialect

    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            if table.name not in live_tables:
                continue                      # create_all will make it whole
            have = {c["name"] for c in insp.get_columns(table.name)}
            for col in table.columns:
                if col.name in have:
                    continue
                # Added nullable, always: a NOT NULL column cannot be bolted
                # onto a table that already has rows without a server default,
                # and the ORM fills the value on every write anyway.
                ddl = str(CreateColumn(col).compile(dialect=dialect)).replace(" NOT NULL", "")
                conn.execute(text(f'ALTER TABLE "{table.name}" ADD COLUMN {ddl}'))
                applied.append(f"{table.name}.{col.name}")

                default = BACKFILL.get(table.name, {}).get(col.name)
                if default is not None:
                    conn.execute(text(
                        f'UPDATE "{table.name}" SET "{col.name}" = {default} '
                        f'WHERE "{col.name}" IS NULL'
                    ))

        dropped = _drop_retired_columns(conn, insp, live_tables)

        # Value backfills that need more than a constant. Each one only touches
        # rows still missing the value, so a second boot does nothing.
        if "users" in live_tables:
            named = _backfill_user_names(conn)
            if named:
                applied.append(f"users.first_name/last_name×{named}")
        if "invoice_lines" in live_tables:
            placed = _backfill_line_positions(conn, dialect.name)
            if placed:
                applied.append(f"invoice_lines.position×{placed}")
            # After the positions: the old running count followed them.
            numbered = _backfill_line_serials(conn)
            if numbered:
                applied.append(f"invoice_lines.serial_from×{numbered}")
        if {"settings", "suppliers"} <= live_tables:
            moved = _backfill_supplier_commission(conn)
            if moved:
                applied.append(f"suppliers.commission_pct×{moved}")
            costed = _backfill_processing_pct(conn)
            if costed:
                applied.append(f"suppliers.processing_pct×{costed}")
            split = _backfill_bundles(conn)
            if split:
                applied.append(f"suppliers.bundles×{split}")
            if "buyers" in live_tables:
                scans = _backfill_buyer_scans(conn)
                if scans:
                    applied.append(f"buyers.signature/stamp×{scans}")
            if "items" in live_tables:
                filled = _backfill_standard_boxes(conn)
                if filled:
                    applied.append(f"items.boxes_per_container×{filled}")
                grouped = _backfill_product_groups(conn)
                if grouped:
                    applied.append(f"items.product_group×{grouped}")
                oswin = _backfill_oswin_boxes(conn)
                if oswin:
                    applied.append(f"items.boxes_per_container(Oswin)×{oswin}")

    if applied:
        log.info("schema migration added: %s", ", ".join(applied))
    if dropped:
        log.warning("schema migration dropped: %s", ", ".join(dropped))
    return applied + [f"-{d}" for d in dropped]
