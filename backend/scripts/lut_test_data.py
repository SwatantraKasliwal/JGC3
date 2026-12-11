"""Test data for the V-7.14.0 LUT papers, in the running app, kept apart.

Creates, through the app's own API (so every rule the app applies still applies):
  * buyer      TEST LUT BUYER
  * suppliers  TLUTD  TEST LUT DAMAN        (Daman: IGST)
               TLUTM  TEST LUT MAHARASHTRA  (Maharashtra: CGST + SGST)
  * items      TLUT-D1, TLUT-D2 (Daman), TLUT-M1, TLUT-M2 (Maharashtra)
  * orders     TEST-LUT-PO1 (2026-11-01) and TEST-LUT-PO2 (2026-11-10)
  * invoice    TEST-LUT/1 (2026-12-11), ticked "Export under LUT"

Only the TEST records are touched: the items are new, so the invoice can only
clear the TEST orders, and no real order's balance moves.

The orders are laid out so that "the PO with the most boxes" differs by supplier:
  Daman        all 28 boxes from TEST-LUT-PO1      -> 8A reads TEST-LUT-PO1-TLUTD
  Maharashtra  2 from PO1, 20 from TEST-LUT-PO2    -> 8A reads TEST-LUT-PO2-TLUTM
  both dated 01.12.2026 (ten days before the invoice).

Run from the project folder:
    python3 backend/scripts/lut_test_data.py            # create (safe to run again)
    python3 backend/scripts/lut_test_data.py --remove   # delete everything above

It asks for your email, password and (if asked) the emailed code itself; nothing
is stored. Removing the invoice and the orders needs an admin account.
Set JG_API to another address if the backend is not on http://localhost:8001.
"""
import getpass
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

API = os.environ.get("JG_API", "http://localhost:8001").rstrip("/")

BUYER = {"name": "TEST LUT BUYER", "brand": "TEST", "country": "AUSTRALIA", "curr": "USD",
         "ship_to": "FREMANTLE", "addr": "1 Test Street\nFremantle WA 6160\nAustralia",
         "ports": ["FREMANTLE"]}

SUPPLIERS = [
    {"code": "TLUTD", "name": "TEST LUT DAMAN", "place": "DAMAN", "state": "Daman and Diu",
     "gstin": "26AAAAA0000A1Z5", "addr": "Plot 1, Test Industrial Estate\nDaman", "pin": "396210",
     "gst_office": "The Asst Commissioner of UTGST & CGST\nUdyog Bhavan, 3rd Floor,\nDAMAN"},
    {"code": "TLUTM", "name": "TEST LUT MAHARASHTRA", "place": "BHIWANDI", "state": "Maharashtra",
     "gstin": "27AAAAA0000A1Z3", "addr": "Gala 2, Test Compound\nBhiwandi, Thane", "pin": "421302",
     "gst_office": ""},   # blank: 8B falls back to "The Asst Commissioner of CGST," + ruled lines
]

# code, supplier code, description, unit price (INR / piece), FOB (USD / piece)
ITEMS = [
    ("TLUT-D1", "TLUTD", "TEST PP ELBOW 20MM", 12.50, 0.21),
    ("TLUT-D2", "TLUTD", "TEST PP TEE 25MM", 18.00, 0.30),
    ("TLUT-M1", "TLUTM", "TEST PP SOCKET 20MM", 9.75, 0.17),
    ("TLUT-M2", "TLUTM", "TEST PP CAP 32MM", 22.40, 0.38),
]
PACKING = 100   # pieces a box

# order no, date, {item code: pieces}
ORDERS = [
    ("TEST-LUT-PO1", "2026-11-01", {"TLUT-D1": 2000, "TLUT-D2": 1000, "TLUT-M1": 200}),
    ("TEST-LUT-PO2", "2026-11-10", {"TLUT-M1": 2000, "TLUT-M2": 1500, "TLUT-D1": 500}),
]

INVOICE_NO = "TEST-LUT/1"
INVOICE_DATE = "2026-12-11"
# item code: boxes
INVOICE_LINES = {"TLUT-D1": 20, "TLUT-D2": 8, "TLUT-M1": 12, "TLUT-M2": 10}
SHIP = {
    "lut": True,
    "marks": "TEST 9001", "exRate": "84.50", "pod": "FREMANTLE", "finalDest": "AUSTRALIA",
    "sbNo": "9990001", "sbDate": "2026-12-13",
    "blNo": "TESTBL0001", "blDate": "2026-12-18",
    "gstDocRef": "JG/TEST/0001", "gstDocDate": "2026-12-11",
    "gstPoeRef": "JG/TEST/0002", "gstPoeDate": "2026-12-20",
    "bank": "HDFC BANK LTD, GHATKOPAR (E) BRANCH",
}


class Api:
    def __init__(self):
        self.token = None

    def call(self, method, path, body=None, ok=(200, 201, 204)):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(API + path, data=data, method=method)
        req.add_header("Accept", "application/json")
        if data is not None:
            req.add_header("Content-Type", "application/json")
        if self.token:
            req.add_header("Authorization", "Bearer " + self.token)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                raw = r.read()
                self._take_cookie(r.headers)
                return r.status, (json.loads(raw) if raw else None)
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                detail = json.loads(raw).get("detail")
            except Exception:
                detail = raw.decode(errors="replace")[:300]
            if e.code in ok:
                return e.code, None
            raise SystemExit(f"{method} {path} failed ({e.code}): {detail}")
        except urllib.error.URLError as e:
            raise SystemExit(f"Cannot reach the app at {API} ({e.reason}). Is the backend running?")

    def _take_cookie(self, headers):
        # The session comes back as an httpOnly cookie; carry it as a Bearer token.
        for h in headers.get_all("Set-Cookie") or []:
            name, _, rest = h.partition("=")
            if name.strip() == "jg_session":
                val = rest.split(";", 1)[0].strip()
                if val:
                    self.token = val

    def sign_in(self):
        email = input("Email: ").strip()
        password = getpass.getpass("Password: ")
        _, out = self.call("POST", "/api/auth/login", {"email": email, "password": password})
        if out and out.get("otp_required"):
            code = input(f"Code emailed to {out.get('email', 'you')}: ").strip()
            self.call("POST", "/api/auth/verify-otp", {"challenge": out["challenge"], "code": code})
        if not self.token:
            raise SystemExit("Signed in, but no session came back.")
        _, me = self.call("GET", "/api/auth/me")
        print(f"Signed in as {me.get('email')} ({me.get('role')})\n")
        return me


def by(rows, key, value):
    return next((r for r in rows if str(r.get(key, "")).strip() == value), None)


def create(api):
    made = []

    buyers = api.call("GET", "/api/buyers")[1]
    buyer = by(buyers, "name", BUYER["name"])
    if not buyer:
        buyer = api.call("POST", "/api/buyers", BUYER)[1]
        made.append(f"buyer     {BUYER['name']}")

    sup_ids = {}
    suppliers = api.call("GET", "/api/suppliers")[1]
    for s in SUPPLIERS:
        row = by(suppliers, "code", s["code"])
        if not row:
            row = api.call("POST", "/api/suppliers", s)[1]
            made.append(f"supplier  {s['code']}  {s['name']}")
        sup_ids[s["code"]] = row["id"]

    item_ids = {}
    items = api.call("GET", "/api/items")[1]
    for code, sup, desc, price, fob in ITEMS:
        row = by(items, "code", code)
        if not row:
            row = api.call("POST", "/api/items", {
                "code": code, "description": desc, "packing": PACKING, "uom": "PCS",
                "hsn": "39174000", "volume": 0.06, "net_per_box": 8.0, "gross_per_box": 8.6,
                "value_mode": "piece", "unit_value": price, "fob_mode": "100", "unit_fob100": fob * 100,
                "product_group": "PP Moulded Fittings", "supplier_id": sup_ids[sup],
            })[1]
            made.append(f"item      {code}  {desc}")
        item_ids[code] = row["id"]

    po_lines = api.call("GET", "/api/purchase-orders/lines")[1]
    test_ids = set(item_ids.values())
    for po, date, lines in ORDERS:
        on_it = [l for l in po_lines if l.get("po") == po]
        if any(l.get("item_id") not in test_ids for l in on_it):
            raise SystemExit(f"An order numbered {po} already holds non-TEST items; stopping.")
        if on_it:
            continue
        api.call("POST", "/api/purchase-orders", {
            "po": po, "date": date, "buyer_id": buyer["id"],
            "lines": [{"item_id": item_ids[c], "qty": q} for c, q in lines.items()],
        })
        made.append(f"order     {po}  dated {date}")

    invoices = api.call("GET", "/api/invoices")[1]
    inv = by(invoices, "invoice_no", INVOICE_NO)
    if not inv:
        supplier_of = {code: sup for code, sup, *_ in ITEMS}
        inv = api.call("POST", "/api/invoices", {
            "invoice_no": INVOICE_NO, "date": INVOICE_DATE, "buyer_id": buyer["id"],
            "serial_start": 9001, "allocation": "fifo", "ship": SHIP,
            "lines": [{"item_id": item_ids[c], "supplier_id": sup_ids[supplier_of[c]], "boxes": b}
                      for c, b in INVOICE_LINES.items()],
        })[1]
        made.append(f"invoice   {INVOICE_NO}  dated {INVOICE_DATE}, Export under LUT = Yes")

    print("Created:" if made else "Everything was already there; nothing new created.")
    for m in made:
        print("  " + m)

    st = (api.call("GET", "/api/options")[1] or {}).get("statutory") or {}
    if str(st.get("lut_no") or "").strip():
        print(f"\nLUT No. in Setup -> Statutory details: {st['lut_no']} DT {st.get('lut_date') or '(no date)'}")
    else:
        print("\nSetup -> Statutory details has no LUT No.: the Custom Invoice (18) will show"
              "\n'UNDER LUT NO : ____ DT ____' until it is filled in. (This script does not change it.)")
    print(f"\nOpen Documents and pick invoice {INVOICE_NO}.")


def remove(api):
    gone = []
    invoices = api.call("GET", "/api/invoices")[1]
    inv = by(invoices, "invoice_no", INVOICE_NO)
    if inv:
        api.call("DELETE", f"/api/invoices/{inv['id']}")
        gone.append(f"invoice   {INVOICE_NO}")
    items = api.call("GET", "/api/items")[1]
    test_ids = {r["id"] for r in items if str(r.get("code", "")).strip() in {c for c, *_ in ITEMS}}
    po_lines = api.call("GET", "/api/purchase-orders/lines")[1]
    for po, *_ in ORDERS:
        on_it = [l for l in po_lines if l.get("po") == po]
        if not on_it:
            continue
        if any(l.get("item_id") not in test_ids for l in on_it):
            print(f"  kept {po}: it holds non-TEST items")
            continue
        api.call("DELETE", "/api/purchase-orders/" + urllib.parse.quote(po, safe=""))
        gone.append(f"order     {po}")
    for code, *_ in ITEMS:
        row = by(items, "code", code)
        if row:
            api.call("DELETE", f"/api/items/{row['id']}")
            gone.append(f"item      {code}")
    suppliers = api.call("GET", "/api/suppliers")[1]
    for s in SUPPLIERS:
        row = by(suppliers, "code", s["code"])
        if row:
            api.call("DELETE", f"/api/suppliers/{row['id']}")
            gone.append(f"supplier  {s['code']}")
    buyers = api.call("GET", "/api/buyers")[1]
    row = by(buyers, "name", BUYER["name"])
    if row:
        api.call("DELETE", f"/api/buyers/{row['id']}")
        gone.append(f"buyer     {BUYER['name']}")
    print("Removed:" if gone else "No TEST LUT records found.")
    for g in gone:
        print("  " + g)


def main():
    removing = "--remove" in sys.argv[1:]
    print(f"{'Removing' if removing else 'Creating'} the TEST LUT records at {API}\n")
    api = Api()
    api.sign_in()
    if removing:
        answer = input(f"Delete invoice {INVOICE_NO}, the two TEST-LUT orders, the TLUT items, "
                       "suppliers and the TEST LUT BUYER? [y/N] ").strip().lower()
        if answer != "y":
            raise SystemExit("Nothing removed.")
        remove(api)
    else:
        create(api)


if __name__ == "__main__":
    main()
