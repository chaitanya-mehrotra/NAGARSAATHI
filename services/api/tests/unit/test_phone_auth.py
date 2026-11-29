from uuid import uuid4

import httpx
import pytest
from app.routes.auth_routes import (
    format_phone_display,
    normalize_phone_e164,
    verify_supabase_phone_token,
)
from app.settings import Settings
from fastapi import HTTPException


def make_settings(**overrides) -> Settings:
    defaults = {
        "app_mode": "test",
        "supabase_url": "https://demo-project.supabase.co",
        "supabase_publishable_key": "sb_publishable_test_key",
    }
    defaults.update(overrides)
    return Settings(_env_file=None, **defaults)


def test_normalize_and_format_phone_e164():
    assert normalize_phone_e164("919876543210") == "+919876543210"
    assert normalize_phone_e164("+91 98765-43210") == "+919876543210"
    assert format_phone_display("+919876543210") == "+91 98765 43210"
    assert format_phone_display("+14155550100") == "+14155550100"
    with pytest.raises(HTTPException) as exc:
        normalize_phone_e164("123")
    assert exc.value.status_code == 401


def test_verify_supabase_phone_token_accepts_confirmed_phone(monkeypatch):
    uid = uuid4()

    def fake_get(url, headers, timeout):
        assert url == "https://demo-project.supabase.co/auth/v1/user"
        assert headers["apikey"] == "sb_publishable_test_key"
        assert headers["Authorization"] == "Bearer sb-valid-token"
        return httpx.Response(
            200,
            json={
                "id": str(uid),
                "phone": "919876543210",
                "phone_confirmed_at": "2026-11-29T10:00:00Z",
            },
        )

    monkeypatch.setattr(httpx, "get", fake_get)
    verified = verify_supabase_phone_token("sb-valid-token", make_settings())
    assert verified == {"supabase_user_id": uid, "phone_e164": "+919876543210"}


@pytest.mark.parametrize(
    "status,body,expected_code",
    [
        (401, {"msg": "invalid"}, 401),
        (200, {"id": str(uuid4()), "phone": "919876543210", "phone_confirmed_at": None}, 401),
        (200, {"id": "not-a-uuid", "phone": "919876543210", "phone_confirmed_at": "2026-11-29T10:00:00Z"}, 401),
        (502, {"msg": "upstream"}, 503),
    ],
)
def test_verify_supabase_phone_token_rejects_invalid_or_unconfirmed(
    monkeypatch, status, body, expected_code
):
    monkeypatch.setattr(httpx, "get", lambda url, headers, timeout: httpx.Response(status, json=body))
    with pytest.raises(HTTPException) as exc:
        verify_supabase_phone_token("sb-token", make_settings())
    assert exc.value.status_code == expected_code


def test_verify_supabase_phone_token_requires_config():
    unconfigured = make_settings(supabase_url="", supabase_publishable_key="")
    with pytest.raises(HTTPException) as exc:
        verify_supabase_phone_token("sb-token", unconfigured)
    assert exc.value.status_code == 503
