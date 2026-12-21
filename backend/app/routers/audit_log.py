"""Reading the audit trail. Admin only, and read-only.

There is no endpoint here that writes, edits or deletes a row — that is the
whole value of the table. An admin who misuses their access can see the log
but cannot groom it, so "the record disagrees with the story" stays possible.

Writing happens in app/audit.py, called from the routes that do the things
worth recording.
"""
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import require_admin
from .. import audit, models, schemas

router = APIRouter(prefix="/api/audit", tags=["audit"], dependencies=[Depends(require_admin)])


@router.get("", response_model=list[schemas.AuditRow])
def list_events(
    db: Session = Depends(get_db),
    action: str | None = Query(None, description="Exact action, or a prefix like \"auth.\""),
    actor: str | None = Query(None, description="Email of the person who acted"),
    outcome: str | None = Query(None, description="ok | denied | error"),
    days: int = Query(30, ge=1, le=365, description="How far back to look"),
    limit: int = Query(200, ge=1, le=1000),
    offset: int = Query(0, ge=0, le=10_000_000),
):
    q = db.query(models.AuditLog).filter(
        models.AuditLog.at >= datetime.utcnow() - timedelta(days=days)
    )
    if action:
        # A trailing dot reads as "everything in this group" — "auth." gives
        # every sign-in event without listing the eight names it covers.
        # Several, comma-separated, are any of them ("auth.login.,auth.logout").
        wanted = [a.strip() for a in action.split(",") if a.strip()][:10]
        q = q.filter(or_(*[models.AuditLog.action.startswith(a) if a.endswith(".")
                           else models.AuditLog.action == a for a in wanted]))
    if actor:
        q = q.filter(models.AuditLog.actor_email == actor.strip().lower())
    if outcome:
        q = q.filter(models.AuditLog.outcome == outcome)
    return q.order_by(models.AuditLog.at.desc()).offset(offset).limit(limit).all()


@router.get("/summary")
def summary(db: Session = Depends(get_db), days: int = Query(7, ge=1, le=90)):
    """Counts per action over the window — what the Setup screen shows at the
    top, so an unusual number of failed sign-ins is visible without reading
    down a list of two thousand rows."""
    since = datetime.utcnow() - timedelta(days=days)
    rows = (
        db.query(models.AuditLog.action, models.AuditLog.outcome)
        .filter(models.AuditLog.at >= since)
        .all()
    )
    counts: dict[str, int] = {}
    for action, outcome in rows:
        counts[action] = counts.get(action, 0) + 1
        if outcome != "ok":
            counts[f"{action}:{outcome}"] = counts.get(f"{action}:{outcome}", 0) + 1
    return {"days": days, "total": len(rows), "counts": counts}


def _z(dt: datetime | None) -> str | None:
    """Stored timestamps are naive UTC; say so, so the browser shows them in
    the office's time rather than reading them as local."""
    return dt.isoformat(timespec="seconds") + "Z" if dt else None


@router.get("/activity")
def activity(db: Session = Depends(get_db), days: int = Query(30, ge=1, le=365)):
    """Setup -> Activity log (V-7.18.2): one row per account — last sign-in
    (date, time, IP), last sign-out, last seen (screen, IP), last change, and the sign-ins
    and failed attempts over the window. Kept up by app/activity.py."""
    since = datetime.utcnow() - timedelta(days=days)
    users = db.query(models.User).order_by(models.User.name).all()

    counts: dict[tuple[str, str], int] = {}
    for actor_id, action, n in (
        db.query(models.AuditLog.actor_id, models.AuditLog.action, func.count())
        .filter(models.AuditLog.at >= since,
                models.AuditLog.action.in_([audit.LOGIN_OK, audit.LOGIN_FAIL]),
                models.AuditLog.actor_id.isnot(None))
        .group_by(models.AuditLog.actor_id, models.AuditLog.action)
    ):
        counts[(actor_id, action)] = n

    # Sign-ins from before the IP was kept on the account: the audit trail
    # has it on the sign-in row itself.
    missing = [u.id for u in users if u.last_login and not u.last_login_ip]
    old_ip: dict[str, str] = {}
    if missing:
        latest = (
            db.query(models.AuditLog.actor_id, func.max(models.AuditLog.at).label("at"))
            .filter(models.AuditLog.action == audit.LOGIN_OK, models.AuditLog.actor_id.in_(missing))
            .group_by(models.AuditLog.actor_id).subquery()
        )
        for actor_id, ip in (
            db.query(models.AuditLog.actor_id, models.AuditLog.ip)
            .join(latest, (models.AuditLog.actor_id == latest.c.actor_id) & (models.AuditLog.at == latest.c.at))
            .filter(models.AuditLog.action == audit.LOGIN_OK)
        ):
            if ip:
                old_ip[actor_id] = ip

    return {
        "days": days,
        "users": [{
            "id": u.id, "name": u.name, "email": u.email, "role": u.role, "status": u.status,
            "last_login": _z(u.last_login),
            "last_login_ip": u.last_login_ip or old_ip.get(u.id),
            "last_logout_at": _z(u.last_logout_at),
            "last_seen_at": _z(u.last_seen_at),
            "last_seen_ip": u.last_seen_ip,
            "last_screen": u.last_screen,
            "last_action": u.last_action,
            "last_action_at": _z(u.last_action_at),
            "logins": counts.get((u.id, audit.LOGIN_OK), 0),
            "failed": counts.get((u.id, audit.LOGIN_FAIL), 0),
        } for u in users],
    }
