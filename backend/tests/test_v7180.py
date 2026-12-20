"""V-7.18.0: Other Reports → Balance Order — the four balance orders read every
purchase order and every invoice, not just one."""
from tests.base import ApiCase


class BalanceOrders(ApiCase):
    def setUp(self):
        super().setUp()
        # Item 1: PO1 20 boxes, PO2 30 boxes. INV1 delivers 25 → PO1 cleared, PO2 owes 25.
        self.record("INV1", {1: 25, 5: 4})
        self.record("INV2", {2: 5})

    def get(self, **kw):
        return self.ok(self.client.get("/api/reports/supply-details", params=kw))

    def row(self, data, n, sup=None):
        return next(r for r in data["rows"] if r["item_id"] == self.i[n] and (sup is None or r["supplier_id"] == sup))

    def test_buyers_balance_is_every_open_order(self):
        data = self.get(mode="po")
        self.assertEqual(self.row(data, 1)["per_col"], {"PO2": 250})
        self.assertEqual(self.row(data, 2)["per_col"], {"PO1": 150, "PO2": 300})
        self.assertEqual({c["key"] for c in data["cols"]}, {"PO1", "PO2", "PO3", "PO4"})
        self.assertEqual(self.row(data, 1)["gd"], "GD1")
        self.assertEqual(self.row(data, 1)["code"], "I1")

    def test_supplier_balance_is_every_invoice_by_who_delivered(self):
        data = self.get(mode="invoice")
        self.assertEqual({c["key"] for c in data["cols"]}, {"INV1", "INV2"})
        self.assertEqual(self.row(data, 1, self.sup["id"])["per_col"], {"INV1": 250})
        self.assertEqual(self.row(data, 5, self.sup2["id"])["per_col"], {"INV1": 40})

    def test_item_balance(self):
        r = self.row(self.get(mode="item"), 1)
        self.assertEqual(r["per_col"], {"PO2": 300})            # only the open order
        self.assertEqual((r["ordered_boxes"], r["recd_boxes"], r["pending_boxes"]), (30, 5, 25))
        self.assertEqual(r["pending_pcs"], 250)

    def test_boxes_and_volume(self):
        r = self.row(self.get(mode="boxes"), 2)
        self.assertEqual(r["per_col"], {"PO1": 15, "PO2": 30})
        self.assertEqual(r["boxes"], 45)
        self.assertAlmostEqual(r["volume"], 4.5)

    def test_all_four_at_once(self):
        data = self.ok(self.client.get("/api/reports/balance-orders"))
        self.assertEqual(set(data), {"po", "invoice", "item", "boxes", "boxes_inv"})
        self.assertEqual(self.row(data["boxes"], 1)["per_col"], {"PO2": 25})

    def test_boxes_by_invoice(self):
        # V-7.18.1: Boxes and Volume Balance Order by invoice.
        out = self.ok(self.client.get("/api/reports/supply-details", params={"mode": "boxes_inv"}))
        self.assertEqual(out["mode"], "boxes_inv")
        self.assertEqual(sorted(c["key"] for c in out["cols"]), ["INV1", "INV2"])
        got = {r["item_id"]: r["per_col"] for r in out["rows"]}
        self.assertEqual(got[self.i[1]], {"INV1": 25})
        self.assertEqual(got[self.i[2]], {"INV2": 5})
        r1 = next(r for r in out["rows"] if r["item_id"] == self.i[1])
        self.assertEqual(r1["boxes"], 25)
        self.assertAlmostEqual(r1["volume"], 25 * r1["vol_per_box"])
        allm = self.ok(self.client.get("/api/reports/balance-orders"))
        self.assertIn("boxes_inv", allm)
