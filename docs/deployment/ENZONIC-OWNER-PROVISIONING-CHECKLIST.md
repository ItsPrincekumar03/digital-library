# DIGITAL LIBRARY V1 — ENZONIC OWNER PROVISIONING CHECKLIST

**Target Environment:** Enzonic Standalone Node.js Hosting + Enzonic Managed MySQL 8.4  
**Project:** Digital Library V1 Launch  
**Repository:** https://github.com/ItsPrincekumar03/digital-library  
**Local Codebase Commit:** `c9b36aa` (Branch: `main`)  
**Purpose:** Step-by-step owner execution guide for provisioning production infrastructure, sourcing the database schema, configuring environment variables, verifying persistent storage, bootstrapping the initial administrator safely, and performing production smoke tests.

---

> [!IMPORTANT]
> **Owner Execution Required:** Enzonic does not support unattended/headless CLI provisioning or machine-stored credentials. All dashboard steps below must be performed directly by the repository owner in an authenticated browser session.  
> **Security Protocol:** Never transmit cloud passwords, database credentials, API keys, or JWT secrets in chat messages, ticket comments, or public repositories.

---

## Phase 1: Managed MySQL 8.4 Database Provisioning (`databases.enzonic.com`)

1. **Access the Console:**
   - Navigate to [https://databases.enzonic.com/](https://databases.enzonic.com/) and sign in with your Enzonic owner account.
2. **Provision Instance:**
   - Click **Create Database** (or **New Service** -> **Managed Database**).
   - Select **MySQL 8.4** (Free Tier).
   - Choose your nearest cloud region (e.g., Frankfurt/EU or closest available).
3. **Record Connection Parameters (Store Privately in Password Manager):**
   - **Host:** e.g., `<provider-assigned-mysql-host>`
   - **Port:** `3306` (or provider-assigned port)
   - **Database Name:** e.g., `<provider-assigned-db-name>`
   - **Username:** `<provider-assigned-user>`
   - **Password:** `<strong-random-password>`
   - **TLS / SSL:** Ensure TLS is enabled (Enzonic Managed MySQL requires TLS).
4. **Enzonic MySQL Operational Facts to Keep in Mind:**
   - **Sleep / Idle Policy:** On the free tier, databases sleep after 5 minutes of inactivity. When a new connection arrives, waking takes ~5–15 seconds. The Digital Library backend already includes automated startup retry backoff (3 retries, 5s delay) to handle this transparently.
   - **Connection Quota:** Free tier limits concurrent connections. The application defaults `DB_CONNECTION_LIMIT=5` to prevent exhausting server quota.
   - **Backups:** Automated daily backups are retained for 1 day on the free tier.
5. **Import the Production Schema (Restricted to an Inspected Empty Database):**
   - Inspect the database to verify it is completely empty before running:
     ```sql
     SHOW TABLES;
     ```
     *(Must return 0 tables).*
   - In the Enzonic Database panel, open the **SQL Web Query Editor** (or connect locally via `mysql` CLI / MySQL Workbench using TLS).
   - Open and execute the entire contents of [`deploy/production-schema.sql`](file:///D:/Projects/digital-library/deploy/production-schema.sql).
   - **Verification Query:**
     ```sql
     SHOW TABLES;
     ```
     Confirm exactly **19 tables** are created:
     `audit_logs`, `auth_events`, `authors`, `book_authors`, `book_categories`, `books`, `borrowings`, `categories`, `chapter_reading_progress`, `chapters`, `fine_payments`, `fines`, `password_resets`, `private_library_files`, `private_saved_books`, `refresh_tokens`, `reviews`, `revoked_tokens`, `roles`, `users`.
   - **Verify Initial Roles:**
     ```sql
     SELECT * FROM roles ORDER BY role_id;
     ```
     Confirm exactly 4 system roles exist: `ADMIN`, `AUTHOR`, `READER`, `USER`.
   - **Verify Users Table is Clean:**
     ```sql
     SELECT COUNT(*) AS user_count FROM users;
     ```
     Must return `0`. No default or demo accounts are pre-loaded.

---

## Optional Phase: Google Sign-In OAuth 2.0 Setup (Google Cloud Console)

If you wish to enable the **Continue with Google** button on the public login page:

1. **Access Google Cloud Console:**
   - Go to [https://console.cloud.google.com/apis/credentials](https://console.cloud.google.com/apis/credentials).
2. **Configure OAuth Consent Screen:**
   - User Type: **External**.
   - App Name: Digital Library.
   - User Support Email: your owner email.
3. **Create OAuth 2.0 Client ID:**
   - Application Type: **Web application**.
   - Name: Digital Library Web Client.
   - **Authorized JavaScript Origins:**
     - https://<your-subdomain>.enzonic.app (production hosting domain)
     - http://localhost:5000 (for local development/testing)
   - **Authorized Redirect URIs:**
     - Not required for Google Identity Services (GIS) One Tap / Standard button callback.
4. **Copy Client ID:**
   - Copy the Client ID string (e.g. 1234567890-abcdefg.apps.googleusercontent.com).
   - Add it to your Enzonic Environment Variables as GOOGLE_CLIENT_ID.
   *(Note: If GOOGLE_CLIENT_ID is unset, the login page automatically hides the Google button without breaking username/password login).* 

---

## Phase 2: Standalone Node.js Hosting Setup (`panel.enzonic.com`)

1. **Access Hosting Panel:**
   - Navigate to [https://panel.enzonic.com/](https://panel.enzonic.com/) and sign in.
2. **Create New Application:**
   - Select **Standalone Node.js Hosting** (Free Plan: 512 MB RAM, 10 GB SSD).
   - Choose runtime: **Node.js 22 LTS**.
3. **Repository Connection:**
   - Link repository: `https://github.com/ItsPrincekumar03/digital-library`
   - Branch: `main`
4. **Build & Start Commands Configuration:**
   - **Root Directory:** `.` (repository root)
   - **Build Command:**
     ```bash
     npm --prefix backend install --omit=dev
     ```
   - **Start Command:**
     ```bash
     npm --prefix backend start
     ```
   *(Note: `backend/package.json` defines `"start": "node server.js"`. The start command resolves `backend/server.js` correctly).*

---

## Phase 3: Production Environment Variables Configuration

In the Enzonic application settings under **Environment Variables** (or **App Config**), enter the following variables.

| Variable Name | Value / Configuration Guideline | Sensitive / Secret? |
| :--- | :--- | :---: |
| `NODE_ENV` | `production` | No |
| `PORT` | *(Leave blank if Enzonic assigns dynamically; default fallback in code is 5000)* | No |
| `HOST` | `0.0.0.0` | No |
| `DB_HOST` | Hostname from Enzonic MySQL console | **Yes** |
| `DB_PORT` | `3306` (or assigned port) | No |
| `DB_USER` | Username from Enzonic MySQL console | **Yes** |
| `DB_PASSWORD` | Password from Enzonic MySQL console | **Yes** |
| `DB_NAME` | Database name from Enzonic MySQL console | **Yes** |
| `DB_SSL` | `true` | No |
| `DB_SSL_REJECT_UNAUTHORIZED` | `true` (or `false` only if Enzonic uses an unchained internal self-signed cert) | No |
| `DB_CONNECTION_LIMIT` | `5` | No |
| `DB_CONNECT_TIMEOUT_MS` | `15000` | No |
| `JWT_SECRET` | 64-character random hex string (generate via `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) | **Yes** |
| `JWT_EXPIRES_IN` | `1d` | No |
| `CORS_ORIGIN` | `https://<your-subdomain>.enzonic.app` (the public URL assigned to your app) | No |
| `STORAGE_ROOT` | See Phase 4 below for verified persistent directory | No |
| `PUBLIC_LIBRARY_MAX_FILE_SIZE_BYTES` | `52428800` (50 MB limit, default) | No |
| `PRIVATE_LIBRARY_MAX_FILE_SIZE_BYTES` | `52428800` (50 MB limit, default) | No |
| GOOGLE_CLIENT_ID | Google OAuth 2.0 Web Client ID from Google Cloud Console (e.g. *.apps.googleusercontent.com). Optional: leave blank if Google Sign-In is unused. | No |

> [!NOTE]
> `JWT_REFRESH_SECRET` is not read by the authentication controller (`backend/src/controllers/auth.controller.js` signs both access and refresh tokens using `JWT_SECRET`). Setting `JWT_SECRET` is sufficient.

---

## Phase 4: Persistent Storage Verification Guide

On standalone hosting with a 10 GB SSD, you have a local persistent filesystem accessible via SFTP and the panel file manager. However, Git deployments can overwrite or reset files within the application checkout directory.

1. **Identify the Persistent Path:**
   - In the Enzonic panel, inspect the **File Manager** or **Storage** section to identify the actual persistent directory on disk. Do not assume `/data/uploads` or `/persistent` without checking.
   - If a designated directory outside the checkout exists (e.g. `/home/app/storage` or `/var/data`), create the uploads subfolder:
     ```bash
     mkdir -p <PERSISTENT_MOUNT_POINT>/uploads
     ```
   - Set `STORAGE_ROOT=<PERSISTENT_MOUNT_POINT>/uploads` in your environment variables.
2. **Storage Persistence Test Procedure (Required Before Final Acceptance):**
   - Step A: In the application web interface, log in and upload a test PDF to your Private Library.
   - Step B: Verify the document is readable in `/read.html` and the cover thumbnail displays.
   - Step C: Trigger a project redeployment or container restart in the Enzonic panel.
   - Step D: Reload `/private-library.html` and verify the uploaded PDF is still present and viewable.
   - *Result:* If the PDF remains viewable, storage persistence is verified. If files disappear, attach an external S3/compatible object storage adapter before opening public registrations.

---

## Phase 5: Secure Administrator Account Bootstrapping

Do **NOT** execute commands in terminal history with passwords in plain text (e.g. `ADMIN_PASSWORD=... node ...` leaves secrets in `.bash_history` and `ps` process tables).

### Safe Method: Dashboard Environment Variables with Shell Verification
1. In the Enzonic app panel, temporarily set the environment variables:
   - `ADMIN_EMAIL` = `owner@yourdomain.com`
   - `ADMIN_PASSWORD` = `<YourStrongSecretPassword>`
   - `ADMIN_FULL_NAME` = `Platform Administrator`
2. Open the Enzonic **Web Terminal** or **SSH Console** for your container.
3. Verify whether the terminal shell inherits the dashboard variables:
   ```bash
   node -e "console.log('Admin email set:', Boolean(process.env.ADMIN_EMAIL), 'Password set:', Boolean(process.env.ADMIN_PASSWORD))"
   ```
4. If `true`: run the bootstrap script directly:
   ```bash
   node backend/scripts/bootstrap-admin.js
   ```
5. If `false` (the shell session does not automatically inherit GUI variables): supply them for the single execution via `read -s` without leaving them in history:
   ```bash
   read -s -p "Enter Admin Password: " ADMIN_PASSWORD && echo "" && ADMIN_EMAIL="owner@yourdomain.com" ADMIN_PASSWORD="$ADMIN_PASSWORD" ADMIN_FULL_NAME="Platform Administrator" node backend/scripts/bootstrap-admin.js && unset ADMIN_PASSWORD
   ```
6. Look for the success output:
   ```text
   === Digital Library Production Admin Bootstrap ===
   [BOOTSTRAP SUCCESS] Initial administrator account created successfully!
     User ID: 1
     Email:   owner@yourdomain.com
     Name:    Platform Administrator
     Role:    ADMIN
   ```
7. **Immediately remove** `ADMIN_PASSWORD` from the Enzonic environment variables panel.
8. **Idempotency Protection:** If run again, the script detects the existing administrator and exits safely:
   ```text
   [BOOTSTRAP NOTICE] An administrator account already exists. Refusing to create duplicate.
   ```

---

## Phase 6: Production Smoke-Test Plan (Post-Deployment Verification)

Once your application is deployed and reporting `RUNNING` at `https://<your-subdomain>.enzonic.app`:

### 1. Health Endpoints
- Open `https://<your-subdomain>.enzonic.app/api/health`
  - Expected: HTTP 200 `{"success": true, "message": "Server is running."}`
- Open `https://<your-subdomain>.enzonic.app/api/health/db`
  - Expected: HTTP 200 `{"success": true, "message": "Database connected successfully."}`

### 2. Public Frontend Navigation
- Load root `/` -> Verify landing page loads, branding renders, no 404s for `/css/base.css` or `/js/config.js`.
- Click **Library** (`/library.html`) -> Verify page renders cleanly.
- Click **Login** (`/login.html`) -> Verify login form renders with CSRF token issued.
- Click **Register** (`/register.html`) -> Verify user registration form renders.

### 3. Administrator Authentication & Protected Access
- Log in at `/login.html` using the bootstrapped administrator credentials.
- Verify redirect or access to `/admin.html`.
- Confirm `token` cookie is present in browser developer tools (flagged `HttpOnly`, `SameSite=Lax`, `Secure`).
- Test access to `/api/auth/admin-check` -> HTTP 200 `{"success": true, "isAdmin": true}`.

### 4. Public Catalog & PDF Upload
- In `/admin.html`, create a new test public book and upload a valid PDF.
- Verify that the PDF upload succeeds and cover image/metadata are generated.
- Publish the book.
- Navigate to `/library.html` and verify the book appears with cover image and PDF badge.

### 5. Reader & TTS Speech Verification
- Click on the published book to open `/read.html?id=<id>`.
- **Text & PDF Mode:** Verify reflowable pages display correctly.
- **TTS Speed Slider:** Verify slider range is `0.5×` to `3×` with `0.25` steps, and default is `1×`. Verify audio plays up to 3× speed without error.
- **TTS Pitch Slider:** Verify pitch slider adjusts independently between `0.5` and `2.0` (native Web Speech API standard maximum range).
- **Highlighting & Auto-Scroll:** Verify active sentence is highlighted and reader autoscrolls.

### 6. Private Library IDOR & Security Isolation
- Register a standard user account (`userA@example.com`).
- Upload a personal PDF in `/private-library.html`.
- Verify the document renders and cover thumbnail is accessible to User A.
- Register a second standard user account (`userB@example.com`) in an incognito window.
- Verify that User B cannot see User A's private books in `/private-library.html`.
- Attempt direct URL access to User A's private endpoints from User B's session:
  - `GET /api/private-library/<userA_file_id>` -> Must return HTTP 404.
  - `GET /api/private-library/<userA_file_id>/file` -> Must return HTTP 404.
  - `GET /api/private-library/<userA_file_id>/document` -> Must return HTTP 404.

---

## Phase 7: Post-Launch Operational Maintenance

1. **Database Sleeping Behavior:**
   - If the site is idle for more than 5 minutes, the next request may experience a ~5-second initial latency while Enzonic MySQL wakes up. The application's retry logic handles this automatically.
2. **Backups:**
   - Regularly export database dumps from the Enzonic panel or via `mysqldump` to your local machine:
     ```bash
     mysqldump -h <DB_HOST> -u <DB_USER> -p <DB_NAME> > backup_$(date +%Y%m%d).sql
     ```
3. **Log Monitoring:**
   - Check the **Logs** tab in `panel.enzonic.com` for any unhandled exceptions or connection errors.
