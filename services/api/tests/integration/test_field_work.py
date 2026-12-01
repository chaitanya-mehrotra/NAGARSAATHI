"""Worker mobile app flows: task list and detail, checklist and GPS evidence, worker accounts."""

from uuid import uuid4

from test_intake import auth, upload
from test_issues import ADMIN, image
from test_issues import issue_api as issue_api
from test_work import act, assigned, full_checklist

WORKER = auth("demo-operator")


def test_task_list_detail_and_report_photos_for_assigned_worker(issue_api):
    client, _ = issue_api
    report, current = assigned(issue_api)

    tasks = client.get("/api/v1/work", headers=WORKER)
    assert tasks.status_code == 200, tasks.text
    [task] = tasks.json()
    assert task["id"] == current["id"]
    assert task["headline"] and task["area_name"] and task["due_at"]

    detail = client.get(f"/api/v1/work/{current['id']}", headers=WORKER).json()
    assert [r["id"] for r in detail["reports"]] == [report["id"]]
    assert "reporter_id" not in detail["reports"][0]
    codes = {item["code"] for item in detail["checklist"]}
    assert {"pothole_filled", "surface_level", "debris_cleared"} <= codes

    # The assigned worker sees the citizen's photo; another citizen does not.
    photo_url = detail["reports"][0]["photo_urls"][0]
    assert client.get(photo_url, headers=WORKER).status_code == 200
    assert client.get(photo_url, headers=auth("demo-citizen-2")).status_code == 404

    assert client.get("/api/v1/work", headers=auth("demo-citizen")).status_code == 403


def test_repair_needs_checklist_and_records_location_and_distance(issue_api):
    client, _ = issue_api
    _, current = assigned(issue_api)
    current = act(client, current, "start").json()
    photo = upload(client, "demo-operator", image())

    incomplete = act(client, current, "submit_repair", media=photo, checklist={"site_safe": True})
    assert incomplete.status_code == 422
    assert "Pothole filled" in incomplete.text
    unknown = act(
        client,
        current,
        "submit_repair",
        media=photo,
        checklist={**full_checklist(), "made_up": True},
    )
    assert unknown.status_code == 422

    far = act(
        client,
        current,
        "submit_repair",
        media=photo,
        location={"latitude": 12.925, "longitude": 77.615, "accuracy_m": 8},
        captured_at="2026-12-01T10:00:00+05:30",
    )
    assert far.status_code == 200, far.text
    assert far.json()["status"] == "resolution_pending"

    detail = client.get(f"/api/v1/work/{current['id']}", headers=ADMIN).json()
    [repair] = detail["repairs"]
    assert repair["checklist"]["pothole_filled"] is True
    assert 1000 < repair["distance_from_issue_m"] < 1300
    assert repair["far_from_issue"] is True
    assert repair["completion_accuracy_m"] == 8
    assert repair["operator_name"]
    submitted = [e for e in detail["events"] if e["action"] == "submit_repair"]
    assert submitted and submitted[0]["actor_name"]

    audit = client.get("/api/v1/audit", headers=ADMIN, params={"limit": 50}).json()
    assert any(row["action"] == "submit_repair" for row in audit["events"])


def test_blocker_keeps_status_and_profile_counts(issue_api):
    client, _ = issue_api
    _, current = assigned(issue_api)
    blocked = act(client, current, "blocked", reason="Road closed by traffic police")
    assert blocked.status_code == 200, blocked.text
    assert blocked.json()["status"] == "assigned"

    me = client.get("/api/v1/work/me", headers=WORKER)
    assert me.status_code == 200, me.text
    assert me.json()["stats"]["to_start"] == 1
    assert client.get("/api/v1/work/me", headers=auth("demo-citizen")).status_code == 403

    current = act(client, blocked.json(), "start").json()
    photo = upload(client, "demo-operator", image())
    current = act(client, current, "submit_repair", media=photo).json()
    current = act(client, current, "verify", "demo-admin").json()
    stats = client.get("/api/v1/work/me", headers=WORKER).json()["stats"]
    assert stats["completed"] == 1 and stats["to_start"] == 0
    done = client.get("/api/v1/work", headers=WORKER, params={"scope": "done"}).json()
    assert [t["id"] for t in done] == [current["id"]]


def test_admin_complaint_detail_shows_assignment_and_evidence(issue_api):
    client, _ = issue_api
    report, current = assigned(issue_api)
    work = client.get(f"/api/v1/complaints/{report['id']}", headers=ADMIN).json()["work"]
    assert work["issue_id"] == current["id"]
    assert work["assigned_operator_name"]
    assert work["issue_version"] == current["row_version"]
    citizen_view = client.get(f"/api/v1/complaints/{report['id']}", headers=auth()).json()
    assert citizen_view["work"]["issue_id"] == current["id"]
    assert citizen_view["citizen_reviews"] is not None


def test_admin_adds_lists_and_deactivates_workers(issue_api):
    client, _ = issue_api
    added = client.post(
        "/api/v1/admin/workers", headers=ADMIN, json={"name": "Ravi K", "phone": "98765 43210"}
    )
    assert added.status_code == 201, added.text
    worker = added.json()
    assert worker["phone"] == "+919876543210" and worker["active"]

    names = [w["name"] for w in client.get("/api/v1/admin/workers", headers=ADMIN).json()]
    assert "Ravi K" in names
    assert (
        client.post(
            "/api/v1/admin/workers", headers=auth(), json={"name": "Someone", "phone": "9876500000"}
        ).status_code
        == 403
    )
    bad = client.post("/api/v1/admin/workers", headers=ADMIN, json={"name": "X Y", "phone": "123"})
    assert bad.status_code == 422

    off = client.patch(
        f"/api/v1/admin/workers/{worker['id']}", headers=ADMIN, json={"active": False}
    )
    assert off.status_code == 200 and off.json()["active"] is False
    assert (
        client.patch(
            f"/api/v1/admin/workers/{uuid4()}", headers=ADMIN, json={"active": True}
        ).status_code
        == 404
    )
    audit = client.get("/api/v1/audit", headers=ADMIN, params={"limit": 50}).json()
    actions = {row["action"] for row in audit["events"]}
    assert {"worker_added", "worker_deactivated"} <= actions


def test_demo_worker_login_gets_operator_role(issue_api):
    client, _ = issue_api
    response = client.post("/api/v1/auth/demo-login", json={"account_type": "worker"})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["user"]["role"] == "operator"
    headers = {"Authorization": "Bearer " + body["access_token"]}
    assert client.get("/api/v1/work", headers=headers).status_code == 200
    assert client.get("/api/v1/work/me", headers=headers).json()["name"] == "Field Worker Saathi"
