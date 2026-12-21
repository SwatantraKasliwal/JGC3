"""Who was last on, where, and what they last changed (V-7.18.2).

Setup -> Activity log reads these per account off the `users` row:

  * the last sign-in — `last_login` (already kept) and `last_login_ip`;
  * the last sign-out by hand — `last_logout_at` (set in auth.logout; a
    session that ran out at midnight is not a sign-out);
  * the last time the account was seen at all — `last_seen_at`/`last_seen_ip`,
    with `last_screen`, the screen the app says it was on (X-JG-Screen);
  * the last change it made — `last_action`/`last_action_at`, worked out from
    the write request itself ("Purchase order · edited").

`touch` runs inside `deps.current_user`, so every authenticated call counts.
The database is a round trip away (Neon, ~300 ms), so reads are throttled: a
plain read writes the row only when the screen changed or SEEN_EVERY has
passed. A write sets the fields on the row and leaves them to the route's own
commit — no extra round trip, and a change that failed is not recorded as made.

Like app/audit.py, nothing here may break the request it watches.
"""
import logging
import re
from datetime import datetime, timedelta

from fastapi import Request
from sqlalchemy.orm import Session

from .ratelimit import client_ip
from . import models

log = logging.getLogger(__name__)

SEEN_EVERY = timedelta(minutes=2)
SCREEN_HEADER = "X-JG-Screen"
_WRITES = {"POST", "PUT", "PATCH", "DELETE"}

# First path segment after /api -> what the office calls it.
_AREAS = {
    "purchase-orders": "Purchase order",
    "invoices": "Invoice",
    "items": "Item",
    "suppliers": "Supplier",
    "buyers": "Buyer",
    "transports": "Transport",
    "prices": "Price list",
    "options": "Settings",
    "users": "User",
    "costing": "Costing",
    "masters": "Masters import",
    "reports": "Report",
    "dashboard": "Dashboard",
}
_VERBS = {"POST": "saved", "PUT": "edited", "PATCH": "edited", "DELETE": "deleted"}
_UNSAFE = re.compile(r"[^\x20-\x7E]")


def screen_of(request: Request) -> str:
    """The screen label the app sent, printable ASCII only, at most 80 chars."""
    raw = request.headers.get(SCREEN_HEADER) or ""
    return _UNSAFE.sub("", raw).strip()[:80]


def action_of(method: str, path: str) -> str | None:
    """'Invoice · edited' for PUT /api/invoices/…; None for anything that is
    not a change of the office's records (sign-in, sign-out, previews)."""
    if method not in _WRITES:
        return None
    parts = [p for p in path.split("/") if p]
    if len(parts) < 2 or parts[0] != "api" or parts[1] in ("auth", "audit"):
        return None
    # POST /api/prices/reach and the like only ask; they change nothing.
    if parts[-1] in ("reach", "preview", "check"):
        return None
    area = _AREAS.get(parts[1], parts[1].replace("-", " ").capitalize())
    verb = "added" if method == "POST" and len(parts) == 2 else _VERBS[method]
    return f"{area} · {verb}"


def touch(db: Session, user: models.User, request: Request) -> None:
    try:
        now = datetime.utcnow()
        screen = screen_of(request)
        ip = client_ip(request)
        action = action_of(request.method, request.url.path)
        stale = (user.last_seen_at is None or now - user.last_seen_at >= SEEN_EVERY
                 or (screen and screen != user.last_screen) or ip != user.last_seen_ip)
        if not (stale or action):
            return
        user.last_seen_at = now
        user.last_seen_ip = ip
        if screen:
            user.last_screen = screen
        if action:
            user.last_action = f"{screen} — {action}" if screen else action
            user.last_action_at = now
            return  # the route's own commit carries it
        db.commit()
    except Exception:  # noqa: BLE001 — never fail the request over this
        log.exception("could not record activity for %s", getattr(user, "id", "?"))
        try:
            db.rollback()
        except Exception:  # noqa: BLE001
            pass
