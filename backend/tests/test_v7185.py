"""V-7.18.5: a new price list reaches the invoices raised after it, a FOB set on
the Price list shows on the item, and the item search finds the item first."""
from tests.base import ApiCase, SessionLocal, models
from app import calc


class V7185(ApiCase):
    def unified(self, day, rows, **kw):
        return self.ok(self.client.post(f"/api/prices/unified/{self.buyer['id']}",
                                        json={"effective": day, "rows": rows, **kw}))

    def item(self, n):
        return next(x for x in self.ok(self.client.get("/api/items")) if x["id"] == self.i[n])

    def check(self, boxes, date="2026-12-20", **kw):
        b = self.invoice_body("X", boxes, date=date)
        return self.ok(self.client.post("/api/invoices/price-check", json={
            "date": date, "buyer_id": self.buyer["id"], "lines": b["lines"], **kw}))

    def raise_inv(self, no, boxes, **kw):
        return self.ok(self.client.post("/api/invoices", json={**self.invoice_body(no, boxes, date="2026-12-20"), **kw}), 201)

    def reprice(self):
        self.unified("2026-12-15", [{"item_id": self.i[1], "unit_value": 120, "unit_fob100": 60}])


class InvoicePrices(V7185):
    def test_reported_bug_is_flagged_and_can_take_the_new_list(self):
        # List of 15 Dec; the open orders are older, so FIFO keeps their prices.
        self.reprice()
        rows = self.check({1: 5, 2: 5})["rows"]
        self.assertEqual([r["item_id"] for r in rows], [self.i[1]])
        self.assertEqual((rows[0]["order"]["unit_fob100"], rows[0]["list"]["unit_fob100"]), (50, 60))
        old = self.raise_inv("A", {1: 5})["lines"][0]
        self.assertEqual((old["unit_value"], old["unit_fob100"]), (100, 50))
        new = self.raise_inv("B", {1: 5, 2: 5}, price_basis="list")["lines"]
        by = {l["item_id"]: l for l in new}
        self.assertEqual((by[self.i[1]]["unit_value"], by[self.i[1]]["unit_fob100"]), (120, 60))
        self.assertEqual(by[self.i[2]]["unit_fob100"], 50)

    def test_list_is_the_one_in_force_on_the_invoice_date(self):
        self.reprice()
        self.assertEqual(self.check({1: 5}, date="2026-12-14")["rows"], [])

    def test_blank_buyer_is_read_off_the_orders(self):
        self.reprice()
        body = {"date": "2026-12-20", "lines": self.invoice_body("X", {1: 5})["lines"]}
        ask = lambda: self.ok(self.client.post("/api/invoices/price-check", json=body))  # noqa: E731
        out = ask()
        self.assertEqual((out["buyer_needed"], out["rows"][0]["list"]["unit_fob100"]), (False, 60))
        inv = self.ok(self.client.post("/api/invoices", json={**self.invoice_body("A", {1: 5}, date="2026-12-20"),
                                                              "buyer_id": None, "price_basis": "list"}), 201)
        self.assertEqual(inv["lines"][0]["unit_fob100"], 60)
        # Two buyers hold the item: it cannot be told, so the drawer asks.
        b2 = self.ok(self.client.post("/api/buyers", json={"name": "Other", "ports": []}))["id"]
        self.ok(self.client.post("/api/purchase-orders", json={"po": "O2", "date": "2026-03-01", "buyer_id": b2, "rbi": 80,
                                                               "lines": [{"item_id": self.i[1], "qty": 10}]}))
        self.assertTrue(ask()["buyer_needed"])
        body["buyer_id"] = self.buyer["id"]
        self.assertFalse(ask()["buyer_needed"])

    def test_existing_invoice_restated_on_request_only(self):
        inv = self.raise_inv("A", {1: 5, 2: 5})
        self.reprice()
        body = {"lines": [{"item_id": self.i[1], "boxes": 5}, {"item_id": self.i[2], "boxes": 6}]}
        kept = self.ok(self.client.put(f"/api/invoices/{inv['id']}", json=body))
        self.assertEqual(kept["lines"][0]["unit_fob100"], 50)
        self.assertEqual(len(self.check({1: 5}, invoice_id=inv["id"])["rows"]), 1)
        out = self.ok(self.client.put(f"/api/invoices/{inv['id']}", json={"price_basis": "list"}))
        self.assertEqual([l["unit_fob100"] for l in out["lines"]], [60, 50])
        self.assertEqual([l["serial_from"] for l in out["lines"]], [l["serial_from"] for l in kept["lines"]])
        self.assertEqual(self.check({1: 5}, invoice_id=inv["id"])["rows"], [])
        # And an ordinary edit after it keeps the new price.
        again = self.ok(self.client.put(f"/api/invoices/{inv['id']}", json={**body, "price_basis": "order"}))
        self.assertEqual(again["lines"][0]["unit_fob100"], 60)

    def test_shipped_invoice_is_history(self):
        inv = self.raise_inv("A", {1: 5})
        self.reprice()
        db = SessionLocal()
        row = db.get(models.Invoice, inv["id"])
        row.step_skip = {"ship": True, "container": True, "vehicle": True}
        row.ship = {"container": "C", "seal": "S", "blNo": "B", "blDate": "2026-12-21", "vessel": "V"}
        row.vehicles = {self.sup["id"]: {"vehicle": "MH01", "vehicleNo": "MH01"}}
        db.commit()
        status = calc.invoice_status(row)
        db.close()
        self.assertEqual(status, "Shipped")
        self.assertEqual(self.client.put(f"/api/invoices/{inv['id']}", json={"price_basis": "list"}).status_code, 409)

    def test_boxes_beyond_the_orders_take_the_buyers_list(self):
        self.reprice()
        line = self.raise_inv("A", {6: 10})["lines"][0]
        self.assertEqual(line["unit_fob100"], 50)
        self.unified("2026-12-16", [{"item_id": self.i[3], "unit_fob100": 70}])   # buyer's own; master stays 50
        line = self.raise_inv("B", {3: 40})["lines"][0]                            # 20 on order, 20 beyond
        self.assertAlmostEqual(line["unit_fob100"], 60)

    def test_orders_in_two_bases_average_in_one(self):
        class Line:
            def __init__(self, uf, fm): self.unit_value, self.value_mode, self.unit_fob100, self.fob_mode = 1, "piece", uf, fm
        it = Line(16, "100")
        p = calc.invoiced_prices(it, 20, [{"remaining": 10, "line": Line(16, "100")}, {"remaining": 10, "line": Line(0.2, "piece")}])
        self.assertAlmostEqual(p["unit_fob100"], 18)
        self.assertEqual(p["fob_mode"], "100")


class FobOnItem(V7185):
    def other_buyer(self):
        return self.ok(self.client.post("/api/buyers", json={"name": "Other", "ports": []}))["id"]

    def typed(self, bid, fob, day="2026-06-01"):
        self.ok(self.client.post(f"/api/prices/unified/{bid}", json={"effective": day, "rows": [{"item_id": self.i[1], "unit_fob100": fob}]}))

    def fob_for(self, bid):
        return next(r for r in self.ok(self.client.get(f"/api/prices/costing/{bid}"))["rows"] if r["item_id"] == self.i[1])["unit_fob100"]

    def test_price_list_fob_shows_on_the_item(self):
        out = self.unified("2026-12-15", [{"item_id": self.i[1], "unit_fob100": 20}], fob_to_item=True)
        self.assertEqual(out["item_fobs"], 1)
        it = self.item(1)
        self.assertEqual((it["unit_fob100"], it["unit_value"]), (20, 100))

    def test_another_buyers_agreed_fob_is_untouched(self):
        b2 = self.other_buyer()
        self.typed(b2, 33)
        self.unified("2026-12-15", [{"item_id": self.i[1], "unit_fob100": 20}], fob_to_item=True)
        self.assertEqual(self.fob_for(b2), 33)
        self.assertEqual(self.fob_for(self.buyer["id"]), 20)
        # A purchase price typed later repeats the carried FOB: still no FOB change.
        self.unified("2026-12-16", [{"item_id": self.i[1], "unit_value": 111}])
        self.assertEqual(self.fob_for(b2), 33)

    def test_withdraw_and_reinstate_take_the_item_with_them(self):
        rev = lambda: self.ok(self.client.get("/api/prices/revisions", params={"scope": "buyer", "buyer_id": self.buyer["id"]}))[0]  # noqa: E731
        self.unified("2026-12-15", [{"item_id": self.i[1], "unit_fob100": 20}], fob_to_item=True)
        self.assertEqual((rev()["items"], rev()["status"]), (1, "live"))
        self.ok(self.client.post(f"/api/prices/revisions/{rev()['id']}/withdraw"))
        self.assertEqual(self.item(1)["unit_fob100"], 50)
        self.ok(self.client.post(f"/api/prices/revisions/{rev()['id']}/reinstate"))
        self.assertEqual(self.item(1)["unit_fob100"], 20)

    def test_going_back_to_an_earlier_fob(self):
        self.unified("2026-12-10", [{"item_id": self.i[1], "unit_fob100": 20}], fob_to_item=True)
        self.unified("2026-12-15", [{"item_id": self.i[1], "unit_fob100": 25}], fob_to_item=True)
        vs = self.ok(self.client.get(f"/api/prices/history/{self.i[1]}", params={"scope": "buyer", "buyer_id": self.buyer["id"]}))["versions"]
        self.ok(self.client.post(f"/api/prices/versions/{vs[1]['id']}/restore"))
        self.assertEqual((self.item(1)["unit_fob100"], self.fob_for(self.buyer["id"])), (20, 20))

    def test_a_later_item_price_is_kept(self):
        self.ok(self.client.put(f"/api/items/{self.i[1]}", json={"unit_fob100": 40, "price_from": "2026-12-20"}))
        out = self.unified("2026-12-15", [{"item_id": self.i[1], "unit_fob100": 20}, {"item_id": self.i[2], "unit_fob100": 20}], fob_to_item=True)
        self.assertEqual((self.item(1)["unit_fob100"], self.item(2)["unit_fob100"]), (40, 20))
        self.assertEqual((out["item_fobs"], out["item_fobs_kept"]), (1, ["GD1"]))   # and the save says so

    def test_no_new_purchase_list_date(self):
        self.unified("2026-05-01", [{"item_id": self.i[1], "unit_fob100": 20}], fob_to_item=True)
        self.place_order("N", "2026-06-01", {1: 1})
        line = next(l for l in self.ok(self.client.get("/api/purchase-orders/lines")) if l["po"] == "N")
        self.assertEqual(line["unit_fob100"], 20)
        self.assertIsNone(line["price_from"])

    def test_item_buyers(self):
        self.typed(self.buyer["id"], 20)
        rows = self.ok(self.client.get(f"/api/prices/item/{self.i[1]}/buyers"))
        self.assertEqual([(r["name"], r["unit_fob100"]) for r in rows], [("GDW", 20)])
        self.assertEqual(self.client.get("/api/prices/item/none/buyers").status_code, 404)

    def test_setup_fob_saves(self):
        self.typed(self.buyer["id"], 16)
        self.ok(self.client.put(f"/api/items/{self.i[1]}", json={"unit_fob100": 20}))
        self.assertEqual((self.item(1)["unit_fob100"], self.fob_for(self.buyer["id"])), (20, 20))


class ItemSearch(V7185):
    def add(self, code, **kw):
        self.ok(self.client.post("/api/items", json={"code": code, "gd": code, "description": kw.pop("description", ""),
                                                     "packing": 1, "supplier_id": self.sup["id"], **kw}))

    def find(self, q, path="/api/items"):
        return [x["gd"] for x in self.ok(self.client.get(path, params={"q": q}))]

    def setUp(self):
        super().setUp()
        self.add("PP1515", description="PP 1515 P/RISER", group='15 MM (1/2") (demo)', product_group="PP Pipes")
        self.add("PP15150", product_group="PP Pipes", group='15 MM (1/2") (demo)')
        self.add("DEMO2", group="PP Moulded")
        self.add("Demo 2", group="PP Moulded")

    def test_demo_finds_the_demo_items(self):
        self.assertEqual(sorted(self.find("Demo")), ["DEMO2", "Demo 2"])
        self.assertEqual(sorted(self.find("demo2")), ["DEMO2", "Demo 2"])

    def test_nearest_code_first_and_spaces_do_not_matter(self):
        self.assertEqual(self.find("PP 1515"), ["PP1515", "PP15150"])
        self.assertEqual(self.find("pp1515", "/api/items/grouped"), ["PP1515", "PP15150"])

    def test_group_and_size_band_still_find(self):
        self.assertEqual(sorted(self.find("PP Pipes")), ["PP1515", "PP15150"])
        self.assertEqual(sorted(self.find("15 MM")), ["PP1515", "PP15150"])

    def test_wildcards_are_plain_text(self):
        self.assertEqual(self.find("%"), [])
        self.assertEqual(self.find("_"), [])
        self.assertEqual(len(self.find("  ")), 10)
