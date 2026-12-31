"""SQLAlchemy ORM models — the production data model for the export system.

Mirrors the domain proven in prototype-2 but with real persistence:
accounts and their access rights, masters (suppliers, buyers, items,
transports), the buyer order book (purchase-order lines), packing invoices
with their shipment lifecycle, and the costing sheet.
No seed / dummy rows are created — every record is entered through the API.
"""
import uuid
from datetime import datetime

from sqlalchemy import Boolean, Column, String, Text, Integer, Float, ForeignKey, JSON, DateTime, UniqueConstraint
from sqlalchemy.orm import relationship

from .database import Base


def new_id() -> str:
    return uuid.uuid4().hex[:12]


class User(Base):
    """An account. `role` is "admin" (everything, plus user management) or
    "user" (only the leaf permissions ticked in `access`). Accounts are made by
    an admin under Setup -> Users; there is no public sign-up.

    Email verification: a user proves the address once — a one-time passcode
    on their very first sign-in — and `email_verified` stays true from then on,
    so every later sign-in is just email + password. An admin re-proves it once
    per session lifetime: `otp_verified_at` records the last passcode they
    passed, and a sign-in more than OTP_ADMIN_REVERIFY_HOURS later asks again.
    The pending challenge itself lives in `otp_*` and is cleared once used.

    Passwords are bcrypt hashes and nothing else. There is no readable-back
    copy: an admin who needs to restore access to an account sets a new
    password, which the holder is then made to replace on their next sign-in.
    """
    __tablename__ = "users"
    id = Column(String, primary_key=True, default=new_id)
    email = Column(String, nullable=False, unique=True, index=True)
    password_hash = Column(String, nullable=False)
    name = Column(String, nullable=False)
    # The name in two parts, as Setup → Users now asks for it. `name` stays the
    # full name every older reader (mail greetings, the audit trail) uses; the
    # top bar greets people by `first_name` alone.
    first_name = Column(String, default="")
    last_name = Column(String, default="")
    role = Column(String, nullable=False, default="user")     # admin | user
    status = Column(String, nullable=False, default="pending")  # pending | active | disabled
    access = Column(JSON, nullable=False, default=list)        # ["orders.entry", ...]
    created_at = Column(DateTime, default=datetime.utcnow)
    last_login = Column(DateTime, nullable=True)
    # Setup -> Activity log (V-7.18.2, app/activity.py). All nullable: an
    # account that has not been seen since the upgrade simply shows blank.
    last_login_ip = Column(String, nullable=True)
    last_logout_at = Column(DateTime, nullable=True)   # signed out by hand
    last_seen_at = Column(DateTime, nullable=True)
    last_seen_ip = Column(String, nullable=True)
    last_screen = Column(String, nullable=True)
    last_action = Column(String, nullable=True)
    last_action_at = Column(DateTime, nullable=True)
    # Email verification / one-time passcode state
    email_verified = Column(Boolean, nullable=False, default=False)
    email_verified_at = Column(DateTime, nullable=True)
    otp_verified_at = Column(DateTime, nullable=True)   # last passcode passed
    otp_hash = Column(String, nullable=True)            # HMAC of the live code
    otp_expires_at = Column(DateTime, nullable=True)
    otp_sent_at = Column(DateTime, nullable=True)       # for the resend cooldown
    otp_attempts = Column(Integer, nullable=False, default=0)

    # Every session token carries this number. Bumping it makes each one that
    # was already issued stop decoding as valid, which is what "sign out
    # everywhere" and "this account was just disabled" actually need — a JWT
    # is otherwise good until it expires, whatever happens to the account.
    token_version = Column(Integer, nullable=False, default=1)

    # ---------- Sign-in failures (see app/lockout.py) ----------
    # `failed_attempts` is the run since the last success and drives the soft
    # lock; `failed_window_start` dates that run so the hard threshold can be
    # read over a day rather than over all time.
    failed_attempts = Column(Integer, nullable=False, default=0)
    failed_window_start = Column(DateTime, nullable=True)
    locked_until = Column(DateTime, nullable=True)      # soft lock, expires by itself
    hard_locked = Column(Boolean, nullable=False, default=False)  # needs a human
    last_failed_at = Column(DateTime, nullable=True)
    last_failed_ip = Column(String, nullable=True)

    # An admin-set password is a delivery mechanism, not a secret — it is
    # spoken aloud or typed into a chat window. This makes it last exactly one
    # sign-in, after which only the holder knows the live password.
    must_change_password = Column(Boolean, nullable=False, default=False)
    password_changed_at = Column(DateTime, nullable=True)
    # bcrypt hashes of the last few passwords, newest first. Hashes only —
    # nothing here can be read back into a password.
    password_history = Column(JSON, nullable=False, default=list)


class AuditLog(Base):
    """Append-only record of everything worth answering "who did that?" about.

    Written for sign-ins, lockouts, password changes, permission edits and
    account deletion. Nothing updates or deletes a row: the value of the table
    is that it only ever grows, so an admin cannot quietly tidy their own
    tracks through the application.
    """
    __tablename__ = "audit_log"
    id = Column(String, primary_key=True, default=new_id)
    at = Column(DateTime, nullable=False, default=datetime.utcnow, index=True)
    action = Column(String, nullable=False, index=True)   # "auth.login.ok", "user.password.set", …
    actor_id = Column(String, nullable=True, index=True)  # who did it (None = anonymous)
    actor_email = Column(String, nullable=True)           # kept flat: the account may be deleted later
    target_id = Column(String, nullable=True, index=True)  # what it was done to
    target_label = Column(String, nullable=True)
    ip = Column(String, nullable=True)
    user_agent = Column(String, nullable=True)
    outcome = Column(String, nullable=False, default="ok")  # ok | denied | error
    detail = Column(JSON, nullable=True)                 # never a password or a code


class RateLimitHit(Base):
    """One counted request, for the sliding windows in app/ratelimit.py.

    In the database rather than in memory on purpose: Render's free tier stops
    the container after about fifteen minutes of quiet, and an in-process
    counter would come back empty every time — handing an attacker a fresh
    budget for the cost of a pause.
    """
    __tablename__ = "rate_limit_hits"
    id = Column(String, primary_key=True, default=new_id)
    bucket = Column(String, nullable=False, index=True)   # "login:ip:1.2.3.4"
    at = Column(DateTime, nullable=False, default=datetime.utcnow, index=True)


class Supplier(Base):
    """A manufacturer we buy from. Address / PIN / state come from the client's
    master workbook (Sheet1) and print on the supplier PO and e-way bill."""
    __tablename__ = "suppliers"
    id = Column(String, primary_key=True, default=new_id)
    code = Column(String, nullable=False)
    name = Column(String, nullable=False)
    place = Column(String, default="")
    gstin = Column(String, default="")
    addr = Column(String, default="")
    pin = Column(String, default="")
    state = Column(String, default="")
    weights = Column(String, default="auto")  # "auto" | "manual"
    # The supplier's own reference for our orders — prints under the shipping
    # marks on their purchase order, beside our own reference.
    your_reference = Column(String, default="")
    # GST charged on this supplier's goods, in percent (12 means 12 %). Every
    # item the supplier makes is taxed at it. NULL means "not set", and the
    # documents fall back to the rate the item's HSN code implies, as before.
    gst_pct = Column(Float, nullable=True)
    # Setup → Suppliers (V-7.12.0). `cartons`: whether this supplier's goods
    # are packed in cartons we pay for — No leaves the carton cost off its
    # lines in Post Shipment → Costing and off its pieces on the price list.
    # NULL reads as Yes, which is how every supplier was costed before.
    cartons = Column(Boolean, nullable=True)
    # The buying commission on this supplier's goods, in percent of the
    # purchase value (Hansa 3 → 3 %). Moved here from Setup → Additional
    # settings → Supplier commission; migrate.py carries the old board over.
    # NULL = none.
    commission_pct = Column(Float, nullable=True)
    # V-7.18.3: the direct cost of processing on the cost sheet (28), in percent
    # of the value of the indigenous raw materials (the purchase value) — as
    # the client's cost sheets work it: Oswin 10, VP / Hansa / Kiran 8,
    # Pushpam 40. NULL = not set: the sheet then shows 0 and says so.
    processing_pct = Column(Float, nullable=True)
    # V-7.18.4: whether this supplier's goods are split into cartons and
    # bundles on its packing — the PACKED IN column and the CARTONS / BUNDLES
    # rows under the total. Oswin and Pushpam Yes, every other supplier No.
    # NULL reads as the default for the supplier's name (calc.default_bundles).
    bundles = Column(Boolean, nullable=True)
    # V-7.14.0: the supplier's GST office — the jurisdictional officer the GST
    # declaration of an export under LUT is addressed to, a line to a line
    # ("The Asst Commissioner of UTGST & CGST" / "Udyog Bhavan, 3rd Floor," …).
    gst_office = Column(String, default="")


class Buyer(Base):
    __tablename__ = "buyers"
    id = Column(String, primary_key=True, default=new_id)
    name = Column(String, nullable=False)
    brand = Column(String, default="")
    country = Column(String, default="")
    curr = Column(String, default="USD")
    ship_to = Column(String, default="")
    addr = Column(String, default="")
    order_no = Column(String, default="")
    # Our own file reference for this buyer — prints under the shipping marks
    # on the supplier purchase order and carries into the Excel exports.
    our_reference = Column(String, default="")
    # The buyer's own letterhead, as it appears on their purchase order — the
    # form document 17 reproduces. `ac_code` is the account code they file us
    # under; the rest is the contact strip along the foot of their paper.
    tagline = Column(String, default="")
    ac_code = Column(String, default="")
    abn = Column(String, default="")
    acn = Column(String, default="")
    tel = Column(String, default="")
    fax = Column(String, default="")
    web = Column(String, default="")
    email = Column(String, default="")
    po_box = Column(String, default="")
    # The mark above their name on that same letterhead — a data: URL (Setup's
    # upload reads the file straight into one) or a path under public/. Kept as
    # Text since a data: URL runs well past String's practical length.
    logo = Column(Text, default="")
    # Their signature and round stamp, as they sign and stamp their own order
    # (V-7.18.4) — data: URLs like the logo. Printed on the PDF of document 17
    # only, never in its Excel or Word copy.
    signature = Column(Text, default="")
    stamp = Column(Text, default="")
    # The ports this buyer takes delivery at, picked from Setup → Additional
    # settings → Ship to port. `ship_to` stays the free-text field the
    # documents print; the list is what the shipment forms offer.
    ports = Column(JSON, nullable=False, default=list)


class Item(Base):
    """One product of one supplier — a row of the client's master workbook.

    The workbook keeps a sheet per supplier range (Kiran, Hansa-PP, Hansa-GRN,
    Oswin, VP-PP, VP-GRN) and the ranges do not share every formula, so each
    row carries the `sticker_rule` its numbers were produced with. See
    `calc.derive_line` for the three variants — everything else (boxes,
    volume, weights, value, FOB, RBI reference) is common.
    """
    __tablename__ = "items"
    id = Column(String, primary_key=True, default=new_id)
    code = Column(String, nullable=False)
    gd = Column(String, default="")
    oswin = Column(String, default="")
    gl = Column(String, default="")
    size = Column(String, default="")
    length = Column(String, default="")
    pack_unit = Column(Integer, default=0)   # pieces per inner bag / unit pack
    packing = Column(Integer, default=1)     # pieces (or metres) per box
    description = Column(String, default="")
    barcode = Column(String, default="")
    hsn = Column(String, default="")
    volume = Column(Float, default=0.0)      # m³ per box
    net_per_box = Column(Float, default=0.0)
    gross_per_box = Column(Float, default=0.0)
    bg_per_box = Column(Float, default=0.0)  # bag stickers per box
    p_per_box = Column(Float, default=0.0)   # piece stickers per box
    type_up = Column(Integer, default=0)     # labels printed per sheet
    sticker_mult = Column(Float, default=1.1)      # (bg + p) × this
    sticker_round = Column(Boolean, default=False)  # …then rounded (GRN range)
    stickers_fixed = Column(Float, default=0.0)     # typed-in override, 0 = derive
    label_spoilage = Column(Float, default=1.0)     # 1.05 on the Oswin range
    sticker_rule = Column(String, default="pp")    # provenance: pp | grn | oswin
    uom = Column(String, default="PCS")            # PCS | MTR
    value_mode = Column(String, default="piece")   # piece | 100 | custom
    unit_value = Column(Float, default=0.0)
    fob_mode = Column(String, default="100")        # piece | 100 | custom
    unit_fob100 = Column(Float, default=0.0)
    # The size band the client's workbook files it under — 25 MM (1"), PP
    # PIPES M/F THREADED, GRN Range … The papers still read it: it heads the
    # bands on the supplier sheets and gives a pipe its bore and its thread.
    # Setup → Items shows it as "Size band" since V-7.12.2.
    group = Column(String, default="")
    # The item's Group (V-7.12.2) — one of Setup → Additional settings →
    # Groups: PP Extruded Pipes – BST, M/F, Hydro Tubes (PFH), PP Moulded
    # Fittings, Nylon Moulded Fittings, Printed Paper Labels, Corrugated Boxes,
    # Self Adhesive Tapes. It decides which table an item prints in on the
    # papers. migrate.py gave every item its supplier's once.
    product_group = Column(String, default="")
    source_sheet = Column(String, default="")     # provenance in Masters.xlsx
    supplier_id = Column(String, ForeignKey("suppliers.id"), nullable=True)
    # What the item travels in — one of Setup → Additional settings →
    # Packaging types. Every row in the master started out in cartons.
    packaging_type = Column(String, default="Cartons")
    # When the four price fields above took their present figures — the date
    # the prices hold from (Other Reports → Price list asks for it, since a
    # price agreed in April may only be typed in in June) and the moment they
    # were saved. NULL on both means the price came in with the master and has
    # never been revised. Kept here, rather than read off price_versions, so the
    # item list every screen reads costs no extra query.
    price_from = Column(String, nullable=True)        # ISO yyyy-mm-dd
    price_set_at = Column(DateTime, nullable=True)
    # Boxes of this item a standard container takes (V-7.11.0) — PP1509: 500.
    # Times the pieces per box, it is what the price list spreads a container's
    # transport and clearing over to cost one piece. NULL = not set: the price
    # list then works it out from the box's volume (calc.boxes_per_container).
    boxes_per_container = Column(Integer, nullable=True)


class Transport(Base):
    """A carrier. One transporter may serve several suppliers (the workbook
    lists "Oswin Plastic Pvt Ltd, VP Plastic" against one carrier), so the
    full set lives in `supplier_ids`; `supplier_id` keeps the first of them
    for the older single-supplier reads."""
    __tablename__ = "transports"
    id = Column(String, primary_key=True, default=new_id)
    name = Column(String, nullable=False)
    transport_id = Column(String, default="")
    supplier_id = Column(String, ForeignKey("suppliers.id"), nullable=True)
    supplier_ids = Column(JSON, nullable=False, default=list)


class PurchaseOrderLine(Base):
    """One item line of a buyer purchase order. Rows sharing `po` form one PO.

    The four price columns are a *snapshot* taken when the order was placed, so
    correcting an item's price in Setup never silently rewrites an order that
    was already agreed. NULL means "no snapshot" (rows written before the
    columns existed) and falls back to the item master's current price.
    Setup → Items → "Apply to all pending orders" refreshes the snapshot on
    every line that still has boxes outstanding; delivered lines keep theirs.
    """
    __tablename__ = "po_lines"
    id = Column(String, primary_key=True, default=new_id)
    po = Column(String, nullable=False, index=True)
    date = Column(String, nullable=False)  # ISO yyyy-mm-dd
    item_id = Column(String, ForeignKey("items.id"), nullable=False)
    qty = Column(Integer, default=0)
    rbi = Column(Float, default=0.0)
    buyer_id = Column(String, ForeignKey("buyers.id"), nullable=True)
    unit_value = Column(Float, nullable=True)     # ₹, as agreed on this order
    value_mode = Column(String, nullable=True)    # piece | 100 | custom
    unit_fob100 = Column(Float, nullable=True)    # $, as agreed on this order
    fob_mode = Column(String, nullable=True)      # piece | 100 | custom
    # How this line travels when it is not what the item would by itself
    # (V-7.10.2): "bundle" | "carton". NULL = as the item goes — Setup →
    # Additional settings → Packaging by length, else Setup → Items → Packaging.
    # An invoice line that names none takes this from the orders it clears.
    packaging = Column(String, nullable=True)


class Invoice(Base):
    __tablename__ = "invoices"
    id = Column(String, primary_key=True, default=new_id)
    invoice_no = Column(String, nullable=False)
    date = Column(String, nullable=False)
    buyer_id = Column(String, ForeignKey("buyers.id"), nullable=True)
    rbi = Column(Float, default=0.0)
    serial_start = Column(Integer, default=0)
    # One past the highest carton number this invoice has ever allotted. A
    # line added later starts here, so numbers once given to a line that was
    # removed are never handed to another item (calc.lock_serials). NULL on an
    # invoice from before the column — read as one past its last line.
    serial_next = Column(Integer, nullable=True)
    vehicles = Column(JSON, default=dict)            # { supplierId: {vehicleNo,transportId,transportName,source,dest} }
    ship = Column(JSON, default=dict)                # BL / container / shipping fields
    step_skip = Column(JSON, default=dict)           # { vehicle, container, ship }
    packing_transports = Column(JSON, default=dict)  # { supplierId: transportId }
    # How this invoice's boxes come off the order book: "fifo" clears the oldest
    # open order first; "custom" takes them from the orders named on each line
    # (InvoiceLine.po_alloc). NULL on an invoice from before the column — FIFO.
    allocation = Column(String, default="fifo")
    # Post Shipment → Costing (V-7.11.0): this container's own charges and the
    # rate its dollars were realised at — {barcode_sheet, carton_price,
    # transport, other, bank, insurance, coo, realization_rate}. NULL until the
    # costing is first saved; calc.costing_inputs fills the gaps.
    costing = Column(JSON(none_as_null=True), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    # Read back in the order the cartons were numbered in — `position` is set
    # when the invoice is written (see routers/invoices.py), so the serial
    # ranges every screen and document derives from it can never reshuffle.
    # Loaded for every invoice of a query in one extra SELECT ("selectin"),
    # not one SELECT per invoice the first time each is touched — every list,
    # report and ledger walks all the lines, and each query is a round trip.
    lines = relationship("InvoiceLine", back_populates="invoice", cascade="all, delete-orphan",
                         order_by="InvoiceLine.position", lazy="selectin")


class InvoiceLine(Base):
    """One item's boxes on a packing invoice.

    The prices are frozen the moment the invoice is created, taken from the
    purchase orders these boxes actually clear. Once goods are delivered and
    invoiced, that paperwork is history: the customs invoice, the supplier's
    bill and the bank documents were all raised at those figures, so
    re-downloading them a year later must reproduce them exactly — never
    today's price. NULL means an invoice written before this column existed
    and falls back to the item master, as it always did.
    """
    __tablename__ = "invoice_lines"
    id = Column(String, primary_key=True, default=new_id)
    invoice_id = Column(String, ForeignKey("invoices.id", ondelete="CASCADE"), nullable=False)
    item_id = Column(String, ForeignKey("items.id"), nullable=False)
    supplier_id = Column(String, ForeignKey("suppliers.id"), nullable=True)
    boxes = Column(Integer, default=0)
    unit_value = Column(Float, nullable=True)     # ₹ per piece, as invoiced
    value_mode = Column(String, nullable=True)    # piece | 100 | custom
    unit_fob100 = Column(Float, nullable=True)    # $ per piece / per 100, as invoiced
    fob_mode = Column(String, nullable=True)      # piece | 100 | custom
    # Where this line sits on the invoice. Carton serials run down the lines in
    # this order, so it is stored rather than left to whatever order the
    # database hands rows back in. New invoices are written in the item
    # sequence (calc.item_rank); invoices that predate the column keep the
    # order they were always read in (migrate.py backfills it).
    position = Column(Integer, nullable=True)
    # The first carton number this line was allotted — fixed once allotted, as
    # customs have it from then on. Removing another line leaves a gap rather
    # than renumbering the rest (calc.lock_serials); the range is
    # serial_from … serial_from + boxes − 1. NULL only on a line written before
    # the column existed, which migrate.py fills in from the old running count.
    serial_from = Column(Integer, nullable=True)
    # Custom PO only: which purchase orders these boxes come off,
    # [{"po": "2036486", "boxes": 12}, …]. NULL means FIFO. The ledger gives
    # these boxes to those orders before any FIFO box is walked
    # (calc.compute_ledger), so a later or back-dated invoice cannot take them.
    po_alloc = Column(JSON(none_as_null=True), nullable=True)
    # "bundle" | "carton" chosen for this line (V-7.10.2); NULL = as its
    # orders say, else as the item goes (lib/packaging.js).
    packaging = Column(String, nullable=True)
    invoice = relationship("Invoice", back_populates="lines")


class PriceRevision(Base):
    """One save of Other Reports → Price list: a set of prices that hold from
    one date. The supplier list (`scope` "supplier") sets what the item master
    carries; a buyer's list (`scope` "buyer", with `buyer_id`) sets what that
    buyer is sold at. Its rows are `PriceVersion`s; withdrawing the revision
    withdraws every one of them, which is how a whole price change is undone."""
    __tablename__ = "price_revisions"
    id = Column(String, primary_key=True, default=new_id)
    scope = Column(String, nullable=False, default="supplier")   # supplier | buyer
    buyer_id = Column(String, ForeignKey("buyers.id"), nullable=True, index=True)
    effective = Column(String, nullable=False)                    # ISO date the prices hold from
    margin_pct = Column(Float, nullable=True)                     # buyer list: the margin asked for
    note = Column(String, default="")
    # Supplier list: the supplier's own reference for these rates ("Your E-mail
    # Dt 06.02.2023 …"). The supplier PO prints the latest one in force on its
    # date as "Your Ref:" (V-7.10.1).
    your_ref = Column(String, default="")
    created_at = Column(DateTime, default=datetime.utcnow)
    created_by = Column(String, default="")


class PriceVersion(Base):
    """One item's price from one date — the history every price list keeps.

    The price that applies on a day is the latest `active` version dated on or
    before it, so an order back-dated to March is priced at March's figures.
    Withdrawing a version ("go back to the January price") clears `active`
    rather than deleting the row, so the history stays readable and a
    withdrawal can itself be undone.

    Supplier versions carry the purchase price and FOB the item master shows.
    The first one an item is given is preceded by a `baseline` version holding
    what the master said until then (`effective` ""), so going back past every
    revision returns the item to its original figures.

    Buyer versions are either `margin` — the supplier's price on the day,
    marked up by `margin_pct` (so a later supplier revision carries through) —
    `manual`, figures typed for that buyer, or `none`, back to the supplier's
    price. `unit_value` there is the ₹ sell price and `unit_fob100` the $ FOB
    the buyer pays; on a margin version they record what the margin came to
    when it was saved.

    Orders and invoices never read this table back: each line keeps the price
    it was placed or invoiced at (PurchaseOrderLine / InvoiceLine), so nothing
    agreed before a revision moves because of it.
    """
    __tablename__ = "price_versions"
    id = Column(String, primary_key=True, default=new_id)
    revision_id = Column(String, ForeignKey("price_revisions.id"), nullable=True, index=True)
    scope = Column(String, nullable=False, default="supplier")   # supplier | buyer
    buyer_id = Column(String, ForeignKey("buyers.id"), nullable=True, index=True)
    item_id = Column(String, ForeignKey("items.id"), nullable=False, index=True)
    effective = Column(String, nullable=False, default="")       # "" = baseline
    mode = Column(String, nullable=False, default="set")         # set | baseline | mirror | margin | manual | none
    unit_value = Column(Float, nullable=True)
    value_mode = Column(String, nullable=True)
    unit_fob100 = Column(Float, nullable=True)
    fob_mode = Column(String, nullable=True)
    margin_pct = Column(Float, nullable=True)
    active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    created_by = Column(String, default="")
    withdrawn_at = Column(DateTime, nullable=True)
    withdrawn_by = Column(String, nullable=True)


class CostingLine(Base):
    """One row of the costing sheet — purchase price vs FOB, per item."""
    __tablename__ = "costing_lines"
    id = Column(String, primary_key=True, default=new_id)
    gd = Column(String, default="")
    code = Column(String, default="")
    dia = Column(String, default="")
    length = Column(String, default="")
    unit = Column(Integer, default=0)        # pcs per unit pack
    box = Column(Integer, default=0)         # pcs per box
    price_old = Column(Float, default=0.0)   # ₹ per pc, previous
    price_new = Column(Float, default=0.0)   # ₹ per pc, current
    boxes_fcl = Column(Integer, default=0)   # boxes that fit one container
    fob_now = Column(Float, default=0.0)     # $ we sell at today
    fob_old = Column(Float, default=0.0)     # $ we sold at before
    item_id = Column(String, ForeignKey("items.id"), nullable=True)


class PriceMargin(Base):
    """The profit margin one item is costed at for one buyer — Other Reports →
    Price list (V-7.11.0). The FOB it leads to is saved as the buyer's price
    (PriceVersion); the margin is kept here so the next costing starts from it."""
    __tablename__ = "price_margins"
    __table_args__ = (UniqueConstraint("buyer_id", "item_id", name="uq_price_margin"),)
    id = Column(String, primary_key=True, default=new_id)
    buyer_id = Column(String, ForeignKey("buyers.id", ondelete="CASCADE"), nullable=False)
    item_id = Column(String, ForeignKey("items.id", ondelete="CASCADE"), nullable=False)
    margin_pct = Column(Float, nullable=False, default=0.0)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    updated_by = Column(String, default="")


class Setting(Base):
    """Key/value application settings — currently the costing parameters
    (barcode ₹/sheet, transport & other ₹/FCL, exchange and realisation rates).
    A table rather than a config file because the client edits them in the UI."""
    __tablename__ = "settings"
    key = Column(String, primary_key=True)
    value = Column(JSON, nullable=False, default=dict)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
