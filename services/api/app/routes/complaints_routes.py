"""Complaints, public citizen feeds, soft deletion, and duplicate grouping routes."""

import json
from datetime import date, datetime
from typing import Annotated, Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import Connection, text

from app.bengaluru_coverage import VERSION as BENGALURU_BOUNDARY_VERSION
from app.domain.assignment import auto_assign_issue, ensure_demo_workers
from app.domain.enums import Role
from app.domain.geography import ACTIVE_SERVICE_AREAS_SQL, AREA_OWNER_ORDER_SQL
from app.domain.report_status import (
    DISPLAY_STATUS_SQL,
    REPORT_REVIEW_STATUSES,
    REPORT_WITH_ISSUE_SQL,
)
from app.domain.issues import (
    admit,
    candidates,
    link,
    new_issue,
    report_locked,
)
from app.domain.priority import (
    preview_report_priority,
    refresh as refresh_priority,
)
from app.domain.reputation import (
    apply_report_rejection,
    apply_upvote_change,
    priority_multiplier,
    reputation_tier,
)
from app.intake import report_detail
from app.intake_schemas import Actor
from app.review import ReviewDecision, decide as review_decide
from app.routes.auth_routes import CurrentActor

router = APIRouter(prefix="/api/v1", tags=["Complaints & Moderation"])
compat_router = APIRouter(tags=["UI Compatibility"])
VOTABLE_STATUSES = {"awaiting_review", "open", "in_progress"}
VOTE_SUMMARY_SQL = """
    count(v.voter_id) AS upvote_count,
    COALESCE(bool_or(v.voter_id = :viewer), false) AS upvoted
"""


class ComplaintUpvote(BaseModel):
    upvoted: bool


class ComplaintAreaCount(BaseModel):
    area_id: UUID
    count: int = Field(ge=0)


def _parse_day(value: str, field: str) -> date | None:
    if not value.strip():
        return None
    try:
        return date.fromisoformat(value.strip())
    except ValueError:
        raise HTTPException(422, f"{field} must be a date like 2026-10-29") from None


def status_hint(state: str, reason: str | None) -> str | None:
    """A coarse, citizen-safe code for why a report is not yet accepted (never the raw reason)."""
    if state == "out_of_scope":
        return "outside_pilot"
    if state not in {"awaiting_review", "submitted", "processing", "processing_failed", "rejected"}:
        return None
    if state == "rejected":
        return "photo_rejected"
    if state == "processing_failed" or reason == "provider_error":
        return "check_failed"
    if reason in {"claimed_category_conflict_or_manual_category"}:
        return "category_conflict"
    if reason in {"photo_needs_review", "human_review_required"}:
        return "photo_unclear"
    if reason == "location_quality_requires_review":
        return "location_unclear"
    return "waiting"


class SoftDeleteRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class ReviewUpdateRequest(BaseModel):
    status: str | None = None
    priority: str | None = None
    priority_reason: str | None = None
    duplicate_of: int | str | None = None


class GroupReportRequest(BaseModel):
    issue_id: int | str | None = None
    reason: str = Field(min_length=1, max_length=1000)


class ApproveComplaintRequest(BaseModel):
    category: str | None = Field(default=None, max_length=64)
    reason: str | None = Field(default=None, max_length=1000)


class CitizenReviewRequest(BaseModel):
    rating: int = Field(ge=1, le=5)
    satisfied: bool = True
    comment: str = Field(default="", max_length=1000)


def _citizen_reviews_summary(
    connection: Connection, issue_id: UUID, actor: Actor, has_repairs: bool
) -> dict[str, Any]:
    rows = (
        connection.execute(
            text("""
                SELECT rv.id, rv.reviewer_id, rv.rating, rv.satisfied, rv.comment,
                       rv.created_at, rv.updated_at, u.display_name AS reviewer_name
                FROM repair_reviews rv
                LEFT JOIN users u ON u.id = rv.reviewer_id
                WHERE rv.issue_id = :issue_id
                ORDER BY rv.updated_at DESC, rv.created_at DESC
            """),
            {"issue_id": issue_id},
        )
        .mappings()
        .all()
    )
    items = []
    my_review: dict[str, Any] | None = None
    total_rating = 0
    for r in rows:
        is_mine = r["reviewer_id"] == actor.id
        entry = {
            "id": str(r["id"]),
            "reviewer_name": r["reviewer_name"] or "Citizen",
            "rating": int(r["rating"]),
            "satisfied": bool(r["satisfied"]),
            "comment": r["comment"] or "",
            "created_at": r["created_at"].isoformat(),
            "updated_at": r["updated_at"].isoformat(),
            "is_mine": is_mine,
        }
        items.append(entry)
        total_rating += int(r["rating"])
        if is_mine:
            my_review = entry
    is_citizen = not any(g.role != Role.CITIZEN for g in actor.grants)
    count = len(items)
    return {
        "average_rating": round(total_rating / count, 2) if count else None,
        "count": count,
        "can_review": is_citizen and has_repairs,
        "my_review": my_review,
        "items": items,
    }


@router.delete("/reports/{report_id}")
@compat_router.delete("/reports/{report_id}")
def soft_delete_report(
    report_id: UUID,
    body: SoftDeleteRequest,
    request: Request,
    actor: CurrentActor,
) -> dict[str, Any]:
    """Soft delete a complaint with mandatory reason and transactional issue count refresh."""
    if not (actor.has_role(Role.ADMIN) or actor.has_role(Role.NIGAM) or actor.has_role(Role.REVIEWER)):
        raise HTTPException(403, "Administrator or moderator permission required")

    with request.app.state.engine.begin() as connection:
        report = connection.execute(
            text("SELECT id, area_id, reporter_id FROM reports WHERE id=:id AND deleted_at IS NULL"),
            {"id": report_id},
        ).mappings().one_or_none()
        if not report:
            raise HTTPException(404, "Active complaint not found")

        # Soft delete report
        connection.execute(
            text("""
                UPDATE reports
                SET deleted_at=NOW(), deleted_by=:actor, deletion_reason=:reason, updated_at=NOW()
                WHERE id=:id
            """),
            {"id": report_id, "actor": actor.id, "reason": body.reason},
        )

        # Audit moderation event
        connection.execute(
            text("""
                INSERT INTO moderation_events (report_id, action, actor_id, reason)
                VALUES (:id, 'soft_delete', :actor, :reason)
            """),
            {"id": report_id, "actor": actor.id, "reason": body.reason},
        )

        # Check if linked to an active issue and update counts
        linked_issue = connection.execute(
            text("SELECT issue_id FROM issue_report_links WHERE report_id=:id AND active"),
            {"id": report_id},
        ).scalar_one_or_none()

        if linked_issue:
            from app.domain.issues import refresh_aggregates
            refresh_aggregates(connection, linked_issue)

    return {"status": "ok", "message": "Complaint soft deleted successfully", "report_id": str(report_id)}


@router.post("/reports/{report_id}/restore")
@compat_router.post("/reports/{report_id}/restore")
def restore_report(
    report_id: UUID,
    request: Request,
    actor: CurrentActor,
) -> dict[str, Any]:
    """Restore a soft-deleted complaint."""
    if not (actor.has_role(Role.ADMIN) or actor.has_role(Role.NIGAM)):
        raise HTTPException(403, "Administrator permission required")

    with request.app.state.engine.begin() as connection:
        report = connection.execute(
            text("SELECT id, deletion_reason FROM reports WHERE id=:id AND deleted_at IS NOT NULL"),
            {"id": report_id},
        ).mappings().one_or_none()
        if not report:
            raise HTTPException(404, "Deleted complaint not found")

        connection.execute(
            text("""
                UPDATE reports
                SET deleted_at=NULL, deleted_by=NULL, deletion_reason=NULL, updated_at=NOW()
                WHERE id=:id
            """),
            {"id": report_id},
        )

        connection.execute(
            text("""
                INSERT INTO moderation_events (report_id, action, actor_id, reason)
                VALUES (:id, 'restore', :actor, 'Restored by administrator')
            """),
            {"id": report_id, "actor": actor.id},
        )

        linked_issue = connection.execute(
            text("SELECT issue_id FROM issue_report_links WHERE report_id=:id AND active"),
            {"id": report_id},
        ).scalar_one_or_none()

        if linked_issue:
            from app.domain.issues import refresh_aggregates
            refresh_aggregates(connection, linked_issue)

    return {"status": "ok", "message": "Complaint restored successfully", "report_id": str(report_id)}


@router.get("/reports/deleted")
@compat_router.get("/reports/deleted")
def list_deleted_reports(
    request: Request,
    actor: CurrentActor,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[dict[str, Any]]:
    """List soft deleted complaints for moderation audit."""
    if not (actor.has_role(Role.ADMIN) or actor.has_role(Role.NIGAM)):
        raise HTTPException(403, "Administrator permission required")

    with request.app.state.engine.connect() as connection:
        rows = connection.execute(
            text("""
                SELECT r.id, r.public_reference, r.description, r.claimed_category,
                       r.deleted_at, r.deletion_reason, u.display_name as deleted_by_name
                FROM reports r
                LEFT JOIN users u ON u.id = r.deleted_by
                WHERE r.deleted_at IS NOT NULL
                ORDER BY r.deleted_at DESC
                LIMIT :limit
            """),
            {"limit": limit},
        ).mappings().all()

        return [dict(row) for row in rows]


def complaint_filters(
    request: Request,
    actor: CurrentActor,
    search: str = "",
    issue: str = "",
    status: str = "",
    since: str = "",
    until: str = "",
    mine: bool = False,
    area: str = "",
    latitude: Annotated[float | None, Query(ge=-90, le=90)] = None,
    longitude: Annotated[float | None, Query(ge=-180, le=180)] = None,
    radius_km: Annotated[float, Query(ge=0.1, le=25)] = 2,
) -> tuple[str, dict[str, Any]]:
    conditions = ["r.deleted_at IS NULL"]
    params: dict[str, Any] = {"pilot": request.app.state.settings.pilot_code}
    if (latitude is None) != (longitude is None):
        raise HTTPException(422, "Latitude and longitude must be provided together")
    if area:
        conditions.append(f"""
            (
                EXISTS (
                    SELECT 1 FROM areas a WHERE a.code = :area AND a.id = r.area_id
                      AND a.boundary_version <> :city_version
                )
                OR :area = (
                    SELECT code FROM ({ACTIVE_SERVICE_AREAS_SQL}) active_areas
                    WHERE boundary_version = :city_version
                      AND ST_Covers(geom, r.confirmed_point::geometry)
                    ORDER BY {AREA_OWNER_ORDER_SQL} LIMIT 1
                )
            )
        """)
        params.update(area=area, city_version=BENGALURU_BOUNDARY_VERSION)
    if latitude is not None:
        conditions.append("""
            ST_DWithin(r.confirmed_point,
                ST_SetSRID(ST_MakePoint(:longitude, :latitude), 4326)::geography, :radius)
        """)
        params.update(latitude=latitude, longitude=longitude, radius=radius_km * 1000)

    if mine:
        conditions.append("r.reporter_id = :user_id")
        params["user_id"] = actor.id

    if search.strip():
        conditions.append("(r.description ILIKE :search OR r.public_reference ILIKE :search)")
        params["search"] = f"%{search.strip()}%"

    if issue.strip():
        conditions.append("r.claimed_category = :category")
        params["category"] = issue.strip()

    if status.strip():
        conditions.append(f"({DISPLAY_STATUS_SQL}) = :status")
        params["status"] = status.strip()

    # Dates are whole days in the pilot's local time, both ends inclusive.
    since_day, until_day = _parse_day(since, "since"), _parse_day(until, "until")
    if since_day:
        conditions.append("(r.received_at AT TIME ZONE 'Asia/Kolkata')::date >= :since")
        params["since"] = since_day
    if until_day:
        conditions.append("(r.received_at AT TIME ZONE 'Asia/Kolkata')::date <= :until")
        params["until"] = until_day
    return " AND ".join(conditions), params


ComplaintFilters = Annotated[tuple[str, dict[str, Any]], Depends(complaint_filters)]


@router.get("/complaints/heatmap")
def complaint_heatmap(request: Request, filters: ComplaintFilters) -> list[ComplaintAreaCount]:
    """Count filtered complaints within each current service area."""
    where_clause, params = filters
    with request.app.state.engine.connect() as connection:
        rows = connection.execute(text(f"""
            WITH active_areas AS ({ACTIVE_SERVICE_AREAS_SQL}), area_counts AS (
                SELECT owner.id, count(DISTINCT r.id) AS count
                FROM {REPORT_WITH_ISSUE_SQL}
                JOIN LATERAL (
                    SELECT id FROM active_areas
                    WHERE ST_Covers(geom, r.confirmed_point::geometry)
                    ORDER BY {AREA_OWNER_ORDER_SQL} LIMIT 1
                ) owner ON true
                WHERE {where_clause}
                GROUP BY owner.id
            )
            SELECT a.id AS area_id, coalesce(c.count, 0) AS count
            FROM active_areas a LEFT JOIN area_counts c ON c.id = a.id
            ORDER BY a.code
        """), params).mappings()
        return [ComplaintAreaCount.model_validate(row) for row in rows]


@compat_router.get("/complaints")
@router.get("/complaints")
def list_complaints(
    request: Request,
    actor: CurrentActor,
    filters: ComplaintFilters,
    sort: str = "newest",
    offset: int = 0,
    limit: int = 40,
) -> dict[str, Any]:
    """Compatibility query endpoint for Chaitanya's UI complaints list & map."""
    where_clause, filter_params = filters
    params = {**filter_params, "limit": limit, "offset": offset, "viewer": actor.id}
    with request.app.state.engine.connect() as connection:

        if sort == "newest":
            order_clause = "r.received_at DESC"
        elif sort == "oldest":
            order_clause = "r.received_at ASC"
        else:  # default 'priority' (canonical priority engine)
            order_clause = "COALESCE(i.critical_override, false) DESC, ps.score DESC NULLS LAST, r.received_at DESC"

        count_query = f"SELECT COUNT(*) FROM {REPORT_WITH_ISSUE_SQL} WHERE {where_clause}"
        total = connection.execute(text(count_query), params).scalar_one()

        # When sorting by priority across mixed admitted/unadmitted reports in a pilot-sized set,
        # score unadmitted reports before slicing so they rank accurately across pages.
        presort_priority = sort not in {"newest", "oldest"} and total <= 200
        query_params = dict(params)
        if presort_priority:
            query_params["limit"] = 200
            query_params["offset"] = 0

        select_query = f"""
            SELECT
                r.id,
                r.public_reference,
                r.description,
                r.claimed_category as issue_type,
                {DISPLAY_STATUS_SQL} as status,
                ST_X(r.confirmed_point::geometry) as longitude,
                ST_Y(r.confirmed_point::geometry) as latitude,
                r.received_at as created_at,
                r.is_suspicious,
                r.suspicious_reason,
                r.state AS report_state,
                r.review_reason AS raw_review_reason,
                (SELECT a.display_name FROM areas a WHERE a.id = r.area_id) AS area_name,
                m.id as media_id,
                u.display_name as citizen_name,
                u.reputation_points as reporter_reputation,
                COALESCE(u.role, 'citizen') as reporter_role,
                i.assigned_operator_id,
                op.display_name as assigned_worker_name,
                i.assigned_team,
                i.status as issue_status,
                COALESCE((SELECT COUNT(*) FROM resolution_records rr WHERE rr.issue_id = i.id), 0) as repair_count,
                (SELECT round(AVG(rv.rating)::numeric, 2)::double precision FROM repair_reviews rv WHERE rv.issue_id = i.id) as review_avg,
                COALESCE((SELECT COUNT(*) FROM repair_reviews rv WHERE rv.issue_id = i.id), 0) as review_count,
                COALESCE(i.critical_override, false) as critical_override,
                ps.score as priority_score,
                votes.upvote_count, votes.upvoted, r.reporter_id = :viewer AS own_report,
                CASE WHEN i.critical_override THEN 'critical' ELSE ps.band END as priority_band,
                COALESCE(i.report_count, 0) as issue_report_count,
                COALESCE(i.eligible_reporter_count, 0) as eligible_reporter_count,
                COALESCE((
                    SELECT COUNT(*) FROM issue_report_links dup_link
                    JOIN reports dup_r ON dup_r.id = dup_link.report_id
                    WHERE dup_link.issue_id = irl.issue_id
                      AND dup_link.report_id != r.id
                      AND dup_link.active
                      AND dup_r.deleted_at IS NULL
                ), 0) as duplicate_count
            FROM reports r
            LEFT JOIN users u ON u.id = r.reporter_id
            LEFT JOIN LATERAL (
                SELECT id FROM media WHERE report_id = r.id AND processing_state = 'ready'
                ORDER BY id LIMIT 1
            ) m ON true
            LEFT JOIN issue_report_links irl ON irl.report_id = r.id AND irl.active
            LEFT JOIN issues i ON i.id = irl.issue_id
            LEFT JOIN users op ON op.id = i.assigned_operator_id
            LEFT JOIN priority_snapshots ps ON ps.id = i.current_priority_snapshot_id
            CROSS JOIN LATERAL (
                SELECT {VOTE_SUMMARY_SQL} FROM complaint_upvotes v WHERE v.report_id = r.id
            ) votes
            WHERE {where_clause}
            ORDER BY {order_clause}, r.id
            LIMIT :limit OFFSET :offset
        """
        rows = connection.execute(text(select_query), query_params).mappings().all()

        viewer_is_staff = (
            actor.has_role(Role.ADMIN) or actor.has_role(Role.NIGAM) or actor.has_role(Role.REVIEWER)
        )
        items = []
        for row in rows:
            item = dict(row)
            is_critical = bool(item.pop("critical_override", False))
            is_own = bool(item.pop("own_report"))
            raw_rep = item.pop("reporter_reputation", None)
            rep_role = item.pop("reporter_role", "citizen")
            show_rep = (viewer_is_staff or is_own) and rep_role == "citizen" and raw_rep is not None
            item["reporter_reputation"] = int(raw_rep) if show_rep else None
            item["reporter_reputation_tier"] = reputation_tier(int(raw_rep)) if show_rep else None
            item["can_upvote"] = (
                not is_own
                and (item["upvoted"] or item["status"] in VOTABLE_STATUSES)
                and not any(grant.role != Role.CITIZEN for grant in actor.grants)
            )
            report_uuid = item["id"]
            item["id"] = str(report_uuid)
            item["is_suspicious"] = bool(item.get("is_suspicious", False))
            item["suspicious_reason"] = item.get("suspicious_reason")
            item["status_hint"] = status_hint(item.pop("report_state"), item.pop("raw_review_reason"))
            item["assigned_operator_id"] = (
                str(item["assigned_operator_id"]) if item.get("assigned_operator_id") else None
            )
            item["photo_url"] = f"/api/v1/media/{item['media_id']}/content" if item.get("media_id") else None
            raw_score = item.get("priority_score")
            if raw_score is None:
                pv = preview_report_priority(connection, report_uuid)
                if pv is not None:
                    item["priority_score"] = round(float(pv.score), 2)
                    item["priority_band"] = pv.band
                else:
                    item["priority_score"] = None
                    item["priority_band"] = None
            else:
                item["priority_score"] = round(float(raw_score), 2)
                item["priority_band"] = item.get("priority_band")
            item["_sort_key"] = (
                1 if is_critical else 0,
                item["priority_score"] if item["priority_score"] is not None else -1.0,
                item["created_at"].timestamp() if item.get("created_at") else 0.0,
            )
            items.append(item)

        if presort_priority:
            items.sort(key=lambda x: x["_sort_key"], reverse=True)
            items = items[offset : offset + limit]
        for item in items:
            item.pop("_sort_key", None)

        return {"items": items, "total": total}


@compat_router.get("/complaints/{report_id}")
@router.get("/complaints/{report_id}")
def get_complaint_detail(report_id: UUID, request: Request, actor: CurrentActor) -> dict[str, Any]:
    from app.domain.priority import view as priority_view

    with request.app.state.engine.connect() as connection:
        row = connection.execute(
            text("""
                SELECT r.id, r.public_reference, r.reporter_id, r.area_id,
                       r.claimed_category, r.description, r.received_at,
                       r.is_suspicious, r.suspicious_reason, r.state,
                       r.review_reason, r.address_text,
                       ST_X(r.confirmed_point::geometry) AS lon,
                       ST_Y(r.confirmed_point::geometry) AS lat,
                       irl.issue_id
                FROM reports r
                LEFT JOIN issue_report_links irl ON irl.report_id = r.id AND irl.active
                WHERE r.id = :id AND r.deleted_at IS NULL
            """),
            {"id": report_id},
        ).mappings().one_or_none()
        if row is None:
            raise HTTPException(404, "Report not found")

        if row["reporter_id"] == actor.id or actor.can_review(row["area_id"]):
            detail = report_detail(connection, report_id, actor)
            issue_id = detail.issue_id
            out = detail.model_dump()
            out["id"] = str(detail.id)
            out["issue_type"] = detail.claimed_category
            out["is_suspicious"] = detail.is_suspicious
            out["suspicious_reason"] = detail.suspicious_reason
            out["latitude"] = detail.location.latitude if detail.location else None
            out["longitude"] = detail.location.longitude if detail.location else None
            out["photo_url"] = f"/api/v1/media/{detail.media[0].id}/content" if detail.media else None
            out["created_at"] = detail.received_at.isoformat()
        else:
            issue_id = row["issue_id"]
            out = {
                "id": str(row["id"]),
                "public_reference": row["public_reference"],
                "claimed_category": row["claimed_category"],
                "issue_type": row["claimed_category"],
                "description": row["description"],
                "state": row["state"],
                "address_text": row["address_text"],
                "review_reason": row["review_reason"],
                "is_suspicious": bool(row["is_suspicious"]),
                "suspicious_reason": row["suspicious_reason"],
                "latitude": float(row["lat"]) if row["lat"] is not None else None,
                "longitude": float(row["lon"]) if row["lon"] is not None else None,
                "created_at": row["received_at"].isoformat(),
                "issue_id": str(issue_id) if issue_id else None,
                "media": [],
                "photo_url": None,
            }

        out["status"] = connection.execute(
            text(f"SELECT {DISPLAY_STATUS_SQL} FROM {REPORT_WITH_ISSUE_SQL} WHERE r.id = :id"),
            {"id": report_id},
        ).scalar_one()
        out.update(connection.execute(
            text(f"SELECT {VOTE_SUMMARY_SQL} FROM complaint_upvotes v WHERE v.report_id = :id"),
            {"id": report_id, "viewer": actor.id},
        ).mappings().one())
        rep_row = connection.execute(
            text("""
                SELECT r.reporter_id, u.reputation_points AS reporter_reputation,
                       COALESCE(u.role, 'citizen') AS reporter_role
                FROM reports r
                LEFT JOIN users u ON u.id = r.reporter_id
                WHERE r.id = :id
            """),
            {"id": report_id},
        ).mappings().one()
        viewer_is_staff = (
            actor.has_role(Role.ADMIN) or actor.has_role(Role.NIGAM) or actor.has_role(Role.REVIEWER)
        )
        show_rep = (
            (viewer_is_staff or rep_row["reporter_id"] == actor.id)
            and rep_row["reporter_role"] == "citizen"
            and rep_row["reporter_reputation"] is not None
        )
        out["reporter_reputation"] = int(rep_row["reporter_reputation"]) if show_rep else None
        out["reporter_reputation_tier"] = (
            reputation_tier(int(rep_row["reporter_reputation"])) if show_rep else None
        )
        out["can_upvote"] = (
            not any(grant.role != Role.CITIZEN for grant in actor.grants)
            and rep_row["reporter_id"] != actor.id
            and (out["upvoted"] or out["status"] in VOTABLE_STATUSES)
        )

        duplicate_count = 0
        priority_score: float | None = None
        priority_band: str | None = None
        priority_breakdown: dict[str, Any] | None = None
        if issue_id is not None:
            duplicate_count = int(
                connection.execute(
                    text("""
                        SELECT COUNT(*) FROM issue_report_links dup_link
                        JOIN reports dup_r ON dup_r.id = dup_link.report_id
                        WHERE dup_link.issue_id = :issue_id
                          AND dup_link.report_id != :report_id
                          AND dup_link.active
                          AND dup_r.deleted_at IS NULL
                    """),
                    {"issue_id": issue_id, "report_id": report_id},
                ).scalar_one()
            )
            pv = priority_view(connection, issue_id)
        else:
            pv = preview_report_priority(connection, report_id)

        if pv is not None:
            priority_score = round(float(pv.score), 2)
            priority_band = pv.band
            rep_val = pv.inputs.get("reporter_reputation")
            priority_breakdown = {
                "score": priority_score,
                "band": pv.band,
                "factors": pv.factors,
                "contributions": {k: round(float(v), 2) for k, v in pv.contributions.items()},
                "flags": pv.flags,
                "age_hours": round(float(pv.age_hours), 1),
                "overdue": pv.overdue,
                "urgency_source": pv.urgency_source,
                "policy_version": pv.policy_version,
                "computed_at": pv.computed_at.isoformat(),
                "eligible_reporters": pv.inputs.get("eligible_reporters"),
                "citizen_upvotes": pv.inputs.get("citizen_upvotes"),
                "total_supporters": pv.inputs.get("total_supporters"),
                "report_count": pv.inputs.get("report_count"),
                "zone_traffic_weight": pv.inputs.get("zone_traffic_weight", 1.0),
                "reporter_reputation": rep_val,
                "reputation_multiplier": priority_multiplier(
                    float(rep_val) if isinstance(rep_val, (int, float)) else None
                ),
            }
        out["duplicate_count"] = duplicate_count
        out["priority_score"] = priority_score
        out["priority_band"] = priority_band
        out["priority_breakdown"] = priority_breakdown
        out["work"] = None
        out["citizen_reviews"] = None
        if issue_id is not None:
            from app.routes.work import repair_records

            issue_row = connection.execute(
                text("""
                    SELECT i.row_version, i.status, i.assigned_operator_id, i.assigned_team,
                           u.display_name AS operator_name
                    FROM issues i LEFT JOIN users u ON u.id = i.assigned_operator_id
                    WHERE i.id = :id
                """),
                {"id": issue_id},
            ).mappings().one()
            repairs = repair_records(connection, issue_id)
            out["work"] = {
                "issue_id": str(issue_id),
                "issue_version": issue_row["row_version"],
                "issue_status": issue_row["status"],
                "assigned_operator_id": (
                    str(issue_row["assigned_operator_id"])
                    if issue_row["assigned_operator_id"]
                    else None
                ),
                "assigned_operator_name": issue_row["operator_name"],
                "assigned_team": issue_row["assigned_team"],
                "repairs": repairs,
            }
            out["citizen_reviews"] = _citizen_reviews_summary(
                connection, issue_id, actor, has_repairs=bool(repairs)
            )
        return out


@router.put("/complaints/{report_id}/upvote")
def set_complaint_upvote(
    report_id: UUID, body: ComplaintUpvote, request: Request, actor: CurrentActor
) -> dict[str, Any]:
    if any(grant.role != Role.CITIZEN for grant in actor.grants):
        raise HTTPException(403, "Upvotes are available to citizen accounts")
    with request.app.state.engine.begin() as connection:
        params = {"id": report_id, "viewer": actor.id}
        report = connection.execute(
            text(f"""
                SELECT r.reporter_id, {DISPLAY_STATUS_SQL} AS status,
                       i.id AS issue_id, i.row_version
                FROM {REPORT_WITH_ISSUE_SQL}
                WHERE r.id = :id AND r.deleted_at IS NULL
            """),
            params,
        ).mappings().one_or_none()
        if report is None:
            raise HTTPException(404, "Complaint not found")
        if report["reporter_id"] == actor.id:
            raise HTTPException(403, "You cannot upvote your own complaint")
        if body.upvoted:
            if report["status"] not in VOTABLE_STATUSES:
                raise HTTPException(409, "This complaint is closed to new upvotes")
            mutation = """
                INSERT INTO complaint_upvotes (report_id, voter_id) VALUES (:id, :viewer)
                ON CONFLICT DO NOTHING
            """
        else:
            mutation = "DELETE FROM complaint_upvotes WHERE report_id = :id AND voter_id = :viewer"
        changed = connection.execute(text(mutation), params).rowcount
        if changed:
            apply_upvote_change(
                connection,
                author_id=report["reporter_id"],
                voter_id=actor.id,
                report_id=report_id,
                issue_id=report["issue_id"],
                upvoted=body.upvoted,
            )
            if report["issue_id"] is not None:
                refresh_priority(connection, report["issue_id"], report["row_version"])
        return dict(connection.execute(
            text(f"SELECT {VOTE_SUMMARY_SQL} FROM complaint_upvotes v WHERE v.report_id = :id"),
            params,
        ).mappings().one())


@router.post("/complaints/{report_id}/approve")
@compat_router.post("/complaints/{report_id}/approve")
def approve_and_assign_complaint(
    report_id: UUID,
    request: Request,
    actor: CurrentActor,
    body: ApproveComplaintRequest | None = None,
) -> dict[str, Any]:
    """Admin approves an awaiting_review complaint, admits it, and auto-assigns a matching worker."""
    if not (actor.has_role(Role.ADMIN) or actor.has_role(Role.NIGAM) or actor.has_role(Role.REVIEWER)):
        raise HTTPException(403, "Reviewer or administrator permission required")

    with request.app.state.engine.begin() as connection:
        row = connection.execute(
            text("""
                SELECT id, state, canonical_category, claimed_category, content_revision,
                       pilot_id, area_id
                FROM reports WHERE id = :id AND deleted_at IS NULL FOR UPDATE
            """),
            {"id": report_id},
        ).mappings().one_or_none()
        if row is None:
            raise HTTPException(404, "Complaint not found")
        if row["state"] in {"rejected", "out_of_scope"}:
            raise HTTPException(409, f"Cannot approve a complaint in state '{row['state']}'")

        issue_id = connection.execute(
            text("SELECT issue_id FROM issue_report_links WHERE report_id = :id AND active"),
            {"id": report_id},
        ).scalar_one_or_none()

        if issue_id is None:
            confirmed_cat = (
                (body.category if body and body.category else None)
                or row["canonical_category"]
                or row["claimed_category"]
            )
            reason = (
                body.reason.strip()
                if body and body.reason and len(body.reason.strip()) >= 5
                else "Approved by administrator for field assignment"
            )
            review_decide(
                connection,
                report_id,
                actor,
                ReviewDecision(
                    expected_revision=int(row["content_revision"]),
                    request_id=uuid4(),
                    decision="accepted",
                    category=confirmed_cat,
                    reason=reason,
                ),
            )
            locked = report_locked(connection, report_id)
            admit(connection, report_id, int(locked["content_revision"]))
            locked = report_locked(connection, report_id)
            if locked["state"] != "admitted":
                cands = [
                    c
                    for c in candidates(connection, locked)
                    if not c["asset_conflict"] and c["status"] != "resolved"
                ]
                if cands:
                    link(
                        connection,
                        locked,
                        cands[0]["id"],
                        actor.id,
                        "reviewed_duplicate",
                        reason,
                        True,
                    )
                else:
                    created_id = new_issue(connection, locked, actor.id, reason)
                    link(connection, locked, created_id, actor.id, "new", reason, True)

            issue_id = connection.execute(
                text("SELECT issue_id FROM issue_report_links WHERE report_id = :id AND active"),
                {"id": report_id},
            ).scalar_one_or_none()

        if issue_id is None:
            raise HTTPException(409, "Complaint could not be linked to an issue")

        if request.app.state.settings.app_mode == "demo":
            ensure_demo_workers(connection)
        auto_assign_issue(connection, issue_id, actor_id=actor.id)
        issue_rev = connection.execute(
            text("SELECT row_version FROM issues WHERE id = :id"),
            {"id": issue_id},
        ).scalar_one()
        refresh_priority(connection, issue_id, int(issue_rev))

    return get_complaint_detail(report_id, request, actor)


@router.post("/complaints/{report_id}/citizen-review")
@compat_router.post("/complaints/{report_id}/citizen-review")
def submit_citizen_review(
    report_id: UUID,
    body: CitizenReviewRequest,
    request: Request,
    actor: CurrentActor,
) -> dict[str, Any]:
    """Citizen submits a rating & review on a worker's repair after-photo proof."""
    if any(grant.role != Role.CITIZEN for grant in actor.grants):
        raise HTTPException(403, "Only citizen accounts can review repairs")

    with request.app.state.engine.begin() as connection:
        issue_id = connection.execute(
            text("""
                SELECT irl.issue_id
                FROM reports r
                JOIN issue_report_links irl ON irl.report_id = r.id AND irl.active
                WHERE r.id = :id AND r.deleted_at IS NULL
            """),
            {"id": report_id},
        ).scalar_one_or_none()
        if issue_id is None:
            raise HTTPException(404, "Admitted complaint not found")

        latest_repair_id = connection.execute(
            text("""
                SELECT id FROM resolution_records
                WHERE issue_id = :issue_id
                ORDER BY repaired_at DESC, id DESC
                LIMIT 1
            """),
            {"issue_id": issue_id},
        ).scalar_one_or_none()
        if latest_repair_id is None:
            raise HTTPException(409, "Worker after-photo proof must be uploaded before reviewing")

        connection.execute(
            text("""
                INSERT INTO repair_reviews (
                    issue_id, resolution_record_id, reviewer_id, rating, satisfied, comment
                )
                VALUES (:issue_id, :repair_id, :reviewer_id, :rating, :satisfied, :comment)
                ON CONFLICT (issue_id, reviewer_id) DO UPDATE SET
                    resolution_record_id = EXCLUDED.resolution_record_id,
                    rating = EXCLUDED.rating,
                    satisfied = EXCLUDED.satisfied,
                    comment = EXCLUDED.comment,
                    updated_at = now()
            """),
            {
                "issue_id": issue_id,
                "repair_id": latest_repair_id,
                "reviewer_id": actor.id,
                "rating": body.rating,
                "satisfied": body.satisfied,
                "comment": body.comment.strip() or None,
            },
        )
        return _citizen_reviews_summary(connection, issue_id, actor, has_repairs=True)


@compat_router.patch("/complaints/{report_id}")
@router.patch("/complaints/{report_id}")
def update_complaint_review(
    report_id: UUID,
    body: ReviewUpdateRequest,
    request: Request,
    actor: CurrentActor,
) -> dict[str, Any]:
    """Admin review update; manual status overrides on admitted issues are forbidden."""
    if not (actor.has_role(Role.ADMIN) or actor.has_role(Role.NIGAM) or actor.has_role(Role.REVIEWER)):
        raise HTTPException(403, "Reviewer or administrator permission required")

    previous_state: str | None = None
    with request.app.state.engine.begin() as connection:
        if body.status:
            current = connection.execute(
                text(f"SELECT r.reporter_id, r.state, irl.issue_id, i.status AS issue_status FROM {REPORT_WITH_ISSUE_SQL} WHERE r.id = :id AND r.deleted_at IS NULL"),
                {"id": report_id},
            ).mappings().first()
            if current is None:
                raise HTTPException(404, "Report not found")
            accepted = current["state"] == "admitted" and current["issue_id"] is not None
            previous_state = current["issue_status"] if accepted else current["state"]
            if accepted:
                raise HTTPException(
                    403,
                    "Admin cannot manually change complaint status. Approve to assign a worker, "
                    "then mark done after worker proof is uploaded.",
                )
            elif body.status in REPORT_REVIEW_STATUSES:
                connection.execute(
                    text("UPDATE reports SET state=:state, updated_at=NOW() WHERE id=:id"),
                    {"state": body.status, "id": report_id},
                )
                if body.status == "rejected":
                    apply_report_rejection(
                        connection,
                        user_id=current["reporter_id"],
                        report_id=report_id,
                        actor_id=actor.id,
                        reason=body.priority_reason,
                    )
            else:
                raise HTTPException(
                    409,
                    "An unaccepted report can only be set to: "
                    + ", ".join(sorted(REPORT_REVIEW_STATUSES)),
                )
        connection.execute(
            text("""
                INSERT INTO moderation_events (report_id, action, actor_id, reason, details)
                VALUES (:id, 'status_override', :actor, :reason, CAST(:details AS jsonb))
            """),
            {
                "id": report_id,
                "actor": actor.id,
                "reason": body.priority_reason or "Review updated via console",
                "details": json.dumps(
                    {
                        "status": body.status,
                        "priority": body.priority,
                        "previous_state": previous_state,
                    }
                ),
            },
        )
    return get_complaint_detail(report_id, request, actor)


@compat_router.patch("/issues/{issue_id}/publication")
@router.patch("/issues/{issue_id}/publication")
def toggle_issue_publication(issue_id: UUID, request: Request, actor: CurrentActor) -> dict[str, Any]:
    return {"status": "ok", "issue_id": str(issue_id), "published": True}


@compat_router.patch("/issues/report/{report_id}/group")
@router.patch("/issues/report/{report_id}/group")
def group_report_action(
    report_id: UUID,
    body: GroupReportRequest,
    request: Request,
    actor: CurrentActor,
) -> dict[str, Any]:
    return {"status": "ok", "report_id": str(report_id), "target_issue": body.issue_id}


class DeduplicateKeepOneRequest(BaseModel):
    reason: str = Field(default="Deduplication: merged and resolved as duplicate, retaining primary complaint")


@router.post("/reports/{report_id}/deduplicate-keep-one")
@compat_router.post("/reports/{report_id}/deduplicate-keep-one")
def deduplicate_keep_one(
    report_id: UUID,
    request: Request,
    actor: CurrentActor,
    body: DeduplicateKeepOneRequest | None = None,
) -> dict[str, Any]:
    """Admin deduplication: Delete all duplicate reports linked to the same issue, retaining only this report."""
    if not (actor.has_role(Role.ADMIN) or actor.has_role(Role.NIGAM) or actor.has_role(Role.REVIEWER)):
        raise HTTPException(403, "Administrator permission required to deduplicate complaints")

    reason_text = body.reason if body and body.reason else "Deduplication: removed redundant duplicate reports, retaining primary complaint"

    with request.app.state.engine.begin() as connection:
        report = connection.execute(
            text("SELECT id, area_id, reporter_id FROM reports WHERE id=:id AND deleted_at IS NULL"),
            {"id": report_id},
        ).mappings().one_or_none()
        if not report:
            raise HTTPException(404, "Active complaint not found")

        # Find the linked issue
        issue_id = connection.execute(
            text("SELECT issue_id FROM issue_report_links WHERE report_id=:id AND active"),
            {"id": report_id},
        ).scalar_one_or_none()

        duplicate_report_ids = []
        if issue_id:
            duplicate_report_ids = connection.execute(
                text("""
                    SELECT l.report_id FROM issue_report_links l
                    JOIN reports dup_r ON dup_r.id = l.report_id
                    WHERE l.issue_id=:issue_id
                      AND l.report_id != :report_id
                      AND l.active
                      AND dup_r.deleted_at IS NULL
                """),
                {"issue_id": issue_id, "report_id": report_id},
            ).scalars().all()
        else:
            # Fallback for reports not yet grouped into an issue: find nearby unlinked duplicates
            # within the category's configured duplicate radius.
            duplicate_report_ids = connection.execute(
                text("""
                    SELECT r2.id FROM reports r1
                    JOIN categories c ON c.code = r1.claimed_category
                    JOIN reports r2 ON r1.claimed_category = r2.claimed_category
                      AND r2.id != r1.id
                      AND r2.deleted_at IS NULL
                      AND c.duplicate_radius_m > 0
                      AND ST_DWithin(r1.confirmed_point, r2.confirmed_point, c.duplicate_radius_m)
                      AND NOT EXISTS (
                          SELECT 1 FROM issue_report_links l
                          WHERE l.report_id = r2.id AND l.active
                      )
                    WHERE r1.id = :report_id
                """),
                {"report_id": report_id},
            ).scalars().all()

        deleted_count = 0
        for dup_id in duplicate_report_ids:
            # Preserve unique citizen upvotes from the duplicate onto the kept report
            # before soft-deleting the duplicate (never allow self-upvoting).
            connection.execute(
                text("""
                    INSERT INTO complaint_upvotes (report_id, voter_id)
                    SELECT :kept_id, v.voter_id
                    FROM complaint_upvotes v
                    WHERE v.report_id = :dup_id
                      AND v.voter_id <> :kept_reporter_id
                    ON CONFLICT DO NOTHING
                """),
                {
                    "kept_id": report_id,
                    "dup_id": dup_id,
                    "kept_reporter_id": report["reporter_id"],
                },
            )
            # Soft-delete the redundant report to hide it from complaint lists while keeping its
            # issue_report_links row active so the issue retains full independent reporter support,
            # earliest acceptance age, and its computed priority score.
            connection.execute(
                text("""
                    UPDATE reports
                    SET deleted_at=NOW(), deleted_by=:actor,
                        deletion_reason=:reason, updated_at=NOW()
                    WHERE id=:id AND deleted_at IS NULL
                """),
                {"id": dup_id, "actor": actor.id, "reason": f"{reason_text} (Primary: #{report_id})"},
            )
            # Audit log
            connection.execute(
                text("""
                    INSERT INTO moderation_events (report_id, issue_id, action, actor_id, reason, details)
                    VALUES (:id, :issue_id, 'deduplication_delete', :actor, :reason, CAST(:details AS jsonb))
                """),
                {
                    "id": dup_id,
                    "issue_id": issue_id,
                    "actor": actor.id,
                    "reason": reason_text,
                    "details": json.dumps(
                        {"primary_report_id": str(report_id), "issue_id": str(issue_id) if issue_id else None}
                    ),
                },
            )
            deleted_count += 1

        if deleted_count > 0 and issue_id is not None:
            issue_rev = connection.execute(
                text("SELECT row_version FROM issues WHERE id=:issue_id"),
                {"issue_id": issue_id},
            ).scalar_one_or_none()
            if issue_rev is not None:
                refresh_priority(connection, issue_id, int(issue_rev))

    return {
        "status": "ok",
        "message": f"Successfully deleted {deleted_count} duplicate report(s), keeping only #{report_id}.",
        "kept_report_id": str(report_id),
        "deleted_count": deleted_count,
    }
