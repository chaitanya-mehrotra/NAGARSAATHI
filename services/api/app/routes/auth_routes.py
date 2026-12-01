"""Authentication routes for NAGARSAATHI V2 — Phone OTP (Supabase), Google Sign-In & Session Management."""

import hashlib
import re
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any
from uuid import UUID, uuid4

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import Connection, text

from app.auth import create_access_token, load_actor
from app.domain.assignment import DEMO_WORKERS_BY_KEY, demo_worker_specs_public, ensure_demo_workers
from app.domain.enums import Role
from app.domain.reputation import (
    DEFAULT_REPUTATION,
    get_user_reputation_history,
    reputation_tier,
)
from app.domain.report_status import DISPLAY_STATUS_SQL, DISPLAY_STATUSES, REPORT_WITH_ISSUE_SQL
from app.intake_schemas import Actor
from app.schemas import Contract
from app.settings import Settings

router = APIRouter(prefix="/api/v1", tags=["Authentication & Google Accounts"])
compat_router = APIRouter(tags=["Frontend Compatibility"])
bearer = HTTPBearer(auto_error=False)


def authenticated(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> Actor:
    if credentials is None or len(credentials.credentials) > 8192:
        raise HTTPException(401, "A bearer identity token is required")
    subject = request.app.state.tokens.subject(credentials.credentials)
    with request.app.state.engine.connect() as connection:
        return load_actor(connection, subject, request.app.state.settings.app_mode in {"demo", "test"})


CurrentActor = Annotated[Actor, Depends(authenticated)]


class GoogleAuthRequest(BaseModel):
    credential: str | None = Field(default=None, max_length=8192)  # Google ID token


class PhoneAuthRequest(BaseModel):
    access_token: str = Field(min_length=10, max_length=8192)  # Supabase access token (never logged)


class UserProfile(Contract):
    id: UUID
    name: str
    email: str | None = None
    phone: str | None = None
    role: str
    reputation_points: int = DEFAULT_REPUTATION
    reputation_tier: str = "good"
    created_at: datetime


class AuthResponse(Contract):
    access_token: str
    token_type: str = "Bearer"
    user: UserProfile


E164_PATTERN = re.compile(r"^\+[1-9]\d{7,14}$")


def normalize_email(email: str) -> str:
    return email.strip().lower()


def normalize_phone_e164(raw: str) -> str:
    """Normalize a phone string returned by Supabase Auth into strict E.164 (+<digits>)."""
    cleaned = re.sub(r"[\s\-()]+", "", raw.strip())
    if cleaned and not cleaned.startswith("+"):
        cleaned = "+" + cleaned
    if not E164_PATTERN.fullmatch(cleaned):
        raise HTTPException(401, "Verified phone number is not in a valid E.164 format")
    return cleaned


def format_phone_display(phone_e164: str) -> str:
    """Readable display name for phone-only citizen accounts (e.g. +91 98765 43210)."""
    if phone_e164.startswith("+91") and len(phone_e164) == 13:
        return f"+91 {phone_e164[3:8]} {phone_e164[8:]}"
    return phone_e164


def phone_auth_configured(settings: Settings) -> bool:
    return bool(settings.supabase_url.startswith("https://") and settings.supabase_publishable_key.strip())


def _phone_columns_ready(connection: Connection) -> bool:
    return bool(
        connection.execute(
            text("""
                SELECT EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'phone_e164'
                )
            """)
        ).scalar_one()
    )


def _reputation_column_ready(connection: Connection) -> bool:
    return bool(
        connection.execute(
            text("""
                SELECT EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'reputation_points'
                )
            """)
        ).scalar_one()
    )


def verify_supabase_phone_token(access_token: str, settings: Settings) -> dict[str, Any]:
    """Validate a Supabase access token against the configured Supabase project and confirm verified phone."""
    if not phone_auth_configured(settings):
        raise HTTPException(503, "Phone sign-in is not configured (set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY)")
    url = f"{settings.supabase_url.rstrip('/')}/auth/v1/user"
    headers = {
        "apikey": settings.supabase_publishable_key.strip(),
        "Authorization": f"Bearer {access_token}",
    }
    try:
        response = httpx.get(url, headers=headers, timeout=10.0)
    except httpx.HTTPError as err:
        raise HTTPException(503, "Phone verification service is temporarily unavailable") from err

    if response.status_code in {401, 403}:
        raise HTTPException(401, "Phone verification session is invalid or expired")
    if response.status_code >= 500:
        raise HTTPException(503, "Phone verification service is temporarily unavailable")
    if response.status_code != 200:
        raise HTTPException(401, "Phone verification could not be confirmed")

    try:
        data = response.json()
    except ValueError as err:
        raise HTTPException(503, "Phone verification returned an unreadable response") from err

    raw_id = data.get("id")
    raw_phone = data.get("phone")
    phone_confirmed_at = data.get("phone_confirmed_at")
    if not isinstance(raw_id, str) or not isinstance(raw_phone, str) or not phone_confirmed_at:
        raise HTTPException(401, "A verified phone number is required")
    try:
        supabase_user_id = UUID(raw_id)
    except ValueError as err:
        raise HTTPException(401, "Invalid phone identity") from err

    phone_e164 = normalize_phone_e164(raw_phone)
    return {
        "supabase_user_id": supabase_user_id,
        "phone_e164": phone_e164,
    }


def demo_enabled(request: Request) -> bool:
    return request.app.state.settings.app_mode in {"demo", "test"}


def verify_google_credential(credential: str, audience: str) -> dict[str, str]:
    """Verify signature, audience, issuer and expiry of a Google ID token."""
    try:
        from google.auth.transport import requests as google_requests
        from google.oauth2 import id_token
    except ImportError as err:
        raise HTTPException(503, "Install google-auth to enable Google sign-in") from err
    try:
        claims = id_token.verify_oauth2_token(credential, google_requests.Request(), audience)
    except ValueError as err:
        raise HTTPException(401, "Google sign-in could not be verified") from err
    except Exception as err:
        raise HTTPException(503, "Google sign-in is temporarily unavailable") from err
    if claims.get("iss") not in {"accounts.google.com", "https://accounts.google.com"}:
        raise HTTPException(401, "Google token issuer is not trusted")
    if claims.get("email_verified") is not True or not isinstance(claims.get("email"), str):
        raise HTTPException(401, "A verified Google email address is required")
    email = normalize_email(claims["email"])
    name = str(claims.get("name") or email.split("@")[0]).strip()[:100] or "Citizen"
    return {
        "email": email,
        "name": name,
        "sub": f"google:{claims['sub']}",
        "nonce": str(claims.get("nonce") or ""),
    }


def nonce_hash(nonce: str) -> str:
    return hashlib.sha256(nonce.encode("utf-8")).hexdigest()


@router.post("/auth/google/challenge")
@compat_router.post("/auth/google/challenge")
def google_challenge(request: Request) -> dict[str, str]:
    """Issue a one-use nonce (valid 5 minutes) that the Google ID token must carry back."""
    if not request.app.state.settings.google_client_id:
        raise HTTPException(503, "Google sign-in is not configured (set GOOGLE_CLIENT_ID)")
    nonce = secrets.token_urlsafe(32)
    with request.app.state.engine.begin() as connection:
        connection.execute(text("DELETE FROM google_challenges WHERE expires_at<=now()"))
        connection.execute(
            text(
                "INSERT INTO google_challenges (nonce_hash, expires_at) "
                "VALUES (:hash, now() + interval '5 minutes')"
            ),
            {"hash": nonce_hash(nonce)},
        )
    return {"nonce": nonce}


@router.get("/auth/options")
@compat_router.get("/auth/options")
def auth_options(request: Request) -> dict[str, Any]:
    settings = request.app.state.settings
    phone_enabled = phone_auth_configured(settings)
    is_demo = demo_enabled(request)
    return {
        "google_client_id": settings.google_client_id or None,
        "demo_enabled": is_demo,
        "demo_workers": demo_worker_specs_public() if is_demo else [],
        "phone_auth_enabled": phone_enabled,
        "supabase_url": settings.supabase_url.rstrip("/") if phone_enabled else None,
        "supabase_publishable_key": settings.supabase_publishable_key.strip() if phone_enabled else None,
    }


@router.post("/auth/phone", response_model=AuthResponse)
@compat_router.post("/auth/phone", response_model=AuthResponse)
def phone_sign_in(body: PhoneAuthRequest, request: Request) -> AuthResponse:
    """Citizen sign-in or sign-up via Supabase Phone OTP access token."""
    settings = request.app.state.settings
    verified = verify_supabase_phone_token(body.access_token, settings)
    sb_uid: UUID = verified["supabase_user_id"]
    phone_e164: str = verified["phone_e164"]

    with request.app.state.engine.begin() as connection:
        if not _phone_columns_ready(connection):
            raise HTTPException(503, "Phone sign-in database migration has not been applied yet")

        rep_col = (
            "reputation_points"
            if _reputation_column_ready(connection)
            else f"{DEFAULT_REPUTATION} AS reputation_points"
        )
        user = connection.execute(
            text(f"""
                SELECT id, auth_subject, display_name, email, phone_e164, supabase_user_id,
                       COALESCE(role, 'citizen') AS user_role, {rep_col}, created_at, active
                FROM users
                WHERE supabase_user_id = :sb_uid OR phone_e164 = :phone
                ORDER BY (supabase_user_id = :sb_uid) DESC
                LIMIT 1
            """),
            {"sb_uid": sb_uid, "phone": phone_e164},
        ).mappings().first()

        if user:
            if not user["active"]:
                raise HTTPException(403, "Account has been deactivated. Contact administration.")
            if user["user_role"] not in {"citizen", "operator"}:
                raise HTTPException(403, "Staff accounts cannot sign in with phone OTP")
            user_id = user["id"]
            user_role = user["user_role"]
            auth_sub = user["auth_subject"]
            name = user["display_name"]
            email = user["email"]
            rep_points = int(user["reputation_points"])
            created_at = user["created_at"]
            connection.execute(
                text("""
                    UPDATE users
                    SET supabase_user_id = :sb_uid, phone_e164 = :phone, phone_verified = true
                    WHERE id = :id
                """),
                {"sb_uid": sb_uid, "phone": phone_e164, "id": user_id},
            )
        else:
            user_id = uuid4()
            user_role = "citizen"
            auth_sub = f"phone:{sb_uid}"
            name = format_phone_display(phone_e164)
            email = None
            rep_points = DEFAULT_REPUTATION
            created_at = datetime.now(UTC)
            connection.execute(
                text("""
                    INSERT INTO users (
                        id, auth_subject, display_name, email, role,
                        email_verified, phone_e164, phone_verified, supabase_user_id, active
                    )
                    VALUES (
                        :id, :sub, :name, NULL, 'citizen',
                        false, :phone, true, :sb_uid, true
                    )
                """),
                {"id": user_id, "sub": auth_sub, "name": name, "phone": phone_e164, "sb_uid": sb_uid},
            )
            connection.execute(
                text("INSERT INTO user_roles (user_id, role) VALUES (:user_id, 'citizen')"),
                {"user_id": user_id},
            )

    token = create_access_token(
        subject=auth_sub,
        secret=settings.jwt_secret,
        email=email,
        role=user_role,
        expires_delta=timedelta(hours=settings.session_expire_hours),
    )
    return AuthResponse(
        access_token=token,
        user=UserProfile(
            id=user_id,
            name=name,
            email=email,
            phone=phone_e164,
            role=user_role,
            reputation_points=rep_points,
            reputation_tier=reputation_tier(rep_points),
            created_at=created_at,
        ),
    )


@router.post("/auth/phone/link", response_model=UserProfile)
@compat_router.post("/auth/phone/link", response_model=UserProfile)
def link_phone_to_account(
    body: PhoneAuthRequest,
    request: Request,
    actor: CurrentActor,
) -> UserProfile:
    """Link a verified Supabase phone identity to the currently signed-in citizen account."""
    settings = request.app.state.settings
    verified = verify_supabase_phone_token(body.access_token, settings)
    sb_uid: UUID = verified["supabase_user_id"]
    phone_e164: str = verified["phone_e164"]

    with request.app.state.engine.begin() as connection:
        if not _phone_columns_ready(connection):
            raise HTTPException(503, "Phone sign-in database migration has not been applied yet")

        rep_col = (
            "reputation_points"
            if _reputation_column_ready(connection)
            else f"{DEFAULT_REPUTATION} AS reputation_points"
        )
        current = connection.execute(
            text(f"""
                SELECT id, display_name, email, phone_e164, supabase_user_id,
                       COALESCE(role, 'citizen') AS user_role, {rep_col}, created_at, active
                FROM users WHERE id = :id FOR UPDATE
            """),
            {"id": actor.id},
        ).mappings().one()

        if not current["active"]:
            raise HTTPException(403, "Account has been deactivated. Contact administration.")
        if current["user_role"] != "citizen":
            raise HTTPException(403, "Staff accounts cannot link a citizen phone number")

        conflict = connection.execute(
            text("""
                SELECT id FROM users
                WHERE id <> :current_id
                  AND (supabase_user_id = :sb_uid OR phone_e164 = :phone)
                LIMIT 1
            """),
            {"current_id": actor.id, "sb_uid": sb_uid, "phone": phone_e164},
        ).scalar_one_or_none()
        if conflict is not None:
            raise HTTPException(
                409,
                "This phone number is already linked to another NagarSaathi account.",
            )

        # Safe and idempotent on retry for the same account
        if current["phone_e164"] != phone_e164 or current["supabase_user_id"] != sb_uid:
            connection.execute(
                text("""
                    UPDATE users
                    SET phone_e164 = :phone, phone_verified = true, supabase_user_id = :sb_uid
                    WHERE id = :id
                """),
                {"phone": phone_e164, "sb_uid": sb_uid, "id": actor.id},
            )

        return UserProfile(
            id=current["id"],
            name=current["display_name"],
            email=current["email"],
            phone=phone_e164,
            role=current["user_role"],
            reputation_points=int(current["reputation_points"]),
            reputation_tier=reputation_tier(int(current["reputation_points"])),
            created_at=current["created_at"],
        )


@router.post("/auth/google", response_model=AuthResponse)
@compat_router.post("/auth/google", response_model=AuthResponse)
def google_sign_in(body: GoogleAuthRequest, request: Request) -> AuthResponse:
    """Citizen sign-in. Only a Google-signed ID token is accepted; never a bare email."""
    audience = request.app.state.settings.google_client_id
    if not audience:
        raise HTTPException(503, "Google sign-in is not configured (set GOOGLE_CLIENT_ID)")
    if not body.credential:
        raise HTTPException(400, "A Google credential is required")
    google_data = verify_google_credential(body.credential, audience)
    email = google_data["email"]
    name = google_data["name"]
    auth_sub = google_data["sub"]

    if not google_data["nonce"]:
        raise HTTPException(401, "Google sign-in challenge is missing")

    with request.app.state.engine.begin() as connection:
        consumed = connection.execute(
            text(
                "DELETE FROM google_challenges WHERE nonce_hash=:hash AND expires_at>now() "
                "RETURNING nonce_hash"
            ),
            {"hash": nonce_hash(google_data["nonce"])},
        ).scalar_one_or_none()
        if consumed is None:
            raise HTTPException(401, "Google sign-in expired or was already used. Try again")
        has_phone = _phone_columns_ready(connection)
        phone_col = "phone_e164" if has_phone else "NULL::text AS phone_e164"
        rep_col = (
            "reputation_points"
            if _reputation_column_ready(connection)
            else f"{DEFAULT_REPUTATION} AS reputation_points"
        )
        user = connection.execute(
            text(f"""
                SELECT id, auth_subject, display_name, email, {phone_col}, COALESCE(role, 'citizen') as user_role, {rep_col}, created_at, active
                FROM users WHERE auth_subject=:sub OR email=:email
            """),
            {"sub": auth_sub, "email": email},
        ).mappings().first()

        user_phone: str | None = None
        rep_points = DEFAULT_REPUTATION
        if user:
            if not user["active"]:
                raise HTTPException(403, "Account has been deactivated. Contact administration.")
            if user["user_role"] != "citizen":
                raise HTTPException(403, "Staff accounts cannot sign in with Google")
            user_id = user["id"]
            user_role = user["user_role"]
            created_at = user["created_at"]
            name = user["display_name"]
            user_phone = user["phone_e164"]
            rep_points = int(user["reputation_points"])
            connection.execute(
                text("UPDATE users SET auth_subject=:sub, email_verified=true WHERE id=:id"),
                {"sub": auth_sub, "id": user_id},
            )
        else:
            user_id = uuid4()
            user_role = "citizen"
            created_at = datetime.now(UTC)
            connection.execute(
                text("""
                    INSERT INTO users (id, auth_subject, display_name, email, role, email_verified, active)
                    VALUES (:id, :sub, :name, :email, 'citizen', true, true)
                """),
                {"id": user_id, "sub": auth_sub, "name": name, "email": email},
            )
            connection.execute(
                text("INSERT INTO user_roles (user_id, role) VALUES (:user_id, 'citizen')"),
                {"user_id": user_id},
            )

    token = create_access_token(
        subject=auth_sub,
        secret=request.app.state.settings.jwt_secret,
        email=email,
        role=user_role,
        expires_delta=timedelta(hours=request.app.state.settings.session_expire_hours),
    )
    user_profile = UserProfile(
        id=user_id,
        name=name,
        email=email,
        phone=user_phone,
        role=user_role,
        reputation_points=rep_points,
        reputation_tier=reputation_tier(rep_points),
        created_at=created_at,
    )
    return AuthResponse(access_token=token, user=user_profile)


class DemoLoginRequest(BaseModel):
    account_type: str = Field(
        default="admin",
        description="'admin', 'citizen', 'worker', or 'worker:<specialty_key>'",
    )


class StandardLoginRequest(BaseModel):
    email: EmailStr
    password: str | None = None


@router.post("/auth/demo-login", response_model=AuthResponse)
@compat_router.post("/auth/demo-login", response_model=AuthResponse)
def demo_login(body: DemoLoginRequest, request: Request) -> AuthResponse:
    """One-click demo authentication; exists only when APP_MODE is demo/test."""
    if not demo_enabled(request):
        raise HTTPException(404, "Not found")
    kind = body.account_type.strip().lower()
    if kind in {"admin", "nigam", "reviewer"}:
        email = "admin@nagarsaathi.gov.in"
        name = "Nagar Saathi Administrator"
        role = "admin"
        auth_sub = "demo:admin"
    elif kind == "worker" or kind.startswith("worker:"):
        worker_key = kind.split(":", 1)[1] if ":" in kind else "pothole_1"
        spec = DEMO_WORKERS_BY_KEY.get(worker_key)
        if spec is None:
            raise HTTPException(422, "Unknown demo worker account")
        email = spec.email
        name = spec.name
        role = "operator"
        auth_sub = spec.auth_subject
    else:
        email = "citizen@gmail.com"
        name = "Citizen Saathi"
        role = "citizen"
        auth_sub = "demo:citizen"

    with request.app.state.engine.begin() as connection:
        if role in {"admin", "operator"} and request.app.state.settings.app_mode == "demo":
            ensure_demo_workers(connection)
        rep_col = (
            "reputation_points"
            if _reputation_column_ready(connection)
            else f"{DEFAULT_REPUTATION} AS reputation_points"
        )
        user = connection.execute(
            text(
                f"SELECT id, auth_subject, display_name, email, COALESCE(role, 'citizen') as user_role, {rep_col}, created_at, active FROM users WHERE auth_subject=:sub OR email=:email ORDER BY (auth_subject=:sub) DESC LIMIT 1"
            ),
            {"sub": auth_sub, "email": email},
        ).mappings().one_or_none()

        rep_points = DEFAULT_REPUTATION
        if user:
            user_id = user["id"]
            user_role = role
            rep_points = int(user["reputation_points"])
            created_at = user["created_at"]
            connection.execute(
                text("UPDATE users SET auth_subject=:sub, role=:role, active=true WHERE id=:id"),
                {"sub": auth_sub, "role": role, "id": user_id},
            )
            # Ensure appropriate role grant in user_roles
            connection.execute(
                text("DELETE FROM user_roles WHERE user_id=:id"),
                {"id": user_id},
            )
            connection.execute(
                text("INSERT INTO user_roles (user_id, role) VALUES (:id, :role)"),
                {"id": user_id, "role": role},
            )
        else:
            user_id = uuid4()
            user_role = role
            created_at = datetime.now(UTC)
            connection.execute(
                text("""
                    INSERT INTO users (id, auth_subject, display_name, email, role, email_verified, active)
                    VALUES (:id, :sub, :name, :email, :role, true, true)
                """),
                {"id": user_id, "sub": auth_sub, "name": name, "email": email, "role": role},
            )
            connection.execute(
                text("INSERT INTO user_roles (user_id, role) VALUES (:id, :role)"),
                {"id": user_id, "role": role},
            )

    token = create_access_token(
        subject=auth_sub,
        secret=request.app.state.settings.jwt_secret,
        email=email,
        role=user_role,
    )
    user_profile = UserProfile(
        id=user_id,
        name=name,
        email=email,
        role=user_role,
        reputation_points=rep_points,
        reputation_tier=reputation_tier(rep_points),
        created_at=created_at,
    )
    return AuthResponse(access_token=token, user=user_profile)


@router.post("/auth/login", response_model=AuthResponse)
@compat_router.post("/auth/login", response_model=AuthResponse)
def standard_login(body: StandardLoginRequest, request: Request) -> AuthResponse:
    """Password sign-in is not implemented; only the two fixed demo accounts, demo mode only."""
    if not demo_enabled(request):
        raise HTTPException(401, "Password sign-in is not enabled. Use Google sign-in.")
    email = normalize_email(body.email)
    if email == "admin@nagarsaathi.gov.in":
        return demo_login(DemoLoginRequest(account_type="admin"), request)
    if email == "citizen@gmail.com":
        return demo_login(DemoLoginRequest(account_type="citizen"), request)
    raise HTTPException(401, "Unknown demo account")


@router.get("/auth/me", response_model=UserProfile)
@compat_router.get("/auth/me", response_model=UserProfile)
def auth_me(actor: CurrentActor, request: Request) -> UserProfile:
    with request.app.state.engine.connect() as connection:
        has_phone = _phone_columns_ready(connection)
        phone_col = "phone_e164" if has_phone else "NULL::text AS phone_e164"
        rep_col = (
            "reputation_points"
            if _reputation_column_ready(connection)
            else f"{DEFAULT_REPUTATION} AS reputation_points"
        )
        user = connection.execute(
            text(f"SELECT id, display_name, email, {phone_col}, COALESCE(role, 'citizen') as user_role, {rep_col}, created_at FROM users WHERE id=:id"),
            {"id": actor.id},
        ).mappings().one()

    rep_points = int(user["reputation_points"])
    return UserProfile(
        id=user["id"],
        name=user["display_name"],
        email=user["email"],
        phone=user["phone_e164"],
        role=user["user_role"],
        reputation_points=rep_points,
        reputation_tier=reputation_tier(rep_points),
        created_at=user["created_at"],
    )


@router.get("/auth/me/reputation")
@compat_router.get("/auth/me/reputation")
def auth_me_reputation(actor: CurrentActor, request: Request) -> dict[str, Any]:
    with request.app.state.engine.connect() as connection:
        if not _reputation_column_ready(connection):
            return {
                "reputation_points": DEFAULT_REPUTATION,
                "reputation_tier": "good",
                "priority_multiplier": 1.0,
                "events": [],
            }
        return get_user_reputation_history(connection, actor.id)


@router.post("/auth/logout")
@compat_router.post("/auth/logout")
def logout() -> dict[str, str]:
    return {"status": "ok", "message": "Signed out"}


@compat_router.get("/metrics")
@router.get("/metrics")
def get_metrics(request: Request) -> dict[str, Any]:
    """Returns aggregated platform metrics for overview counters."""
    with request.app.state.engine.connect() as connection:
        counts = connection.execute(text("""
            SELECT
                COUNT(*) FILTER (WHERE deleted_at IS NULL) as total_reports,
                COUNT(*) FILTER (WHERE deleted_at IS NULL AND state='admitted') as admitted_reports,
                COUNT(*) FILTER (WHERE deleted_at IS NULL AND state='rejected') as rejected_reports,
                COUNT(*) FILTER (WHERE deleted_at IS NULL AND state='awaiting_review') as pending_reports,
                COUNT(*) FILTER (WHERE deleted_at IS NULL AND is_suspicious = true) as suspicious_reports
            FROM reports
        """)).mappings().one()

        issue_counts = connection.execute(text("""
            SELECT
                COUNT(*) as total_issues,
                COUNT(*) FILTER (WHERE status='resolved') as resolved_issues,
                COUNT(*) FILTER (WHERE status IN ('open', 'assigned', 'in_progress', 'resolution_pending')) as active_issues
            FROM issues
        """)).mappings().one()

        category_counts = connection.execute(text("""
            SELECT claimed_category, COUNT(*) as count
            FROM reports WHERE deleted_at IS NULL
            GROUP BY claimed_category
        """)).mappings().all()

        # Same status rule as the complaints list, so a counter and its filter agree.
        stage_rows = connection.execute(text(f"""
            SELECT {DISPLAY_STATUS_SQL} AS stage, COUNT(*) AS count
            FROM {REPORT_WITH_ISSUE_SQL}
            WHERE r.deleted_at IS NULL
            GROUP BY 1
        """)).mappings().all()
        stages = dict.fromkeys(DISPLAY_STATUSES, 0) | {row["stage"]: row["count"] for row in stage_rows}

    return {
        "reports": {
            "total": counts["total_reports"],
            "admitted": counts["admitted_reports"],
            "rejected": counts["rejected_reports"],
            "pending": counts["pending_reports"],
            "suspicious": counts["suspicious_reports"],
        },
        "issues": {
            "total": issue_counts["total_issues"],
            "resolved": issue_counts["resolved_issues"],
            "active": issue_counts["active_issues"],
        },
        "categories": {row["claimed_category"]: row["count"] for row in category_counts},
        "stages": stages,
    }
