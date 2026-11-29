from uuid import uuid4

import pytest
from app.main import create_app
from app.settings import Settings
from fastapi.testclient import TestClient
from sqlalchemy import text


@pytest.fixture
def phone_api(spatial_database, tmp_path, monkeypatch):
    engine, base = spatial_database
    settings = Settings(
        _env_file=None,
        app_mode="test",
        database_url=base.database_url,
        storage_root=tmp_path / "media",
        google_client_id="client.apps.googleusercontent.com",
        supabase_url="https://demo-project.supabase.co",
        supabase_publishable_key="sb_publishable_test_key",
    )
    verified_state = {"supabase_user_id": uuid4(), "phone_e164": "+919876543210"}
    monkeypatch.setattr(
        "app.routes.auth_routes.verify_supabase_phone_token",
        lambda token, s: dict(verified_state),
    )
    with TestClient(create_app(settings, engine=engine)) as client:
        yield client, engine, verified_state


def test_first_time_and_returning_phone_login_and_admin_denial(phone_api):
    client, _engine, state = phone_api

    opts = client.get("/api/v1/auth/options").json()
    assert opts["phone_auth_enabled"] is True
    assert opts["supabase_url"] == "https://demo-project.supabase.co"
    assert opts["supabase_publishable_key"] == "sb_publishable_test_key"

    # First-time sign-up creates citizen account
    first = client.post("/api/v1/auth/phone", json={"access_token": "supabase-jwt-first"})
    assert first.status_code == 200, first.text
    first_body = first.json()
    assert first_body["user"]["role"] == "citizen"
    assert first_body["user"]["phone"] == state["phone_e164"]

    headers = {"Authorization": f"Bearer {first_body['access_token']}"}
    me = client.get("/api/v1/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["id"] == first_body["user"]["id"]
    assert me.json()["phone"] == state["phone_e164"]

    # Citizen is denied admin endpoints
    assert client.get("/api/v1/analytics/summary", headers=headers).status_code == 403
    assert client.get("/api/v1/audit", headers=headers).status_code == 403

    # Returning login maps to the exact same NagarSaathi user
    second = client.post("/api/v1/auth/phone", json={"access_token": "supabase-jwt-second"})
    assert second.status_code == 200
    assert second.json()["user"]["id"] == first_body["user"]["id"]

    # Logout works
    assert client.post("/api/v1/auth/logout", headers=headers).status_code == 200


def test_google_user_can_link_phone_safely_and_conflicts_do_not_merge(phone_api, monkeypatch):
    client, engine, state = phone_api
    google_claims = {
        "email": "existing.citizen@example.com",
        "name": "Asha Citizen",
        "sub": f"google:{uuid4().hex}",
        "nonce": "",
    }
    monkeypatch.setattr(
        "app.routes.auth_routes.verify_google_credential",
        lambda credential, audience: dict(google_claims),
    )

    nonce = client.post("/api/v1/auth/google/challenge").json()["nonce"]
    google_claims["nonce"] = nonce
    g_login = client.post("/api/v1/auth/google", json={"credential": "google-id-token"})
    assert g_login.status_code == 200, g_login.text
    g_user = g_login.json()["user"]
    g_headers = {"Authorization": f"Bearer {g_login.json()['access_token']}"}

    # Link verified phone to existing Google citizen account
    state["supabase_user_id"] = uuid4()
    state["phone_e164"] = "+919876500001"
    linked = client.post(
        "/api/v1/auth/phone/link",
        json={"access_token": "supabase-jwt-link"},
        headers=g_headers,
    )
    assert linked.status_code == 200, linked.text
    assert linked.json()["id"] == g_user["id"]
    assert linked.json()["phone"] == "+919876500001"

    # Retrying link is idempotent
    retry = client.post(
        "/api/v1/auth/phone/link",
        json={"access_token": "supabase-jwt-link"},
        headers=g_headers,
    )
    assert retry.status_code == 200
    assert retry.json()["id"] == g_user["id"]

    # Signing in via phone now resolves to the exact same Google user (preserving My Reports)
    p_login = client.post("/api/v1/auth/phone", json={"access_token": "supabase-jwt-link"})
    assert p_login.status_code == 200
    assert p_login.json()["user"]["id"] == g_user["id"]

    # Another user trying to link the same phone gets 409 Conflict (no automatic merge)
    other_claims = {
        "email": "other.citizen@example.com",
        "name": "Other Citizen",
        "sub": f"google:{uuid4().hex}",
        "nonce": client.post("/api/v1/auth/google/challenge").json()["nonce"],
    }
    monkeypatch.setattr(
        "app.routes.auth_routes.verify_google_credential",
        lambda credential, audience: dict(other_claims),
    )
    other_login = client.post("/api/v1/auth/google", json={"credential": "google-other"})
    other_headers = {"Authorization": f"Bearer {other_login.json()['access_token']}"}
    conflict = client.post(
        "/api/v1/auth/phone/link",
        json={"access_token": "supabase-jwt-link"},
        headers=other_headers,
    )
    assert conflict.status_code == 409

    # Staff accounts cannot sign in with phone OTP or link a citizen phone
    with engine.begin() as connection:
        connection.execute(
            text(
                "UPDATE users SET role='admin' WHERE id=:id"
            ),
            {"id": g_user["id"]},
        )
    assert client.post("/api/v1/auth/phone", json={"access_token": "supabase-jwt-link"}).status_code == 403
