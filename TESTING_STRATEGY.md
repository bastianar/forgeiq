# ForgeIQ — Testing Strategy

**Version:** 1.3  
**Status:** Approved quality baseline


## 1. Objectives
Testing verifies correctness, security, data integrity, usability, and reliability across frontend, backend, database, API, AI, and deployment.

## 2. Scope and Tools
- Unit: Vitest.
- UI/component: React Testing Library + Vitest.
- API/integration: Supertest and isolated PostgreSQL test database.
- E2E: Playwright.
- Static checks: ESLint and TypeScript.
- API contract: OpenAPI/Swagger review and tests.

## 3. Testing Pyramid
1. Unit tests: many fast tests for pure functions and domain services.
2. Integration tests: database, API, transactions, authorization, and module boundaries.
3. E2E tests: a smaller set of complete user journeys.

## 4. Frontend Testing
Test:
- Shared components and responsive states.
- Login and session-expiry behavior.
- Permission-based navigation.
- Forms and client validation.
- Tables, filters, sorting, pagination.
- Loading, empty, error, and success states.
- Light, Dark, and System themes.
- Chart labels and accessible summaries.
- AI chat loading, source display, and failure handling.

Do not rely on frontend tests to prove backend authorization.

## 5. Backend Unit Testing
Prioritize:
- Authentication and token lifecycle.
- Permission evaluation.
- Production state transitions.
- BOM material requirement calculations.
- Inventory availability, reservation calculations, and low-stock thresholds using AVAILABLE quantity_available.
- Stock movement direction.
- Goods Receipt accepted/rejected reconciliation.
- QC quantity reconciliation and disposition.
- KPI calculations (including period-matched production target allocations) and N/A behavior.
- AI tool argument and permission validation.

## 6. API Integration Testing
Verify:
- Correct methods and response envelopes.
- Authentication and permission enforcement.
- Validation of body, path, and query parameters.
- Pagination and allowlisted sorting.
- Expected HTTP status codes.
- Owner scoping for conversations and notifications.
- Idempotency and duplicate request handling.
- Centralized errors without leaked stack traces or secrets.

## 7. Database and Transaction Testing
Use an isolated PostgreSQL database. Test foreign keys, unique constraints, check constraints, migrations, seed repeatability, and rollback behavior.

Critical invariants:
- Inventory on-hand and reserved quantities cannot become negative for any item/warehouse/status balance.
- Only `AVAILABLE` balances may be reserved or issued.
- Status reclassification preserves total physical on-hand across status buckets and cannot overdraw the source status.
- Production output enters `WORK_IN_PROGRESS`; QC disposition moves inspected quantities to `AVAILABLE`, `QUARANTINED`, or `REWORK`; uninspected remainder stays unreleased.
- Rework moves to `QC_HOLD` only after an authorized rework-completion action, is bounded by the originating inspection quantity, and is linked to a new reinspection; mixed dispositions produce `PARTIALLY_PASSED`.
- Reserved quantity cannot exceed on-hand quantity.
- Available = on-hand − reserved.
- Stock ledger and balance update atomically.
- Transfer creates exactly paired source TRANSFER_OUT and destination TRANSFER_IN entries with matching item, quantity, status, and transfer_group_id; both warehouse balances update atomically.
- Production consumption and reservation updates are atomic. Outstanding reservation (reserved − consumed − released) equals AVAILABLE `quantity_reserved`; consumption reduces on-hand and reserved equally; release reduces reserved only.
- Goods Receipt confirmation updates accepted stock once only; cumulative physical received = accepted + rejected.
- Warehouse transfers preserve inventory status and reconcile paired ledger entries.
- Status reclassification is not counted as net stock-in/out.
- QC release does not double-count batch output.
- Submitted inspection quantity equals passed + failed + rework. Quality pass/defect KPIs use final batch disposition and never double-count reworked units across inspection/reinspection records.
- PO received quantity cannot exceed ordered quantity unless a documented tolerance policy is adopted. PO completion is based on physical received quantity across all lines; rejected quantity does not enter AVAILABLE stock.

Concurrency tests must attempt simultaneous reservations, stock-outs, transfer pairs, status reclassifications, and receipt confirmations to ensure no over-allocation, unpaired transfer, or duplicate movement. Test line-shift schedule overlap across different shift IDs, schedule allocation totals matching order targets, and per-schedule allocations not exceeding line capacity; only unplanned line-stopping downtime contributes to line Availability; overlapping downtime intervals are unioned to prevent double counting; planned exclusion intervals are non-overlapping, contained in the schedule, and subtracted once; unplanned downtime is clipped to the remaining scheduled windows; incomplete QC disposition makes OEE provisional/N/A.

Additional required cases:
- Master data: per-domain permission allow/deny, no hard delete, deactivated records rejected on new documents, used BOM items immutable.
- PO: submit only from `DRAFT`; self-approval rejected for every role including Super Admin, and for anyone who edited or submitted the record; `close-short` only from `PARTIALLY_RECEIVED`, with reason, not by the creator, and not with a draft receipt; `SENT` cancel only with zero receipt; concurrent receipt confirmation versus close/cancel.
- Production completion releases outstanding reservations atomically and rejects later consumption.
- Maintenance: work-order completion leaves downtime open; passed verification ends it at verification time; failed verification changes nothing; verification rejected while work is in progress.
- AI: each role is denied tools outside its allowlist even when it holds the data permission, and denied allowlisted tools without permission.
- Inventory Turnover returns N/A with a reason.
- Material options: accessible with `procurement.request` without `inventory.read`, and never returns cost or stock.

## 8. Cross-module Integration Tests
- Procurement → Goods Receipt → Inventory.
- Inventory reservation → Production start/consumption.
- Production batch → Quality Inspection → Finished Goods disposition.
- Maintenance downtime → Machine/line availability reporting.
- Operational data → Dashboard and Analytics.
- Authorized operational data → AI tools.

## 9. End-to-End Scenarios
1. Login as each representative role and verify access, including requester-only Purchase Requisition visibility and Procurement Staff management access.
2. Create and plan a production order with available materials, an active output warehouse, and schedule allocations whose quantities equal the order target.
3. Reject planning when material is insufficient.
4. Record output, consume materials, and complete production.
5. Inspect batch and release passed quantity.
6. Create a PO only from an approved requisition (one PO per requisition), reject mismatched PO lines, then confirm a partial Goods Receipt and verify inventory.
7. Prevent duplicate receipt confirmation.
8. Record machine downtime and complete maintenance work.
9. Generate a report and export with permission.
10. Ask AI a data-grounded question and verify source/permission behavior.
11. Switch Light/Dark/System theme and navigate across modules.
12. Create overlapping production-line shift schedules and verify the second confirmed schedule is rejected.
13. Verify OEE uses scheduled production time, planned exclusions, unioned downtime intervals, and product-specific ideal cycle times; missing inputs produce N/A.

## 10. Security Testing
Test authentication, RBAC, IDOR, session revocation, CSRF protections for refresh/logout cookies, SameSite/Secure/HttpOnly cookie attributes, Origin/Referer allowlist checks, XSS, SQL injection resistance, CORS, rate limiting, secret exposure, prompt injection, unauthorized tool execution, and cross-user conversation access.

## 11. Performance Targets
Initial targets to validate in a defined staging environment:
- Standard API P95 ≤ 500 ms for representative non-aggregate requests.
- Dashboard summary API P95 ≤ 1.5 s for representative dataset.
- Common client interaction feedback ≤ 200 ms, excluding network operations.
- Initial page load ≤ 3 s under documented test conditions.
- AI response latency measured separately because it depends on external provider and prompt/tool complexity.

These are targets, not guaranteed production SLAs.

## 12. AI Evaluation
Use fixed test questions and synthetic fixtures. Evaluate factual correctness, correct tool selection, arithmetic accuracy, permission compliance, grounding, source transparency, uncertainty handling, prompt injection resistance, and provider failure behavior. Predictive features require separate evaluation against held-out historical/synthetic test data and must not be presented as validated industrial forecasts without evidence.

## 13. Test Data
Use synthetic and isolated data. Test fixtures must include normal, boundary, invalid, conflicting, and insufficient-data cases. Never run destructive test seeding against production.

## 14. CI Pipeline
Install dependencies → lint → typecheck → unit tests → integration tests → production build → selected E2E checks → artifact/deployment. Production release requires successful required checks and review.

## 15. Bug Severity
- Critical: data corruption, security breach, or core service unavailable.
- High: major business workflow blocked or materially incorrect.
- Medium: feature degraded with workaround.
- Low: cosmetic or minor usability issue.

## 16. Coverage and Definition of Done
Target at least 70% coverage for critical business logic, while explicitly testing every important invariant and failure path. A feature is done when relevant tests pass, regressions are checked, and known limitations are documented.
