"""V-7.18.4: Setup → Suppliers → Bundles (Yes / No). Yes keeps the cartons /
bundles break-up on the supplier's packing — Oswin and Pushpam; every other
supplier No."""
from tests.base import ApiCase
from app import calc


class Bundles(ApiCase):
    def test_default_by_name(self):
        for text_, want in [("Oswin Oswin Plastic Pvt Ltd", True), ("Pushpam Pushpam Polymers", True),
                            ("hansa HANSA PLASTIC INDUSTRIES LLP", False), ("VPPlastics VP Plastics", False)]:
            self.assertEqual(calc.default_bundles(text_), want, text_)

    def test_field_saved_as_yes_no(self):
        sid = self.sup["id"]
        self.assertIs(self.ok(self.client.put(f"/api/suppliers/{sid}", json={"bundles": "Yes"}))["bundles"], True)
        self.assertIs(self.ok(self.client.put(f"/api/suppliers/{sid}", json={"bundles": "No"}))["bundles"], False)
        self.assertEqual(self.client.put(f"/api/suppliers/{sid}", json={"bundles": "maybe"}).status_code, 422)
        made = self.ok(self.client.post("/api/suppliers", json={"code": "ZZ", "name": "Zed", "bundles": ""}))
        self.assertIsNone(made["bundles"])

    def test_backfill_once_and_only_where_unset(self):
        from sqlalchemy import text
        from app import migrate
        from app.database import engine
        self.ok(self.client.post("/api/suppliers", json={"code": "Oswin", "name": "Oswin Plastic Pvt Ltd"}))
        self.ok(self.client.post("/api/suppliers", json={"code": "Pushpam", "name": "Pushpam", "bundles": "No"}))
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM settings WHERE key = 'migr_v7184_bundles'"))
            self.assertGreaterEqual(migrate._backfill_bundles(conn), 1)
        got = {x["code"]: x["bundles"] for x in self.ok(self.client.get("/api/suppliers"))}
        self.assertIs(got["Oswin"], True)
        self.assertIs(got["Pushpam"], False)                 # a choice already made stands
        self.assertTrue(all(v is False for k, v in got.items() if k not in ("Oswin", "Pushpam")))
        with engine.begin() as conn:
            self.assertEqual(migrate._backfill_bundles(conn), 0)


class BuyerScans(ApiCase):
    """The buyer's signature and round stamp (V-7.18.4) — kept like the logo,
    filled once from the seed for Corecomp."""

    PNG = "data:image/png;base64,iVBORw0KGgo="

    def test_saved_and_read_back(self):
        made = self.ok(self.client.post("/api/buyers", json={"name": "Acme", "signature": self.PNG}))
        self.assertEqual(made["signature"], self.PNG)
        self.assertEqual(made["stamp"], "")
        got = self.ok(self.client.put(f"/api/buyers/{made['id']}", json={"stamp": self.PNG}))
        self.assertEqual((got["signature"], got["stamp"]), (self.PNG, self.PNG))
        cleared = self.ok(self.client.put(f"/api/buyers/{made['id']}", json={"signature": ""}))   # Setup's Remove
        self.assertEqual(cleared["signature"], "")

    def test_seed_carries_corecomps(self):
        from app.masters_import import load_seed
        core = next(b for b in load_seed()["buyers"] if b["name"].startswith("Corecomp"))
        self.assertTrue(core["signature"].startswith("data:image/png;base64,"))
        self.assertTrue(core["stamp"].startswith("data:image/png;base64,"))

    def test_backfill_once_and_only_where_blank(self):
        from sqlalchemy import text
        from app import migrate
        from app.database import engine
        core = self.ok(self.client.post("/api/buyers", json={"name": "Corecomp Pty Ltd"}))
        self.ok(self.client.put(f"/api/buyers/{core['id']}", json={"stamp": self.PNG}))
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM settings WHERE key = 'migr_v7184_buyer_scans'"))
            self.assertEqual(migrate._backfill_buyer_scans(conn), 1)
        got = next(b for b in self.ok(self.client.get("/api/buyers")) if b["id"] == core["id"])
        self.assertTrue(got["signature"].startswith("data:image/png;base64,iVBOR"))
        self.assertEqual(got["stamp"], self.PNG)               # one already uploaded stands
        with engine.begin() as conn:
            self.assertEqual(migrate._backfill_buyer_scans(conn), 0)
