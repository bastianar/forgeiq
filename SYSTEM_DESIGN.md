# ForgeIQ — System Design

**Version:** 1.4  
**Status:** Approved architecture baseline
**Architecture:** Modular Monolith

## 1. Architecture Overview
ForgeIQ uses a modular monolith for v1: one backend deployment, one PostgreSQL database, and clearly separated domain modules. This keeps transactions and deployment manageable while preserving boundaries that could support future service extraction.

```mermaid
flowchart TD
    U[Browser / User] --> FE[React + TypeScript Frontend]
    FE --> API[Express REST API]
    API --> AUTH[Auth and RBAC]
    API --> MOD[Domain Modules]
    MOD --> DB[(PostgreSQL via Prisma)]
    MOD --> AI[AI Orchestrator]
    AI --> OAI[OpenAI API]
    API --> LOG[Logging / Audit]
```

## 2. Application Layers
### Presentation
React pages, layouts, components, feature hooks, API services, and client stores. TanStack Query owns server state; Zustand is reserved for cross-page client state; local component state remains local. The frontend does not calculate authoritative stock or bypass backend business rules.

### Application
Express routes, controllers, services, repositories, validation schemas, and middleware. Controllers translate HTTP requests; services own business logic; repositories encapsulate persistence.

### Data
PostgreSQL is the source of truth. Prisma handles schema, migrations, relations, queries, and transactions.

### AI
An AI orchestration service uses registered backend tools. It has no database credentials and cannot run arbitrary SQL.

## 3. Domain Modules and Dependencies
- Dashboard reads aggregated data only from domains the current user may read: production, inventory, quality, maintenance, procurement, and employees.
- Production depends on products, BOM, inventory reservations/consumption, employees, lines, machines, and production-line shift schedules.
- Inventory depends on materials, products, warehouses, procurement receipts, and production consumption/output.
- Quality depends on production batches, orders, products, and inspectors.
- Maintenance depends on machines, lines, employees, and downtime.
- Procurement depends on suppliers, materials, departments, users, and inventory receipts.
- Employees depends on departments and shifts.
- Reports/Analytics read authorized data across domains.
- AI Assistant accesses only data exposed by permitted backend tools.

Modules must not directly modify another module's tables outside an explicitly defined service boundary or shared transaction orchestration.

## 4. Core Workflows
### 4.1 Procurement to Inventory
Requisition → approval → PO → supplier delivery → Goods Receipt draft → receipt confirmation → accepted quantity stock-in. Partial receipts are supported. Receipt confirmation, PO item received quantities, inventory ledger, and balance updates must be atomic and idempotent.

### 4.2 Production
Create order → validate active product and BOM version → check material availability → reserve required material → allocate the order across one or more confirmed line/shift schedules → start → record output/batch into WORK_IN_PROGRESS → consume actual material and update reservations → complete order and release unused reservations → QC inspection → release passed quantity to AVAILABLE. Pending, failed, and rework quantities are not available finished goods.

### 4.3 Quality
Select batch → record inspected/passed/failed/rework quantities → record defects → submit inspection → calculate disposition → release passed quantity or quarantine failed quantity → reclassify rework quantity to REWORK → complete physical rework → authorized QC action moves completed quantity to QC_HOLD → create linked reinspection → apply final disposition.

### 4.4 Maintenance
Create maintenance work order in `OPEN` (request intake) → review/approve → assign technician → update machine state → record downtime → complete work order → verify machine readiness (separate action) → end downtime and return to Operational or Idle → preserve maintenance history. Downtime ends only on a passed verification.

## 5. Transaction Integrity
Critical operations use database transactions:
- Stock-in/out/adjustment/transfer.
- Inventory reservation and release.
- Production material consumption.
- Production output inventory staging.
- QC release/quarantine disposition.
- Goods Receipt confirmation.
- Related audit and ledger records where required.

Use conditional atomic updates or row-level locking to prevent concurrent over-allocation. Reservation outstanding quantity is reserved minus consumed minus released; it must reconcile exactly with `inventory_balances.quantity_reserved` for AVAILABLE stock. Ledger entries are append-only for ordinary application users. Corrections use compensating transactions, not edits to confirmed movements.

## 6. Inventory Model
- `inventory_items` unifies stockable materials and products.
- Exactly one of `material_id` or `product_id` is populated.
- `inventory_balances` stores on-hand and reserved quantity by `(inventory_item, warehouse, status)`.
- Status buckets are `AVAILABLE`, `WORK_IN_PROGRESS`, `QC_HOLD`, `QUARANTINED`, and `REWORK`.
- `inventory_transactions` records physical movements and status reclassifications; each record has positive quantity and explicit source/destination status where applicable.
- `inventory_reservations` allocates only from `AVAILABLE` balances; other statuses cannot be reserved or issued.
- Available-to-issue quantity = `AVAILABLE.quantity_on_hand - AVAILABLE.quantity_reserved`.
- Status reclassification changes status buckets in the same warehouse but preserves total physical stock; it is not a net stock-in/out.
- Warehouse transfer creates exactly two paired rows: source TRANSFER_OUT (source warehouse and `from_status`) and destination TRANSFER_IN (destination warehouse and `to_status`), preserving item, quantity, and status under one `transfer_group_id`.
- Every affected balance and ledger record is updated atomically; stock cannot become negative.

## 7. Finished Goods Disposition
Production output is recorded against a batch and initially increases the product's `WORK_IN_PROGRESS` balance in the production order's required `output_warehouse_id`. Output is not automatically saleable/available finished goods. At inspection submission, inspected quantities are reclassified atomically: passed → `AVAILABLE`, failed → `QUARANTINED`, rework → `REWORK`; any uninspected remainder remains `WORK_IN_PROGRESS`. Reworked units move from `REWORK` to `QC_HOLD` for reinspection. Each inspection records its source status and optional prior inspection link; only quantity currently in that source bucket may be dispositioned. A unit must be represented in exactly one status bucket at a time, and status reclassification must preserve total physical on-hand quantity. The batch and inspection IDs are recorded as transaction references to prevent double counting and support traceability.

OEE is calculated at production-line/shift level from confirmed `production_line_schedules`, schedule allocations, production results attributed to those schedules, product ideal cycle times, and qualifying machine downtime. Only UNPLANNED downtime marked `is_line_stopping = true` counts against line Availability; overlapping intervals across machines on the same line are unioned to avoid double counting. Planned stops are excluded through explicit non-overlapping schedule exclusion intervals; qualifying unplanned downtime is clipped to the remaining scheduled windows so planned time is never subtracted twice. If output lacks final QC disposition, Quality/OEE is provisional or N/A. For mixed-product output, ideal run time is the sum of each product's ideal cycle time multiplied by its output. Missing schedule or cycle-time data yields N/A rather than an estimate.

## 8. Authentication and RBAC
- JWT access token is short-lived.
- Refresh token is stored as a secure, HttpOnly cookie and persisted as a hash for revocation.
- Passwords use Argon2id or bcrypt.
- Backend middleware authenticates and checks granular permissions.
- Permission keys follow `module.action`.
- Frontend menu visibility is a usability feature, not an authorization boundary. v1 uses module-level permissions and owner-scoped AI conversations; dashboard, report, analytics, and AI aggregations must be filtered to domains the user may read.
- Apply rate limits to login, refresh, and AI endpoints. Keep access tokens in frontend memory, not persistent browser storage; rotate refresh tokens and persist only their hashes.
- Refresh cookie must be `HttpOnly`, `Secure` in deployed environments, scoped to `Path=/api/v1/auth`, and use `SameSite=Lax` for same-site deployment or `SameSite=None; Secure` only when cross-site cookies are required.
- Cookie-authenticated refresh/logout operations must validate a double-submit CSRF token (non-HttpOnly CSRF cookie plus matching request header) and validate the request Origin/Referer against the configured allowlist. The client reads the CSRF value from `GET /api/v1/auth/csrf`, not from `document.cookie`. Access-token authenticated API requests must not rely on ambient cookies.

## 9. AI Architecture
Flow: user question → authenticate → authorize `ai.chat` → load owned conversation → classify intent → select registered tool(s) → check role tool allowlist → validate tool input and permissions → query through domain services → provide bounded data to model → validate response → store message and source metadata → return answer.

AI restrictions:
- No direct database connection or arbitrary SQL.
- No unregistered tools.
- A tool must be both on the role allowlist and covered by the user's permissions.
- No operational write actions in v1.
- Backend computes authoritative numeric KPIs.
- Minimize personal data in model context and logs.
- Clearly distinguish measured facts from predictions.
- State when data is insufficient.

## 10. Notifications
Business events such as low stock, production delay, high defect rate, machine breakdown, maintenance due, and PO updates create in-app notifications. Email and push notifications are out of v1 scope.

## 11. API and Error Standards
REST JSON under `/api/v1`. Standard success envelope: `{ success, message, data }`; errors: `{ success, message, error: { code, details } }`. Paginated responses include `meta` with page, limit, total records, and total pages.

HTTP semantics: 400 invalid request, 401 unauthenticated, 403 forbidden, 404 missing resource, 409 business conflict, 422 business validation failure, 429 rate limit, 500 internal error, 503 external service unavailable. Never expose stack traces, SQL, secrets, or tokens.

## 12. Logging and Observability
Use structured logs for application events, errors, authentication failures, critical business operations, AI request metadata, and performance. Avoid logging passwords, tokens, API keys, or unnecessary personal data. Maintain audit logs separately from diagnostic logs. Deleting an AI conversation hard-deletes its messages; logs must not retain message content.

## 13. Performance and Scalability
- Server-side pagination and filtering.
- Index foreign keys, status/date filters, and frequently searched identifiers.
- Optimize aggregate queries and avoid N+1 queries.
- Lazy-load frontend routes and cache appropriate server state.
- Debounce search inputs.
- Optimize charts and large tables.
- Use connection pooling and rate limiting.
- Do not introduce distributed cache or message brokers until justified.

## 14. Deployment Environments
Development, staging/testing, and production use separate configuration and databases. Frontend target is Vercel; backend target Railway or Render; database is managed PostgreSQL. Secrets are environment variables and never committed.

## 15. Architecture Decision Records
- ADR-001: Modular Monolith for v1.
- ADR-002: PostgreSQL relational database.
- ADR-003: Prisma ORM and migrations.
- ADR-004: REST API with `/api/v1`.
- ADR-005: JWT access token plus revocable refresh token.
- ADR-006: Granular RBAC enforced by backend.
- ADR-007: OpenAI API accessed only by backend.
- ADR-008: Synthetic data for portfolio demonstration.
- ADR-009: AI uses registered domain tools, not arbitrary SQL.
- ADR-010: Database transactions for critical business operations.
- ADR-011: Unified inventory item, balance, ledger, and reservation model.
- ADR-012: Batch-based QC disposition before finished-goods release.
- ADR-013: Inventory status is modeled as a warehouse-balance dimension (not as separate inventory items or separate warehouses).

## 16. Acceptance Criteria
Architecture layers and module boundaries are explicit; core workflows preserve integrity; backend authorization is mandatory; AI is data-grounded and read-only; API errors and pagination are standardized; deployment environments and secrets are documented.
