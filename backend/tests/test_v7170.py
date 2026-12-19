"""V-7.17.0: Setup → Edit item applies a revised price to every pending order
for the item, whenever it was placed — the form calls pending-for-item and
apply-prices without `since`."""
from tests.test_v7102 import Base


class EditItemReachesEveryPendingOrder(Base):
    def test_older_orders_move_too(self):
        # The new price holds from 1 Feb; PO1 (before it) and PO2 (after) are both open.
        self.ok(self.client.put(f"/api/items/{self.i[1]}",
                                json={"unit_value": 125.0, "unit_fob100": 60.0, "price_from": "2026-02-01"}))
        pend = self.ok(self.client.get(f"/api/purchase-orders/pending-for-item/{self.i[1]}"))
        self.assertEqual([p["po"] for p in pend["pos"]], ["PO1", "PO2"])
        self.assertEqual(pend["older"], [])
        out = self.ok(self.client.post("/api/purchase-orders/apply-prices", params={"item_id": self.i[1]}))
        self.assertEqual(out["pos"], ["PO1", "PO2"])
        self.assertEqual(self.price_of("PO1", 1), 125.0)
        self.assertEqual(self.price_of("PO2", 1), 125.0)
        self.assertEqual(self.fob_of("PO1", 1), 60.0)
        self.assertEqual(self.price_of("PO2", 2), 100.0)      # another item on the same order

    def test_delivered_lines_still_never_move(self):
        self.record("INV1", {1: 50})                          # all 50 boxes of item 1 delivered
        self.ok(self.client.put(f"/api/items/{self.i[1]}", json={"unit_value": 125.0, "price_from": "2026-02-01"}))
        out = self.ok(self.client.post("/api/purchase-orders/apply-prices", params={"item_id": self.i[1]}))
        self.assertEqual(out["updated"], 0)
        self.assertEqual(self.price_of("PO1", 1), 100.0)
