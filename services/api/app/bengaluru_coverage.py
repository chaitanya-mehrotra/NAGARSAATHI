"""Activate the Greater Bengaluru boundary while retaining earlier boundary records."""

import json

from sqlalchemy import Connection, text

from app.demo_seed import demo_id
from app.domain.geography import geometry_json, verify_area_partition
from app.settings import PROJECT_ROOT

VERSION = "gba-369-2025"
PILOT_CODE = "bengaluru_southeast_v1"


def activate_bengaluru_coverage(connection: Connection) -> int:
    connection.execute(text("LOCK TABLE pilots IN SHARE ROW EXCLUSIVE MODE"))
    previous = connection.execute(text("""
        SELECT id, boundary_version FROM pilots WHERE code=:code AND enabled
    """), {"code": PILOT_CODE}).mappings().one_or_none()
    if previous is None or previous["boundary_version"] == VERSION:
        return 0
    if previous["boundary_version"] != "demo-envelope-v1":
        raise ValueError("Unexpected active boundary version for Bengaluru")

    coverage = json.loads(
        (PROJECT_ROOT / "config/bengaluru-corporations.geojson").read_text(encoding="utf-8")
    )
    pilot_id = demo_id(f"{PILOT_CODE}:{VERSION}")
    params = {"pilot": pilot_id, "previous": previous["id"], "version": VERSION}
    geometry = {
        "type": "GeometryCollection",
        "geometries": [feature["geometry"] for feature in coverage["features"]],
    }
    connection.execute(text("""
        INSERT INTO pilots (id, code, name, timezone, geom, boundary_version, synthetic, enabled, provenance)
        SELECT :pilot, code, 'Greater Bengaluru', timezone,
               ST_Multi(ST_UnaryUnion(ST_GeomFromGeoJSON(:geometry))),
               :version, synthetic, false, CAST(:provenance AS jsonb)
        FROM pilots WHERE id=:previous
    """), {
        **params,
        "geometry": json.dumps(geometry),
        "provenance": json.dumps({key: value for key, value in coverage.items() if key != "features"}),
    })
    for feature in coverage["features"]:
        properties = feature["properties"]
        connection.execute(text("""
            INSERT INTO areas (id, pilot_id, code, display_name, geom, boundary_version, provenance,
                               effective_from)
            VALUES (:area, :pilot, :code, :name, ST_GeomFromGeoJSON(:geometry), :version,
                    CAST(:provenance AS jsonb), now())
        """), {
            **params,
            "area": demo_id(f"{pilot_id}:{properties['code']}"),
            "code": properties["code"],
            "name": properties["name"],
            "geometry": geometry_json(feature),
            "provenance": json.dumps({"source": coverage["source"]}),
        })
    partition = verify_area_partition(connection, pilot_id)
    if partition["area_count"] != 5 or not partition["exact_coverage"] or not partition["no_interior_overlap"]:
        raise ValueError("Bengaluru corporations must form a complete, non-overlapping partition")

    epoch = connection.execute(text("""
        INSERT INTO priority_epochs (pilot_id, policy_id, poi_snapshot_id, state, as_of, activated_at,
                                     author_id, review_note)
        SELECT :pilot, policy_id, poi_snapshot_id, 'active', now(), now(), author_id,
               'Inherited priority policy for the Greater Bengaluru boundary'
        FROM priority_epochs WHERE pilot_id=:previous AND state='active'
    """), params)
    if epoch.rowcount != 1:
        raise ValueError("Greater Bengaluru requires an active priority policy")
    connection.execute(text("""
        UPDATE pilots SET enabled=(id=:pilot) WHERE id IN (:previous, :pilot)
    """), params)
    return connection.execute(text("""
        WITH relocated AS (
            UPDATE reports r
            SET pilot_id=:pilot, area_id=target.id, boundary_version=:version,
                state='awaiting_review', content_revision=content_revision+1, updated_at=now(),
                location_evidence=jsonb_set(location_evidence, '{reason}', '"boundary_expanded"'),
                review_reason=CASE WHEN review_reason='visual_accepted_location_outside_pilot'
                                   THEN 'location_quality_requires_review' ELSE review_reason END
            FROM areas AS target
            WHERE r.pilot_id=:previous AND r.state='out_of_scope' AND r.deleted_at IS NULL
              AND r.location_evidence->>'reason'='outside_pilot'
              AND target.id=(
                  SELECT a.id FROM areas a
                  WHERE a.pilot_id=:pilot AND ST_Covers(a.geom, r.confirmed_point::geometry)
                  ORDER BY a.code COLLATE "C" LIMIT 1
              )
              AND NOT EXISTS (
                  SELECT 1 FROM issue_report_links l WHERE l.report_id=r.id AND l.active
              )
            RETURNING r.id, r.confirmed_point, r.location_accuracy_m
        )
        INSERT INTO location_decisions (report_id, submitted_point, approved_point, accuracy_m,
                                        method, reason)
        SELECT id, confirmed_point, confirmed_point, location_accuracy_m,
               'coverage_expansion', 'boundary_expanded_needs_review'
        FROM relocated
    """), params).rowcount
