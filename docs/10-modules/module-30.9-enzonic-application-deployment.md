# MODULE 30.9 — ENZONIC STANDALONE NODE.JS HOSTING AND APPLICATION DEPLOYMENT REPORT

**Project:** Digital Library V1  
**Directory:** `D:\Projects\digital-library`  
**Target Environment:** Enzonic Standalone Node.js Hosting (`https://panel.enzonic.com/`)  
**Execution Timestamp:** 2026-11-12  
**Final Verdict:** **BLOCKED — OWNER HOSTING PROVISIONING & SOURCE TRANSFER REQUIRED**

---

## 1. Executive Summary

Module 30.9 requires deploying the approved Digital Library V1 release candidate to Enzonic Standalone Node.js Hosting.

In accordance with strict safety instructions:
1. **Zero Unauthorized Actions:** The agent does not have access to Enzonic hosting dashboard sessions, nor is it permitted to commit/push to Git repositories, create cloud instances, purchase hosting tiers, or perform external network file transfers autonomously.
2. **Critical Source Code Warning:** The local working tree at `D:\Projects\digital-library` contains 33 tracked modifications and 17 release artifacts/scripts that are **not yet committed to GitHub `main`**. Deploying directly from GitHub `main` would deploy an obsolete build lacking Google Sign-In, email verification, and security fixes.
3. **Approved Deployment Path:** The verified working tree must be transferred using Enzonic File Manager / SFTP, or the owner must explicitly authorize a git commit and push.

---

## 2. Hosting Provisioning Instructions (Owner Actions)

### Step 1: Sign in to Enzonic Hosting Panel
Navigate to:
👉 **[https://panel.enzonic.com/](https://panel.enzonic.com/)**  
Sign in using your Enzonic hosting credentials.

### Step 2: Create / Select Standalone Node.js Hosting Service
- **Runtime:** Node.js 22 LTS (or Node.js 20+).
- **Architecture:** Standalone Node.js container/application.
- **Resources:** Standard tier (>= 1 GB RAM, >= 10 GB persistent storage).
- **Assigned Configuration:** Note down the assigned public domain (e.g. `library.yourdomain.com`) and port assignment.

---

## 3. Application Source Delivery Options

### Option A: Direct SFTP / File Manager Archive (Recommended without Git Commit)
1. Package the verified working tree (excluding `node_modules` and `.git`):
   - `backend/`
   - `frontend/`
   - `database/`
   - `deploy/`
   - `package.json`
2. Upload and extract into the Enzonic application root directory via SFTP or Web File Manager.

### Option B: Commit and Push (Requires Explicit Owner Authorization)
If you prefer deploying via Git webhook / repository clone:
- Provide explicit authorization in chat to commit the verified changes to `main` and push to GitHub origin.

---

## 4. Production Application Installation & Startup

On the Enzonic terminal or build runner:

1. **Install Production Dependencies:**
   ```bash
   npm --prefix backend ci --omit=dev
   ```
2. **Verified Startup Command:**
   ```bash
   npm --prefix backend start
   ```
   *(Which executes `node server.js` from the `backend` directory, binding to `0.0.0.0` and `process.env.PORT`).*

---

## 5. Production Environment Variables Checklist

Configure the following variables in the Enzonic Hosting Panel under **Environment Variables / Settings**:

```env
# Application Server
NODE_ENV=production
PORT=3000                        # Or provider-assigned port
HOST=0.0.0.0
APP_BASE_URL=https://<your-public-domain>
CORS_ORIGIN=https://<your-public-domain>

# Persistent Storage Root (Must be outside source directory and survive redeployments)
STORAGE_ROOT=/var/data/digital-library-uploads

# Database Connectivity (From Module 30.8 Provisioning)
DB_HOST=<enzonic-db-host>
DB_PORT=3306
DB_NAME=<enzonic-db-name>
DB_USER=<enzonic-db-user>
DB_PASSWORD=<enzonic-db-password>
DB_SSL=true
DB_SSL_REJECT_UNAUTHORIZED=true
DB_CONNECTION_LIMIT=10
DB_CONNECT_TIMEOUT_MS=10000

# Authentication & Security
JWT_SECRET=<32-character-random-hex-secret>
CSRF_SECRET=<32-character-random-hex-secret>

# Google OAuth Sign-In (From Google Cloud Console)
GOOGLE_CLIENT_ID=332499782145-f66ohlboircmsoodhf0bh1ihue4v94nb.apps.googleusercontent.com

# Gmail SMTP Service (Google App Password)
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=<owner-email>@gmail.com
SMTP_PASSWORD=<16-char-app-password>
MAIL_FROM="Digital Library <owner-email@gmail.com>"
```

---

## 6. Current Status & Next Steps

- **Status:** **BLOCKED** pending owner dashboard provisioning and source file transfer.
- **Git State:** Untouched; no changes or commits made.