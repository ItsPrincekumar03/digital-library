# MODULE 30.8 — ENZONIC MANAGED MYSQL PRODUCTION PROVISIONING REPORT

**Project:** Digital Library V1  
**Directory:** `D:\Projects\digital-library`  
**Target Architecture:** Enzonic Managed MySQL 8.x  
**Execution Timestamp:** 2026-11-12  
**Final Verdict:** **BLOCKED — OWNER DASHBOARD PROVISIONING REQUIRED**

---

## 1. Executive Summary

Module 30.8 requires provisioning the real production MySQL database on Enzonic (`https://databases.enzonic.com/`) and initializing it with the verified schema.

In accordance with strict safety directives:
1. **Zero Cloud/Credential Access:** The agent does not have access to the owner's Enzonic dashboard credentials, nor does it have authorization to purchase hosting plans, select billed resources, or create external cloud instances autonomously.
2. **Owner Action Gate:** The database provisioning must be performed directly by the owner through the authenticated Enzonic database dashboard.
3. **Prepared Release Assets:** All production schema definitions (`deploy/production-schema.sql`), bootstrap scripts (`backend/scripts/bootstrap-admin.js`), and environment variable templates are fully prepared and verified (passing 386 tests).

---

## 2. Owner Dashboard Action Items (Checklist)

### Step 1: Sign in to Enzonic Databases Dashboard
Navigate to:
👉 **[https://databases.enzonic.com/](https://databases.enzonic.com/)**  
Sign in using your authorized Enzonic account credentials.

### Step 2: Create Managed MySQL Instance
- **Database Engine:** MySQL 8.x (InnoDB default).
- **Plan Selection:** Select the owner-approved production tier matching your expected traffic and storage requirements.
- **TLS Requirement:** Enable TLS/SSL encrypted connections (`ssl=true`).
- **Backup Policy:** Configure automated daily backups with at least 7-day retention.

### Step 3: Record Assigned Instance Details Securely
Note down the following connection parameters provided by the dashboard:
- **Host / Endpoint:** (e.g., `mysql-xxx.enzonic.com` or assigned IP)
- **Port:** (typically `3306` or provider-assigned custom port)
- **Database Name:** (e.g., `digital_library_prod`)
- **Username:** (e.g., `dl_admin` or assigned user)
- **Password:** *(Keep strictly private; never paste into chat or commit to Git)*

---

## 3. Production Database Initialization Procedure

Once the database instance is created and verified empty:

1. **Import Canonical Production Schema:**
   Execute `deploy/production-schema.sql` against the new database:
   ```bash
   mysql -h <DB_HOST> -P <DB_PORT> -u <DB_USER> -p <DB_NAME> --ssl < deploy/production-schema.sql
   ```
   *(Or import via the Enzonic phpMyAdmin / Web SQL console if provided).*

2. **Schema Verification Checklist:**
   Ensure the following 20 tables are present:
   - `roles` (contains `ADMIN`, `LIBRARIAN`, `MEMBER`, `GUEST`)
   - `users` (contains `google_sub` unique index and `email_verified` tinyint)
   - `authors`, `categories`, `books`, `chapters`, `book_submissions`
   - `favorites`, `bookmarks`, `reading_progress`, `user_shelves`, `shelf_books`, `reviews`
   - `reading_goals`, `reading_goal_progress`, `audit_logs`
   - `private_library_files`, `revoked_tokens`, `auth_events`, `private_saved_books`
   - `email_verification_tokens` (contains `token_hash` unique index, 24h expiration)

3. **Bootstrap Production Administrator:**
   Configure environment variables temporarily on your deployment runner or local shell:
   ```bash
   export DB_HOST="<DB_HOST>"
   export DB_PORT="<DB_PORT>"
   export DB_NAME="<DB_NAME>"
   export DB_USER="<DB_USER>"
   export DB_PASSWORD="<DB_PASSWORD>"
   export DB_SSL="true"
   export ADMIN_EMAIL="<owner-verified-gmail>@gmail.com"
   export ADMIN_PASSWORD="<strong-production-password>"
   node backend/scripts/bootstrap-admin.js
   ```
   *The bootstrap script automatically provisions the administrator with `role = ADMIN` and `email_verified = 1`.*

---

## 4. Current Status & Next Steps

- **Status:** **BLOCKED** pending owner dashboard provisioning.
- **Git State:** Preserved without changes or commits.