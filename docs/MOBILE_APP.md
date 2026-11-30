# NagarSaathi mobile app (citizens and field workers)

NagarSaathi has three user interfaces:

| Interface | Who | Where |
|---|---|---|
| Admin dashboard | Office staff (admin, reviewer) | `apps/web`, in a browser |
| Citizen app | Anyone who reports problems | `apps/mobile`, Android APK |
| Field worker app | Workers who fix assigned problems | `apps/mobile`, same APK |

The citizen and worker apps are one Android app. The app shows the citizen screens or the worker screens based on the role of the account that signs in.

The app is React + Vite, packaged with [Capacitor](https://capacitorjs.com/) so it gets the phone's camera and GPS. Phone OTP sign-in is shared with the web app through `packages/shared`.

## What each role sees

**Citizen** (bottom tabs)

- **Report**: choose the problem type, take or choose a photo (checked for AI generation as it uploads), set the location with GPS or by tapping the map, add a landmark and description, then submit.
- **My complaints**: your complaints and their status. Open one to see its photo, map and progress timeline.
- **Nearby**: open problems within 2 km of you, with a "Me too" upvote.
- **Profile**: reputation, language (English / ಕನ್ನಡ), sign out.

**Field worker** (bottom tabs)

- **Tasks**: tasks the admin assigned to you, with priority, due time and overdue flag.
- **Task detail**: map with your distance from the issue, **Directions** (opens Google Maps), issue summary with every citizen report and photo, history, and the actions:
  - **Start work** (assigned to in progress)
  - **Report a problem** (sends a blocker note to the office; the status stays the same)
  - **Mark as completed**: the checklist for that category, 1 to 3 completion photos (camera or gallery), notes, and automatic GPS. Submitting sends the task for verification.
- **Completed**: tasks the office has verified.
- **Profile**: name, phone, areas, team, totals (to start, in progress, awaiting check, completed, sent back, average time to fix), language and sign-out.

**Admin dashboard additions**

- **Field Workers** page: add a worker by name and mobile number, see each worker's open and completed tasks, and deactivate or reactivate a worker.
- **Field work** panel in a complaint's drawer: assign the issue to a worker (with an optional team), and review a submitted repair: notes, photos, checklist answers and how far from the issue the photos were taken. Then **Verify repair** or **Send back**. Each action needs a note, which goes into the audit trail.

## How the data is kept for the audit trail and reports

Every worker action goes through `POST /api/v1/work/{issue_id}` and is written to `issue_events` and `audit_events`, so it shows in the History panel and on the Audit Log page.

A submitted repair is stored in `resolution_records` with:

- `checklist`: the worker's answers, keyed by item code
- `evidence_media_ids`: the completion photos
- `completion_point`, `completion_accuracy_m`: where the phone was
- `distance_from_issue_m`: distance from the issue; more than 150 m is flagged to the reviewer
- `device_captured_at`: when the first photo was taken

Migration `0020_field_work` adds these columns. Adding and deactivating workers is also written to `audit_events`.

The checklists live in `services/api/app/domain/checklists.py`. Required items must be ticked before a repair can be submitted.

## New and changed API endpoints

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/work?scope=active\|done` | Worker's tasks, with area, headline, address and due time |
| `GET /api/v1/work/me` | Worker profile and totals |
| `GET /api/v1/work/{id}` | Task detail: citizen reports and photos (never who reported), checklist, repairs, history |
| `POST /api/v1/work/{id}` | Now also takes `action: "blocked"`, plus `checklist`, `location` and `captured_at` for `submit_repair` |
| `GET/POST /api/v1/admin/workers`, `PATCH /api/v1/admin/workers/{id}` | List, add, deactivate field workers |
| `GET /api/v1/complaints/{id}` | Staff now also get a `work` block (assignment and repair evidence) |
| `POST /api/v1/auth/demo-login` | `account_type: "worker"` signs in as a demo field worker |
| `POST /api/v1/auth/phone` | Field workers (operator role) can now sign in with phone OTP |
| `GET /api/v1/media/{id}/content` | The worker assigned to an issue can see that issue's citizen photos |

## Adding a field worker

1. In the admin dashboard, open **Field Workers** and add the worker's name and mobile number.
2. The worker installs the APK and signs in with that number. The phone OTP matches the account, and the app opens on the worker screens.
3. Assign issues to them from a complaint's **Field work** panel.

A number that already belongs to a citizen account becomes a worker account. Staff numbers are refused.

## Running it

Apply the migration first (once per database):

```bash
.venv/Scripts/python.exe -m alembic upgrade head
```

### In a browser (fastest, use this most of the time)

Start the API as in [RUN_LOCALLY.md](RUN_LOCALLY.md), then:

```bash
npm run dev:mobile          # http://127.0.0.1:5175, proxies /api to 127.0.0.1:8000
```

On a desktop browser the app is shown at phone width. The camera falls back to a file picker and GPS uses the browser's location.

### Tests

```bash
npm run test:mobile         # mobile app (Vitest)
npm run typecheck:mobile
.venv/Scripts/python.exe -m pytest services/api/tests/unit/test_field_work.py
.venv/Scripts/python.exe -m pytest services/api/tests/integration/test_field_work.py services/api/tests/integration/test_work.py   # needs the local test database
```

### On an Android phone or emulator

One-time setup: install [Android Studio](https://developer.android.com/studio), which includes the Android SDK and a JDK. Capacitor 9 needs JDK 21. Point `JAVA_HOME` at Android Studio's bundled JBR, or install JDK 21.

1. The phone must be able to reach the API:
   - Emulator: your PC is `http://10.0.2.2:8000`.
   - Real phone on the same Wi-Fi: `http://<your PC's Wi-Fi IP>:8000`. Run the API with `--host 0.0.0.0`.
   - Or use a public HTTPS tunnel address.

   Either build with `VITE_API_BASE_URL=<address>` in `apps/mobile/.env`, or set it in the app: on the sign-in screen tap **Server address**.
2. Build and run:

   ```bash
   npm run android:run --workspace @nagarsaathi/mobile     # build, sync, install on the running emulator or USB phone
   npm run android:open --workspace @nagarsaathi/mobile    # or open the project in Android Studio
   ```
3. Debug the app in desktop Chrome at `chrome://inspect`. You get the console, network and elements panels for the app running on the phone.

### Building an APK to share

```bash
npm run android:sync --workspace @nagarsaathi/mobile
cd apps/mobile/android
./gradlew assembleDebug        # → app/build/outputs/apk/debug/app-debug.apk
```

The debug APK can be sideloaded for demos. For a release build, set up a signing key in Android Studio (**Build → Generate Signed App Bundle / APK**). Also turn off plain-HTTP traffic: set `server.cleartext` to `false` in `capacitor.config.ts`, and serve the API over HTTPS.

## Notes and limits

- The phone app needs a connection; there's no offline queue yet. If an upload fails, retake or re-add the photo.
- Citizens can't see other citizens' photos in **Nearby**. That's the existing photo privacy rule.
- The Kannada text in the app was written without a native speaker's review. Please have someone check it.
