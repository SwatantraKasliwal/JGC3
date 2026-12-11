"""V-7.15.0: the price list worked box by box and then by the container (the
office's ten steps), the final FOB to four places, each item in its own basis,
and Oswin's boxes per container off their sheet."""
import json
import unittest

from sqlalchemy import text

from tests.base import ApiCase
from tests.test_v7110 import item
from app import calc, migrate, models, schemas
from app.database import SessionLocal, engine


class TenSteps(unittest.TestCase):
    """The same case scripts/test-unit.mjs works through lib/priceCosting.js."""
    P = schemas.CostParams(barcode_sheet=20, carton_price=56, transport_fcl=25000, other_fcl=50000, ex_rate=91, real_rate=88)

    def it(self, **kw):
        # 100 stickers a box, 125 to a sheet → 0.8 sheets a box.
        base = dict(packing=100, boxes_per_container=500, type_up=125, p_per_box=100.0)
        base.update(kw)
        return item(**base)

    def test_one_after_another(self):
        e = calc.price_estimate(0.80, self.it(), self.P, commission_pct=3, margin_pct=10, final_fob_pc=0.05)
        want = {
            "purchase_box": 80, "barcode_box": 16, "carton_box": 56,
            "base_box": 152,                       # 01
            "container_base": 76000,               # 02
            "freight": 25000, "other_fcl": 50000, "commission_fcl": 1200,
            "container_total": 152200,             # 03
            "cost_box": 304.4,                     # 04
            "cost": 3.044,                         # 05
            "selling": 3.3484,                     # 06
        }
        for k, v in want.items():
            with self.subTest(k=k):
                self.assertAlmostEqual(e[k], v, places=9)
        self.assertAlmostEqual(e["fob_calc"], 3.3484 / 91)                    # 07
        self.assertAlmostEqual(e["actual"], 0.05 * 88 - 3.044)                # 10
        self.assertAlmostEqual(e["actual_pct"], (0.05 * 88 - 3.044) * 100 / 3.044)
        self.assertEqual((e["boxes"], e["bpc_from"], e["container_pcs"]), (500, "item", 50000))

    def test_same_as_the_old_piece_by_piece_sum(self):
        for pur, kw, pct, cartons in ((0.8, {}, 3, True), (12.34, {"packing": 400, "boxes_per_container": 600}, 0, True),
                                      (0.0345, {"packing": 1000}, 3, False)):
            with self.subTest(pur=pur):
                e = calc.piece_cost(pur, self.it(**kw), self.P, pct, cartons)
                self.assertAlmostEqual(e["cost"], e["purchase"] + e["barcode"] + e["carton"] + e["transport"]
                                       + e["other"] + e["commission"], places=9)

    def test_no_container_no_pieces(self):
        e = calc.price_estimate(2.0, self.it(packing=10, boxes_per_container=None, p_per_box=0.0), self.P, commission_pct=3)
        self.assertEqual((e["container_base"], e["freight"], e["other_fcl"], e["container_total"]), (0, 0, 0, 0))
        self.assertAlmostEqual(e["cost_box"], 20 + 56 + 0.6)                 # base + the box's commission
        self.assertAlmostEqual(e["cost"], 7.66)
        self.assertIsNone(e["actual"])
        self.assertIsNone(e["actual_pct"])
        z = calc.piece_cost(1.0, self.it(packing=0), self.P, 3)
        self.assertAlmostEqual(z["cost"], 1.03)
        self.assertEqual(z["freight"], 0)
        self.assertEqual(calc.price_estimate(1.0, self.it(), self.P.model_copy(update={"ex_rate": 0}))["fob_calc"], 0)


class OswinSheet(unittest.TestCase):
    """Docs/Oswin Boxes per Container.xlsx, carried in app/data/oswin_boxes.json."""

    def setUp(self):
        self.rows = json.loads(calc.OSWIN_BOXES_PATH.read_text(encoding="utf-8"))["items"]

    def test_the_sheet_as_carried(self):
        self.assertEqual(len(self.rows), 139)
        self.assertTrue(all(isinstance(r["boxes"], int) and r["boxes"] > 0 for r in self.rows))
        self.assertEqual(len({calc._code_key(r["gd"]) for r in self.rows}), 139)   # no GD code twice
        # The sheet's figures as it shows them — to no places, half up.
        for gd, n in (("PP1509", 600), ("PP1518", 588), ("PP1518PH", 588), ("PP1524", 790), ("PE1530", 712),
                      ("PE1560", 632), ("PE1572", 536), ("PE1583", 460), ("PE2018", 757), ("PMF2595PH", 184),
                      ("PFH-1305", 428), ("PFH-1925", 200), ("PE3295PH", 234)):
            with self.subTest(gd=gd):
                self.assertEqual(calc.oswin_boxes(gd), n)

    def test_found_by_gd_then_code_any_spelling(self):
        self.assertEqual(calc.oswin_boxes("pfh 1305"), 428)
        self.assertEqual(calc.oswin_boxes(" PFH1305 "), 428)
        self.assertEqual(calc.oswin_boxes("nope", "90441400"), 588)          # PP1518PH's item code
        self.assertIsNone(calc.oswin_boxes("PEL-153"))                        # the plain pipes are not on it
        self.assertIsNone(calc.oswin_boxes("HDPE BLACK TUBING"))
        self.assertIsNone(calc.oswin_boxes("", ""))

    def test_every_oswin_item_of_the_master_on_the_sheet_is_found(self):
        seed = json.loads((calc.OSWIN_BOXES_PATH.parent / "masters_seed.json").read_text(encoding="utf-8"))
        osw = [i for i in seed["items"] if i["supplier_code"] == "Oswin"]
        on = {calc._code_key(r["gd"]): r for r in self.rows}
        found = [i for i in osw if calc.oswin_boxes(i["gd"], i["code"])]
        self.assertEqual(len(found), 137)
        for i in found:
            r = on[calc._code_key(i["gd"])]
            # Same item: its OSWIN code agrees with the sheet's.
            self.assertEqual(calc._code_key(i["oswin"]), calc._code_key(r["oswin"]), i["gd"])
        self.assertEqual(sorted(i["gd"] for i in osw if i not in found),
                         ["HDPE BLACK TUBING", "PEL-153", "PEL-204", "PEL-253", "PEL-323", "PEL-403", "PEL-503"])

    def test_default_boxes(self):
        self.assertEqual(calc.default_boxes("Oswin Oswin Plastic Pvt Ltd", "PE2018"), 757)
        self.assertIsNone(calc.default_boxes("Oswin", "PEL-153"))
        self.assertEqual(calc.default_boxes("Kiran Kiran Plastics", "PE2018"), 500)
        self.assertEqual(calc.default_boxes("hansa HANSA PLASTIC", None), 500)
        self.assertIsNone(calc.default_boxes("Pushpam", "PE2018"))
        self.assertIsNone(calc.default_boxes("", "PE2018"))


class OswinCase(ApiCase):
    """The order book of the brief, with Oswin among the suppliers."""

    def setUp(self):
        super().setUp()
        self.osw = self.ok(self.client.post("/api/suppliers", json={"code": "Oswin", "name": "Oswin Plastic Pvt Ltd", "place": "Daman"}))

    def new_item(self, gd, sup=None, **kw):
        body = {"code": kw.pop("code", gd), "gd": gd, "packing": 200, "supplier_id": (sup or self.osw)["id"],
                "value_mode": "piece", "fob_mode": "piece", "unit_value": 10.0, "unit_fob100": 0.12, **kw}
        return self.ok(self.client.post("/api/items", json=body), 201)


class Api(OswinCase):

    # ---- Oswin's boxes per container -------------------------------------
    def test_a_new_oswin_item_takes_its_figure(self):
        self.assertEqual(self.new_item("PE2018")["boxes_per_container"], 757)
        self.assertEqual(self.new_item("PP1518PH", code="90441400", boxes_per_container=0)["boxes_per_container"], 588)
        self.assertEqual(self.new_item("PE2024", boxes_per_container=300)["boxes_per_container"], 300)  # typed wins
        self.assertIn(self.new_item("PEL-153")["boxes_per_container"], (None, 0))                   # not on the sheet
        self.assertEqual(self.new_item("ZZ1", sup=self.sup)["boxes_per_container"], 500)             # Kiran as before

    def test_migration_sets_every_oswin_item_once(self):
        a = self.new_item("PP1509", boxes_per_container=999)      # a wrong figure on file: the sheet is the figure
        b = self.new_item("PFH-1310")
        c = self.new_item("PEL-204")
        k = self.new_item("PP1509", sup=self.sup, code="K1", boxes_per_container=500)
        db = SessionLocal()
        db.query(models.Item).filter(models.Item.id == b["id"]).update({"boxes_per_container": None})
        db.commit()
        db.close()
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM settings WHERE key = 'migr_v7150_oswin_boxes'"))
            done = migrate._backfill_oswin_boxes(conn)
        self.assertEqual(done, 2)
        got = {i["id"]: i["boxes_per_container"] for i in self.ok(self.client.get("/api/items"))}
        self.assertEqual(got[a["id"]], 600)
        self.assertEqual(got[b["id"]], 428)
        self.assertIn(got[c["id"]], (None, 0))                    # PEL is not on the sheet
        self.assertEqual(got[k["id"]], 500)                       # Kiran's own item of the same GD code untouched
        # Once only: a figure changed after it stays.
        self.ok(self.client.put(f"/api/items/{a['id']}", json={"boxes_per_container": 610}))
        with engine.begin() as conn:
            self.assertEqual(migrate._backfill_oswin_boxes(conn), 0)
        got = {i["id"]: i["boxes_per_container"] for i in self.ok(self.client.get("/api/items"))}
        self.assertEqual(got[a["id"]], 610)

    def test_migration_on_an_empty_master_waits(self):
        db = SessionLocal()
        db.query(models.PurchaseOrderLine).delete()
        db.query(models.Item).delete()
        db.commit()
        db.close()
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM settings WHERE key = 'migr_v7150_oswin_boxes'"))
            self.assertEqual(migrate._backfill_oswin_boxes(conn), 0)
            self.assertFalse(migrate._done(conn, "migr_v7150_oswin_boxes"))

    # ---- The price list ---------------------------------------------------
    def rows(self):
        return {r["item_id"]: r for r in self.ok(self.client.get(f"/api/prices/costing/{self.buyer['id']}"))["rows"]}

    def test_list_rows_carry_the_ten_steps(self):
        it = self.new_item("PE2018", unit_value=12.0)
        r = self.rows()[it["id"]]
        self.assertEqual((r["boxes_per_container"], r["bpc_from"]), (757, "item"))
        e = r["estimate"]
        for k in ("purchase_box", "barcode_box", "carton_box", "base_box", "container_base", "freight", "other_fcl",
                  "commission_fcl", "container_total", "cost_box", "cost", "selling", "fob_calc", "actual", "actual_pct"):
            self.assertIn(k, e)
        self.assertAlmostEqual(e["purchase_box"], 12.0 * 200)
        self.assertAlmostEqual(e["container_base"], e["base_box"] * 757)
        self.assertAlmostEqual(e["cost"], e["container_total"] / 757 / 200)

    def test_per_100_is_read_a_piece_at_a_time(self):
        pc = self.new_item("ZZ2", sup=self.sup, code="Z2", unit_value=3.45, value_mode="piece", unit_fob100=4.0, fob_mode="100")
        hd = self.new_item("ZZ3", sup=self.sup, code="Z3", unit_value=345.0, value_mode="100", unit_fob100=4.0, fob_mode="100")
        out = self.ok(self.client.get(f"/api/prices/costing/{self.buyer['id']}"))
        rows, rate = {r["item_id"]: r for r in out["rows"]}, out["params"]["real_rate"]
        a, b = rows[pc["id"]]["estimate"], rows[hd["id"]]["estimate"]
        self.assertAlmostEqual(a["purchase"], 3.45)
        self.assertAlmostEqual(b["purchase"], 3.45)                # ₹345 per 100 = ₹3.45 a piece
        self.assertAlmostEqual(a["cost"], b["cost"])
        self.assertAlmostEqual(a["actual"], 0.04 * rate - a["cost"])   # $4 per 100 = $0.04 a piece
        self.assertEqual((rows[hd["id"]]["value_mode"], rows[hd["id"]]["fob_mode"]), ("100", "100"))

    def test_final_fob_saves_to_four_places(self):
        it = self.new_item("PE2024")
        url = f"/api/prices/unified/{self.buyer['id']}"
        self.ok(self.client.post(url, json={"effective": "2026-05-01", "rows": [{"item_id": it["id"], "unit_fob100": 0.0835}]}))
        self.assertAlmostEqual(self.rows()[it["id"]]["unit_fob100"], 0.0835)      # not cut to 0.08
        self.ok(self.client.post(url, json={"effective": "2026-05-02", "rows": [{"item_id": it["id"], "unit_fob100": 0.12345}]}))
        self.assertAlmostEqual(self.rows()[it["id"]]["unit_fob100"], 0.1235)      # a fifth place rounds half up
        for bad in (-0.1, "abc", 1e12, float("nan")):
            with self.subTest(bad=bad):
                body = json.dumps({"effective": "2026-05-03", "rows": [{"item_id": it["id"], "unit_fob100": bad}]})
                r = self.client.post(url, content=body, headers={"Content-Type": "application/json"})
                self.assertIn(r.status_code, (400, 422))


class Hostile(OswinCase):
    """Odd figures at the doors this release touched: refused, never a 500."""

    def test_item_create_with_odd_boxes_and_codes(self):
        for bpc in ("abc", -1, 1e20, 2.5, [], {}, True):
            with self.subTest(bpc=bpc):
                r = self.client.post("/api/items", json={"code": "Q1", "gd": "PE2018", "packing": 10,
                                                         "supplier_id": self.osw["id"], "boxes_per_container": bpc})
                self.assertLess(r.status_code, 500, r.text)
        for gd in ("'; DROP TABLE items; --", "PE2018\u0000", "x" * 5000, "../../etc/passwd", "<script>1</script>"):
            with self.subTest(gd=gd[:20]):
                r = self.client.post("/api/items", json={"code": "Q2", "gd": gd, "packing": 10, "supplier_id": self.osw["id"]})
                self.assertLess(r.status_code, 500, r.text)
        self.assertGreater(len(self.ok(self.client.get("/api/items"))), 0)          # the table is still there

    def test_unified_save_with_odd_rows(self):
        it = self.new_item("PE2024")
        url = f"/api/prices/unified/{self.buyer['id']}"
        for row in ({"item_id": it["id"], "unit_fob100": "0.1"}, {"item_id": it["id"], "margin_pct": 1e9},
                    {"item_id": it["id"], "unit_value": -5}, {"item_id": "nope", "unit_fob100": 0.1},
                    {"item_id": it["id"], "unit_fob100": 1e-12}, {"item_id": it["id"] * 100, "unit_fob100": 0.1}):
            with self.subTest(row=str(row)[:60]):
                r = self.client.post(url, json={"effective": "2026-05-01", "rows": [row]})
                self.assertLess(r.status_code, 500, r.text)
        self.assertEqual(self.client.post(url, json={"effective": "2999-01-01", "rows": [{"item_id": it["id"], "unit_fob100": 0.2}]}).status_code, 422)
        self.assertEqual(self.client.get("/api/prices/costing/nobody").status_code, 404)

    def test_price_list_needs_its_right(self):
        db = SessionLocal()
        from app.security import create_token, hash_password
        from app.config import settings
        u = models.User(email="clerk@jaikvin-test.com", password_hash=hash_password("x"), name="Clerk", role="user",
                        status="active", access=["reports.balance"], email_verified=True, token_version=1)
        db.add(u)
        db.commit()
        tok = create_token(u.id, 1)
        db.close()
        self.client.cookies.set(settings.cookie_name, tok)
        self.assertEqual(self.client.get(f"/api/prices/costing/{self.buyer['id']}").status_code, 403)
        self.assertEqual(self.client.post(f"/api/prices/unified/{self.buyer['id']}",
                                          json={"effective": "2026-05-01", "rows": [{"item_id": "x", "unit_fob100": 1}]}).status_code, 403)


if __name__ == "__main__":
    unittest.main()
