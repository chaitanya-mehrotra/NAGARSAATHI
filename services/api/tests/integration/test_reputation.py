"""Integration tests for citizen reputation points, YOLO invalidation, and priority impact."""

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from app.domain.issues import link, new_issue
from app.domain.priority import refresh
from app.jobs import process_once
from app.main import create_app
from app.review import ReviewDecision, decide
from app.schemas import AcceptedLabel, ValidationRequest, ValidationResult
from app.settings import Settings
from fastapi.testclient import TestClient
from sqlalchemy import text
from test_intake import auth, body, submit, upload


class StubModelValidator:
    """Mimics YoloValidator (`provider='model'`) for integration tests."""

    def __init__(self, decision: str, labels: list[dict] | None = None, reason: str | None = None):
        self.decision = decision
        self.labels = labels or []
        self.reason = reason

    async def validate(self, request: ValidationRequest) -> ValidationResult:
        return ValidationResult(
            report_id=request.report_id,
            media_id=request.media_id,
            report_revision=request.report_revision,
            media_sha256=request.media_sha256,
            request_id=request.request_id,
            provider="model",
            provider_version="yolo11n-pothole-v1",
            decision=self.decision,
            labels=[AcceptedLabel(**item) for item in self.labels],
            completed_at=datetime.now(UTC),
            reason=self.reason,
        )


@pytest.fixture
def rep_api(spatial_database, tmp_path):
    engine, base = spatial_database
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "UPDATE jobs SET next_run_at=now()+interval '10 years' "
            "WHERE type='validate_report' AND status='pending'"
        )
    settings = Settings(
        _env_file=None,
        app_mode="test",
        database_url=base.database_url,
        storage_root=tmp_path / "media",
    )
    with TestClient(create_app(settings, engine=engine)) as client:
        yield client, engine, settings


def _create_citizen(engine, prefix: str, points: int = 100):
    uid = uuid4()
    sub = f"{prefix}-{uuid4().hex[:8]}"
    with engine.begin() as connection:
        connection.execute(
            text("""
                INSERT INTO users (id, auth_subject, display_name, role, reputation_points)
                VALUES (:id, :sub, :name, 'citizen', :pts)
            """),
            {"id": uid, "sub": sub, "name": sub, "pts": points},
        )
        connection.execute(
            text("INSERT INTO user_roles (user_id, role) VALUES (:id, 'citizen')"),
            {"id": uid},
        )
    return uid, sub


def _user_points(engine, user_id):
    with engine.connect() as connection:
        return int(
            connection.execute(
                text("SELECT reputation_points FROM users WHERE id=:id"), {"id": user_id}
            ).scalar_one()
        )


def test_yolo_invalidation_refund_and_rejection_lifecycle(rep_api):
    client, engine, _ = rep_api
    citizen_id, citizen_sub = _create_citizen(engine, "rep-yolo", points=100)
    reviewer = client.post("/api/v1/auth/demo-login", json={"account_type": "admin"}).json()
    admin_headers = {"Authorization": f"Bearer {reviewer['access_token']}"}

    # 1. YOLO flags pothole photo as empty/mismatch -> deducts -15 (100 -> 85)
    media1 = upload(client, subject=citizen_sub)
    r1 = submit(client, body(media1), subject=citizen_sub).json()
    validator_empty = StubModelValidator(
        "needs_review", reason="no_pothole_or_waterlogging_detected"
    )
    assert process_once(engine, validator_empty)
    assert _user_points(engine, citizen_id) == 85

    # Idempotency: re-running same job / revision cannot deduct twice.
    from app.domain.reputation import apply_yolo_invalidation

    with engine.begin() as connection:
        assert (
            apply_yolo_invalidation(
                connection,
                user_id=citizen_id,
                report_id=r1["id"],
                revision=1,
                claimed_category="pothole",
                reason="retry",
            )
            is None
        )
    assert _user_points(engine, citizen_id) == 85

    # 2. Unsupported category (garbage_accumulation) flagged by YOLO -> NO deduction
    media2 = upload(client, subject=citizen_sub)
    payload2 = body(media2)
    payload2["claimed_category"] = "garbage_accumulation"
    submit(client, payload2, subject=citizen_sub).json()
    assert process_once(engine, validator_empty)
    assert _user_points(engine, citizen_id) == 85

    # 3. Human reviewer rejects YOLO-flagged r1 -> net -20 total (only remaining -5: 85 -> 80)
    rej = client.patch(
        f"/api/v1/complaints/{r1['id']}",
        json={"status": "rejected", "priority_reason": "Fake photo confirmed"},
        headers=admin_headers,
    )
    assert rej.status_code == 200, rej.text
    assert _user_points(engine, citizen_id) == 80

    # 4. Another YOLO-flagged pothole overturned by reviewer -> +15 refund, then +5 on admission
    media3 = upload(client, subject=citizen_sub)
    r3 = submit(client, body(media3), subject=citizen_sub).json()
    assert process_once(engine, validator_empty)
    assert _user_points(engine, citizen_id) == 65

    with engine.begin() as connection:
        from app.domain.enums import Role
        from app.intake_schemas import Actor, RoleGrant

        admin_actor = Actor(
            id=reviewer["user"]["id"],
            subject="demo:admin",
            grants=[RoleGrant(role=Role.ADMIN, area_id=None)],
        )
        decide(
            connection,
            r3["id"],
            admin_actor,
            ReviewDecision(
                expected_revision=1,
                request_id=uuid4(),
                decision="accepted",
                category="pothole",
                reason="Valid pothole on closer inspection",
            ),
        )
    assert _user_points(engine, citizen_id) == 80  # +15 refund applied


def test_reputation_lowers_priority_and_protects_multi_reporter_issues(rep_api):
    client, engine, _ = rep_api
    low_uid, low_sub = _create_citizen(engine, "rep-low", points=20)  # -11.25 adjustment
    std_uid, std_sub = _create_citizen(engine, "rep-std", points=100)  # 0.0 adjustment
    low_voter_uid, low_voter_sub = _create_citizen(engine, "rep-low-voter", points=25)
    admin = client.post("/api/v1/auth/demo-login", json={"account_type": "admin"}).json()
    admin_headers = {"Authorization": f"Bearer {admin['access_token']}"}
    marker = "rep-pri-" + uuid4().hex[:8]

    with engine.begin() as connection:
        pilot_id = connection.execute(
            text("SELECT id FROM pilots WHERE enabled LIMIT 1")
        ).scalar_one()
        area = (
            connection.execute(
                text(
                    "SELECT id, boundary_version FROM areas "
                    "WHERE code='south_central' AND pilot_id=:p"
                ),
                {"p": pilot_id},
            )
            .mappings()
            .one()
        )
        r_low = uuid4()
        connection.execute(
            text("""
                INSERT INTO reports (
                    id, public_reference, reporter_id, description, claimed_category,
                    canonical_category, validation_status, validation_revision, content_revision,
                    state, confirmed_point, area_id, boundary_version, pilot_id
                )
                VALUES (
                    :id, :ref, :u, :d, 'pothole',
                    'pothole', 'accepted', 1, 1,
                    'awaiting_review', ST_SetSRID(ST_MakePoint(77.6230, 12.9170), 4326)::geography,
                    :a, :bv, :p
                )
            """),
            {
                "id": r_low,
                "ref": "NS-" + r_low.hex.upper(),
                "u": low_uid,
                "d": marker,
                "a": area["id"],
                "bv": area["boundary_version"],
                "p": pilot_id,
            },
        )
        rep_low_row = connection.execute(
            text(
                "SELECT *, ST_X(confirmed_point::geometry) AS lon, "
                "ST_Y(confirmed_point::geometry) AS lat FROM reports WHERE id=:id"
            ),
            {"id": r_low},
        ).mappings().one()
        issue_id = new_issue(connection, rep_low_row, None, "Low rep issue")
        link(connection, rep_low_row, issue_id, None, "new", "First report", True)
        rev = connection.execute(
            text("SELECT row_version FROM issues WHERE id=:id"), {"id": issue_id}
        ).scalar_one()
        assert refresh(connection, issue_id, rev) is True

    # Low-trust citizen report receives a <1.0x multiplier and low_reporter_reputation flag.
    detail_low = client.get(f"/api/v1/complaints/{r_low}", headers=admin_headers).json()
    pb_low = detail_low["priority_breakdown"]
    assert pb_low["reputation_multiplier"] == pytest.approx(0.775, abs=0.001)
    assert pb_low["contributions"]["reporter_reputation"] < 0
    assert "low_reporter_reputation" in pb_low["flags"]
    assert detail_low["reporter_reputation"] == 25  # 20 + 5 from admission
    assert detail_low["reporter_reputation_tier"] == "low"

    # Privacy: another citizen cannot see reporter_reputation, only admin & author can.
    other_token = client.post("/api/v1/auth/demo-login", json={"account_type": "citizen"}).json()[
        "access_token"
    ]
    other_detail = client.get(
        f"/api/v1/complaints/{r_low}", headers={"Authorization": f"Bearer {other_token}"}
    ).json()
    assert other_detail["reporter_reputation"] is None

    # Low-trust voter (<40 pts) upvoting gives author +1 rep but does NOT boost priority score.
    score_before_vote = detail_low["priority_score"]
    vote_res = client.put(
        f"/api/v1/complaints/{r_low}/upvote",
        json={"upvoted": True},
        headers=auth(low_voter_sub),
    )
    assert vote_res.status_code == 200
    after_low_vote = client.get(f"/api/v1/complaints/{r_low}", headers=admin_headers).json()
    assert after_low_vote["priority_score"] == pytest.approx(score_before_vote, abs=0.05)

    # Standard voter (100 pts) upvoting boosts priority AND gives +1 rep; un-upvoting reverses.
    pts_before_upvote = _user_points(engine, low_uid)
    assert (
        client.put(
            f"/api/v1/complaints/{r_low}/upvote", json={"upvoted": True}, headers=auth(std_sub)
        ).status_code
        == 200
    )
    assert _user_points(engine, low_uid) == pts_before_upvote + 1
    assert (
        client.put(
            f"/api/v1/complaints/{r_low}/upvote", json={"upvoted": False}, headers=auth(std_sub)
        ).status_code
        == 200
    )
    assert _user_points(engine, low_uid) == pts_before_upvote

    # Upvote r_low with an independent voter, then corroborate with r_std and keep r_std.
    helper_uid, helper_sub = _create_citizen(engine, "rep-helper", points=100)
    assert (
        client.put(
            f"/api/v1/complaints/{r_low}/upvote", json={"upvoted": True}, headers=auth(helper_sub)
        ).status_code
        == 200
    )

    # Independent corroboration by a 100-pt citizen restores 1.00x multiplier via MAX().
    with engine.begin() as connection:
        r_std = uuid4()
        connection.execute(
            text("""
                INSERT INTO reports (
                    id, public_reference, reporter_id, description, claimed_category,
                    canonical_category, validation_status, validation_revision, content_revision,
                    state, confirmed_point, area_id, boundary_version, pilot_id
                )
                VALUES (
                    :id, :ref, :u, :d, 'pothole',
                    'pothole', 'accepted', 1, 1,
                    'awaiting_review', ST_SetSRID(ST_MakePoint(77.6230, 12.9170), 4326)::geography,
                    :a, :bv, :p
                )
            """),
            {
                "id": r_std,
                "ref": "NS-" + r_std.hex.upper(),
                "u": std_uid,
                "d": f"{marker}-std",
                "a": area["id"],
                "bv": area["boundary_version"],
                "p": pilot_id,
            },
        )
        rep_std_row = connection.execute(
            text(
                "SELECT *, ST_X(confirmed_point::geometry) AS lon, "
                "ST_Y(confirmed_point::geometry) AS lat FROM reports WHERE id=:id"
            ),
            {"id": r_std},
        ).mappings().one()
        link(connection, rep_std_row, issue_id, None, "reviewed_duplicate", "Corroborated", True)
        rev2 = connection.execute(
            text("SELECT row_version FROM issues WHERE id=:id"), {"id": issue_id}
        ).scalar_one()
        assert refresh(connection, issue_id, rev2) is True

    # Deduplicate keeping r_std: migrated upvote stays on r_std and total_supporters == 3.
    dedup_res = client.post(f"/api/v1/reports/{r_std}/deduplicate-keep-one", headers=admin_headers)
    assert dedup_res.status_code == 200, dedup_res.text
    detail_corroborated = client.get(f"/api/v1/complaints/{r_std}", headers=admin_headers).json()
    assert detail_corroborated["upvote_count"] == 1
    assert detail_corroborated["priority_breakdown"]["total_supporters"] == 3
    assert detail_corroborated["priority_breakdown"]["reputation_multiplier"] == 1.0
    assert "reporter_reputation" not in detail_corroborated["priority_breakdown"]["contributions"]
    assert "low_reporter_reputation" not in detail_corroborated["priority_breakdown"]["flags"]

    # Authenticated citizen can fetch their own reputation history via /auth/me/reputation
    hist_res = client.get("/api/v1/auth/me/reputation", headers=auth(low_sub))
    assert hist_res.status_code == 200
    hist = hist_res.json()
    assert hist["reputation_points"] == _user_points(engine, low_uid)
    assert len(hist["events"]) >= 1
