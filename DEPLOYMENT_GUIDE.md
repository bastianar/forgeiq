# ForgeIQ — Deployment Guide

**Version:** 1.2  
**Status:** Approved deployment baseline


## 1. Overview
Target deployment:
- Frontend: Vercel (React + TypeScript + Vite).
- Backend: Railway or Render (Node.js + Express).
- Database: managed PostgreSQL.
- AI: OpenAI API called from backend only.

## 2. Environments
### Development
Local development, isolated development database, synthetic seed data, detailed diagnostics.

### Staging / Testing
Separate deployment and database, production-like configuration, integration/UAT and migration verification.

### Production
Public HTTPS domains, production database, restricted secrets, monitoring, backups, controlled releases, and no debug output.

Never reuse production credentials in development or staging.

## 3. Deployment Architecture
```mermaid
flowchart TD
    U[Browser] --> V[Vercel Frontend]
    V -->|HTTPS REST API| B[Railway / Render Backend]
    B --> P[(Managed PostgreSQL)]
    B --> O[OpenAI API]
    B --> L[Logs and Monitoring]
```

Frontend must not connect directly to PostgreSQL and must never contain the OpenAI API key.

## 4. Frontend Deployment
Vercel configuration (adjust paths to actual repository):
- Framework preset: Vite.
- Root directory: `frontend`.
- Build command: `npm run build`.
- Output directory: `dist`.
- Install command: `npm install`.

Configure public frontend variable such as:
```env
VITE_API_BASE_URL=https://api.example.com/api/v1
```

Because the application uses client-side routing, configure SPA fallback so direct navigation/refresh on routes such as `/production` and `/inventory` serves the application entry point. Verify build output and all deep links.

## 5. Backend Deployment
Railway or Render configuration (adjust to actual scripts):
- Runtime: supported Node.js version.
- Root directory: `backend`.
- Build command: project-defined production build.
- Start command: project-defined production start.
- Configure port binding using the host-provided `PORT` where required.
- Set `TRUST_PROXY` to the number of reverse proxies in front of the API (usually `1` on Railway or Render). Left at `0`, all clients share the proxy address for rate limiting and audit records. Verify the recorded client IP after deployment.

Provide `GET /api/v1/health` for health checks. It should report application readiness and safe dependency status without exposing credentials, connection strings, or internal diagnostics.

## 6. Environment Variables
Frontend:
```env
VITE_API_BASE_URL=https://api.example.com/api/v1
```

Backend example:
```env
NODE_ENV=production
PORT=5000
DATABASE_URL=your_managed_postgresql_connection_string
JWT_ACCESS_SECRET=replace_with_strong_secret
JWT_REFRESH_SECRET=replace_with_different_strong_secret
OPENAI_API_KEY=server_side_secret
OPENAI_MODEL=configured_model_name
FRONTEND_URL=https://your-frontend-domain.com
APP_TIMEZONE=Asia/Jakarta
APP_CURRENCY=IDR
```

Use `APP_TIMEZONE=Asia/Jakarta` and `APP_CURRENCY=IDR` as the v1 defaults unless explicitly overridden by an approved configuration change. Use distinct values per environment. Store secrets in hosting provider secret settings. Never commit `.env`, tokens, passwords, or API keys. `.env.example` contains names and safe placeholders only. Only browser-safe variables may use the Vite `VITE_` prefix.

## 7. Database Setup and Migration
1. Provision separate PostgreSQL databases per environment.
2. Configure secure connection strings and pooling as supported.
3. Run Prisma migrations in staging first.
4. Validate application compatibility.
5. Back up production before risky schema changes.
6. Run production migrations as a controlled release step.
7. Verify health and critical workflows.

Do not use development migration-reset commands against production. Design schema changes to be backward-compatible where practical. Application rollback does not automatically reverse a database migration.

## 8. Synthetic Seed Data
Seed data supports portfolio demonstrations and non-production testing. It includes users/roles, employees, products/materials, suppliers, warehouses, lines/machines, production orders, inventory, quality, maintenance, and procurement records.

Seeds must be repeatable, relationally valid, and safe. Never run a destructive reset as part of normal production startup. Demo accounts must use hashed passwords and be clearly documented; do not publish sensitive credentials.

## 9. CORS, Cookies, and HTTPS
- Allow only configured frontend origins.
- Do not use wildcard origins with credentialed requests in production.
- Configure credential support only when needed for refresh cookies.
- Use Secure and HttpOnly cookie attributes; choose SameSite and domain settings consistent with deployment topology.
- Apply double-submit CSRF protection for cookie-authenticated refresh/logout: non-HttpOnly CSRF cookie plus matching `X-CSRF-Token` header (value obtained from `GET /api/v1/auth/csrf`), and validate Origin/Referer against the allowlist.
- Enforce HTTPS for browser/API and secure database connections where supported.
- Restrict methods and headers to those required.

## 10. CI/CD
Flow: commit/push → automated checks → build → staging deploy → integration/UAT → approval → production deploy → health checks.

Required checks: install, lint, typecheck, unit tests, integration tests, production build. Run appropriate E2E tests before significant releases. Protect `main` with review and passing checks.

Branch convention:
- `main`: production-ready.
- `develop`: integration.
- `feature/*`: features.
- `fix/*`: bug fixes.
- `docs/*`: documentation.

## 11. Logging and Monitoring
Monitor backend availability, API response time/error rate, database connectivity/resources, AI provider failures, and deployment failures. Use structured logs. Never log passwords, access/refresh tokens, API keys, or unnecessary sensitive conversation content.

## 12. Backup and Recovery
Use managed PostgreSQL backups where available. Define retention and frequency based on provider capability and project needs. Restrict backup access. Document and periodically test restore; a backup is not proven until recovery has been tested. For the portfolio, document at least one restore scenario.

## 13. Rollback
1. Identify the issue through logs/health checks.
2. Stop further rollout if needed.
3. Re-deploy the last known-good frontend/backend version.
4. Verify compatibility with current database schema.
5. Restore database only when necessary and after assessing data-loss impact.
6. Run health checks and critical regression tests.
7. Document cause and corrective action.

Do not assume rolling back application code reverses database migrations.

## 14. Production Readiness Checklist
- [ ] Frontend and backend production builds pass.
- [ ] Managed PostgreSQL is available.
- [ ] Migrations are tested and applied.
- [ ] Seed process is safe for the target environment.
- [ ] Environment variables and secrets are configured.
- [ ] CORS, HTTPS, and cookie settings are verified.
- [ ] Authentication and RBAC work.
- [ ] SPA deep links work.
- [ ] Health check and logs work.
- [ ] Dashboard and core modules load.
- [ ] AI key is backend-only and AI failure is handled.
- [ ] Backup and recovery process is documented.
- [ ] Automated checks pass.
- [ ] No secrets are committed.

## 15. Definition of Done
ForgeIQ is deployed when the public frontend and backend communicate securely, the production database and migrations are healthy, authentication/RBAC work, core workflows pass smoke tests, AI integration is safely configured, monitoring/health checks are active, and recovery procedures are documented.
