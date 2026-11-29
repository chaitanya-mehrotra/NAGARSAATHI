# Mobile-Number Login (SMS OTP via Supabase Phone Auth)

Citizens can sign in with a mobile number and one-time SMS code via **Supabase Phone Auth**, while existing Google sign-in and staff/admin authentication remain available.

---

## 1. How It Works

1. The browser reads `supabase_url` and `supabase_publishable_key` from `GET /api/v1/auth/options` (using only the public/publishable key — never the service-role key).
2. **Send OTP:** The frontend normalizes the phone number to E.164 (defaulting to `+91`) and calls `supabase.auth.signInWithOtp({ phone })`.
3. **Verify OTP:** The user enters/pastes the 6-digit SMS code and the frontend calls `supabase.auth.verifyOtp({ phone, token, type: "sms" })`.
4. **Session Exchange:** The frontend sends the resulting Supabase `access_token` to FastAPI:
   - `POST /api/v1/auth/phone` for citizen sign-in / sign-up.
   - `POST /api/v1/auth/phone/link` (authenticated) for a signed-in Google citizen to link a phone number to their existing account so their **My Reports** stay attached.
5. FastAPI validates the token against `GET {SUPABASE_URL}/auth/v1/user` (confirming `phone_confirmed_at` is set), maps `supabase_user_id` / `phone_e164` to a NagarSaathi `users` row, and issues the existing NagarSaathi HS256 session JWT.

---

## 2. Environment Variables

Add to `.env` (never commit `.env` or secret keys):

```env
# Required for Supabase Phone Auth (safe public values)
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_...   # or legacy anon key from Project Settings → API Keys

# Optional browser build-time fallback (only needed if frontend is built without /api/v1/auth/options)
# VITE_SUPABASE_URL=https://<project-ref>.supabase.co
# VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

> Keep `SUPABASE_SERVICE_ROLE_KEY` and SMS provider credentials strictly server-side / inside the Supabase Dashboard.

---

## 3. Database Migration (`0015_phone_auth.py`)

Alembic revision `0015` adds nullable unique columns `phone_e164`, `phone_verified`, and `supabase_user_id` to `users` (which already has RLS enabled from migration `0013`).

Review [`services/api/migrations/versions/0015_phone_auth.py`](../services/api/migrations/versions/0015_phone_auth.py), then apply when ready:

```powershell
$env:PYTHONPATH="$PWD\services\api;$PWD\services\worker"
.venv\Scripts\alembic.exe upgrade head
```

---

## 4. Supabase Dashboard & SMS Provider Setup

### A. Enable Phone Auth
1. Open **Supabase Dashboard → Authentication → Providers → Phone**.
2. Toggle **Enable Phone provider** ON.
3. Toggle **Confirm phone** ON (required so `phone_confirmed_at` is populated on verification).

### B. Test Without Sending Real SMS (Recommended First)
1. In **Authentication → Providers → Phone → Test Phone Numbers and OTPs**, add test pairs, e.g.:
   ```text
   +919999999901=123456
   +919999999902=654321
   ```
2. Save. Signing in with `+91 99999 99901` and OTP `123456` verifies end-to-end against Supabase without incurring SMS charges.

### C. Real SMS Provider Setup (India `+91` / Production)
1. In **Authentication → Providers → Phone → SMS Provider**, choose a supported provider (**Twilio**, **MessageBird**, **Vonage**, or **Textlocal**).
2. Enter the provider's Account SID / Auth Token / Messaging Service SID (or API key + Sender ID) inside Supabase Dashboard — **do not put SMS provider secrets in the frontend or `.env`**.
3. For India (`+91`) DLT compliance, register your Entity ID, Sender ID (Header), and OTP SMS template on a DLT portal (e.g. Jio/Airtel/Vilpower) and configure the approved template in **Authentication → Providers → Phone → SMS Message** (must include `{{ .Code }}`).
4. Under **Authentication → Rate Limits**, review **SMS OTP** limits (default is 30/hour per project and 60s per phone; the UI enforces a 30s client-side resend cooldown and surfaces Supabase 429 rate-limit responses clearly).
