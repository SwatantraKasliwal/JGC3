"""V-7.18.2: Setup -> Activity log — last sign-in (date, time, IP), last seen,
the screen last worked on and the last change, per account."""
import unittest
from datetime import datetime, timedelta

from tests.base import ApiCase
from app import activity, audit, models
from app.database import SessionLocal
from app.security import create_token, hash_password
from app.config import settings


class ActionNames(unittest.TestCase):
    def test_writes_are_named_reads_and_auth_are_not(self):
        self.assertEqual(activity.action_of("POST", "/api/purchase-orders"), "Purchase order · added")
        self.assertEqual(activity.action_of("PUT", "/api/invoices/abc"), "Invoice · edited")
        self.assertEqual(activity.action_of("DELETE", "/api/items/x"), "Item · deleted")
        self.assertEqual(activity.action_of("POST", "/api/items/x/apply-prices"), "Item · saved")
        self.assertIsNone(activity.action_of("GET", "/api/invoices"))
        self.assertIsNone(activity.action_of("POST", "/api/auth/logout"))
        self.assertIsNone(activity.action_of("POST", "/api/prices/reach"))


class ActivityLog(ApiCase):
    def user(self, email="clerk@jaikvin-test.com", **kw):
        db = SessionLocal()
        u = models.User(email=email, password_hash=hash_password("Secret-pass-123"), name="Clerk",
                        role="user", status="active", access=["setup.items"], email_verified=True,
                        token_version=1, **kw)
        db.add(u)
        db.commit()
        uid = u.id
        db.close()
        return uid

    def row(self, uid):
        db = SessionLocal()
        try:
            return db.get(models.User, uid)
        finally:
            db.close()

    def report(self, **params):
        return self.ok(self.client.get("/api/audit/activity", params=params))["users"]

    def test_write_records_screen_and_change(self):
        item = self.i[1]
        self.ok(self.client.put(f"/api/items/{item}", headers={"X-JG-Screen": "Setup"},
                                json={"description": "Item one"}))
        me = next(u for u in self.report() if u["email"] == "admin@jaikvin-test.com")
        self.assertEqual(me["last_action"], "Setup — Item · edited")
        self.assertEqual(me["last_screen"], "Setup")
        self.assertTrue(me["last_action_at"].endswith("Z"))

    def test_failed_write_is_not_a_change(self):
        before = next(u for u in self.report() if u["email"] == "admin@jaikvin-test.com")["last_action"]
        r = self.client.put("/api/items/nope", headers={"X-JG-Screen": "Packing"}, json={"description": "x"})
        self.assertFalse(r.is_success)
        after = next(u for u in self.report() if u["email"] == "admin@jaikvin-test.com")["last_action"]
        self.assertEqual(after, before)

    def test_reads_are_throttled_but_a_new_screen_counts(self):
        uid = self.user()
        c = self.client
        c.cookies.set(settings.cookie_name, create_token(uid, 1))
        self.ok(c.get("/api/items", headers={"X-JG-Screen": "Setup", "X-Forwarded-For": "203.0.113.9"}))
        first = self.row(uid)
        self.assertEqual((first.last_screen, first.last_seen_ip), ("Setup", "203.0.113.9"))
        self.ok(c.get("/api/items", headers={"X-JG-Screen": "Setup", "X-Forwarded-For": "203.0.113.9"}))
        self.assertEqual(self.row(uid).last_seen_at, first.last_seen_at)   # within 2 min: no write
        self.ok(c.get("/api/items", headers={"X-JG-Screen": "Packing\xb7".encode("latin-1"), "X-Forwarded-For": "203.0.113.9"}))
        self.assertEqual(self.row(uid).last_screen, "Packing")             # ASCII only
        self.assertIsNone(self.row(uid).last_action)                       # reads change nothing

    def test_admin_only(self):
        uid = self.user()
        self.client.cookies.set(settings.cookie_name, create_token(uid, 1))
        self.assertEqual(self.client.get("/api/audit/activity").status_code, 403)

    def test_sign_in_ip_and_counts(self):
        uid = self.user()
        self.client.cookies.clear()
        bad = self.client.post("/api/auth/login", json={"email": "clerk@jaikvin-test.com", "password": "wrong-one-123"},
                               headers={"X-Forwarded-For": "198.51.100.1"})
        self.assertEqual(bad.status_code, 401)
        self.ok(self.client.post("/api/auth/login", json={"email": "clerk@jaikvin-test.com", "password": "Secret-pass-123"},
                                 headers={"X-Forwarded-For": "198.51.100.7, 10.0.0.1"}))
        self.assertEqual(self.row(uid).last_login_ip, "198.51.100.7")
        db = SessionLocal()
        admin = db.query(models.User).filter_by(role="admin").first()
        self.client.cookies.set(settings.cookie_name, create_token(admin.id, 1))
        db.close()
        clerk = next(u for u in self.report() if u["id"] == uid)
        self.assertEqual((clerk["last_login_ip"], clerk["logins"], clerk["failed"]), ("198.51.100.7", 1, 1))
        self.assertTrue(clerk["last_login"].endswith("Z"))
        events = self.ok(self.client.get("/api/audit", params={"action": "auth.login.", "days": 30}))
        self.assertEqual({e["action"] for e in events}, {audit.LOGIN_OK, audit.LOGIN_FAIL})
        self.assertIn("user_agent", events[0])

    def test_sign_out_time(self):
        uid = self.user()
        self.client.cookies.clear()
        self.ok(self.client.post("/api/auth/login", json={"email": "clerk@jaikvin-test.com", "password": "Secret-pass-123"}))
        self.assertIsNone(self.row(uid).last_logout_at)
        self.client.post("/api/auth/logout")
        self.assertIsNotNone(self.row(uid).last_logout_at)
        db = SessionLocal()
        admin = db.query(models.User).filter_by(role="admin").first()
        self.client.cookies.set(settings.cookie_name, create_token(admin.id, 1))
        db.close()
        clerk = next(u for u in self.report() if u["id"] == uid)
        self.assertTrue(clerk["last_logout_at"].endswith("Z"))
        events = self.ok(self.client.get("/api/audit", params={"action": "auth.login.,auth.logout", "days": 30}))
        self.assertEqual({e["action"] for e in events}, {audit.LOGIN_OK, audit.LOGOUT})

    def test_ip_from_audit_trail_for_older_sign_ins(self):
        uid = self.user(last_login=datetime.utcnow() - timedelta(days=2))
        db = SessionLocal()
        db.add(models.AuditLog(action=audit.LOGIN_OK, actor_id=uid, actor_email="clerk@jaikvin-test.com",
                               ip="192.0.2.5", at=datetime.utcnow() - timedelta(days=2)))
        db.add(models.AuditLog(action=audit.LOGIN_OK, actor_id=uid, actor_email="clerk@jaikvin-test.com",
                               ip="192.0.2.1", at=datetime.utcnow() - timedelta(days=9)))
        db.commit()
        db.close()
        clerk = next(u for u in self.report() if u["id"] == uid)
        self.assertEqual(clerk["last_login_ip"], "192.0.2.5")


if __name__ == "__main__":
    unittest.main()
