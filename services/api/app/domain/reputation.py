"""Citizen reputation ledger, trust tiers, and priority-score adjustment logic."""

import json
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import Connection, text

MIN_REPUTATION = 0
MAX_REPUTATION = 100
DEFAULT_REPUTATION = 100
LOW_TRUST_THRESHOLD = 40
GOOD_STANDING_MIN = 80

YOLO_SUPPORTED_CATEGORIES = frozenset({"pothole", "waterlogging", "both"})

YOLO_INVALID_PENALTY = -15
REPORT_REJECTED_PENALTY = -20
REPORT_ADMITTED_REWARD = 5
ISSUE_RESOLVED_REWARD = 5
UPVOTE_REWARD = 1
UPVOTE_REPORT_CAP = 5

MIN_REPUTATION_MULTIPLIER = 0.65

ReputationTier = Literal["good", "watch", "low"]

ACTIVE_ISSUE_STATUSES_SQL = "('open','assigned','in_progress','resolution_pending','reopened')"


def reputation_tier(points: int | float) -> ReputationTier:
    if points >= GOOD_STANDING_MIN:
        return "good"
    if points >= LOW_TRUST_THRESHOLD:
        return "watch"
    return "low"


def priority_multiplier(points: float | None) -> float:
    """Map base-100 citizen reputation (0-100) to a penalty-only multiplier (0.65x to 1.00x)."""
    if points is None:
        return 1.0
    clamped = max(float(MIN_REPUTATION), min(float(MAX_REPUTATION), float(points)))
    if clamped >= float(GOOD_STANDING_MIN):
        return 1.0
    if clamped >= float(LOW_TRUST_THRESHOLD):
        return round(0.85 + ((clamped - float(LOW_TRUST_THRESHOLD)) / 40.0) * 0.15, 4)
    return round(MIN_REPUTATION_MULTIPLIER + (clamped / 40.0) * 0.20, 4)


def is_citizen_only(connection: Connection, user_id: UUID) -> bool:
    row = (
        connection.execute(
            text("""
                SELECT COALESCE(u.role, 'citizen') AS user_role,
                       EXISTS (
                           SELECT 1 FROM user_roles ur
                           WHERE ur.user_id = u.id AND ur.role <> 'citizen'
                       ) AS has_staff_role
                FROM users u
                WHERE u.id = :id
            """),
            {"id": user_id},
        )
        .mappings()
        .one_or_none()
    )
    if row is None:
        return False
    return row["user_role"] == "citizen" and not bool(row["has_staff_role"])


def _queue_active_issues_for_user(connection: Connection, user_id: UUID) -> None:
    from app.domain.priority import queue_refresh

    issues = (
        connection.execute(
            text(f"""
                SELECT DISTINCT i.*
                FROM issues i
                JOIN issue_report_links l ON l.issue_id = i.id
                JOIN reports r ON r.id = l.report_id
                WHERE r.reporter_id = :user_id
                  AND l.active
                  AND l.independent_evidence
                  AND r.deleted_at IS NULL
                  AND i.status IN {ACTIVE_ISSUE_STATUSES_SQL}
            """),
            {"user_id": user_id},
        )
        .mappings()
        .all()
    )
    for issue in issues:
        queue_refresh(connection, issue)


def record_event(
    connection: Connection,
    *,
    user_id: UUID,
    delta: int,
    reason_code: str,
    report_id: UUID | None = None,
    issue_id: UUID | None = None,
    actor_id: UUID | None = None,
    idempotency_key: str | None = None,
    details: dict[str, Any] | None = None,
    queue_priority_refreshes: bool = True,
) -> int | None:
    """Apply a clamped reputation delta to a citizen account and record an immutable event."""
    if delta == 0 or not is_citizen_only(connection, user_id):
        return None

    old_balance_raw = connection.execute(
        text("SELECT reputation_points FROM users WHERE id = :id FOR UPDATE"),
        {"id": user_id},
    ).scalar_one_or_none()
    if old_balance_raw is None:
        return None
    old_balance = int(old_balance_raw)

    if idempotency_key is not None:
        exists = connection.execute(
            text("SELECT 1 FROM reputation_events WHERE idempotency_key = :key"),
            {"key": idempotency_key},
        ).scalar_one_or_none()
        if exists is not None:
            return None

    new_balance = max(MIN_REPUTATION, min(MAX_REPUTATION, old_balance + delta))
    applied_delta = new_balance - old_balance
    if applied_delta == 0:
        return None

    connection.execute(
        text("""
            INSERT INTO reputation_events (
                user_id, delta, balance_after, reason_code,
                report_id, issue_id, actor_id, idempotency_key, details
            )
            VALUES (
                :user_id, :delta, :balance_after, :reason_code,
                :report_id, :issue_id, :actor_id, :idempotency_key, CAST(:details AS jsonb)
            )
        """),
        {
            "user_id": user_id,
            "delta": applied_delta,
            "balance_after": new_balance,
            "reason_code": reason_code,
            "report_id": report_id,
            "issue_id": issue_id,
            "actor_id": actor_id,
            "idempotency_key": idempotency_key,
            "details": json.dumps(details or {}),
        },
    )
    connection.execute(
        text("UPDATE users SET reputation_points = :balance WHERE id = :id"),
        {"balance": new_balance, "id": user_id},
    )

    if queue_priority_refreshes and (
        priority_multiplier(old_balance) != priority_multiplier(new_balance)
        or (old_balance < LOW_TRUST_THRESHOLD) != (new_balance < LOW_TRUST_THRESHOLD)
    ):
        _queue_active_issues_for_user(connection, user_id)

    return new_balance


def apply_yolo_invalidation(
    connection: Connection,
    *,
    user_id: UUID,
    report_id: UUID,
    revision: int,
    claimed_category: str,
    reason: str | None,
) -> int | None:
    if claimed_category not in YOLO_SUPPORTED_CATEGORIES:
        return None
    return record_event(
        connection,
        user_id=user_id,
        delta=YOLO_INVALID_PENALTY,
        reason_code="yolo_invalidated_photo",
        report_id=report_id,
        idempotency_key=f"yolo_invalid:{report_id}:{revision}",
        details={"claimed_category": claimed_category, "reason": reason},
    )


def refund_yolo_if_penalized(
    connection: Connection,
    *,
    user_id: UUID,
    report_id: UUID,
    actor_id: UUID | None,
) -> int | None:
    net_yolo = int(
        connection.execute(
            text("""
                SELECT COALESCE(SUM(delta), 0)
                FROM reputation_events
                WHERE user_id = :user_id
                  AND report_id = :report_id
                  AND reason_code IN ('yolo_invalidated_photo', 'yolo_false_positive_refund')
            """),
            {"user_id": user_id, "report_id": report_id},
        ).scalar_one()
    )
    if net_yolo >= 0:
        return None
    return record_event(
        connection,
        user_id=user_id,
        delta=-net_yolo,
        reason_code="yolo_false_positive_refund",
        report_id=report_id,
        actor_id=actor_id,
        idempotency_key=f"yolo_refund:{report_id}",
        details={"refunded_yolo_delta": -net_yolo},
    )


def apply_report_rejection(
    connection: Connection,
    *,
    user_id: UUID,
    report_id: UUID,
    actor_id: UUID | None,
    reason: str | None = None,
) -> int | None:
    already_rejected = connection.execute(
        text("""
            SELECT 1 FROM reputation_events
            WHERE report_id = :report_id AND reason_code = 'report_rejected'
            LIMIT 1
        """),
        {"report_id": report_id},
    ).scalar_one_or_none()
    if already_rejected is not None:
        return None

    net_yolo = int(
        connection.execute(
            text("""
                SELECT COALESCE(SUM(delta), 0)
                FROM reputation_events
                WHERE user_id = :user_id
                  AND report_id = :report_id
                  AND reason_code IN ('yolo_invalidated_photo', 'yolo_false_positive_refund')
            """),
            {"user_id": user_id, "report_id": report_id},
        ).scalar_one()
    )
    remaining_penalty = min(0, REPORT_REJECTED_PENALTY - min(0, net_yolo))
    if remaining_penalty >= 0:
        return None
    return record_event(
        connection,
        user_id=user_id,
        delta=remaining_penalty,
        reason_code="report_rejected",
        report_id=report_id,
        actor_id=actor_id,
        idempotency_key=f"report_rejected:{report_id}",
        details={"reason": reason, "prior_yolo_net": net_yolo},
    )


def apply_report_admitted(
    connection: Connection,
    *,
    user_id: UUID,
    report_id: UUID,
    issue_id: UUID,
) -> int | None:
    return record_event(
        connection,
        user_id=user_id,
        delta=REPORT_ADMITTED_REWARD,
        reason_code="report_admitted",
        report_id=report_id,
        issue_id=issue_id,
        idempotency_key=f"report_admitted:{report_id}",
        queue_priority_refreshes=False,
    )


def apply_issue_resolved(
    connection: Connection,
    *,
    issue_id: UUID,
    actor_id: UUID | None,
) -> None:
    reporter_ids: list[UUID] = list(
        connection.execute(
            text("""
                SELECT DISTINCT r.reporter_id
                FROM issue_report_links l
                JOIN reports r ON r.id = l.report_id
                WHERE l.issue_id = :issue_id AND l.active AND r.deleted_at IS NULL
            """),
            {"issue_id": issue_id},
        )
        .scalars()
        .all()
    )
    for reporter_id in reporter_ids:
        record_event(
            connection,
            user_id=reporter_id,
            delta=ISSUE_RESOLVED_REWARD,
            reason_code="issue_resolved",
            issue_id=issue_id,
            actor_id=actor_id,
            idempotency_key=f"issue_resolved:{issue_id}:{reporter_id}",
        )


def apply_upvote_change(
    connection: Connection,
    *,
    author_id: UUID,
    voter_id: UUID,
    report_id: UUID,
    issue_id: UUID | None,
    upvoted: bool,
) -> int | None:
    if issue_id is None or author_id == voter_id or not is_citizen_only(connection, author_id):
        return None

    # Lock author row before reading upvote net balances to prevent concurrent double-grants.
    connection.execute(
        text("SELECT id FROM users WHERE id = :id FOR UPDATE"),
        {"id": author_id},
    )
    totals = (
        connection.execute(
            text("""
                SELECT
                    COALESCE(SUM(delta), 0) AS report_net,
                    COALESCE(
                        SUM(delta) FILTER (WHERE details->>'voter_id' = :voter), 0
                    ) AS voter_net
                FROM reputation_events
                WHERE user_id = :author_id
                  AND report_id = :report_id
                  AND reason_code IN ('upvote_received', 'upvote_removed')
            """),
            {"author_id": author_id, "report_id": report_id, "voter": str(voter_id)},
        )
        .mappings()
        .one()
    )
    report_net = int(totals["report_net"])
    voter_net = int(totals["voter_net"])

    if upvoted:
        if voter_net > 0 or report_net >= UPVOTE_REPORT_CAP:
            return None
        return record_event(
            connection,
            user_id=author_id,
            delta=UPVOTE_REWARD,
            reason_code="upvote_received",
            report_id=report_id,
            issue_id=issue_id,
            actor_id=voter_id,
            details={"voter_id": str(voter_id)},
            queue_priority_refreshes=False,
        )

    if voter_net <= 0:
        return None
    return record_event(
        connection,
        user_id=author_id,
        delta=-UPVOTE_REWARD,
        reason_code="upvote_removed",
        report_id=report_id,
        issue_id=issue_id,
        actor_id=voter_id,
        details={"voter_id": str(voter_id)},
        queue_priority_refreshes=False,
    )


def get_user_reputation_history(
    connection: Connection, user_id: UUID, limit: int = 30
) -> dict[str, Any]:
    points = int(
        connection.execute(
            text("SELECT reputation_points FROM users WHERE id = :id"),
            {"id": user_id},
        ).scalar_one()
    )
    rows = (
        connection.execute(
            text("""
                SELECT e.id, e.delta, e.balance_after, e.reason_code,
                       e.report_id, r.public_reference AS report_reference,
                       e.issue_id, e.details, e.created_at
                FROM reputation_events e
                LEFT JOIN reports r ON r.id = e.report_id
                WHERE e.user_id = :user_id
                ORDER BY e.created_at DESC, e.id DESC
                LIMIT :limit
            """),
            {"user_id": user_id, "limit": limit},
        )
        .mappings()
        .all()
    )
    events = [
        {
            "id": str(row["id"]),
            "delta": int(row["delta"]),
            "balance_after": int(row["balance_after"]),
            "reason_code": row["reason_code"],
            "report_id": str(row["report_id"]) if row["report_id"] else None,
            "report_reference": row["report_reference"],
            "issue_id": str(row["issue_id"]) if row["issue_id"] else None,
            "details": row["details"] or {},
            "created_at": row["created_at"].isoformat(),
        }
        for row in rows
    ]
    return {
        "reputation_points": points,
        "reputation_tier": reputation_tier(points),
        "priority_multiplier": priority_multiplier(points),
        "events": events,
    }
