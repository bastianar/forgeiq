# ForgeIQ Documentation

**Package version:** 1.4.4  
**Status:** Approved documentation and implementation-planning baseline

**Transforming Manufacturing Data into Intelligent Decisions.**

This README is the documentation index and project README for ForgeIQ, an AI-powered manufacturing intelligence platform for a fictional automotive manufacturer. In the target repository, all 14 Markdown documents listed below are placed directly in the repository root alongside the `frontend/` and `backend/` directories; there is no separate `docs/` directory in this layout.

## Getting started

Requirements: Node.js 24 (see `.nvmrc`), npm and PostgreSQL 16.

1. Create two empty databases, for example `forgeiq` and `forgeiq_test`.
2. Copy `backend/.env.example` to `backend/.env` and set `DATABASE_URL`, `TEST_DATABASE_URL`, both JWT secrets (`openssl rand -base64 48`), `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` (12 characters or more). Never commit `.env`.

```bash
# Backend
cd backend
npm ci
npm run db:deploy    # apply migrations
npm run db:seed      # roles, permissions and the first Super Admin (safe to repeat)
npm run db:seed:demo # optional synthetic master data and stock history; needs SEED_DEMO_PASSWORD, never in production
npm run dev          # http://localhost:5000 (health check: /api/v1/health)

# Frontend (second terminal)
cd frontend
npm ci
npm run dev          # http://localhost:5173, sign in with the seeded account
```

Checks, run inside `backend/` or `frontend/`:

```bash
npm run format:check
npm run lint
npm run typecheck
npm test             # backend tests erase and rebuild TEST_DATABASE_URL
npm run build
```

Extra checks: `npm run prisma:validate` and `npm run db:check-drift` in `backend/`. End-to-end tests run in `frontend/` with `npx playwright install chromium` once, then `npm run test:e2e`; they need a migrated, seeded database and the backend variables exported in the shell.

## Documents
1. `README.md` — project overview, documentation index, core decisions, and reading order.
2. `AGENTS.md` — mandatory instructions and constraints for AI coding agents.
3. `PRD.md` — product vision, users, modules, scope, priorities, KPIs, acceptance criteria.
4. `SYSTEM_DESIGN.md` — architecture, module boundaries, workflows, security, AI architecture.
5. `DATABASE_SCHEMA.md` — PostgreSQL entities, relationships, constraints, indexes, seed strategy.
6. `API_SPECIFICATION.md` — REST API contract, permissions, validation, errors.
7. `DEVELOPMENT_RULES.md` — repository structure, conventions, implementation boundaries, AI coding rules.
8. `UI_UX_GUIDELINES.md` — visual direction, themes, layouts, components, accessibility.
9. `USER_FLOWS.md` — core user journeys and business workflows.
10. `AI_INTEGRATION.md` — AI architecture, tools, grounding, security, evaluation.
11. `TESTING_STRATEGY.md` — test layers, critical invariants, security, performance.
12. `DEPLOYMENT_GUIDE.md` — environments, hosting, secrets, migrations, CI/CD, recovery.
13. `SKILLS.md` — AI coding assistant skills, workflow, manufacturing domain rules, and quality/security guardrails.
14. `IMPLEMENTATION_ROADMAP.md` — phased, dependency-aware implementation plan and acceptance gates.

The package contains exactly these 14 Markdown files. When extracted for the project, keep them at the repository root as shown in `DEVELOPMENT_RULES.md`.

## Important project constraints
- The repository contains the documentation and the application code. Phases 0 (tooling), 1 (application shell), 2 (authentication, roles, user administration, audit log), 3 (master data and organization), 4 (inventory ledger), 5 (procurement and goods receipt), 6 (production planning and execution), 7 (quality control and finished-goods disposition), 8 (maintenance and downtime), 9 (dashboards, KPIs, reports and analytics) and 10 (read-only AI assistant) are implemented. The assistant answers only when `OPENAI_API_KEY` and `OPENAI_MODEL` are set in `backend/.env`; it has been tested with a stand-in provider, not against OpenAI.
- Synthetic data is used for the portfolio demonstration.
- Backend business rules and RBAC are authoritative.
- Inventory movements use a ledger and transactional balance updates.
- Production completion and QC release are separate. Each production order specifies an output warehouse and allocates its target quantity across confirmed line-shift schedules.
- Goods Receipt confirmation is the procurement event that updates stock.
- AI is read-only in v1 and uses registered backend tools; it has no direct database access.
- The product must support Light Mode, Dark Mode, and System Preference. Dashboard, report, analytics, and AI outputs are filtered by the user's module-level read permissions.

## Suggested reading order
1. `README.md` and `AGENTS.md`
2. `PRD.md`, `SKILLS.md`, and `IMPLEMENTATION_ROADMAP.md`
3. Domain/technical documents relevant to the current task
4. `TESTING_STRATEGY.md` and `DEPLOYMENT_GUIDE.md` when validating or releasing

For a domain task, read the relevant primary document first, then its dependencies and `TESTING_STRATEGY.md`. The numbered list above is the complete package inventory.

## Status
Package v1.4.0 (2026-12-24) applies approved business-rule changes: per-domain master data permissions without hard delete; PO submit; `CLOSED_SHORT` and cancellation of unreceived sent POs; reservation release on production completion; separate downtime, work-order completion, and readiness verification; AI role allowlist plus permissions; no self-approval; Inventory Turnover N/A. Changed specification documents are v1.3; `DEPLOYMENT_GUIDE.md` and `DEVELOPMENT_RULES.md` remain v1.2. Package v1.4.1 adds a limited material list for `procurement.request` holders. Package v1.4.3 records the Phase 3 master-data API conventions (`API_SPECIFICATION.md` v1.5). `AGENTS.md` and `IMPLEMENTATION_ROADMAP.md` were introduced in package v1.3. Package v1.3.1 applies documentation-location, inventory, wording, and cross-reference consistency corrections; it does not change approved business rules. Review assumptions and acceptance criteria before implementation. Any future approved business-rule change must be reflected consistently across all relevant documents.

## AI Coding Assistant Guidelines

Read `SKILLS.md` together with the relevant product and technical documents before implementation. It defines the required engineering/domain skills and agent workflow; it does not override business requirements in the source documents.

## Core product decisions

- Inventory status is a dimension of `inventory_balances` per item and warehouse: `AVAILABLE`, `WORK_IN_PROGRESS`, `QC_HOLD`, `QUARANTINED`, and `REWORK`.
- Only `AVAILABLE` stock can be reserved or issued. Status reclassification is atomic, auditable, and quantity-conserving.
- Mixed QC outcomes use `PARTIALLY_PASSED`; completed rework moves through QC_HOLD before linked reinspection. Quality pass/defect KPIs use final batch disposition to avoid double-counting reworked units.
- OEE Performance is explicitly expressed as a percentage, with consistent ratio multiplication.
- Production-line shift schedules define planned production time with explicit planned exclusion intervals; each production order selects an output warehouse; production orders allocate planned quantities across schedules and production results identify the schedule where output occurred; only unplanned line-stopping downtime counts against Availability, and overlapping intervals are unioned to avoid double counting.
- Warehouse Staff has stock-in, stock-out, and transfer rights by default, but not adjustment or generic status-reclassification rights. Department roles may submit only their own purchase requisitions; one approved requisition creates at most one PO with one supplier.
- Reservation outstanding quantities reconcile exactly with the AVAILABLE balance reserved quantity.
- PO completion is based on physical received quantity; rejected quantity never increases AVAILABLE stock.
- Monetary display uses IDR and business date boundaries use Asia/Jakarta by default.
