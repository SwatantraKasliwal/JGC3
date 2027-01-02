"""V-7.18.6: the container size can be changed on Edit invoice."""
from tests.base import ApiCase


class ContainerSize(ApiCase):
    def test_size_changes_and_everything_else_stands(self):
        body = self.invoice_body("A", {1: 5})
        ship = {"containerSize": "20", "marks": "GDW", "container": "MSKU1234567", "tareWt": "2185"}
        inv = self.ok(self.client.post("/api/invoices", json={**body, "ship": ship}), 201)
        out = self.ok(self.client.put(f"/api/invoices/{inv['id']}", json={
            "ship": {**inv["ship"], "containerSize": "40"}, "lines": body["lines"]}))
        self.assertEqual(out["ship"], {**inv["ship"], "containerSize": "40"})
        self.assertEqual([l["serial_from"] for l in out["lines"]], [l["serial_from"] for l in inv["lines"]])
        # Read back afresh, as every paper reads it.
        row = next(r for r in self.ok(self.client.get("/api/invoices")) if r["id"] == inv["id"])
        self.assertEqual(row["ship"]["containerSize"], "40")
