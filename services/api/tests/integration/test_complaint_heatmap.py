from collections import Counter
from uuid import uuid4

from app.bengaluru_coverage import activate_bengaluru_coverage
from app.demo_seed import seed_foundation
from app.main import create_app
from conftest import migrate, temporary_database
from fastapi.testclient import TestClient
from sqlalchemy import text


def test_heatmap_counts_all_visible_complaints_in_current_areas():
    with temporary_database() as (engine, settings):
        migrate(engine, "head")
        with engine.begin() as connection:
            old_pilot = seed_foundation(connection, settings)
            activate_bengaluru_coverage(connection)

        with TestClient(create_app(settings, engine=engine)) as client:
            sessions = {
                role: client.post("/api/v1/auth/demo-login", json={"account_type": role}).json()
                for role in ("citizen", "admin")
            }
            headers = {
                role: {"Authorization": f"Bearer {session['access_token']}"}
                for role, session in sessions.items()
            }

            with engine.begin() as connection:
                old_area = connection.execute(text("""
                    SELECT id, ST_AsText(ST_PointOnSurface(geom)) AS point
                    FROM areas WHERE pilot_id=:pilot AND code='southwest'
                """), {"pilot": old_pilot}).mappings().one()
                west = connection.execute(text("""
                    SELECT id, pilot_id, boundary_version,
                           ST_AsText(ST_PointOnSurface(geom)) AS point
                    FROM areas WHERE code='gba_west'
                """)).mappings().one()
                edge_point = connection.execute(text("""
                    SELECT ST_AsText(ST_StartPoint(shared.geom))
                    FROM areas a JOIN areas b ON a.id<b.id AND a.pilot_id=b.pilot_id
                    CROSS JOIN LATERAL ST_Dump(ST_Intersection(a.geom, b.geom)) shared
                    WHERE a.pilot_id=:pilot AND GeometryType(shared.geom)='LINESTRING'
                    ORDER BY ST_Length(shared.geom) DESC LIMIT 1
                """), {"pilot": west["pilot_id"]}).scalar_one()

                def covering_areas(point):
                    return connection.execute(text("""
                        SELECT id, code FROM areas
                        WHERE pilot_id=:pilot AND ST_Covers(geom, ST_GeomFromText(:point,4326))
                        ORDER BY code COLLATE "C"
                    """), {"pilot": west["pilot_id"], "point": point}).mappings().all()

                edge_areas = covering_areas(edge_point)
                assert len(edge_areas) >= 2
                historical_owner = covering_areas(old_area["point"])[0]
                report_id = uuid4()
                insert = text("""
                    INSERT INTO reports (
                        id, public_reference, description, reporter_id, claimed_category, state,
                        area_id, pilot_id, boundary_version, confirmed_point, received_at, deleted_at
                    )
                    VALUES (
                        :id, :ref, :description, :reporter, 'pothole', 'awaiting_review',
                        :area, :pilot, :version, ST_GeomFromText(:point,4326)::geography,
                        '2026-11-17 10:00:00+05:30', :deleted
                    )
                """)
                common = {
                    "reporter": sessions["citizen"]["user"]["id"],
                    "area": west["id"],
                    "pilot": west["pilot_id"],
                    "version": west["boundary_version"],
                    "point": west["point"],
                    "deleted": None,
                }
                connection.execute(insert, [
                    {**common, "id": report_id if n == 0 else uuid4(),
                     "ref": f"heatmap-west-{n}", "description": "heatmap test west"}
                    for n in range(43)
                ])
                connection.execute(insert, [
                    {**common, "id": uuid4(), "ref": "heatmap-history",
                     "description": "heatmap test historical", "point": old_area["point"],
                     "area": old_area["id"], "pilot": old_pilot, "version": "demo-envelope-v1",
                     "reporter": sessions["admin"]["user"]["id"]},
                    {**common, "id": uuid4(), "ref": "heatmap-edge",
                     "description": "heatmap test edge", "point": edge_point, "area": edge_areas[1]["id"]},
                    {**common, "id": uuid4(), "ref": "heatmap-deleted",
                     "description": "heatmap test deleted", "deleted": "2026-11-18T12:00:00+05:30"},
                    {**common, "id": uuid4(), "ref": "heatmap-outside",
                     "description": "heatmap test outside", "point": "POINT(77.3 12.8)", "area": None},
                ])
                connection.execute(text("""
                    INSERT INTO media (report_id, owner_id, storage_key, original_sha256, mime,
                                       width, height, byte_size, processing_state, completed_at)
                    VALUES (:report, :owner, :key, repeat('a', 64), 'image/jpeg', 1, 1, 1, 'ready', now())
                """), [
                    {"report": report_id, "owner": common["reporter"], "key": f"heatmap-test/{n}"}
                    for n in range(2)
                ])
                west_coordinates = connection.execute(text("""
                    SELECT ST_Y(ST_GeomFromText(:point)), ST_X(ST_GeomFromText(:point))
                """), {"point": west["point"]}).one()

            heatmap = "/api/v1/complaints/heatmap"
            assert client.get(heatmap).status_code in (401, 403)
            boundary_ids = {
                feature["properties"]["id"]
                for feature in client.get("/api/v1/config/boundaries").json()["features"]
            }
            expected = Counter({str(west["id"]): 43})
            expected.update([str(edge_areas[0]["id"]), str(historical_owner["id"])])

            def get_counts(params, role="citizen"):
                response = client.get(heatmap, params=params, headers=headers[role])
                assert response.status_code == 200, response.text
                items = response.json()
                assert all(set(item) == {"area_id", "count"} for item in items)
                counts = {item["area_id"]: item["count"] for item in items}
                assert set(counts) == boundary_ids
                return counts

            query = {"search": "heatmap test", "limit": 5, "offset": 40}
            for role in headers:
                feed = client.get("/api/v1/complaints", params=query, headers=headers[role]).json()
                assert feed["total"] == 46 and len(feed["items"]) == 5
                assert get_counts(query, role) == {area_id: expected[area_id] for area_id in boundary_ids}

            assert sum(get_counts({"search": "heatmap-edge", "area": edge_areas[1]["code"]}).values()) == 0
            assert sum(get_counts({"search": "heatmap-edge", "area": edge_areas[0]["code"]}).values()) == 1
            assert sum(get_counts({"search": "heatmap-history", "mine": True}).values()) == 0
            assert sum(get_counts({"search": "heatmap-history", "mine": True}, "admin").values()) == 1
            assert sum(get_counts({
                "search": "heatmap test west", "issue": "pothole", "status": "awaiting_review",
                "since": "2026-11-17", "until": "2026-11-17",
                "latitude": west_coordinates[0], "longitude": west_coordinates[1], "radius_km": 1,
            }).values()) == 43
            assert sum(get_counts({"search": "heatmap test", "since": "2026-11-18"}).values()) == 0
