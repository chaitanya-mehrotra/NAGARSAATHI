"""Admin management of field workers (users with the operator role).

An admin adds a worker by phone number. The worker then signs in to the mobile app with a
phone OTP, which matches this account by number. Every change is written to audit_events,
so it shows in the Audit Log.
"""

import json
import re
from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import Field
from sqlalchemy import Connection, text

from app.domain.enums import Role
from app.intake_schemas import Actor
from app.routes.intake import CurrentActor
from app.schemas import Contract

router = APIRouter(prefix="/api/v1/admin/workers", tags=["Field workers"])

STAFF_ROLES = {"admin", "reviewer", "nigam"}


class NewWorker(Contract):
    name: str = Field(min_length=2, max_length=100)
    phone: str = Field(min_length=8, max_length=20)
    area_code: str | None = Field(default=None, max_length=64)
    specialty_categories: list[str] = Field(default_factory=list, max_length=12)
    team_name: str | None = Field(default=None, max_length=100)


class WorkerUpdate(Contract):
    active: bool


def _staff(actor: Actor) -> None:
    if not (actor.has_role(Role.ADMIN) or actor.has_role(Role.REVIEWER)):
        raise HTTPException(403, "Reviewer or administrator permission required")


def _admin(actor: Actor) -> None:
    if not any(g.role in {Role.ADMIN, Role.NIGAM} for g in actor.grants):
        raise HTTPException(403, "Administrator permission required")


def normalize_phone(raw: str) -> str:
    """E.164 form; ten-digit numbers are taken as Indian mobiles (+91)."""
    digits = re.sub(r"[\s\-().]", "", raw.strip())
    if digits.startswith("00"):
        digits = "+" + digits[2:]
    if not digits.startswith("+"):
        bare = re.sub(r"\D", "", digits)
        if len(bare) == 11 and bare.startswith("0"):
            bare = bare[1:]
        if len(bare) == 12 and bare.startswith("91"):
            bare = bare[2:]
        digits = "+91" + bare
    if not re.fullmatch(r"\+[1-9]\d{7,14}", digits) or (
        digits.startswith("+91") and len(digits) != 13
    ):
        raise HTTPException(422, "Enter a valid mobile number, for example 98765 43210")
    return digits


def _audit(
    connection: Connection, actor: Actor, worker: UUID, operation: str, changes: dict[str, Any]
) -> None:
    connection.execute(
        text("""
            INSERT INTO audit_events(actor_id,entity_type,entity_id,operation,revision,
                                     request_id,changes)
            VALUES (:actor,'user',:entity,:operation,1,:request,CAST(:changes AS jsonb))
        """),
        {
            "actor": actor.id,
            "entity": worker,
            "operation": operation,
            "request": uuid4(),
            "changes": json.dumps(changes),
        },
    )


WORKER_SQL = """
    SELECT u.id, u.display_name AS name, u.phone_e164 AS phone, u.email, u.active,
           u.created_at,
           COALESCE(u.specialty_categories, '{}'::text[]) AS specialty_categories,
           u.team_name,
           COALESCE((SELECT array_agg(DISTINCT COALESCE(a.code, 'all'))
                     FROM user_roles r LEFT JOIN areas a ON a.id = r.area_id
                     WHERE r.user_id = u.id AND r.role = 'operator'), '{}') AS areas,
           (SELECT count(*) FROM issues i WHERE i.assigned_operator_id = u.id
              AND i.status IN ('assigned','in_progress','resolution_pending','reopened'))
             AS open_tasks,
           (SELECT count(*) FROM resolution_records rr WHERE rr.operator_id = u.id
              AND rr.verification_state = 'verified') AS completed,
           (SELECT count(*) FROM resolution_records rr WHERE rr.operator_id = u.id
              AND rr.verification_state = 'failed') AS sent_back,
           (SELECT max(rr.repaired_at) FROM resolution_records rr
              WHERE rr.operator_id = u.id) AS last_submitted_at,
           (SELECT round(avg(rv.rating)::numeric, 2)::double precision
            FROM repair_reviews rv JOIN issues i ON i.id = rv.issue_id
            WHERE i.assigned_operator_id = u.id) AS avg_rating,
           (SELECT count(*)
            FROM repair_reviews rv JOIN issues i ON i.id = rv.issue_id
            WHERE i.assigned_operator_id = u.id) AS review_count
    FROM users u
"""


def _worker(connection: Connection, worker_id: UUID) -> dict[str, Any]:
    row = (
        connection.execute(text(f"{WORKER_SQL} WHERE u.id=:id"), {"id": worker_id}).mappings().one()
    )
    return dict(row)


@router.get("")
def list_workers(request: Request, actor: CurrentActor) -> list[dict[str, Any]]:
    _staff(actor)
    with request.app.state.engine.connect() as connection:
        rows = connection.execute(
            text(f"""
                {WORKER_SQL}
                WHERE EXISTS (SELECT 1 FROM user_roles r
                              WHERE r.user_id = u.id AND r.role = 'operator')
                ORDER BY u.active DESC, u.display_name, u.id
            """)
        ).mappings()
        return [dict(r) for r in rows]


@router.post("", status_code=201)
def add_worker(body: NewWorker, request: Request, actor: CurrentActor) -> dict[str, Any]:
    _admin(actor)
    phone = normalize_phone(body.phone)
    name = body.name.strip()
    with request.app.state.engine.begin() as connection:
        area_id = None
        if body.area_code:
            area_id = connection.execute(
                text("SELECT id FROM areas WHERE code=:code LIMIT 1"), {"code": body.area_code}
            ).scalar_one_or_none()
            if area_id is None:
                raise HTTPException(422, "Unknown area")
        existing = (
            connection.execute(
                text(
                    "SELECT id, COALESCE(role,'citizen') AS role FROM users "
                    "WHERE phone_e164=:phone LIMIT 1"
                ),
                {"phone": phone},
            )
            .mappings()
            .one_or_none()
        )
        if existing is not None and existing["role"] in STAFF_ROLES:
            raise HTTPException(409, "This number belongs to a staff account")
        if existing is not None:
            worker_id = existing["id"]
            connection.execute(
                text("""
                    UPDATE users
                    SET role='operator', display_name=:name, active=true,
                        specialty_categories=CASE WHEN cardinality(:cats::text[]) > 0
                            THEN :cats::text[] ELSE specialty_categories END,
                        team_name=COALESCE(:team, team_name)
                    WHERE id=:id
                """),
                {
                    "id": worker_id,
                    "name": name,
                    "cats": body.specialty_categories,
                    "team": body.team_name.strip() if body.team_name else None,
                },
            )
            connection.execute(text("DELETE FROM user_roles WHERE user_id=:id"), {"id": worker_id})
            operation = "worker_promoted"
        else:
            worker_id = uuid4()
            connection.execute(
                text("""
                    INSERT INTO users (id, auth_subject, display_name, role, phone_e164,
                                       phone_verified, active, specialty_categories, team_name)
                    VALUES (:id, :sub, :name, 'operator', :phone, false, true, :cats, :team)
                """),
                {
                    "id": worker_id,
                    "sub": f"worker:{worker_id}",
                    "name": name,
                    "phone": phone,
                    "cats": body.specialty_categories,
                    "team": body.team_name.strip() if body.team_name else None,
                },
            )
            operation = "worker_added"
        connection.execute(
            text("INSERT INTO user_roles (user_id, role, area_id) VALUES (:id, 'operator', :area)"),
            {"id": worker_id, "area": area_id},
        )
        _audit(
            connection,
            actor,
            worker_id,
            operation,
            {"reason": f"{name} added as a field worker", "area_code": body.area_code},
        )
        return _worker(connection, worker_id)


@router.patch("/{worker_id}")
def update_worker(
    worker_id: UUID, body: WorkerUpdate, request: Request, actor: CurrentActor
) -> dict[str, Any]:
    _admin(actor)
    with request.app.state.engine.begin() as connection:
        is_worker = connection.execute(
            text("SELECT EXISTS (SELECT 1 FROM user_roles WHERE user_id=:id AND role='operator')"),
            {"id": worker_id},
        ).scalar_one()
        if not is_worker:
            raise HTTPException(404, "Worker not found")
        connection.execute(
            text("UPDATE users SET active=:active WHERE id=:id"),
            {"id": worker_id, "active": body.active},
        )
        _audit(
            connection,
            actor,
            worker_id,
            "worker_reactivated" if body.active else "worker_deactivated",
            {"reason": "Worker " + ("reactivated" if body.active else "deactivated")},
        )
        return _worker(connection, worker_id)
