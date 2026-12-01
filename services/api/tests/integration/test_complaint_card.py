from uuid import uuid4

import pytest
from app.main import create_app
from app.routes.complaints_routes import status_hint
from app.settings import Settings
from fastapi.testclient import TestClient
from sqlalchemy import text


def test_status_hint_is_a_coarse_code_never_the_raw_reason():
    assert status_hint("out_of_scope", "visual_accepted_location_outside_pilot") == "outside_pilot"
    assert status_hint("out_of_scope", "photo_needs_review") == "outside_pilot"
    assert status_hint("awaiting_review", "claimed_category_conflict_or_manual_category") == "category_conflict"
    assert status_hint("awaiting_review", "photo_needs_review") == "photo_unclear"
    assert status_hint("awaiting_review", "location_quality_requires_review") == "location_unclear"
    assert status_hint("awaiting_review", "provider_error") == "check_failed"
    assert status_hint("awaiting_review", None) == "waiting"
    assert status_hint("rejected", None) == "photo_rejected"
    assert status_hint("admitted", None) is None


@pytest.fixture
def card_api(spatial_database, tmp_path):
    engine, base = spatial_database
    settings = Settings(
        _env_file=None, app_mode="test", database_url=base.database_url, storage_root=tmp_path / "m"
    )
    with TestClient(create_app(settings, engine=engine)) as client:
        yield client, engine


def test_list_returns_area_name_and_hint_but_not_the_raw_reason(card_api):
    client, engine = card_api
    body = client.post("/api/v1/auth/demo-login", json={"account_type": "admin"}).json()
    headers = {"Authorization": f"Bearer {body['access_token']}"}
    marker = "card-" + uuid4().hex[:8]
    with engine.begin() as connection:
        area = connection.execute(
            text("SELECT id, pilot_id, boundary_version, display_name FROM areas WHERE code='southwest'")
        ).mappings().one()
        connection.execute(
            text("""
                INSERT INTO reports (id, public_reference, reporter_id, description, claimed_category, state,
                    validation_revision, review_reason, confirmed_point, area_id, pilot_id, boundary_version)
                VALUES (:id, :ref, :u, :d, 'pothole', 'awaiting_review', 1, 'photo_needs_review',
                    ST_SetSRID(ST_MakePoint(77.62, 12.92), 4326)::geography, :a, :pilot, :bv)
            """),
            {"id": uuid4(), "ref": "NS-" + uuid4().hex.upper(), "u": body["user"]["id"], "d": marker,
             "a": area["id"], "pilot": area["pilot_id"], "bv": area["boundary_version"]},
        )
    items = client.get("/api/v1/complaints", params={"search": marker}, headers=headers).json()["items"]
    assert len(items) == 1
    assert items[0]["area_name"] == area["display_name"]
    assert items[0]["status_hint"] == "photo_unclear"
    assert isinstance(items[0]["priority_score"], float)
    assert items[0]["priority_band"] in {"low", "medium", "high", "critical"}
    assert "raw_review_reason" not in items[0] and "report_state" not in items[0]


def test_deduplicate_keep_one_preserves_issue_priority_score_and_reporter_support(card_api):
    from datetime import UTC, datetime, timedelta
    from app.domain.issues import link, new_issue
    from app.domain.priority import refresh

    client, engine = card_api
    admin_body = client.post("/api/v1/auth/demo-login", json={"account_type": "admin"}).json()
    headers = {"Authorization": f"Bearer {admin_body['access_token']}"}
    marker = "dedup-pri-" + uuid4().hex[:8]
    older_time = datetime.now(UTC) - timedelta(hours=24)
    newer_time = datetime.now(UTC) - timedelta(hours=1)

    with engine.begin() as connection:
        pilot_id = connection.execute(text("SELECT id FROM pilots WHERE enabled LIMIT 1")).scalar_one()
        area = connection.execute(
            text("SELECT id, boundary_version FROM areas WHERE code='south_central' AND pilot_id=:p"),
            {"p": pilot_id},
        ).mappings().one()
        u1 = uuid4()
        u2 = uuid4()
        for uid, sub in [(u1, f"dedup-u1-{marker}"), (u2, f"dedup-u2-{marker}")]:
            connection.execute(
                text("INSERT INTO users (id, auth_subject, display_name) VALUES (:id, :sub, :name)"),
                {"id": uid, "sub": sub, "name": sub},
            )
        r1 = uuid4()
        r2 = uuid4()
        for rid, uid, ts, suffix in [(r1, u1, older_time, "older"), (r2, u2, newer_time, "newer")]:
            connection.execute(
                text("""
                    INSERT INTO reports (
                        id, public_reference, reporter_id, description, claimed_category,
                        canonical_category, validation_status, validation_revision, content_revision,
                        state, confirmed_point, area_id, boundary_version, pilot_id, received_at
                    )
                    VALUES (
                        :id, :ref, :u, :d, 'pothole',
                        'pothole', 'accepted', 1, 1,
                        'awaiting_review', ST_SetSRID(ST_MakePoint(77.6230, 12.9170), 4326)::geography,
                        :a, :bv, :p, :ts
                    )
                """),
                {
                    "id": rid,
                    "ref": "NS-" + rid.hex.upper(),
                    "u": uid,
                    "d": f"{marker} {suffix}",
                    "a": area["id"],
                    "bv": area["boundary_version"],
                    "p": pilot_id,
                    "ts": ts,
                },
            )
            connection.execute(text("""
                INSERT INTO media (report_id, owner_id, storage_key, original_sha256, mime,
                                   width, height, byte_size, processing_state, completed_at)
                VALUES (:report, :owner, :key, repeat('a', 64), 'image/jpeg', 1, 1, 1, 'ready', now())
            """), {"report": rid, "owner": uid, "key": f"fixture/{rid}"})
        rep1 = connection.execute(
            text("SELECT *, ST_X(confirmed_point::geometry) AS lon, ST_Y(confirmed_point::geometry) AS lat FROM reports WHERE id=:id"),
            {"id": r1},
        ).mappings().one()
        rep2 = connection.execute(
            text("SELECT *, ST_X(confirmed_point::geometry) AS lon, ST_Y(confirmed_point::geometry) AS lat FROM reports WHERE id=:id"),
            {"id": r2},
        ).mappings().one()
        issue_id = new_issue(connection, rep1, None, "Initial test issue")
        link(connection, rep1, issue_id, None, "new", "First report", True)
        link(connection, rep2, issue_id, None, "reviewed_duplicate", "Second report", True)
        rev = connection.execute(text("SELECT row_version FROM issues WHERE id=:id"), {"id": issue_id}).scalar_one()
        assert refresh(connection, issue_id, rev) is True

    # Before deduplication: both reports appear, each has duplicate_count == 1 and the canonical score.
    before_list = client.get("/api/v1/complaints", params={"search": marker}, headers=headers).json()["items"]
    assert len(before_list) == 2
    score_before = before_list[0]["priority_score"]
    assert score_before is not None
    assert before_list[0]["duplicate_count"] == 1

    citizen = client.post("/api/v1/auth/demo-login", json={"account_type": "citizen"}).json()
    citizen_headers = {"Authorization": f"Bearer {citizen['access_token']}"}
    for filters, expected in [
        ({"area": "south_central"}, 2),
        ({"area": "southwest"}, 0),
        ({"latitude": 12.917, "longitude": 77.623, "radius_km": 1}, 2),
        ({"latitude": 13, "longitude": 77.623, "radius_km": 1}, 0),
    ]:
        filtered = client.get("/api/v1/complaints", params={"search": marker, **filters}, headers=citizen_headers)
        assert filtered.json()["total"] == expected

    for report_id in (r1, r1, r2):
        vote = client.put(f"/api/v1/complaints/{report_id}/upvote", json={"upvoted": True}, headers=citizen_headers)
        assert vote.status_code == 200, vote.text
        assert vote.json() == {"upvoted": True, "upvote_count": 1}
    voted = client.get(f"/api/v1/complaints/{r2}", headers=headers).json()
    assert voted["priority_breakdown"]["total_supporters"] == 3
    assert voted["priority_score"] > score_before
    # Keeping r2 after deduplicating r1 preserves the upvote that was cast on r1.
    assert client.put(f"/api/v1/complaints/{r2}/upvote", json={"upvoted": False}, headers=citizen_headers).json() == {
        "upvoted": False,
        "upvote_count": 0,
    }

    # Keep the NEWER report (r2) and deduplicate the older one (r1) — worst case for age + reporter reset.
    res = client.post(f"/api/v1/reports/{r2}/deduplicate-keep-one", headers=headers)
    assert res.status_code == 200, res.text
    assert res.json()["deleted_count"] == 1

    # Force a fresh priority recomputation to verify the worker won't reset the score later either.
    with engine.begin() as connection:
        issue_row = connection.execute(
            text("SELECT row_version, report_count, eligible_reporter_count, first_accepted_at FROM issues WHERE id=:id"),
            {"id": issue_id},
        ).mappings().one()
        assert issue_row["report_count"] == 2
        assert issue_row["eligible_reporter_count"] == 2
        assert issue_row["first_accepted_at"] == older_time
        assert refresh(connection, issue_id, issue_row["row_version"]) is True

    after_list = client.get("/api/v1/complaints", params={"search": marker}, headers=headers).json()["items"]
    assert [item["id"] for item in after_list] == [str(r2)]
    assert after_list[0]["duplicate_count"] == 0
    assert after_list[0]["upvote_count"] == 1
    assert after_list[0]["priority_score"] == pytest.approx(voted["priority_score"], abs=0.1)

    detail = client.get(f"/api/v1/complaints/{r2}", headers=headers).json()
    assert detail["duplicate_count"] == 0
    assert detail["upvote_count"] == 1
    assert detail["priority_score"] == pytest.approx(voted["priority_score"], abs=0.1)
    assert detail["priority_breakdown"]["eligible_reporters"] == 2
    assert detail["priority_breakdown"]["total_supporters"] == 3
    assert detail["priority_breakdown"]["report_count"] == 2
