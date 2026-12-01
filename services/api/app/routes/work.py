import json
from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from pydantic import Field
from sqlalchemy import Connection, text

from app.domain.checklists import checklist_for, checklist_problems
from app.domain.enums import Role
from app.domain.issue_locks import category_locks
from app.domain.issue_review import action_lock, audit, replay
from app.domain.issues import event, summary
from app.domain.priority import queue_refresh
from app.domain.reputation import apply_issue_resolved
from app.intake import verify_stored_media
from app.intake_schemas import Actor
from app.issue_schemas import IssueSummary
from app.routes.intake import CurrentActor
from app.schemas import Contract

router = APIRouter(prefix="/api/v1/work")

ACTIVE_STATUSES = ("assigned", "in_progress", "resolution_pending", "reopened")
# A completion photo taken further than this from the issue is flagged for the reviewer.
FAR_FROM_ISSUE_M = 150.0


class FieldLocation(Contract):
    latitude: float = Field(ge=-90, le=90, allow_inf_nan=False)
    longitude: float = Field(ge=-180, le=180, allow_inf_nan=False)
    accuracy_m: float | None = Field(default=None, ge=0, le=100_000, allow_inf_nan=False)


class WorkAction(Contract):
    request_id: UUID
    expected_version: int = Field(ge=1)
    action: Literal["start", "blocked", "submit_repair", "verify", "reject", "archive", "reopen"]
    reason: str = Field(min_length=5, max_length=1000)
    media_ids: list[UUID] = Field(default_factory=list, max_length=3)
    # Field evidence, recorded with a submitted repair.
    checklist: dict[str, bool] = Field(default_factory=dict, max_length=30)
    location: FieldLocation | None = None
    captured_at: datetime | None = None


class WorkTask(IssueSummary):
    """An assigned issue as the worker app lists it."""

    area_name: str | None = None
    headline: str | None = None
    address: str | None = None
    target_resolution_hours: float | None = None
    due_at: datetime | None = None
    last_action_at: datetime | None = None


def operator(actor: Actor, row: Any) -> bool:
    return row["assigned_operator_id"] == actor.id and any(
        g.role == Role.OPERATOR and (g.area_id is None or g.area_id == row["area_id"])
        for g in actor.grants
    )


def require_operator(actor: Actor) -> None:
    if not any(g.role == Role.OPERATOR for g in actor.grants):
        raise HTTPException(403, "Field worker permission required")


def _task(connection: Connection, row: Any) -> WorkTask:
    base = summary(connection, row["id"])
    due = (
        row["first_accepted_at"] + timedelta(hours=row["target_resolution_hours"])
        if row["target_resolution_hours"]
        else None
    )
    return WorkTask(
        **base.model_dump(),
        area_name=row["area_name"],
        headline=row["headline"],
        address=row["address"],
        target_resolution_hours=row["target_resolution_hours"],
        due_at=due,
        last_action_at=row["last_action_at"],
    )


TASK_SQL = """
    SELECT i.*, a.display_name AS area_name, c.target_resolution_hours,
           first_report.description AS headline, first_report.address_text AS address,
           (SELECT max(e.created_at) FROM issue_events e WHERE e.issue_id = i.id) AS last_action_at
    FROM issues i
    JOIN areas a ON a.id = i.area_id
    LEFT JOIN categories c ON c.code = i.category_code
    LEFT JOIN LATERAL (
        SELECT r.description, r.address_text FROM issue_report_links l
        JOIN reports r ON r.id = l.report_id
        WHERE l.issue_id = i.id AND l.active AND r.deleted_at IS NULL
        ORDER BY r.received_at, r.id LIMIT 1
    ) first_report ON true
"""


@router.get("", response_model=list[WorkTask])
def tasks(
    request: Request, actor: CurrentActor, scope: Literal["active", "done"] = "active"
) -> list[WorkTask]:
    if not actor.has_role(Role.OPERATOR):
        raise HTTPException(403, "Operator permission required")
    with request.app.state.engine.connect() as connection:
        if scope == "active":
            where = "i.assigned_operator_id=:id AND i.status = ANY(:statuses)"
            order = "i.first_accepted_at, i.id"
        else:
            where = (
                "i.status = 'resolved' AND EXISTS (SELECT 1 FROM resolution_records rr "
                "WHERE rr.issue_id = i.id AND rr.operator_id = :id "
                "AND rr.verification_state = 'verified')"
            )
            order = "last_action_at DESC NULLS LAST, i.id"
        rows = connection.execute(
            text(f"{TASK_SQL} WHERE {where} ORDER BY {order} LIMIT 50"),
            {"id": actor.id, "statuses": list(ACTIVE_STATUSES)},
        ).mappings()
        if scope == "active":
            return [_task(connection, r) for r in rows if operator(actor, r)]
        return [_task(connection, r) for r in rows]


@router.get("/me")
def profile(request: Request, actor: CurrentActor) -> dict[str, Any]:
    """The signed-in field worker's profile and work totals."""
    require_operator(actor)
    with request.app.state.engine.connect() as connection:
        user = (
            connection.execute(
                text("""
                    SELECT id, display_name, email, phone_e164, created_at
                    FROM users WHERE id=:id
                """),
                {"id": actor.id},
            )
            .mappings()
            .one()
        )
        counts = (
            connection.execute(
                text("""
                    SELECT
                      count(*) FILTER (WHERE status IN ('assigned','reopened')) AS to_start,
                      count(*) FILTER (WHERE status = 'in_progress') AS in_progress,
                      count(*) FILTER (WHERE status = 'resolution_pending') AS awaiting_check
                    FROM issues WHERE assigned_operator_id=:id
                """),
                {"id": actor.id},
            )
            .mappings()
            .one()
        )
        done = (
            connection.execute(
                text("""
                    SELECT
                      count(*) FILTER (WHERE rr.verification_state='verified') AS completed,
                      count(*) FILTER (WHERE rr.verification_state='verified'
                                         AND rr.repaired_at >= now() - interval '30 days')
                        AS completed_30d,
                      count(*) FILTER (WHERE rr.verification_state='failed') AS sent_back,
                      avg(EXTRACT(EPOCH FROM (rr.repaired_at - i.first_accepted_at)) / 3600)
                        FILTER (WHERE rr.verification_state='verified') AS avg_hours
                    FROM resolution_records rr JOIN issues i ON i.id = rr.issue_id
                    WHERE rr.operator_id=:id
                """),
                {"id": actor.id},
            )
            .mappings()
            .one()
        )
        team = connection.execute(
            text("""
                SELECT assigned_team FROM issues
                WHERE assigned_operator_id=:id AND assigned_team IS NOT NULL
                ORDER BY first_accepted_at DESC LIMIT 1
            """),
            {"id": actor.id},
        ).scalar_one_or_none()
    areas = [
        g.area_code or "all"
        for g in actor.grants
        if g.role in {Role.OPERATOR, Role.ADMIN, Role.NIGAM}
    ]
    return {
        "id": user["id"],
        "name": user["display_name"],
        "email": user["email"],
        "phone": user["phone_e164"],
        "joined_at": user["created_at"],
        "areas": sorted(set(areas)),
        "team": team,
        "stats": {
            "to_start": int(counts["to_start"]),
            "in_progress": int(counts["in_progress"]),
            "awaiting_check": int(counts["awaiting_check"]),
            "completed": int(done["completed"]),
            "completed_30d": int(done["completed_30d"]),
            "sent_back": int(done["sent_back"]),
            "avg_turnaround_hours": round(float(done["avg_hours"]), 1)
            if done["avg_hours"] is not None
            else None,
        },
    }


def repair_records(connection: Connection, issue_id: UUID) -> list[dict[str, Any]]:
    rows = connection.execute(
        text("""
            SELECT rr.id, rr.issue_id, rr.repaired_at, rr.operator_id, rr.notes,
                   rr.evidence_media_ids, rr.verifier_id, rr.verification_state, rr.decided_at,
                   rr.issue_revision, rr.checklist, rr.completion_accuracy_m,
                   rr.distance_from_issue_m, rr.device_captured_at,
                   ST_Y(rr.completion_point::geometry) AS completion_latitude,
                   ST_X(rr.completion_point::geometry) AS completion_longitude,
                   op.display_name AS operator_name, ver.display_name AS verifier_name
            FROM resolution_records rr
            LEFT JOIN users op ON op.id = rr.operator_id
            LEFT JOIN users ver ON ver.id = rr.verifier_id
            WHERE rr.issue_id=:id ORDER BY rr.repaired_at, rr.id
        """),
        {"id": issue_id},
    ).mappings()
    out = []
    for r in rows:
        record = dict(r)
        record["photo_urls"] = [
            f"/api/v1/media/{media}/content" for media in record["evidence_media_ids"]
        ]
        record["far_from_issue"] = (
            record["distance_from_issue_m"] is not None
            and record["distance_from_issue_m"] > FAR_FROM_ISSUE_M
        )
        out.append(record)
    return out


@router.get("/{issue_id}")
def detail(issue_id: UUID, request: Request, actor: CurrentActor) -> dict[str, Any]:
    with request.app.state.engine.connect() as connection:
        row = (
            connection.execute(text(f"{TASK_SQL} WHERE i.id=:id"), {"id": issue_id})
            .mappings()
            .one_or_none()
        )
        if row is None or not (actor.can_review(row["area_id"]) or operator(actor, row)):
            raise HTTPException(404, "Work issue not found")
        history = (
            connection.execute(
                text(
                    "SELECT e.action,e.reason,e.created_at,e.from_state,e.to_state,"
                    "u.display_name AS actor_name FROM issue_events e "
                    "LEFT JOIN users u ON u.id = e.actor_id "
                    "WHERE e.issue_id=:id ORDER BY e.created_at,e.id"
                ),
                {"id": issue_id},
            )
            .mappings()
            .all()
        )
        # The worker sees what was reported, never who reported it.
        reports = connection.execute(
            text("""
                SELECT r.id, r.public_reference, r.description, r.claimed_category,
                       r.address_text, r.received_at,
                       ST_Y(r.confirmed_point::geometry) AS latitude,
                       ST_X(r.confirmed_point::geometry) AS longitude,
                       COALESCE((SELECT json_agg(m.id ORDER BY m.id) FROM media m
                                 WHERE m.report_id = r.id AND m.processing_state = 'ready'),
                                '[]'::json) AS media_ids
                FROM issue_report_links l JOIN reports r ON r.id = l.report_id
                WHERE l.issue_id=:id AND l.active AND r.deleted_at IS NULL
                ORDER BY r.received_at, r.id
            """),
            {"id": issue_id},
        ).mappings()
        report_list = [
            {
                **{k: v for k, v in r.items() if k != "media_ids"},
                "photo_urls": [f"/api/v1/media/{m}/content" for m in r["media_ids"]],
            }
            for r in reports
        ]
        return {
            "issue": _task(connection, row),
            "archived_at": row["archived_at"],
            "reports": report_list,
            "checklist": checklist_for(row["category_code"]),
            "repairs": repair_records(connection, issue_id),
            "events": [dict(r) for r in history],
        }


@router.post("/{issue_id}", response_model=IssueSummary)
def action(issue_id: UUID, body: WorkAction, request: Request, actor: CurrentActor) -> IssueSummary:
    with request.app.state.engine.begin() as connection:
        action_lock(connection, body.request_id)
        initial = (
            connection.execute(text("SELECT * FROM issues WHERE id=:id"), {"id": issue_id})
            .mappings()
            .one_or_none()
        )
        if initial is None or not (
            actor.can_review(initial["area_id"]) or operator(actor, initial)
        ):
            raise HTTPException(404, "Work issue not found")
        category_locks(connection, initial["pilot_id"], [initial["category_code"]])
        row = (
            connection.execute(
                text("SELECT * FROM issues WHERE id=:id FOR UPDATE"), {"id": issue_id}
            )
            .mappings()
            .one()
        )
        is_operator = operator(actor, row)
        if body.action in {"start", "blocked", "submit_repair"}:
            if not is_operator:
                raise HTTPException(403, "Only the assigned area operator can do this")
        elif not actor.can_review(row["area_id"]):
            raise HTTPException(403, "Reviewer permission required")
        if replay(connection, actor, issue_id, "work_action", body):
            return summary(connection, issue_id)
        if body.expected_version != row["row_version"]:
            raise HTTPException(409, "Issue changed. Reload before continuing.")
        allowed = {
            "start": {"assigned", "reopened"},
            "blocked": {"assigned", "reopened", "in_progress"},
            "submit_repair": {"in_progress"},
            "verify": {"resolution_pending"},
            "reject": {"resolution_pending"},
            "archive": {"resolved"},
            "reopen": {"resolved"},
        }
        if row["status"] not in allowed[body.action]:
            raise HTTPException(409, "Forbidden work transition")
        states = {
            "start": "in_progress",
            # A blocker is recorded for the admin; the task keeps its status.
            "blocked": row["status"],
            "submit_repair": "resolution_pending",
            "verify": "resolved",
            "reject": "in_progress",
            "archive": "resolved",
            "reopen": "reopened",
        }
        evidence: dict[str, Any] = {"media_ids": [str(v) for v in body.media_ids]}
        if body.action == "submit_repair":
            if not body.media_ids or len(set(body.media_ids)) != len(body.media_ids):
                raise HTTPException(422, "Attach one to three distinct repair photos")
            problems = checklist_problems(row["category_code"], body.checklist)
            if problems:
                raise HTTPException(422, "Complete the checklist: " + "; ".join(problems))
            photos = (
                connection.execute(
                    text("SELECT * FROM media WHERE id=ANY(:ids) ORDER BY id FOR UPDATE"),
                    {"ids": body.media_ids},
                )
                .mappings()
                .all()
            )
            if len(photos) != len(body.media_ids) or any(p["owner_id"] != actor.id for p in photos):
                raise HTTPException(404, "Repair photo not found")
            for photo in photos:
                if (
                    photo["report_id"]
                    or photo["repair_issue_id"]
                    or photo["processing_state"] != "ready"
                    or photo["expires_at"] <= datetime.now(UTC)
                ):
                    raise HTTPException(409, "Repair photo is attached, incomplete or expired")
                verify_stored_media(request.app.state.media_storage, photo)
            distance = None
            if body.location is not None:
                distance = connection.execute(
                    text("""
                        SELECT ST_Distance(geom,
                          ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography)
                        FROM issues WHERE id=:id
                    """),
                    {
                        "id": issue_id,
                        "lon": body.location.longitude,
                        "lat": body.location.latitude,
                    },
                ).scalar_one()
            connection.execute(
                text("UPDATE media SET repair_issue_id=:issue WHERE id=ANY(:ids)"),
                {"issue": issue_id, "ids": body.media_ids},
            )
            connection.execute(
                text("""INSERT INTO resolution_records(issue_id,repaired_at,operator_id,
              notes,evidence_media_ids,verification_state,issue_revision,checklist,
              completion_point,completion_accuracy_m,distance_from_issue_m,device_captured_at)
              VALUES(:id,now(),:operator,:notes,CAST(:media AS jsonb),'pending',:revision,
              CAST(:checklist AS jsonb),
              CASE WHEN CAST(:lat AS double precision) IS NULL THEN NULL
                   ELSE ST_SetSRID(ST_MakePoint(CAST(:lon AS double precision),
                                                CAST(:lat AS double precision)), 4326)::geography
              END,
              :accuracy,:distance,:captured)"""),
                {
                    "id": issue_id,
                    "operator": actor.id,
                    "notes": body.reason,
                    "media": json.dumps([str(v) for v in body.media_ids]),
                    "revision": row["row_version"] + 1,
                    "checklist": json.dumps(body.checklist),
                    "lat": body.location.latitude if body.location else None,
                    "lon": body.location.longitude if body.location else None,
                    "accuracy": body.location.accuracy_m if body.location else None,
                    "distance": distance,
                    "captured": body.captured_at,
                },
            )
            evidence.update(
                checklist=body.checklist,
                distance_from_issue_m=round(distance, 1) if distance is not None else None,
                far_from_issue=distance is not None and distance > FAR_FROM_ISSUE_M,
                location_accuracy_m=body.location.accuracy_m if body.location else None,
                captured_at=body.captured_at.isoformat() if body.captured_at else None,
            )
        if body.action in {"verify", "reject"}:
            repair = (
                connection.execute(
                    text(
                        "SELECT * FROM resolution_records WHERE issue_id=:id "
                        "AND verification_state='pending' "
                        "ORDER BY repaired_at DESC,id DESC LIMIT 1 FOR UPDATE"
                    ),
                    {"id": issue_id},
                )
                .mappings()
                .one_or_none()
            )
            if repair is None:
                raise HTTPException(409, "No pending repair evidence")
            if body.action == "verify" and repair["issue_revision"] != row["row_version"]:
                raise HTTPException(
                    409, "New evidence arrived after repair. Reject and inspect again."
                )
            if body.action == "verify" and repair["operator_id"] == actor.id:
                raise HTTPException(403, "A different reviewer must verify the repair")
            if body.action == "verify":
                evidence_ids = [UUID(value) for value in repair["evidence_media_ids"]]
                photos = (
                    connection.execute(
                        text(
                            "SELECT * FROM media WHERE repair_issue_id=:issue "
                            "AND id=ANY(CAST(:ids AS uuid[]))"
                        ),
                        {"issue": issue_id, "ids": evidence_ids},
                    )
                    .mappings()
                    .all()
                )
                if not photos or len(photos) != len(evidence_ids):
                    raise HTTPException(409, "Repair evidence is incomplete")
                for photo in photos:
                    verify_stored_media(request.app.state.media_storage, photo)
            connection.execute(
                text(
                    "UPDATE resolution_records SET verification_state=:state,"
                    "verifier_id=:actor,decided_at=now() WHERE id=:id"
                ),
                {
                    "id": repair["id"],
                    "actor": actor.id,
                    "state": "verified" if body.action == "verify" else "failed",
                },
            )
        connection.execute(
            text("""UPDATE issues SET status=:status,row_version=row_version+1,
          archived_at=CASE WHEN :action='archive' THEN now()
            WHEN :action='reopen' THEN NULL ELSE archived_at END,
          critical_override=CASE WHEN :action='verify' THEN false ELSE critical_override END,
          critical_review_due_at=CASE WHEN :action='verify' THEN NULL
            ELSE critical_review_due_at END
          WHERE id=:id"""),
            {"id": issue_id, "status": states[body.action], "action": body.action},
        )
        event(
            connection,
            issue_id,
            body.action,
            actor.id,
            body.reason,
            evidence,
            from_state=row["status"],
            to_state=states[body.action],
        )
        audit(connection, actor, issue_id, "work_action", body, issue_id, row["row_version"] + 1)
        if body.action == "verify":
            apply_issue_resolved(connection, issue_id=issue_id, actor_id=actor.id)
        if body.action not in {"verify", "archive"}:
            queue_refresh(connection, {**dict(row), "row_version": row["row_version"] + 1})
        return summary(connection, issue_id)
