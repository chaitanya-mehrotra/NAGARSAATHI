"""Seven specialized demo field workers and automatic least-loaded task assignment."""

from dataclasses import dataclass
from typing import Any
from uuid import UUID

from sqlalchemy import Connection, text

from app.demo_seed import demo_id
from app.domain.issues import event as issue_event
from app.domain.priority import queue_refresh


@dataclass(frozen=True)
class DemoWorkerSpec:
    key: str
    name: str
    email: str
    phone: str
    team: str
    categories: tuple[str, ...]

    @property
    def account_type(self) -> str:
        return f"worker:{self.key}"

    @property
    def auth_subject(self) -> str:
        return f"demo:worker:{self.key}"

    def to_public_dict(self) -> dict[str, Any]:
        return {
            "key": self.key,
            "account_type": self.account_type,
            "name": self.name,
            "team": self.team,
            "categories": list(self.categories),
        }


DEMO_WORKERS: tuple[DemoWorkerSpec, ...] = (
    DemoWorkerSpec(
        key="pothole_1",
        name="Pothole Worker 1",
        email="worker.pothole1@nagarsaathi.gov.in",
        phone="+919000000101",
        team="Roads & Potholes",
        categories=("pothole", "both"),
    ),
    DemoWorkerSpec(
        key="pothole_2",
        name="Pothole Worker 2",
        email="worker.pothole2@nagarsaathi.gov.in",
        phone="+919000000102",
        team="Roads & Potholes",
        categories=("pothole", "both"),
    ),
    DemoWorkerSpec(
        key="waterlogging_1",
        name="Waterlogging Worker 1",
        email="worker.water1@nagarsaathi.gov.in",
        phone="+919000000103",
        team="Drainage & Waterlogging",
        categories=("waterlogging", "both"),
    ),
    DemoWorkerSpec(
        key="waterlogging_2",
        name="Waterlogging Worker 2",
        email="worker.water2@nagarsaathi.gov.in",
        phone="+919000000104",
        team="Drainage & Waterlogging",
        categories=("waterlogging", "both"),
    ),
    DemoWorkerSpec(
        key="electrical",
        name="Electrical & Poles Worker",
        email="worker.electrical@nagarsaathi.gov.in",
        phone="+919000000105",
        team="Electrical & Lighting",
        categories=("electric_pole_fallen", "streetlight_failure"),
    ),
    DemoWorkerSpec(
        key="garbage",
        name="Sanitation & Garbage Worker",
        email="worker.garbage@nagarsaathi.gov.in",
        phone="+919000000106",
        team="Solid Waste",
        categories=("garbage_accumulation",),
    ),
    DemoWorkerSpec(
        key="civic",
        name="Sewage & Civic Worker",
        email="worker.civic@nagarsaathi.gov.in",
        phone="+919000000107",
        team="Drainage & Civic",
        categories=("sewage_overflow", "other_civic_issue"),
    ),
)

DEMO_WORKERS_BY_KEY: dict[str, DemoWorkerSpec] = {w.key: w for w in DEMO_WORKERS}


def demo_worker_specs_public() -> list[dict[str, Any]]:
    return [worker.to_public_dict() for worker in DEMO_WORKERS]


def _specialties_ready(connection: Connection) -> bool:
    return bool(
        connection.execute(
            text("""
                SELECT EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public'
                      AND table_name = 'users'
                      AND column_name = 'specialty_categories'
                )
            """)
        ).scalar_one()
    )


def ensure_demo_workers(connection: Connection) -> list[dict[str, Any]]:
    """Idempotently provision the 7 specialized demo field workers."""
    has_spec = _specialties_ready(connection)
    provisioned: list[dict[str, Any]] = []
    for spec in DEMO_WORKERS:
        existing = (
            connection.execute(
                text("""
                    SELECT id FROM users
                    WHERE auth_subject = :sub OR email = :email
                    ORDER BY (auth_subject = :sub) DESC
                    LIMIT 1
                """),
                {"sub": spec.auth_subject, "email": spec.email},
            )
            .mappings()
            .first()
        )
        if existing:
            worker_id = UUID(str(existing["id"]))
            if has_spec:
                connection.execute(
                    text("""
                        UPDATE users
                        SET auth_subject = :sub,
                            display_name = :name,
                            email = :email,
                            role = 'operator',
                            active = true,
                            specialty_categories = :categories,
                            team_name = :team
                        WHERE id = :id
                    """),
                    {
                        "id": worker_id,
                        "sub": spec.auth_subject,
                        "name": spec.name,
                        "email": spec.email,
                        "categories": list(spec.categories),
                        "team": spec.team,
                    },
                )
            else:
                connection.execute(
                    text("""
                        UPDATE users
                        SET auth_subject = :sub, display_name = :name, email = :email,
                            role = 'operator', active = true
                        WHERE id = :id
                    """),
                    {
                        "id": worker_id,
                        "sub": spec.auth_subject,
                        "name": spec.name,
                        "email": spec.email,
                    },
                )
        else:
            worker_id = demo_id(spec.auth_subject)
            if has_spec:
                connection.execute(
                    text("""
                        INSERT INTO users (
                            id, auth_subject, display_name, email, role,
                            email_verified, phone_e164, phone_verified, active,
                            specialty_categories, team_name
                        )
                        VALUES (
                            :id, :sub, :name, :email, 'operator',
                            true, :phone, true, true, :categories, :team
                        )
                    """),
                    {
                        "id": worker_id,
                        "sub": spec.auth_subject,
                        "name": spec.name,
                        "email": spec.email,
                        "phone": spec.phone,
                        "categories": list(spec.categories),
                        "team": spec.team,
                    },
                )
            else:
                connection.execute(
                    text("""
                        INSERT INTO users (
                            id, auth_subject, display_name, email, role,
                            email_verified, active
                        )
                        VALUES (:id, :sub, :name, :email, 'operator', true, true)
                    """),
                    {
                        "id": worker_id,
                        "sub": spec.auth_subject,
                        "name": spec.name,
                        "email": spec.email,
                    },
                )

        has_role = bool(
            connection.execute(
                text("""
                    SELECT EXISTS (
                        SELECT 1 FROM user_roles
                        WHERE user_id = :id AND role = 'operator' AND area_id IS NULL
                    )
                """),
                {"id": worker_id},
            ).scalar_one()
        )
        if not has_role:
            connection.execute(
                text("DELETE FROM user_roles WHERE user_id = :id"),
                {"id": worker_id},
            )
            connection.execute(
                text(
                    "INSERT INTO user_roles (user_id, role, area_id) VALUES (:id, 'operator', NULL)"
                ),
                {"id": worker_id},
            )
        provisioned.append({"id": worker_id, **spec.to_public_dict()})
    return provisioned


def pick_worker_for_issue(
    connection: Connection, category_code: str, area_id: UUID
) -> dict[str, Any] | None:
    """Pick the active least-loaded operator matching the category specialty."""
    has_spec = _specialties_ready(connection)
    if has_spec:
        matched = (
            connection.execute(
                text("""
                    SELECT u.id, u.display_name, u.team_name,
                           (SELECT count(*) FROM issues i
                            WHERE i.assigned_operator_id = u.id
                              AND i.status IN (
                                  'assigned','in_progress','resolution_pending','reopened'
                              )) AS open_tasks
                    FROM users u
                    WHERE u.active
                      AND EXISTS (
                          SELECT 1 FROM user_roles r
                          WHERE r.user_id = u.id AND r.role = 'operator'
                            AND (r.area_id IS NULL OR r.area_id = :area_id)
                      )
                      AND :category = ANY(u.specialty_categories)
                    ORDER BY open_tasks ASC, u.display_name ASC, u.id ASC
                    LIMIT 1
                """),
                {"category": category_code, "area_id": area_id},
            )
            .mappings()
            .first()
        )
        if matched is not None:
            return dict(matched)

    fallback = (
        connection.execute(
            text(f"""
                SELECT u.id, u.display_name,
                       {"u.team_name" if has_spec else "NULL::text AS team_name"},
                       (SELECT count(*) FROM issues i
                        WHERE i.assigned_operator_id = u.id
                          AND i.status IN (
                              'assigned','in_progress','resolution_pending','reopened'
                          )) AS open_tasks
                FROM users u
                WHERE u.active
                  AND EXISTS (
                      SELECT 1 FROM user_roles r
                      WHERE r.user_id = u.id AND r.role = 'operator'
                        AND (r.area_id IS NULL OR r.area_id = :area_id)
                  )
                ORDER BY open_tasks ASC, u.display_name ASC, u.id ASC
                LIMIT 1
            """),
            {"area_id": area_id},
        )
        .mappings()
        .first()
    )
    return dict(fallback) if fallback is not None else None


def auto_assign_issue(
    connection: Connection, issue_id: UUID, actor_id: UUID | None = None
) -> dict[str, Any] | None:
    """Automatically assign an open unassigned issue to the least-loaded matching worker."""
    issue = (
        connection.execute(
            text("SELECT * FROM issues WHERE id = :id FOR UPDATE"),
            {"id": issue_id},
        )
        .mappings()
        .one_or_none()
    )
    if issue is None:
        return None
    if issue["assigned_operator_id"] is not None:
        return {
            "id": issue["assigned_operator_id"],
            "team_name": issue["assigned_team"],
        }
    if issue["status"] not in {"open", "reopened"}:
        return None

    worker = pick_worker_for_issue(connection, issue["category_code"], issue["area_id"])
    if worker is None:
        return None

    new_version = int(issue["row_version"]) + 1
    connection.execute(
        text("""
            UPDATE issues
            SET assigned_operator_id = :worker_id,
                assigned_team = :team,
                status = 'assigned',
                row_version = :version,
                updated_at = now()
            WHERE id = :id
        """),
        {
            "id": issue_id,
            "worker_id": worker["id"],
            "team": worker.get("team_name"),
            "version": new_version,
        },
    )
    issue_event(
        connection,
        issue_id,
        "assigned",
        actor_id,
        f"Auto-assigned to {worker['display_name']} based on category ({issue['category_code']})",
        {
            "operator_id": str(worker["id"]),
            "operator_name": worker["display_name"],
            "team": worker.get("team_name"),
            "auto_assigned": True,
        },
        from_state=issue["status"],
        to_state="assigned",
    )
    queue_refresh(connection, {**dict(issue), "row_version": new_version})
    return worker


def auto_assign_open_issues(connection: Connection) -> int:
    """Assign any currently unassigned open issues to matching active specialty workers."""
    issue_ids: list[UUID] = list(
        connection.execute(
            text("""
                SELECT id FROM issues
                WHERE assigned_operator_id IS NULL AND status IN ('open', 'reopened')
                ORDER BY first_accepted_at ASC, id ASC
            """)
        )
        .scalars()
        .all()
    )
    assigned = 0
    for issue_id in issue_ids:
        if auto_assign_issue(connection, issue_id) is not None:
            assigned += 1
    return assigned
