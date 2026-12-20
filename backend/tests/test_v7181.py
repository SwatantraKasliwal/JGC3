"""V-7.18.1: a later supplier / Setup FOB beats an older buyer FOB; the
"apply" scope is from the price's date, with pending orders before it only
when asked (`older` / `apply_to_older`)."""
from tests.test_v7102 import Base


class LaterFobWins(Base):
    def setUp(self):
        super().setUp()
        # A FOB saved for this buyer on the Price list, from 1 Jan.
        self.save_buyer(self.buyer["id"], "2026-01-01",
                        [{"item_id": self.i[1], "mode": "manual", "unit_value": 100.0, "unit_fob100": 55.0}])

    def test_setup_fob_reaches_orders_from_its_date(self):
        self.ok(self.client.put(f"/api/items/{self.i[1]}", json={"unit_fob100": 80.0, "price_from": "2026-02-01"}))
        out = self.ok(self.client.post("/api/purchase-orders/apply-prices",
                                       params={"item_id": self.i[1], "since": "2026-02-01"}))
        self.assertEqual(out["pos"], ["PO2"])
        self.assertEqual(self.fob_of("PO2", 1), 80.0)
        self.assertEqual(self.fob_of("PO1", 1), 50.0)          # dated before: kept
        # A new order takes the new FOB, not the buyer's older one.
        self.place_order("PO5", "2026-06-01", {1: 3})
        self.assertEqual(self.fob_of("PO5", 1), 80.0)

    def test_setup_older_tick_moves_earlier_pending_orders(self):
        self.ok(self.client.put(f"/api/items/{self.i[1]}", json={"unit_fob100": 80.0, "price_from": "2026-02-01"}))
        pend = self.ok(self.client.get(f"/api/purchase-orders/pending-for-item/{self.i[1]}",
                                       params={"since": "2026-02-01"}))
        self.assertEqual([p["po"] for p in pend["pos"]], ["PO2"])
        self.assertEqual([p["po"] for p in pend["older_pos"]], ["PO1"])
        self.assertEqual(pend["older_boxes"], 20)
        out = self.ok(self.client.post("/api/purchase-orders/apply-prices",
                                       params={"item_id": self.i[1], "since": "2026-02-01", "older": "true"}))
        self.assertEqual(out["pos"], ["PO1", "PO2"])
        self.assertEqual(self.fob_of("PO1", 1), 80.0)
        self.assertEqual(self.fob_of("PO2", 1), 80.0)

    def test_supplier_list_fob_beats_older_buyer_fob(self):
        out = self.save_supplier("2026-02-01", [{"item_id": self.i[1], "unit_fob100": 90.0}], apply=True)
        self.assertEqual(out["pos"], ["PO2"])
        self.assertEqual(self.fob_of("PO2", 1), 90.0)

    def test_purchase_price_only_change_keeps_buyer_fob(self):
        self.save_supplier("2026-02-01", [{"item_id": self.i[1], "unit_value": 130.0}], apply=True)
        self.assertEqual(self.price_of("PO2", 1), 130.0)
        self.assertEqual(self.fob_of("PO2", 1), 55.0)

    def test_buyer_fob_dated_later_still_wins(self):
        self.save_supplier("2026-01-15", [{"item_id": self.i[1], "unit_fob100": 90.0}])
        self.save_buyer(self.buyer["id"], "2026-02-01",
                        [{"item_id": self.i[1], "mode": "manual", "unit_value": 100.0, "unit_fob100": 60.0}],
                        apply=True)
        self.assertEqual(self.fob_of("PO2", 1), 60.0)


class PriceListOlderTick(Base):
    def save(self, older):
        r = self.client.post("/api/prices/supplier", json={
            "effective": "2026-02-01", "rows": [{"item_id": self.i[1], "unit_value": 130.0}],
            "apply_to_orders": True, "apply_to_older": older})
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    def test_reach_lists_older_with_boxes(self):
        r = self.ok(self.client.post("/api/prices/reach", json={"effective": "2026-02-01", "item_ids": [self.i[1]]}))
        self.assertEqual(r["older_pos"], ["PO1"])
        self.assertEqual([(p["po"], p["boxes"]) for p in r["older"]], [("PO1", 20)])

    def test_unticked_older_keep_their_price(self):
        self.assertEqual(self.save(False)["pos"], ["PO2"])
        self.assertEqual(self.price_of("PO1", 1), 100.0)

    def test_ticked_older_take_the_days_price(self):
        self.assertEqual(self.save(True)["pos"], ["PO1", "PO2"])
        self.assertEqual(self.price_of("PO1", 1), 130.0)
        self.assertEqual(self.price_of("PO2", 1), 130.0)

    def test_unified_older_tick(self):
        r = self.client.post(f"/api/prices/unified/{self.buyer['id']}", json={
            "effective": "2026-02-01", "rows": [{"item_id": self.i[1], "unit_fob100": 77.0}],
            "apply_to_orders": True, "apply_to_older": True})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.fob_of("PO1", 1), 77.0)
        self.assertEqual(self.fob_of("PO2", 1), 77.0)
