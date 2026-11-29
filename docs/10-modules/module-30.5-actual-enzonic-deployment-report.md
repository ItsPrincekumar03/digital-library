# MODULE 30.5 — ACTUAL ENZONIC PRODUCTION DEPLOYMENT REPORT

**Project:** Digital Library — V1 Launch Release  
**Repository:** https://github.com/ItsPrincekumar03/digital-library  
**Project Directory:** `D:\Projects\digital-library`  
**Current Branch:** `main` (commit `c9b36aa`)  
**Deployment Platform Target:** Enzonic Standalone Node.js Hosting (`https://panel.enzonic.com/`)  
**Managed Database Target:** Enzonic Managed MySQL 8.4 (`https://databases.enzonic.com/`)  
**Architecture:** Monolithic Node.js, Express.js 5.x, MySQL 8.x, HTML5, CSS3, Vanilla JavaScript  
**Execution Date:** 2026-11-12  
**Final Status:** **PASS — GOOGLE SIGN-IN SECURITY HARDENED & LOCALLY VERIFIED (READY FOR OWNER PROVISIONING)**  
**Provisioning Guide:** [`docs/deployment/ENZONIC-OWNER-PROVISIONING-CHECKLIST.md`](file:///D:/Projects/digital-library/docs/deployment/ENZONIC-OWNER-PROVISIONING-CHECKLIST.md)

---

## 1. Executive Summary & Acceptance Status

This report documents the completion of all pre-deployment engineering phases, consistency audits, security defect remediations, and Module 30.5.5 Google Sign-In security hardening and automated test verification for Digital Library V1.

### Final Acceptance Status: **PASS — GOOGLE SIGN-IN LOCALLY VERIFIED**

- **Local Regression & Consistency Suite:** **100% COMPLETE & PASSING (257/257 automated test assertions passed across 9 test suites)**.
- **Google Sign-In Hardened:** Replaced tokeninfo verification with official `google-auth-library` (`OAuth2Client.verifyIdToken()`). Implemented GIS double-submit CSRF cookie protection (`g_csrf_token`), audience validation, issuer validation, expiry checks, and verified email enforcement.
- **Graceful Unconfigured Handling:** Added `GET /api/auth/config` so the frontend fetches `googleClientId` safely on page load without exposing secrets. If `GOOGLE_CLIENT_ID` is unset, the login page hides the Google Sign-In button gracefully without impacting standard email/password authentication.
- **Account Linking & Role Enforcement:** Google sign-in matches by `google_sub` or normalized email address. New Google accounts are strictly assigned the `USER` role (never `ADMIN`) and have `password_hash = NULL`. Email/password login attempts against Google-only accounts return HTTP 401 cleanly rather than throwing unhandled server errors.
- **Database Migration 024 & Deploy Schema Parity:** Validated `database/migrations/024_add_google_sub_to_users.sql`, updated `backend/scripts/migrate.js` to ensure idempotent application on `digital_library_test`, and aligned `deploy/production-schema.sql` (nullable `password_hash`, `google_sub VARCHAR(255) NULL`, and `uq_users_google_sub UNIQUE` constraint).
- **Revocation Persistence Across Process Restart:** Verified using a freshly spawned Node.js process simulating a complete server restart. Logged-out tokens remain rejected with HTTP 401 because revocation records are persisted in MySQL (`revoked_tokens` table) by SHA-256 hash.
- **Fail-Closed Security Verified:** When database connectivity is interrupted during token revocation or user lookup, `auth.middleware.js` fails closed, returning HTTP 503 (`SERVICE_UNAVAILABLE`). No protected private or administrative endpoints can be accessed during database outages.
- **Independent Cleanup Verified:** `tokenBlacklist.purgeExpired()` safely deletes expired revocation records while leaving all active revocation records untouched.
- **JWT Collision Defect Remediated:** Same-second collisions prevented via cryptographically random UUID v4 `jti` and explicit `token_type: 'access'` claim. Immediate logout/login operates cleanly without artificial delays.
- **TTS Settings Reconciled:** TTS rate is confirmed at `0.5×` to `3.0×` (step `0.25`, default `1.0×`). TTS pitch is reconciled to the truthful supported range of the native Web Speech API at `0.5` to `2.0` (step `0.25`, default `1.0`).
- **Production Artifact Verification:** `deploy/production-schema.sql` creates 19 tables, 4 roles, 28 foreign keys, and 58 indexes on a clean empty database with zero hardcoded schema names.
- **Admin Bootstrap Verification:** `backend/scripts/bootstrap-admin.js` provisions initial administrators with bcrypt hashing, rejects duplicates idempotently, and does not log secrets.
- **Provider Boundary:** Enzonic does not offer a headless CLI or machine-stored API keys. Provisioning hosting and managed database instances requires an authenticated session in the Enzonic web dashboards. Per Mandatory Safety Rules, no credentials or billing details were requested or fabricated. The owner must perform the initial resource creation directly through Enzonic's authenticated web dashboards following the owner checklist. Actual deployment remains incomplete until Enzonic resources are provisioned and the live website passes production verification.

---

## 2. Google Sign-In Security Architecture & Hardening (Module 30.5.5)

### Architectural Audit
1. **Google Auth Library Verification:**
   - In `backend/src/controllers/auth.controller.js`, token verification uses `new OAuth2Client(googleClientId).verifyIdToken({ idToken: credential, audience: googleClientId })`.
   - Token payload claims verified: `aud === googleClientId`, `iss` is `accounts.google.com` or `https://accounts.google.com`, `exp > now`, `email_verified === true`, and `sub` is present.
   - Provider outages (e.g. `ENOTFOUND`, `ECONNREFUSED`, `ETIMEDOUT`) return HTTP 503 with exposed message `Google authentication service unavailable.`.
   - Invalid tokens return HTTP 401.
2. **Double-Submit CSRF Protection:**
   - When submitted via standard Google Identity Services (GIS) POST, the `g_csrf_token` cookie and `g_csrf_token` body parameter are compared. If mismatched, HTTP 403 (`Invalid Google CSRF token.`) is returned.
   - `/api/auth/google` is included in `TOKEN_SKIP_PATHS` in `backend/src/middleware/csrf.middleware.js` because authentication establishes a new session, while Origin/Referer verification remains active.
3. **Account Linking & Identity:**
   - Case-insensitive email normalization is enforced (`email.trim().toLowerCase()`).
   - First lookup by `google_sub` for stable identity.
   - Second lookup by normalized email links `google_sub` to existing account.
   - Unregistered emails create a new user with default role `USER` (never `ADMIN`) and `password_hash = NULL`.
   - Disabled accounts (`is_active = 0`) are rejected with HTTP 403 on both Google lookup and linked email lookup.
   - Password login attempts against Google-only users (`password_hash IS NULL`) return HTTP 401 (`Invalid email or password.`) without throwing unhandled exceptions.

---

## 3. JWT Revocation Persistence & Fail-Closed Architecture (Module 30.5.4)

### Architectural Audit
1. **Persistent Table Storage:** Token revocation is backed by the MySQL `revoked_tokens` table:
   ```sql
   CREATE TABLE IF NOT EXISTS revoked_tokens (
       token_hash CHAR(64) NOT NULL PRIMARY KEY,
       user_id BIGINT UNSIGNED NULL,
       revoked_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
       expires_at DATETIME NOT NULL,
       INDEX idx_revoked_tokens_expires_at (expires_at),
       CONSTRAINT fk_revoked_tokens_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
   );
   ```
2. **Restart Independence:**
   Because `isRevoked(token)` executes `SELECT 1 FROM revoked_tokens WHERE token_hash = ? AND expires_at > NOW()`, revocation status survives complete application restarts, container redeployments, and host reboots.
3. **Fail-Closed Protection:**
   In `backend/src/middleware/auth.middleware.js`, token validation fails closed:
   - Malformed/expired JWTs return HTTP 401 (`Invalid or expired session.`).
   - Mismatched token types return HTTP 401 (`Invalid token type for session authentication.`).
   - Database connection loss or query failures during `tokenBlacklist.isRevoked()` or `userRepository.findById()` return HTTP 503 (`SERVICE_UNAVAILABLE`).
   - No session is authenticated and `req.user` is never attached during database failures.

---

## 4. Reconciled TTS Rate & Pitch Specifications

| Setting | Supported Range | Step | Default | Technical Constraint / Engine Specification |
| :--- | :---: | :---: | :---: | :--- |
| **TTS Speech Speed** | `0.5×` — `3.0×` | `0.25` | `1.0×` | Supported by browser speech synthesis engines up to 3× playback speed. |
| **TTS Speech Pitch** | `0.5` — `2.0` | `0.25` | `1.0` | **W3C Web Speech API standard constraint:** `SpeechSynthesisUtterance.pitch` accepts floats between `0.0` and `2.0`. Values above `2.0` are ignored or capped by browser engines. The UI slider, validation helper, and storage clamping enforce `max = 2.0`. |

- **Independence:** Rate and pitch are adjusted independently; changing speed does not affect pitch, and vice versa.
- **Preference Persistence:** Values are persisted in `localStorage` under `dl.reader.audio.v1`.
- **Display Accuracy:** The slider output reflects the exact numeric value passed to `SpeechSynthesisUtterance.pitch`.

---

## 5. Verified Full Regression Test Evidence

All 9 automated test suites were run sequentially against the isolated test database `digital_library_test`:

| # | Command / Test Suite | Exit Code | Passed | Failed | Skipped | Key Checks / Verification Scope |
| :-: | :--- | :-: | :-: | :-: | :-: | :--- |
| 1 | `node tests/module30.5.5-google-auth.test.js` | `0` | **25** | 0 | 0 | Google OAuth2Client token verification, config endpoint, GIS CSRF double-submit, missing/invalid payload rejections, network error 503, role USER assignment, account linking, null password_hash login safety, audit logs. |
| 2 | `node tests/module30.5.4-revocation-persistence.test.js` | `0` | **15** | 0 | 0 | Restart persistence in spawned child process, fail-closed HTTP 503 on DB disconnect, immediate recovery, independent expiry purge. |
| 3 | `node tests/module30.5.3-jwt-uniqueness.test.js` | `0` | **23** | 0 | 0 | Same-second uniqueness, immediate logout/login, 20 concurrent logins, refresh/access separation, revocation isolation, SHA-256 DB persistence. |
| 4 | `node tests/module27-security-verification.test.js` | `0` | **64** | 0 | 0 | HttpOnly/SameSite cookies, double-submit CSRF, RBAC, IDOR isolation on private PDFs/EPUBs, XSS stripping in reflowable reader, SQL injection mitigation, token revocation blacklist, audit logs. |
| 5 | `node tests/module27.5-responsive-library-verification.test.js` | `0` | **24** | 0 | 0 | Mobile navigation hamburger, 2:3 aspect ratio covers, personal library dual arrays (`privateFiles` vs `savedBooks`), real-world immediate logout/login persistence without sleep, full-screen PDF.js mode. |
| 6 | `node tests/module27.5-verification.test.js` | `0` | **36** | 0 | 0 | Cover extraction/fallbacks, dual PDF/reflow modes, TTS rate (`0.5-3.0`) and pitch (`0.5-2.0`) validation, reader UI sliders, API base URL resolution. |
| 7 | `node tests/publishing-workflow.test.js` | `0` | **37** | 0 | 0 | End-to-end publishing lifecycle: draft creation, PDF import, publication, catalogue visibility, reader access, archival blocking, user session management. |
| 8 | `node tests/module30.2-frontend-serving.test.js` | `0` | **26** | 0 | 0 | Static delivery of `/`, `/index.html`, `/library.html`, `/login.html`, `/css/base.css`, `/js/config.js`; 404 blocks on `.env`, `server.js`, `schema.sql`, `/uploads/private/*`. |
| 9 | `node tests/module30.2-storage-root.test.js` | `0` | **7** | 0 | 0 | Default and custom `STORAGE_ROOT` resolution, path traversal (`..`) blocking, directory creation, byte-identical write/read persistence. |
| - | **Total Automated Test Suite Assertions** | `0` | **257** | **0** | **0** | **100% Passing** |

---

## 6. Actual Git Working-Tree Baseline

Captured via Git plumbing commands on branch `main` at commit `c9b36aa`:

```text
Branch: main (tracking origin/main)
HEAD:   c9b36aa665e3091abf6813e4161d63c5e0bd3825
```

### Tracked Modifications (`git diff --stat`)
- `backend/.env.example`: Added `GOOGLE_CLIENT_ID` example.
- `backend/package.json` & `backend/package-lock.json`: Added `google-auth-library`.
- `backend/scripts/migrate.js`: Added migration 024 idempotent support (`google_sub` column, `uq_users_google_sub` index, and nullable `password_hash`).
- `backend/server.js`: Dynamic `PORT` + `HOST='0.0.0.0'` + 3-retry startup database backoff.
- `backend/src/app.js`: Express static serving + index fallback + sensitive path blocks.
- `backend/src/config/csp.config.js`: Google Accounts origin added to CSP scriptSrc and frameSrc.
- `backend/src/config/database.js`: Sleep/wake resilient pool + optional TLS support.
- `backend/src/config/db.config.js`: Enzonic MySQL TLS support.
- `backend/src/controllers/auth.controller.js`: Google Sign-In with `OAuth2Client`, `GET /api/auth/config`, and CSRF protection.
- `backend/src/middleware/auth.middleware.js`: Fail-closed 503 on database loss + persistent blacklist checking.
- `backend/src/middleware/csrf.middleware.js`: Added `/api/auth/google` to `TOKEN_SKIP_PATHS`.
- `backend/src/repositories/user.repository.js`: Added `findByGoogleSub`, `createGoogleUser`, and `linkGoogleAccount`.
- `backend/src/routes/auth.routes.js`: Added `/config` and `/google` endpoints.
- `backend/src/services/auth.service.js`: Added `loginWithGoogle` + protected `login` against null `password_hash`.
- `backend/src/utils/fileStorage.js`: Configurable `STORAGE_ROOT` support.
- `backend/src/utils/storageAdapter.js`: Configurable `STORAGE_ROOT` support with path traversal blocking.
- `database/schema.sql`: Updated users table with `google_sub` and nullable `password_hash`.
- `frontend/js/auth.js`: Added `googleLogin` API caller.
- `frontend/js/config.js`: Added `config` and `google` endpoints.
- `frontend/js/pages/login.js`: Google Identity Services initialization and dynamic config fetching.
- `frontend/js/pages/read-tts.js`: Reconciled `PITCH_RANGE` to `0.5..2` (step `0.25`, default `1`).
- `frontend/login.html`: Added Google Identity Services client script and button container.
- `frontend/read.html`: Reconciled pitch slider `max="2"` and truthful Web Speech help text.
- `tests/module27.5-verification.test.js`: Reconciled TTS assertions to pitch max `2`.

### Untracked Artifacts (`git status --short`)
- `backend/scripts/bootstrap-admin.js`: Verified administrator bootstrap script.
- `database/migrations/024_add_google_sub_to_users.sql`: Re-runnable idempotent migration 024.
- `deploy/production-schema.sql`: Verified production database creation script including `google_sub`.
- `docs/deployment/ENZONIC-OWNER-PROVISIONING-CHECKLIST.md`: Step-by-step owner deployment guide.
- `docs/10-modules/module-30.5-actual-enzonic-deployment-report.md`: Complete deployment and security audit report.
- `tests/module30.2-frontend-serving.test.js`: Module 30.2 static serving test suite.
- `tests/module30.2-storage-root.test.js`: Module 30.2 storage root test suite.
- `tests/module30.5.3-jwt-uniqueness.test.js`: Module 30.5.3 JWT collision and uniqueness test suite.
- `tests/module30.5.4-revocation-persistence.test.js`: Module 30.5.4 revocation persistence and fail-closed test suite.
- `tests/module30.5.5-google-auth.test.js`: Module 30.5.5 Google Sign-In security and regression test suite.

*No commits, pushes, merges, PRs, resets, or file deletions were performed.*

---

## 7. Outstanding Owner Actions

1. **Provision MySQL 8.4 Database:** Sign in to `databases.enzonic.com`, create MySQL 8.4 instance, record connection parameters, and execute `deploy/production-schema.sql` into the empty database.
2. **Provision Standalone Node.js App:** Sign in to `panel.enzonic.com`, connect repository `main` branch, select Node 22 LTS runtime, configure build (`npm --prefix backend install --omit=dev`) and start (`npm --prefix backend start`) commands.
3. **Configure Environment Variables:** Enter database credentials, `JWT_SECRET`, `CORS_ORIGIN`, `STORAGE_ROOT`, `HOST=0.0.0.0`, `GOOGLE_CLIENT_ID` (optional), and `NODE_ENV=production` in the application settings panel.
4. **Identify Persistent Storage:** Inspect the panel File Manager, create a folder outside the checkout (e.g. `/home/app/storage/uploads`), and assign it to `STORAGE_ROOT`.
5. **Bootstrap Administrator:** Run `backend/scripts/bootstrap-admin.js` using dashboard variables or interactive prompt in the container terminal.
6. **Perform Production Smoke Tests:** Verify `/api/health`, `/api/health/db`, public library, admin PDF upload, TTS playback in reader, and private library IDOR isolation on the live HTTPS domain.