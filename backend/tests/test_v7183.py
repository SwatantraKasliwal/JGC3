"""V-7.18.3: an invoice has one ₹/$ rate. `rbi` (record packing / Edit invoice)
and `ship.exRate` (shipment details / 3-step shipment) are kept in step, so the
papers never fall back to a made-up rate (they printed 92.5 while Edit invoice
said 91.5)."""
import unittest

from tests.base import ApiCase
from app import calc


class OneRateRule(unittest.TestCase):
    def test_rate_of(self):
        self.assertEqual(calc.rate_of("91.5"), 91.5)
        self.assertEqual(calc.rate_of(92), 92.0)
        for bad in (None, "", "abc", "nan", "inf", -1, 0, 10_000_000):
            self.assertEqual(calc.rate_of(bad), 0.0, bad)

    def test_new_invoice_copies_rbi_into_ship(self):
        self.assertEqual(calc.one_rate(91.5, {}), (91.5, {"exRate": 91.5}))

    def test_new_invoice_takes_ship_rate_when_no_rbi(self):
        self.assertEqual(calc.one_rate(0, {"exRate": "90.25"}), (90.25, {"exRate": 90.25}))

    def test_changed_rbi_wins_over_stale_ship(self):
        self.assertEqual(calc.one_rate(91.5, {"exRate": 93}, 93, {"exRate": 93}), (91.5, {"exRate": 91.5}))

    def test_changed_ship_rate_reaches_rbi(self):
        self.assertEqual(calc.one_rate(91.5, {"exRate": "92"}, 91.5, {}), (92.0, {"exRate": 92.0}))

    def test_rbi_cleared_clears_both(self):
        self.assertEqual(calc.one_rate(0, {"exRate": 91.5}, 91.5, {"exRate": 91.5}), (0.0, {}))

    def test_ship_rate_left_out_never_wipes_rbi(self):
        self.assertEqual(calc.one_rate(91.5, {"pod": "X"}, 91.5, {"exRate": 91.5}), (91.5, {"pod": "X", "exRate": 91.5}))

    def test_ship_rate_cleared_is_written_back(self):
        self.assertEqual(calc.one_rate(91.5, {"exRate": ""}, 91.5, {"exRate": 91.5}), (91.5, {"exRate": 91.5}))

    def test_untouched_old_pair_kept(self):
        self.assertEqual(calc.one_rate(91.5, {"exRate": 93}, 91.5, {"exRate": 93}), (91.5, {"exRate": 93}))

    def test_rate_typed_as_text_is_stored_as_a_number(self):
        self.assertEqual(calc.one_rate(8, {"exRate": " 8 "}, 8, {"exRate": 8}), (8, {"exRate": 8.0}))


class OneRateApi(ApiCase):
    def get(self, inv):
        return self.ok(self.client.get(f"/api/invoices/{inv['id']}"))

    def test_rbi_on_record_packing_reaches_ship(self):
        inv = self.ok(self.client.post("/api/invoices", json={**self.invoice_body("R1", {1: 2}), "rbi": 91.5}), 201)
        got = self.get(inv)
        self.assertEqual(got["rbi"], 91.5)
        self.assertEqual(got["ship"]["exRate"], 91.5)

    def test_edit_invoice_rate_beats_old_shipment_rate(self):
        inv = self.ok(self.client.post("/api/invoices", json={**self.invoice_body("R2", {1: 2}), "rbi": 92}), 201)
        # Edit invoice sends the whole old ship block back with a new rbi.
        self.ok(self.client.put(f"/api/invoices/{inv['id']}", json={"rbi": 91.5, "ship": self.get(inv)["ship"]}))
        got = self.get(inv)
        self.assertEqual((got["rbi"], got["ship"]["exRate"]), (91.5, 91.5))

    def test_shipment_details_rate_reaches_rbi(self):
        inv = self.ok(self.client.post("/api/invoices", json={**self.invoice_body("R3", {1: 2}), "rbi": 91.5}), 201)
        ship = {**self.get(inv)["ship"], "exRate": "90.75", "pod": "FREMANTLE"}
        self.ok(self.client.put(f"/api/invoices/{inv['id']}", json={"ship": ship}))
        got = self.get(inv)
        self.assertEqual((got["rbi"], got["ship"]["exRate"], got["ship"]["pod"]), (90.75, 90.75, "FREMANTLE"))

    def test_shipment_save_without_rate_keeps_it(self):
        inv = self.ok(self.client.post("/api/invoices", json={**self.invoice_body("R4", {1: 2}), "rbi": 91.5}), 201)
        self.ok(self.client.put(f"/api/invoices/{inv['id']}", json={"ship": {"pod": "FREMANTLE"}}))
        got = self.get(inv)
        self.assertEqual((got["rbi"], got["ship"]["exRate"]), (91.5, 91.5))


if __name__ == "__main__":
    unittest.main()


class PackRuleSuppliers(ApiCase):
    """Setup → Additional settings → Shipping Details → Packaging: a length can
    be kept to some suppliers (V-7.18.3)."""

    def setUp(self):
        super().setUp()
        self.ok(self.client.put("/api/options/list/packaging_types", json={"values": ["Cartons", "Bundles", "Box"]}))

    def save(self, rules):
        return self.ok(self.client.put("/api/options/packaging-rules", json={"rules": rules}))["rules"]

    def test_rule_without_suppliers_holds_for_all(self):
        self.assertEqual(self.save([{"type": "Bundles", "above_mm": 1200}]), [{"type": "Bundles", "above_mm": 1200.0}])

    def test_suppliers_kept_and_unknown_dropped(self):
        out = self.save([{"type": "Bundles", "above_mm": 1200, "suppliers": [self.sup2["id"], "nope", self.sup2["id"]]}])
        self.assertEqual(out, [{"type": "Bundles", "above_mm": 1200.0, "suppliers": [self.sup2["id"]]}])
        got = self.ok(self.client.get("/api/options"))["packaging_rules"]
        self.assertEqual(got, out)

    def test_rule_with_no_supplier_is_dropped(self):
        self.assertEqual(self.save([{"type": "Bundles", "above_mm": 1200, "suppliers": ["nope"]}]), [])
        self.assertEqual(self.save([{"type": "Bundles", "above_mm": 1200, "suppliers": []}]), [])

    def test_type_rename_keeps_suppliers(self):
        self.save([{"type": "Bundles", "above_mm": 1200, "suppliers": [self.sup["id"]]}])
        self.ok(self.client.put("/api/options/list/packaging_types", json={
            "values": ["Cartons", "Bundle", "Box"], "renames": {"Bundles": "Bundle"}}))
        got = self.ok(self.client.get("/api/options"))["packaging_rules"]
        self.assertEqual(got, [{"type": "Bundle", "above_mm": 1200.0, "suppliers": [self.sup["id"]]}])


class ProcessingPct(ApiCase):
    """Setup → Suppliers → Direct processing cost % (V-7.18.3): the cost
    sheet's 3. Direct Cost of Processing = raw materials × that %, as the
    client's 28-Cost-Sheets.xlsx works it."""

    def test_defaults_from_the_clients_sheet(self):
        from app import calc
        for text_, pct in [("Oswin Oswin Plastic Pvt Ltd", 10.0), ("VPPlastics VP Plastics", 8.0),
                           ("hansa HANSA PLASTIC INDUSTRIES LLP", 8.0), ("Kiran Kiran Plastics", 8.0),
                           ("Pushpam Pushpam Polymers", 40.0), ("Velji Velji Dosabhai", None), ("Demo", None)]:
            self.assertEqual(calc.default_processing_pct(text_), pct, text_)

    def test_field_saved_and_cleared(self):
        sid = self.sup["id"]
        self.assertEqual(self.ok(self.client.put(f"/api/suppliers/{sid}", json={"processing_pct": "8"}))["processing_pct"], 8.0)
        self.assertIsNone(self.ok(self.client.put(f"/api/suppliers/{sid}", json={"processing_pct": ""}))["processing_pct"])
        self.assertEqual(self.client.put(f"/api/suppliers/{sid}", json={"processing_pct": 120}).status_code, 422)

    def test_backfill_once_and_only_where_unset(self):
        from sqlalchemy import text
        from app import migrate
        from app.database import engine
        oswin = self.ok(self.client.post("/api/suppliers", json={"code": "Oswin", "name": "Oswin Plastic Pvt Ltd"}))
        push = self.ok(self.client.post("/api/suppliers", json={"code": "Pushpam", "name": "Pushpam", "processing_pct": 35}))
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM settings WHERE key = 'migr_v7183_processing_pct'"))
            self.assertEqual(migrate._backfill_processing_pct(conn), 3)     # Kiran, Hansa (base) + Oswin
        got = {x["code"]: x["processing_pct"] for x in self.ok(self.client.get("/api/suppliers"))}
        self.assertEqual(got, {"Kiran": 8.0, "Hansa": 8.0, "Oswin": 10.0, "Pushpam": 35.0})   # a % already set stands
        self.ok(self.client.put(f"/api/suppliers/{oswin['id']}", json={"processing_pct": ""}))
        with engine.begin() as conn:
            self.assertEqual(migrate._backfill_processing_pct(conn), 0)     # cleared later stays cleared
        self.assertTrue(push)

    def test_masters_import_fills_it(self):
        from pathlib import Path
        import json
        seed = json.loads((Path(__file__).resolve().parents[1] / "app/data/masters_seed.json").read_text())
        self.ok(self.client.post("/api/masters/import", json=seed))
        got = {x["code"].lower(): x["processing_pct"] for x in self.ok(self.client.get("/api/suppliers"))}
        self.assertEqual(got.get("oswin"), 10.0)
        self.assertEqual(got.get("vpplastics"), 8.0)
        self.assertIsNone(got.get("velji"))
