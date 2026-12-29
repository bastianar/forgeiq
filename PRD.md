# ForgeIQ — Product Requirements Document (PRD)

**Version:** 1.3  
**Status:** Approved product baseline

**Tagline:** Transforming Manufacturing Data into Intelligent Decisions.  
**Product:** AI-Powered Manufacturing Intelligence Platform  
**Company:** PT Forge Automotive Manufacturing (fictional)  

## 1. Product Overview
ForgeIQ is an integrated manufacturing operations platform for a fictional automotive manufacturer. It centralizes production, inventory, quality control, maintenance, procurement, employee/shift information, reporting, and AI-assisted operational analysis.

The project uses synthetic data and is intended as an advanced full-stack portfolio project. The initial business locale is Indonesia: use IDR for monetary display and `Asia/Jakarta` as the default business timezone (store timestamps in UTC and convert at presentation/report boundaries). It is not a live industrial control system and does not directly control factory machinery.

## 2. Problems to Solve
1. Operational data is scattered across departments.
2. Production achievement is difficult to monitor consistently.
3. Raw-material availability is not visible in one place.
4. Defect analysis relies on manual consolidation.
5. Machine downtime and maintenance history are fragmented.
6. Management reporting takes too long.
7. Operational decisions are not consistently supported by shared data.

## 3. Goals and Non-goals
### Goals
- Provide one operational view across core manufacturing modules.
- Preserve traceability of stock movements and operational changes.
- Calculate clearly defined manufacturing KPIs.
- Enforce role-based access on the backend.
- Provide an AI assistant that answers questions using authorized operational data.
- Deliver a responsive dashboard with Light, Dark, and System themes.

### Non-goals for v1
- Direct IoT/PLC machine integration.
- SAP or other ERP integration.
- Dedicated barcode hardware integration.
- Computer-vision defect detection.
- Native mobile applications.
- Payment processing.
- Autonomous AI control of production or inventory transactions.
- Automated supplier-return or scrap-disposition workflows for QUARANTINED inventory; quarantined stock remains blocked, and any exceptional adjustment/reclassification requires authorized Super Admin action with a reason and audit trail.

## 4. Users and Roles
- **Super Admin:** manages users, roles, configuration, and system access.
- **Production Manager:** plans and monitors production orders and lines.
- **Warehouse Staff:** manages stock-in/out, transfers, and physical Goods Receipt confirmation; adjustment/reclassification is restricted by default.
- **Quality Control:** records inspections, defects, and corrective actions.
- **Maintenance Staff:** manages machines, work orders, and downtime.
- **Procurement Staff:** manages requisitions, suppliers, and purchase orders; Warehouse Staff confirms physical Goods Receipts.
- **HR Staff:** manages employee, department, and shift records.
- **Executive:** views permitted dashboards, analytics, and reports.

Access is governed by granular permissions. Hiding a frontend menu is not authorization; every protected backend operation must enforce permission checks.

### Default role-permission baseline
The following is the initial least-privilege seed policy. Slash-separated action names in the table expand to exact permission keys listed in `API_SPECIFICATION.md`; shorthand strings are never stored as permissions. Super Admin receives all permissions. Executive receives read-only permissions for dashboard, reports, analytics, and the operational domains (production, inventory, quality, maintenance, procurement, and employees), plus `ai.chat`; it does not receive write, approval, export, user-management, or audit permissions by default. Production Manager receives dashboard access, all production actions (including `production.manage_master`), read-only inventory/quality/maintenance access, `procurement.request` for own purchase requisitions, reports, analytics, and `ai.chat`. Warehouse Staff receives inventory read, stock-in, stock-out, and transfer permissions; `procurement.request` for own requisitions; procurement read and goods-receipt receive permissions; dashboard access; and inventory/receipt-scoped `ai.chat`. Warehouse Staff does not receive inventory adjustment or generic status-reclassification permissions by default. Quality Control receives quality read/inspect/manage, production and inventory read, `procurement.request` for own requisitions, dashboard, reports, and quality/production-scoped `ai.chat`. Maintenance Staff receives maintenance read/create/manage, production read, `procurement.request` for own requisitions, dashboard, reports, and maintenance-scoped `ai.chat`. Procurement Staff receives procurement request/read/create/update/approve, inventory read, dashboard, reports, and procurement-scoped `ai.chat`; physical receipt confirmation belongs to Warehouse Staff. HR Staff receives employee read/manage, `procurement.request` for own requisitions, and dashboard access. `inventory.adjust`, `inventory.reclassify`, `inventory.manage_master`, `users.manage`, and `audit.read` are Super Admin-only by default. This is a portfolio seed policy, not a production security certification.

| Role | Default permission scope |
|---|---|
| Super Admin | All documented permissions, including `users.manage` and `audit.read` |
| Production Manager | `dashboard.read`, `production.read/create/update/plan/start/complete/cancel/manage_master`, `inventory.read`, `quality.read`, `maintenance.read`, `procurement.request`, `reports.read`, `analytics.read`, `ai.chat` |
| Warehouse Staff | `dashboard.read`, `inventory.read/stock_in/stock_out/transfer`, `procurement.request`, `procurement.read/receive`, `ai.chat` (inventory/receipt data only) |
| Quality Control | `dashboard.read`, `quality.read/inspect/manage`, `production.read`, `inventory.read`, `procurement.request`, `reports.read`, `ai.chat` (quality/production data only) |
| Maintenance Staff | `dashboard.read`, `maintenance.read/create/manage`, `production.read`, `procurement.request`, `reports.read`, `ai.chat` (maintenance data only) |
| Procurement Staff | `dashboard.read`, `procurement.request/read/create/update/approve`, `inventory.read`, `reports.read`, `ai.chat` (procurement data only) |
| HR Staff | `dashboard.read`, `employees.read`, `employees.manage`, `procurement.request` |
| Executive | `dashboard.read`, `production.read`, `inventory.read`, `quality.read`, `maintenance.read`, `procurement.read`, `employees.read`, `reports.read`, `analytics.read`, `ai.chat` (read-only) |

Slash-separated action names in the table expand to exact permission keys (for example `inventory.read`, `inventory.stock_in`); they are not literal permission keys. The generic `inventory.reclassify` endpoint is Super Admin-only; QC disposition is performed through the QC workflow under `quality.inspect`, and production output staging is performed through the production workflow under its production permission. Dashboard, report, analytics, and AI responses must include only domains the user is authorized to read. v1 uses module-level RBAC for most resources. Explicit row-level exceptions are requester ownership for Purchase Requisitions and owner-scoped AI conversations; general department-level or row-level authorization is not implemented. Users granted `procurement.request` must have an active linked employee record; requester identity and department are derived server-side from that record.

### Master data permissions
Master data is managed per domain and is never hard-deleted; records are deactivated.

| Master data | Manage permission | Default roles besides Super Admin |
|---|---|---|
| Products, BOM, production lines | `production.manage_master` | Production Manager |
| Materials, warehouses | `inventory.manage_master` | None |
| Machines | `maintenance.manage` | Maintenance Staff |
| Defect categories | `quality.manage` | Quality Control |
| Suppliers | `procurement.create` / `procurement.update` | Procurement Staff |
| Employees, departments, shifts | `employees.manage` | HR Staff |

A deactivated record cannot be selected on new documents; existing documents and remaining stock continue to be processed.

Holders of `procurement.request` can list active materials for requisitions (ID, code, name, unit only, without cost or stock); this does not grant `inventory.read`.

### AI tool access
AI access requires both a role tool allowlist (`AI_INTEGRATION.md`) and the backend permissions for the underlying data.

## 5. Product Modules
1. Executive Dashboard.
2. Production Management: orders, lines, results, batches, material consumption.
3. Inventory Management: materials, products, warehouses, balances, reservations, transactions.
4. Quality Control: inspections, defects, corrective actions, QC disposition.
5. Maintenance: machines, work orders, downtime.
6. Procurement: requisitions, suppliers, purchase orders, goods receipts.
7. Employees and Shifts.
8. Reports and Analytics.
9. AI Assistant.
10. User, role, notification, and audit administration.

## 6. Core Business Workflows
### Production
Create order → validate product/BOM/output warehouse → check and reserve material → allocate the order across production-line shift schedules → start → record output and batches → record material consumption → complete order (unused reservations are released) → inspect batch → release passed quantity to available finished goods; failed or pending quantities remain unavailable pending disposition.

### Procurement
Purchase requisition → approval → one purchase order (one supplier) → supplier delivery → goods receipt → confirm accepted quantity → inventory update. v1 creates one PO from each approved requisition; PO lines match the approved requisition items and quantities. Partial receipt is supported. A PO alone never increases stock. The requester/creator of a requisition or PO cannot approve their own record (maker-checker rule), with no exception for any role, including Super Admin. The same applies to anyone who edited or submitted the record. A partially received PO may be closed as `CLOSED_SHORT`; a sent PO with no physical receipt may be cancelled. The remaining demand requires a new requisition.

### Inventory
Every stock change creates an immutable ledger transaction and updates the corresponding warehouse balance in the same database transaction. A balance is keyed by inventory item, warehouse, and inventory status. The v1 statuses are `AVAILABLE`, `WORK_IN_PROGRESS`, `QC_HOLD`, `QUARANTINED`, and `REWORK`. Only `AVAILABLE` stock can be reserved or issued for ordinary production/material use. `quantity_available = quantity_on_hand - quantity_reserved`; other statuses are not reservable. Negative stock is prohibited. Status reclassification is an auditable movement between status buckets and must not change the total physical quantity.

### Quality
v1 production QC inspection is batch-based; incoming supplier material acceptance/rejection is recorded on Goods Receipt items, not as a production-batch inspection. Inspected quantity must reconcile with passed, failed, and rework quantities. Each submitted inspection records its quantity disposition; the overall inspection status is derived from the disposition: `PASSED` when all inspected units pass, `FAILED` when all fail, `REWORK_REQUIRED` when all require rework, and `PARTIALLY_PASSED` for mixed outcomes. For the first inspection, passed quantities move from `WORK_IN_PROGRESS` to `AVAILABLE`; failed quantities move to `QUARANTINED`; rework quantities move to `REWORK`. After rework, an authorized QC completion action moves the repaired quantity from `REWORK` to `QC_HOLD` before reinspection; the reinspection references the originating inspection and applies the resulting disposition from `QC_HOLD`. Uninspected output remains `WORK_IN_PROGRESS` on first inspection or `QC_HOLD` during reinspection; it is never available stock.

### Maintenance
Maintenance request/review → assignment → machine marked Maintenance/Breakdown as appropriate → downtime recorded → work order completed → machine readiness verified → downtime ends and machine returns to Operational or Idle. Recording downtime, completing the work order, and verifying readiness are three separate actions.

## 7. Status Definitions
- Production Order: `DRAFT`, `PLANNED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED` (valid transitions: DRAFT→PLANNED/CANCELLED; PLANNED→IN_PROGRESS/CANCELLED; IN_PROGRESS→COMPLETED; terminal states cannot be reopened through ordinary API actions).
- Production Line Schedule: `PLANNED`, `CONFIRMED`, `CANCELLED` (PLANNED→CONFIRMED/CANCELLED; a CONFIRMED schedule may be cancelled only if no production has started and allocations are reassigned; CANCELLED is terminal).
- Inventory Reservation: `ACTIVE`, `PARTIALLY_CONSUMED`, `CONSUMED`, `RELEASED` (ACTIVE→PARTIALLY_CONSUMED/CONSUMED/RELEASED; PARTIALLY_CONSUMED→CONSUMED/RELEASED; terminal states cannot be reopened. Consumption reduces outstanding reservation; release clears only the remaining reserved quantity).
- Inventory Status: `AVAILABLE`, `WORK_IN_PROGRESS`, `QC_HOLD`, `QUARANTINED`, `REWORK`.
- Quality Inspection: `PENDING`, `PASSED`, `FAILED`, `REWORK_REQUIRED`, `PARTIALLY_PASSED` (PENDING→one derived submitted outcome; submitted inspections are immutable).
- Corrective Action: `OPEN`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED` (OPEN→IN_PROGRESS/CANCELLED; IN_PROGRESS→COMPLETED/CANCELLED; terminal states cannot be reopened).
- Machine: `OPERATIONAL`, `IDLE`, `MAINTENANCE`, `BREAKDOWN` (maintenance/breakdown states are entered through maintenance workflows; return to OPERATIONAL/IDLE requires successful readiness verification, after any work in progress is completed).
- Maintenance Work Order: `OPEN`, `APPROVED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED` (OPEN→APPROVED/CANCELLED; APPROVED→IN_PROGRESS/CANCELLED; IN_PROGRESS→COMPLETED; terminal states cannot be reopened).
- Machine Downtime Type: `PLANNED`, `UNPLANNED`.
- Purchase Requisition: `DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `CANCELLED` (DRAFT→PENDING_APPROVAL/CANCELLED; PENDING_APPROVAL→APPROVED/REJECTED; terminal states cannot be reopened through ordinary API actions).
- Purchase Order: `DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `SENT`, `PARTIALLY_RECEIVED`, `COMPLETED`, `CLOSED_SHORT`, `CANCELLED` (transitions: DRAFT→PENDING_APPROVAL/CANCELLED; PENDING_APPROVAL→APPROVED/CANCELLED; APPROVED→SENT/CANCELLED; SENT→PARTIALLY_RECEIVED/COMPLETED/CANCELLED (cancel only with no physical receipt); PARTIALLY_RECEIVED→COMPLETED/CLOSED_SHORT; terminal states cannot be reopened through ordinary API actions).
- Goods Receipt: `DRAFT`, `CONFIRMED`, `CANCELLED`; only DRAFT can be confirmed or cancelled. CONFIRMED is immutable through ordinary API actions; corrections require compensating records.

## 8. Dashboard KPIs
- Production Achievement = actual produced quantity in the selected period / planned target quantity allocated to the same period × 100%. At order level, use the order target; at line/shift/period level, use the sum of `production_order_schedule_allocations.planned_quantity` for the selected schedules.
- Defect Rate = final failed units in QUARANTINED / (final passed units in AVAILABLE + final failed units in QUARANTINED) × 100%, scoped to production batches in the reporting period. Rework/QC_HOLD/WIP units are not final dispositions and are excluded until resolved.
- Quality Pass Rate = final passed units in AVAILABLE / (final passed units in AVAILABLE + final failed units in QUARANTINED) × 100%, scoped to production batches in the reporting period. Reinspection must not double-count units; derive these KPIs from batch-level final disposition ledger balances, not by summing inspection rows.
- Availability = operating time / planned production time × 100%.
- Performance = (ideal cycle time × total output / operating time) × 100%; for mixed products, sum each product's ideal cycle time × output before dividing by operating time. Convert all time values to the same unit.
- OEE = Availability × Performance × Quality.
- Inventory Value = sum of physical on-hand quantity across all inventory statuses × applicable unit cost. Available Inventory Value = AVAILABLE `quantity_on_hand` × unit cost (includes reserved units because reservation does not remove physical stock). If a separate unreserved/issuable value is shown, calculate it from `quantity_available` × unit cost. Low-stock alerts compare AVAILABLE `quantity_available` against the material `minimum_stock`; other status buckets do not count as usable stock. WIP/QC Hold/Quarantined/Rework must not be mislabeled as usable stock.
- Inventory Turnover = COGS / average inventory value. In v1 it is shown as N/A with an explanation until a costing method and the required data are defined.

KPI period, filters, units, and source data must be visible. Monetary values are displayed in IDR unless a future approved multi-currency requirement is added. OEE components are represented as percentages for display and converted to ratios consistently for multiplication (or equivalently divided by 100 twice after multiplying three percentage values). If a denominator is zero or source data is insufficient, show N/A. Inventory turnover must not be presented as reliable until historical COGS and average inventory valuation are available.

OEE is calculated at production-line and reporting-shift/period level. Production orders may span multiple shifts; schedule allocation quantities must sum to order target, and each production result is attributed to the schedule where it was produced. Planned production time comes from confirmed line-shift schedules minus their explicit planned exclusion intervals; qualifying downtime is the union of overlapping UNPLANNED downtime intervals marked as line-stopping for machines on that line, avoiding double counting. Planned downtime inside a scheduled window must also be represented as a schedule exclusion interval and is subtracted only once; machine downtime that does not stop the line is not counted against line Availability. Operating time = planned production time − qualifying downtime. For mixed-product lines, ideal run time is the sum of each product's ideal cycle time multiplied by its total output; Performance = ideal run time / operating time × 100%. Quality/OEE is final only when all output included in the period has a final QC disposition; otherwise mark the component provisional or N/A. For a single product this reduces to the formula below.

Illustrative OEE example: planned production time 480 minutes, qualifying downtime 60 minutes, operating time 420 minutes, output 400 units, ideal cycle 1 minute/unit, good units 380. Availability = 420/480 = 87.5%; Performance = (1 × 400)/420 = 95.24%; Quality = 380/400 = 95%; OEE = 0.875 × 0.9524 × 0.95 ≈ 79.17%. For this example, all 60 minutes are treated as downtime included in the Availability denominator; planned breaks/exclusions must be removed from planned production time before calculation.

## 9. AI Requirements
### P1 — Basic AI Assistant (MVP)
- Natural-language questions over production, inventory, quality, maintenance, and procurement.
- Read-only operational summaries and explanations.
- Responses grounded in authorized backend tool results.
- Source/period context where available.
- Explicit disclosure when data is missing or insufficient.

### P2 — Advanced Manufacturing Intelligence
- Anomaly detection.
- Predictive production analytics.
- Operational recommendations.
- Automated report summaries.
- Trend analysis requiring sufficient historical data.

AI cannot execute arbitrary SQL, access the database directly, or write operational transactions. Any future write capability requires explicit user confirmation and normal business validation.

## 10. Synthetic Data Targets
| Entity | Target |
|---|---:|
| Users | 8 |
| Employees | 50 |
| Departments | 7 |
| Products | 30 |
| Materials | 50 |
| Suppliers | 15 |
| Warehouses | 3 |
| Production Lines | 4 |
| Machines | 20 |
| Production Orders | 200 |
| Inventory Transactions | 500 |
| Quality Inspections | 300 |
| Defect Records | 100 |
| Maintenance Work Orders | 100 |
| Purchase Orders | 100 |

Synthetic records must have valid relationships and internally consistent quantities and timestamps. Production line schedules must cover the periods used for OEE; without schedule or cycle-time data, the affected OEE component is N/A rather than estimated.

## 11. Non-functional Requirements
- Responsive desktop, tablet, and mobile layouts.
- Authentication, secure password hashing, refresh-session revocation, and backend RBAC.
- Server-side validation and centralized error handling.
- Database transactions for critical multi-record operations.
- Server-side pagination, filtering, and sorting.
- Audit trail for important actions.
- Protected secrets and AI credentials.
- Loading, empty, success, and error states.
- Automated tests for critical business logic.
- Documented backup and recovery approach.

## 12. Proposed Technology Stack
- Frontend: React, TypeScript, Vite, Tailwind CSS, shadcn/ui, React Router, TanStack Query, Zustand, Recharts, React Hook Form, Zod, Axios, Lucide.
- Backend: Node.js, Express, TypeScript, Zod, Prisma, Pino.
- Database: PostgreSQL.
- Authentication: short-lived JWT access token and revocable refresh token in a secure HttpOnly cookie; Argon2id or bcrypt password hashing.
- AI: OpenAI API through backend-controlled orchestration.
- Testing: Vitest, React Testing Library, Supertest, Playwright.
- Hosting target: Vercel frontend, Railway or Render backend, managed PostgreSQL.

## 13. Priorities
- **P0:** Authentication/RBAC, dashboard foundation, production, inventory, quality.
- **P1:** Basic read-only AI Assistant, maintenance, procurement, employees/shifts, reports/analytics.
- **P2:** Advanced AI, anomaly detection, predictive analytics, recommendations.
Priorities describe delivery order, not permission to skip dependencies or data integrity.

## 14. Acceptance Criteria
- Users can authenticate and only access permitted resources.
- Dashboard KPIs are calculated from database-backed data.
- Production orders follow valid state transitions.
- Material reservations and consumption are reflected correctly.
- Inventory cannot become negative and every movement is traceable.
- QC results govern release of finished-goods quantities.
- Procurement receipts update stock only after confirmation.
- Maintenance downtime is traceable to machines.
- Reports use documented KPI definitions.
- AI answers only from authorized retrieved data and identifies insufficient data.
- Reports can be exported by users with `reports.export` and permission to read every underlying data domain included in the export.
- The application can be deployed using the deployment guide.

## 15. Definition of Done
A feature is complete when its UI, API, validation, business rules, persistence, authorization, loading/error/empty states, tests, and documentation are complete. Critical stock and quality-release operations must be transaction-safe.
