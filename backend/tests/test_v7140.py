"""V-7.14.0: Setup → Suppliers keeps each supplier's GST office — the
jurisdictional officer the GST declaration of an export under LUT is
addressed to. The shipment's "Export under LUT" choice rides in the
invoice's `ship` block, which is stored as it is sent."""
from tests.base import ApiCase


class GstOffice(ApiCase):
    OFFICE = "The Asst Commissioner of UTGST & CGST\nUdyog Bhavan, 3rd Floor,\nDAMAN"

    def test_blank_until_given_and_kept_line_for_line(self):
        s = next(x for x in self.ok(self.client.get("/api/suppliers")) if x["id"] == self.sup["id"])
        self.assertEqual(s["gst_office"], "")
        out = self.ok(self.client.put(f"/api/suppliers/{self.sup['id']}", json={"gst_office": self.OFFICE}))
        self.assertEqual(out["gst_office"], self.OFFICE)
        # Another field changed leaves it alone.
        out = self.ok(self.client.put(f"/api/suppliers/{self.sup['id']}", json={"place": "Daman"}))
        self.assertEqual(out["gst_office"], self.OFFICE)
        # A null is ignored, as for every field that always has a value
        # (schemas.changes); the form clears it with a blank.
        out = self.ok(self.client.put(f"/api/suppliers/{self.sup['id']}", json={"gst_office": None}))
        self.assertEqual(out["gst_office"], self.OFFICE)
        out = self.ok(self.client.put(f"/api/suppliers/{self.sup['id']}", json={"gst_office": ""}))
        self.assertEqual(out["gst_office"], "")

    def test_given_on_a_new_supplier(self):
        made = self.ok(self.client.post("/api/suppliers", json={"code": "OS", "name": "Oswin", "gst_office": self.OFFICE}))
        self.assertEqual(made["gst_office"], self.OFFICE)
        made = self.ok(self.client.post("/api/suppliers", json={"code": "VP", "name": "VP Plastics"}))
        self.assertEqual(made["gst_office"], "")
