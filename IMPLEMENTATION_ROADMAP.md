# ForgeIQ — Implementation Roadmap

**Document version:** 1.4  
**Baseline:** Approved ForgeIQ product and technical specifications v1.3; agent instructions and roadmap introduced in package v1.3  
**Status:** Proposed implementation sequence; scope aligned with approved v1 requirements

## 1. Purpose

This roadmap converts the approved ForgeIQ documentation into a dependency-aware sequence of small implementation increments. It is a delivery plan, not permission to skip design review, tests, or acceptance gates.

Build ForgeIQ as a modular monolith with a React/TypeScript frontend, Express/TypeScript backend, PostgreSQL/Prisma data layer, and backend-only AI integration. Use synthetic data throughout.

## 2. Delivery Principles

- Implement foundations before dependent business modules.
- Deliver vertical slices: database → backend service/API → frontend workflow → tests → documentation.
- Complete and verify one phase gate before starting dependent phases.
- Keep business rules and authoritative calculations on the backend.
- Add migrations and seed data incrementally; never rely on an untracked manual database state.
- Use the documented permission catalogue and default role mapping from day one.
- No production feature is complete with only a UI mock or a happy-path API.
- Defer AI until operational data, permissions, and KPI calculations are stable.
- P2 predictive intelligence is outside the initial v1 implementation unless separately approved.

## 3. Dependency Overview

```mermaid
flowchart TD
    A[0. Repository and Tooling] --> B[1. Backend and Frontend Foundations]
    B --> C[2. Identity, RBAC and Audit]
    C --> D[3. Master Data and Organization]
    D --> E[4. Inventory Core]
    D --> F[5. Procurement]
    E --> F
    E --> G[6. Production Planning and Execution]
    D --> G
    E --> H[7. Quality Control and Disposition]
    G --> H
    D --> I[8. Maintenance]
    G --> I
    H --> J[9. Dashboard, KPI and Reports]
    E --> J
    F --> J
    G --> J
    I --> J
    J --> K[10. AI Assistant P1]
    K --> L[11. Hardening, UAT and Release]
```

The diagram shows logical dependencies, not permission to implement dependent features before their prerequisite data contracts are ready. Some master-data and inventory work can proceed in parallel only after shared types and migration conventions are agreed.

## 4. Phase 0 — Repository and Tooling Foundation

**Goal:** Establish a reproducible repository and development workflow.

Tasks:
- Create/verify the repository layout from `DEVELOPMENT_RULES.md` (`frontend/`, `backend/`, and the 14 Markdown documentation files at repository root).
- Initialize frontend and backend TypeScript projects with the approved stack.
- Configure package scripts, strict TypeScript, ESLint, formatting conventions, path aliases where appropriate, and `.gitignore`.
- Add safe `.env.example` files and environment validation; do not commit real secrets.
- Extend the existing root `README.md` with setup instructions and links to the documentation set; do not create a competing second README.
- Configure Vitest/React Testing Library, backend test runner/Supertest, and Playwright baseline.
- Add CI for install, lint, typecheck, tests, and build.

Deliverables:
- Clean install and reproducible local start commands.
- Frontend and backend health/smoke tests.
- CI executes on pull requests.

Exit gate:
- Fresh checkout can install, lint, typecheck, test, and build without undocumented manual steps.

## 5. Phase 1 — Application Foundations and Shared Contracts

**Goal:** Establish app shell, backend structure, error handling, and API conventions.

Tasks:
- Implement Express app bootstrap, configuration, request logging, centralized error handling, 404 handling, validation middleware, and `/api/v1/health`.
- Implement frontend app bootstrap, router, layout shell, sidebar/topbar, responsive navigation, and not-found/error boundaries.
- Establish shared API response/error conventions and typed frontend API client with Axios.
- Establish TanStack Query provider, query-key conventions, cache invalidation pattern, and Zustand usage boundaries.
- Implement Light/Dark/System theme behavior and persistence.
- Add reusable UI primitives and loading/empty/error/feedback patterns.

Deliverables:
- Navigable application shell with theme switching.
- Backend health endpoint and standard error responses.
- Shared layout and API conventions.

Exit gate:
- Responsive shell works at documented breakpoints; all theme modes work; no protected business feature is represented as complete yet.

## 6. Phase 2 — Authentication, RBAC, User Administration and Audit

**Goal:** Secure the application before exposing business data.

Tasks:
- Implement Prisma identity schema, roles, permissions, user-role and role-permission relations, refresh-token storage, and audit log foundation.
- Implement password hashing, login, refresh rotation, logout/revocation, current-user endpoint, profile update, and password change.
- Implement access-token authentication middleware and exact granular permission middleware.
- Implement refresh-cookie settings, double-submit CSRF, Origin/Referer allowlist, CORS, and auth rate limits.
- Seed default roles and exact permissions from `PRD.md`; verify the least-privilege mapping.
- Build login, session-expiry, profile, and access-denied UI.
- Implement Super Admin user/role management and protected audit reading according to API contract.

Deliverables:
- Working authentication lifecycle.
- Exact default RBAC seed.
- Audit trail for documented sensitive operations.

Exit gate:
- Automated tests cover every role's allow/deny behavior, maker-checker relevant permissions, IDOR, refresh rotation, logout revocation, CSRF, and session expiry. Frontend menu hiding is not accepted as authorization.

## 7. Phase 3 — Master Data and Organization

**Goal:** Provide valid reference data for operational modules.

Tasks:
- Implement departments, employees, shifts, employee shift assignments, products, materials, BOM headers/items, production lines, machines, warehouses, suppliers, and defect categories as specified in `DATABASE_SCHEMA.md`.
- Add create/read/update/deactivate APIs (no hard delete) with per-domain permissions for each resource, including BOM versioning.
- Implement server-side validation for active/inactive references, unique codes, relations, and effective dates.
- Build list/detail/form pages with search, filters, pagination, validation, and empty/error states.
- Seed realistic synthetic automotive master data.

Deliverables:
- Master data management screens and APIs.
- Relationally valid repeatable seed data.

Exit gate:
- Referential integrity, unique constraints, role access, and one-shift-per-employee-per-work-date rule are tested.

## 8. Phase 4 — Inventory Core and Ledger

**Goal:** Implement the authoritative inventory foundation before connecting procurement and production.

Tasks:
- Implement inventory items, warehouses, status-specific balances, immutable inventory transactions, and reservations.
- Implement atomic generic stock-in, stock-out, adjustment, transfer, and status-reclassification services/endpoints with exact permissions.
- Keep `inventory.adjust` and `inventory.reclassify` Super Admin-only by default.
- Implement paired transfer entries and reconciliation under one `transfer_group_id`.
- Implement reservation, partial consumption, release, and exact reserved-balance reconciliation.
- Build inventory overview, item/warehouse/status balance views, transaction history, reservation visibility, and status filters.
- Show physical on-hand, AVAILABLE on-hand, reserved, and available-to-issue as distinct concepts.

Deliverables:
- Status-aware inventory ledger and balance APIs/UI.
- Concurrency-safe stock operations.

Exit gate:
- Tests cover negative-stock prevention, concurrent reservation/issue, status restrictions, paired transfers, reclassification quantity conservation, append-only ledger behavior, and reservation reconciliation.

## 9. Phase 5 — Procurement and Goods Receipt

**Goal:** Connect internal demand to supplier purchasing and accepted inventory.

Tasks:
- Implement supplier management and Purchase Requisition create/edit/submit/cancel/approve/reject workflows.
- Derive requester identity and department from the authenticated user's active employee record.
- Enforce own-requisition access for department users and global procurement management for Procurement Staff.
- Enforce maker-checker with no role exception: requester cannot approve own requisition; PO creator cannot approve own PO.
- Implement PO submit, `CLOSED_SHORT` closure, and cancellation of unreceived `SENT` POs.
- Implement one approved requisition → at most one PO → one supplier; validate PO lines against approved requisition items and quantities.
- Implement PO approval/send, Goods Receipt draft, line-level received/accepted/rejected quantities, and confirmation.
- On receipt confirmation, atomically update accepted AVAILABLE stock, cumulative PO item quantities, receipt records, ledger, and audit data.
- Derive PO completion from cumulative physical receipt across all lines; rejected units count as physically received but never as AVAILABLE stock.
- Build requisition, approval, supplier, PO, and receipt UI.

Deliverables:
- End-to-end requisition-to-Goods-Receipt flow.

Exit gate:
- Partial receipt, rejected quantity, over-receipt prevention, duplicate confirmation/idempotency, immutable confirmed receipts, permission ownership, and atomic inventory update are tested.

## 10. Phase 6 — Production Planning and Execution

**Goal:** Plan and execute production with traceable material reservation and output.

Tasks:
- Implement production orders and status transitions.
- Validate active product/BOM version, target quantity, and designated output warehouse.
- Calculate BOM requirements and reserve AVAILABLE material atomically.
- Implement production line schedules, shift allocations, planned exclusion intervals, and schedule capacity/overlap validation.
- Require allocation quantities to sum to the production order target.
- Implement start, batch creation, output recording to WORK_IN_PROGRESS, material consumption, reservation reduction/release, and completion that releases unused reservations.
- Attribute output/results to the relevant line-shift schedule for reporting.
- Build production order, planning, schedule, execution, batch, and result UI.

Deliverables:
- Production order lifecycle from draft to completed.
- Material and output traceability.

Exit gate:
- Tests cover state transitions, insufficient stock, schedule overlap across shifts, capacity, allocation totals, concurrent reservations, output warehouse, WIP staging, consumption/reservation reconciliation, and completion without automatic QC release.

## 11. Phase 7 — Quality Control and Finished-Goods Disposition

**Goal:** Complete the production-to-quality traceability loop.

Tasks:
- Implement batch-based quality inspections, defect records/categories, corrective actions, and immutable submitted inspection records.
- Enforce inspected = passed + failed + rework.
- Implement first inspection dispositions from WORK_IN_PROGRESS.
- Implement authorized rework completion from REWORK to QC_HOLD and linked reinspection from QC_HOLD.
- Derive inspection outcome (`PASSED`, `FAILED`, `REWORK_REQUIRED`, `PARTIALLY_PASSED`) from quantities; do not let client choose an inconsistent aggregate status.
- Preserve batch-level final disposition for KPI calculations and prevent reinspection double counting.
- Build inspection, defect analysis, corrective action, and batch disposition UI.

Deliverables:
- Full QC inspection, rework, reinspection, and release workflow.

Exit gate:
- Tests cover mixed outcomes, uninspected remainder, repeated/partial rework, invalid source status, over-disposition, idempotency, quantity conservation, and final pass/defect counts.

## 12. Phase 8 — Maintenance and Downtime

**Goal:** Track machine maintenance and downtime with production-line context.

Tasks:
- Implement machines, maintenance work orders, technician assignment, work-order transitions, and downtime intervals.
- Model request intake as an `OPEN` maintenance work order; do not introduce a separate request table in v1.
- Implement downtime recording, work-order completion, and readiness verification as separate actions; only passed verification ends downtime and returns the machine to OPERATIONAL/IDLE.
- Validate downtime type, line-stopping flag, interval boundaries, and machine/line relationships.
- Build machine status, work order, downtime history, and maintenance pages.

Deliverables:
- Maintenance work order and downtime lifecycle.

Exit gate:
- Tests cover work-order transitions, machine state consistency, downtime closure, overlapping intervals, and maintenance history.

## 13. Phase 9 — Dashboard, KPI, Reports and Analytics

**Goal:** Present trustworthy cross-module operational insight.

Tasks:
- Implement backend aggregate/query services for dashboard cards, charts, tables, and reports.
- Apply domain permission filtering to every dashboard/report aggregate; do not return unauthorized domain sections.
- Implement PRD KPI definitions exactly: Production Achievement, Defect Rate, Quality Pass Rate, Availability, Performance, OEE, Inventory Value, Available Inventory Value, and Inventory Turnover (N/A with reason in v1).
- Implement schedule-aware OEE: planned exclusions, unioned unplanned line-stopping downtime, mixed-product ideal cycle time, schedule-attributed output, and provisional/N/A handling.
- Implement date filtering in `Asia/Jakarta`, UTC timestamp storage, IDR display, pagination, and allowlisted sorting.
- Implement report views and exports guarded by `reports.export`.
- Build executive dashboard, operational dashboards, chart drilldowns, KPI definitions, and source/period/filter context.

Deliverables:
- Dashboard and report experiences backed by authoritative aggregates.

Exit gate:
- Deterministic fixtures validate each KPI, date boundary, permission filter, zero denominator, missing data, mixed-product OEE, and no double counting.

## 14. Phase 10 — AI Assistant P1 (Read-only)

**Goal:** Add grounded natural-language access to already verified operational data.

Tasks:
- Implement conversation/message persistence, ownership checks, deletion, bounded history, and token usage metadata.
- Implement backend AI orchestrator and registered read-only tools from `AI_INTEGRATION.md`.
- Enforce `ai.chat`, the role tool allowlist, each underlying domain permission, tool argument validation, result limits, and domain service access.
- Implement backend-authoritative calculations and source/period/filter/freshness context.
- Add prompt-injection defenses, sensitive-data minimization, timeouts, bounded retries, rate limits, and provider error handling.
- Build chat UI with loading, failure, insufficient-data, source context, and conversation management states.

Deliverables:
- AI Assistant P1 for authorized production, inventory, quality, maintenance, procurement, and analytics queries.

Exit gate:
- Evaluation covers numeric correctness, grounding, permission denial, cross-user conversation isolation, prompt injection, insufficient data, provider failure, rate limits, and proof that no operational write tool exists.

## 15. Phase 11 — Hardening, UAT, Deployment and Release

**Goal:** Verify the integrated product and prepare a reproducible portfolio deployment.

Tasks:
- Complete cross-module integration and end-to-end tests from `TESTING_STRATEGY.md`.
- Run security checks: authentication, RBAC, IDOR, CSRF, CORS, XSS, injection, rate limiting, secret exposure, and AI tool authorization.
- Run performance checks against documented staging targets and synthetic dataset sizes.
- Verify accessibility, responsive behavior, theme persistence, loading/empty/error states, and browser deep-link refresh.
- Validate repeatable seeds and demo accounts; remove unsafe sample credentials/secrets.
- Deploy staging, run migrations and UAT, verify backups/restore procedure, and rehearse rollback.
- Deploy frontend/backend/database using `DEPLOYMENT_GUIDE.md`; verify health, logs, and critical workflows.
- Update the existing root `README.md` with architecture, setup, environment variables, scripts, demo limitations, and deployment links.

Deliverables:
- Release candidate, test evidence, deployment documentation, and portfolio-ready demo.

Exit gate:
- Required CI checks pass; critical/high defects are closed; staging UAT is accepted; backup/rollback steps are verified; no secrets or real sensitive data are exposed.

## 16. Post-v1 / Explicitly Deferred

Do not include these in the initial v1 release without a separate approved scope change:
- P2 predictive analytics, anomaly detection, and forecasting.
- IoT/PLC integration and real-time machine telemetry.
- SAP/ERP integration.
- Barcode hardware integration.
- Computer-vision defect detection.
- Native mobile applications.
- Email/push notifications.
- Automated supplier returns or scrap disposition for quarantined stock.
- AI-initiated operational writes or autonomous factory control.

## 17. Cross-phase Definition of Done

Every task and phase must satisfy the applicable requirements in `AGENTS.md`, `DEVELOPMENT_RULES.md`, `TESTING_STRATEGY.md`, and the domain specifications. At minimum:
- Scope and acceptance criteria are explicit.
- API, database, and UI contracts agree.
- Server-side validation and permissions are implemented.
- Critical business invariants and failure paths have automated tests.
- Migrations and synthetic seeds are repeatable.
- Loading, empty, error, and access-denied UI states exist where relevant.
- Documentation is updated with implementation changes.
- Verification results are reported honestly.

## 18. Recommended Execution Mode

Work one phase at a time and split each phase into small tasks that can be reviewed independently. For each task, the AI coding agent must first present a concise implementation plan and wait for approval when the task changes architecture, data model, permissions, business policy, or v1 scope. Routine implementation within an already approved task may proceed under `AGENTS.md`.

Do not ask the AI to "build all of ForgeIQ" in one prompt. Start with Phase 0, verify its exit gate, and then continue sequentially.
