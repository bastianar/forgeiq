# ForgeIQ — API Specification

**Version:** 1.6  
**Status:** Approved API contract baseline
**Base URL:** `/api/v1`  
**Protocol:** HTTPS REST JSON  
**Backend:** Express + TypeScript + Prisma



## 1. Conventions
- JSON request and response bodies.
- Authentication uses short-lived JWT access tokens; refresh token is a secure HttpOnly cookie.
- Dates use ISO 8601; timestamps are UTC.
- Quantities and money are decimal values. Avoid client-side floating-point assumptions for authoritative calculations.
- Pagination: `page` (default 1), `limit` (default 20, maximum 100).
- Common query parameters: `search`, `sortBy` (allowlisted), `sortOrder=asc|desc`, `status`, `startDate`, `endDate`.
- Unknown sort fields are rejected. Monetary values are IDR in v1; date filters and `work_date` are interpreted in `Asia/Jakarta`, while timestamps are stored/returned in UTC.

### Success envelope
```json
{
  "success": true,
  "message": "Resource retrieved successfully",
  "data": {}
}
```

### Paginated envelope
```json
{
  "success": true,
  "message": "Resources retrieved successfully",
  "data": [],
  "meta": {
    "page": 1,
    "limit": 20,
    "totalRecords": 120,
    "totalPages": 6
  }
}
```

### Error envelope
```json
{
  "success": false,
  "message": "Validation failed",
  "error": {
    "code": "VALIDATION_ERROR",
    "details": null
  }
}
```

## 2. Authentication
| Method | Endpoint | Permission | Purpose |
|---|---|---|---|
| POST | `/auth/login` | Public, rate-limited | Authenticate |
| GET | `/auth/csrf` | Public | Return the CSRF token and set the CSRF cookie |
| POST | `/auth/refresh` | Refresh cookie | Rotate/refresh session |
| POST | `/auth/logout` | Authenticated | Revoke refresh session |
| GET | `/auth/me` | Authenticated | Current user, roles, permissions |
| PATCH | `/auth/me` | Authenticated | Update allowed profile fields |
| PATCH | `/auth/change-password` | Authenticated | Change password |

Login response includes user ID, full name, email, roles, permissions, and a short-lived access token. Keep the access token in frontend memory; do not persist it in localStorage/sessionStorage. Refresh token is not returned in JSON; it is set as an HttpOnly cookie and stored hashed server-side. Set `Secure` in deployed environments, `Path=/api/v1/auth` so both refresh and logout receive the cookie, and `SameSite=Lax` for same-site deployments; use `SameSite=None; Secure` only when cross-site cookies are required. For cookie-authenticated refresh/logout, use a double-submit CSRF token (non-HttpOnly CSRF cookie scoped to `/api/v1/auth` plus matching `X-CSRF-Token` header) and validate Origin/Referer against the configured allowlist. Because the application pages cannot read a cookie scoped to `/api/v1/auth`, the client obtains the value from `GET /auth/csrf` (response `data.csrfToken`), keeps it in memory, and sends it in the header; the CORS allowlist prevents other origins from reading that response. Rotate refresh tokens on refresh and revoke the previous token. Do not reveal whether an email exists in failed login messages.

## 3. Permission Catalogue
Use granular keys:
- `dashboard.read`
- `production.read`, `production.create`, `production.update`, `production.plan`, `production.start`, `production.complete`, `production.cancel`, `production.manage_master`
- `inventory.read`, `inventory.stock_in`, `inventory.stock_out`, `inventory.adjust`, `inventory.transfer`, `inventory.reclassify`, `inventory.manage_master`
- `quality.read`, `quality.inspect`, `quality.manage`
- `maintenance.read`, `maintenance.create`, `maintenance.manage`
- `procurement.request`, `procurement.read`, `procurement.create`, `procurement.update`, `procurement.approve`, `procurement.receive`
- `employees.read`, `employees.manage`
- `reports.read`, `reports.export`
- `analytics.read`
- `ai.chat`
- `users.manage`
- `audit.read`

The default role mapping is defined in `PRD.md` and must be seeded as exact permission keys. `inventory.adjust`, `inventory.reclassify`, and `inventory.manage_master` are Super Admin-only by default. `production.manage_master` defaults to Super Admin and Production Manager. QC disposition uses the QC workflow and `quality.inspect`; production output staging uses the production workflow and its production permission, not the generic inventory reclassification endpoint. Warehouse Staff receives `inventory.read`, `inventory.stock_in`, `inventory.stock_out`, and `inventory.transfer`, plus `procurement.request`, `procurement.read`, and `procurement.receive`, but not adjustment/reclassification. Department roles granted `procurement.request` can create and view only their own requisitions; Procurement Staff manages all requisitions/POs but does not confirm physical Goods Receipts; Warehouse Staff receives and confirms them. Every protected endpoint checks permission on the server.

### Master data conventions
Applies to departments, employees, shifts, products, materials, warehouses, production lines, machines, defect categories, and suppliers.
- Each has list, `GET /:id` (the resource's read permission), `POST`, and `PATCH /:id`. There is no `DELETE`. `PATCH` rejects unknown fields.
- List query: `page`, `limit` (max 100), `search`, `sortBy`, `sortOrder`, and where the record has them `isActive`, `itemType`, `severity`, `status`, `productionLineId`, `departmentId`, `employmentStatus`.
- Business codes are stored in upper case. Department, shift, and defect category names are unique regardless of letter case.
- Decimals are accepted as numbers or strings and returned as strings. Dates are `YYYY-MM-DD` (1900-01-01 or later); shift times are `HH:MM`. A shift whose end is before its start crosses midnight.
- A record that references a department, product, material, or production line may only newly reference an active one; existing references stay editable.
- A material's `itemType` is fixed at creation. A machine is created `OPERATIONAL` or `IDLE` and its installation date cannot be in the future.

## 4. Dashboard
| Method | Endpoint | Permission |
|---|---|---|
| GET | `/dashboard/summary` | `dashboard.read` (returns only authorized domain sections) |
| GET | `/dashboard/production` | `dashboard.read` + `production.read` |
| GET | `/dashboard/inventory` | `dashboard.read` + `inventory.read` |
| GET | `/dashboard/quality` | `dashboard.read` + `quality.read` |
| GET | `/dashboard/maintenance` | `dashboard.read` + `maintenance.read` |
| GET | `/dashboard/procurement` | `dashboard.read` + `procurement.read` |
| GET | `/dashboard/employees` | `dashboard.read` + `employees.read` |
| GET | `/dashboard/recent-activities` | `dashboard.read` |

Filters are `from` and `to` (Asia/Jakarta calendar dates, at most 366 days; default the 30 days ending today), `productionLineId` (production, OEE, quality and maintenance figures) and `warehouseId` (inventory values; low stock stays company-wide because minimum stock is). Production figures and OEE count confirmed shifts, by work date, that have already ended. Inventory figures are the present stock. `GET /dashboard/summary` includes OEE only for a user who reads production, maintenance and quality, and the OEE endpoint requires all three. Recent activity comes from the audit log, shows module, action, record type and time only, and excludes sign-ins and user administration.

Accept date range and authorized dimension filters where relevant. KPI definitions follow PRD and Database Schema. Production Achievement at line/shift/period level uses schedule allocation targets for that same period, not the full target of multi-shift orders. Quality pass/defect metrics must use final batch dispositions and must not sum inspection quantities across reinspection chains. Dashboard aggregation and recent activities must include only domains the current user is permitted to read; `dashboard.read` alone does not grant access to every underlying domain.

## 5. Production
| Method | Endpoint | Permission |
|---|---|---|
| GET | `/production/orders` | `production.read` |
| POST | `/production/orders` | `production.create` |
| GET | `/production/orders/:id` | `production.read` |
| PATCH | `/production/orders/:id` | `production.update` |
| POST | `/production/orders/:id/plan` | `production.plan` |
| POST | `/production/orders/:id/start` | `production.start` |
| POST | `/production/orders/:id/complete` | `production.complete` |
| POST | `/production/orders/:id/cancel` | `production.cancel` |
| GET | `/production/lines` | `production.read` |
| GET | `/production/line-schedules` | `production.read` |
| POST | `/production/line-schedules` | `production.plan` |
| GET | `/production/line-schedules/:id` | `production.read` |
| PATCH | `/production/line-schedules/:id` | `production.plan` |
| GET | `/production/line-schedules/:id/exclusions` | `production.read` |
| PUT | `/production/line-schedules/:id/exclusions` | `production.plan` |
| GET | `/production/orders/:id/schedule-allocations` | `production.read` |
| PUT | `/production/orders/:id/schedule-allocations` | `production.plan` |
| GET | `/production/orders/:id/results` | `production.read` |
| POST | `/production/orders/:id/results` | `production.update` |
| GET | `/production/orders/:id/material-consumptions` | `production.read` |
| POST | `/production/orders/:id/material-consumptions` | `production.update` |
| GET | `/production/batches/:id` | `production.read` |
| GET | `/production/shift-options` | `production.read` |
| POST | `/production/lines` | `production.manage_master` |
| PATCH | `/production/lines/:id` | `production.manage_master` |
| GET | `/production/boms` | `production.read` |
| GET | `/production/boms/:id` | `production.read` |
| POST | `/production/boms` | `production.manage_master` |
| PATCH | `/production/boms/:id` | `production.manage_master` |
| POST | `/production/boms/:id/versions` | `production.manage_master` |

Production order creation requires `productId`, `bomId`, `productionLineId`, `outputWarehouseId`, target quantity, planned dates, and priority. Planning validates that the output warehouse is active, validates BOM and stock, then reserves material and allocates the order across confirmed line/shift schedules. Schedule creation/update validates line, shift, work date, start/end, explicit non-overlapping exclusion intervals contained within the schedule, and overlap against every confirmed schedule on the same line (not only the same shift). A confirmed schedule may be cancelled only before production starts and after all allocations are reassigned. Order planning requires one or more schedule allocations whose planned quantities sum to the order target; each schedule allocation must respect line capacity. Starting validates order, schedule, and line readiness. Recording output creates batch/result records (each result references the allocated line-shift schedule) and posts product quantity to WORK_IN_PROGRESS in the order's `outputWarehouseId` through the production service. Consumption reduces AVAILABLE on-hand and outstanding reservation atomically. Completing an order does not bypass QC. Completion releases all outstanding reservations of the order in the same transaction; consumption is accepted only while the order is `IN_PROGRESS`. A BOM referenced by any production order cannot have its items changed; create a new version instead.

Lifecycle: `DRAFT` → `PLANNED` or `CANCELLED`; `PLANNED` → `IN_PROGRESS` or `CANCELLED`; `IN_PROGRESS` → `COMPLETED`. There is no way back to draft, and `PATCH` changes a draft only (changing its line removes its allocations). A schedule's work date is the Asia/Jakarta date of its start, it lasts at most 24 hours, and a line has one schedule per shift and date; a cancelled schedule keeps that slot. Allocations may be replaced while an order is `DRAFT` or `PLANNED`; a planned order must still satisfy every planning rule. Capacity counts the allocations of `PLANNED`, `IN_PROGRESS` and `COMPLETED` orders. Planning requires `targetQuantity × quantityRequired × (1 + wastePercentage/100)` of each BOM material, rounded up to 4 decimals, reserved from active warehouses (the output warehouse first, then the fullest); any shortage reserves nothing. Starting is refused while an active machine on the line is in `MAINTENANCE` or `BREAKDOWN`. Recorded output may not exceed the target in total. Results and consumption each require an `idempotencyKey` of 8–100 characters; replaying a key returns the stored record only for the same user and the same content. A result's `productionDate` must lie between the day production started and today (Asia/Jakarta), and defaults to today. Overlap and capacity conflicts return `PRODUCTION_ORDER_CONFLICT`. `GET /production/shift-options` lists active shifts for planners, who do not hold `employees.read`.

A BOM `POST` takes `productId`, optional `description` and `isActive`, and `items` (`materialId`, `quantityRequired` > 0, `wastePercentage` >= 0), each material once. It creates version 1 and is refused if the product already has a BOM. `POST /:id/versions` takes the same fields without `productId` and numbers the next version; earlier versions keep their status, so several may be active. `PATCH` may replace the items until a production order references the BOM.

## 6. Inventory
| Method | Endpoint | Permission |
|---|---|---|
| GET | `/inventory/summary` | `inventory.read` |
| GET | `/inventory/items` | `inventory.read` |
| GET | `/inventory/materials` | `inventory.read` |
| GET | `/inventory/products` | `inventory.read` |
| GET | `/inventory/warehouses` | `inventory.read` |
| GET | `/inventory/balances` | `inventory.read` |
| GET | `/inventory/transactions` | `inventory.read` |
| GET | `/inventory/reservations` | `inventory.read` |
| POST | `/inventory/stock-in` | `inventory.stock_in` |
| POST | `/inventory/stock-out` | `inventory.stock_out` |
| POST | `/inventory/adjustments` | `inventory.adjust` |
| POST | `/inventory/transfers` | `inventory.transfer` |
| POST | `/inventory/reclassifications` | `inventory.reclassify` |
| POST | `/inventory/materials` | `inventory.manage_master` |
| PATCH | `/inventory/materials/:id` | `inventory.manage_master` |
| POST | `/inventory/products` | `production.manage_master` |
| PATCH | `/inventory/products/:id` | `production.manage_master` |
| POST | `/inventory/warehouses` | `inventory.manage_master` |
| PATCH | `/inventory/warehouses/:id` | `inventory.manage_master` |

Master data has no hard-delete endpoint; deactivate with `isActive: false` through PATCH. Creating a material (`itemType` `RAW_MATERIAL` or `COMPONENT`) or product also creates its `inventory_items` row in the same transaction.

Conventions for the inventory endpoints:
- Every stock `POST` requires `itemId`, `quantity` (positive, at most 4 decimals), and `idempotencyKey` (8–100 characters). Repeating a request with the same key by the same user returns the original entries with `200` and `replayed: true`; the same key with different content returns `409 IDEMPOTENCY_CONFLICT`.
- Stock-in and stock-out take `warehouseId` and optional `notes`. Adjustments take `warehouseId`, `direction` (`IN` or `OUT`), `status`, and `reason`. Transfers take `fromWarehouseId`, `toWarehouseId`, `status`, and optional `notes`. Reclassifications take `warehouseId`, `fromStatus`, `toStatus`, `reason`, and optional `referenceType`/`referenceId`.
- A deactivated item or warehouse cannot receive new stock (stock-in, adjustment in, or transfer destination). Stock it already holds can be issued, moved out, adjusted out, and reclassified.
- Insufficient stock returns `409 INSUFFICIENT_STOCK` with `required` and `available`.
- `GET /inventory/items` lists stock totals per item (filters `search`, `itemType`, `lowStock`). `GET /inventory/summary` returns stock value in IDR, value by warehouse and status, and the low-stock count.
- `GET /inventory/transactions` filters `itemId`, `warehouseId`, `type`, `dateFrom`, `dateTo` (Asia/Jakarta days), `search`, `sortOrder`. `GET /inventory/reservations` filters `itemId`, `warehouseId`, `status`.
- If a request cannot get its turn on a busy balance, nothing changes and it returns `409 INVENTORY_STATUS_CONFLICT`; send it again with the same key.
- The stock operations screen reads quantities as it displays them (`1.500,25`); the API takes plain decimals (`1500.25`).
- Reservations have no write endpoint; the production workflow creates, consumes, and releases them.

Balances are keyed by inventory item, warehouse, and status: `AVAILABLE`, `WORK_IN_PROGRESS`, `QC_HOLD`, `QUARANTINED`, or `REWORK`. `GET /inventory/balances` supports filters `warehouseId`, `itemId`, and `status`. Each balance response includes `quantityOnHand`, `quantityReserved`, and `quantityAvailable`; `quantityAvailable` is nonzero only for `AVAILABLE` and equals on-hand minus reserved. Only `AVAILABLE` stock can be reserved or issued.

Generic manual stock-in is restricted to `AVAILABLE`; accepted supplier receipts use the Goods Receipt confirmation workflow and production output is posted to `WORK_IN_PROGRESS` only through the production workflow. Stock-out and production consumption must specify/resolve `AVAILABLE`. A status reclassification endpoint `POST /inventory/reclassifications` (permission `inventory.reclassify`, Super Admin-only by default) accepts item, warehouse, quantity, `fromStatus`, `toStatus`, reason, reference type/ID, and idempotency key. It moves quantity between status buckets in one warehouse without changing total physical on-hand. `AVAILABLE` reserved units cannot be moved; reclassification/transfer may use only on-hand minus reserved quantity. QC and production workflows perform their own narrowly scoped, audited status transitions under `quality.inspect` and the relevant production permission; they do not call the generic endpoint as the end user. Product stock in `WORK_IN_PROGRESS`, `QC_HOLD` or `REWORK` cannot be transferred (422), because quality control decides a batch in the warehouse that produced it. Warehouse transfer preserves status and creates paired ledger entries: source TRANSFER_OUT and destination TRANSFER_IN with matching item, quantity, status, and transfer group.

All stock-changing operations require validation, idempotency protection where retry is possible, and a DB transaction updating ledger and all affected balances. Reject negative stock, over-reservation, and reclassification/transfer beyond the source balance. Status reclassification is not counted as net stock-in or stock-out.

## 7. Quality Control
| Method | Endpoint | Permission |
|---|---|---|
| GET | `/quality/inspections` | `quality.read` |
| GET | `/quality/inspections/:id` | `quality.read` |
| POST | `/quality/inspections` | `quality.inspect` |
| PATCH | `/quality/inspections/:id` | `quality.inspect` |
| POST | `/quality/inspections/:id/submit` | `quality.inspect` |
| POST | `/quality/inspections/:id/complete-rework` | `quality.inspect` |
| GET | `/quality/defect-categories` | `quality.read` |
| GET | `/quality/defects` | `quality.read` |
| GET | `/quality/corrective-actions` | `quality.read` |
| POST | `/quality/corrective-actions` | `quality.manage` |
| PATCH | `/quality/corrective-actions/:id` | `quality.manage` |
| POST | `/quality/defect-categories` | `quality.manage` |
| PATCH | `/quality/defect-categories/:id` | `quality.manage` |
| GET | `/quality/batches` | `quality.read` |
| GET | `/quality/analysis` | `quality.read` |
| GET | `/quality/assignee-options` | `quality.manage` |

Inspection submission validates inspected = passed + failed + rework. `POST /quality/inspections/:id/complete-rework` accepts a quantity and idempotency key, verifies that the quantity remains in REWORK for that originating inspection, and atomically reclassifies it to QC_HOLD. A subsequent reinspection is a new inspection with `source_inventory_status=QC_HOLD` and `reinspection_of_id` pointing to the originating inspection. The submitted overall status is derived: `PASSED` if all inspected units pass, `FAILED` if all fail, `REWORK_REQUIRED` if all require rework, or `PARTIALLY_PASSED` for mixed outcomes. QC disposition reclassifies only the inspected quantity from `WORK_IN_PROGRESS`/`QC_HOLD` into `AVAILABLE`, `QUARANTINED`, or `REWORK` in one idempotent transaction. Uninspected remainder stays `WORK_IN_PROGRESS`; rework must move to `QC_HOLD` and be reinspected.

`POST /quality/inspections` takes `batchId`, the four quantities, optional `reinspectionOfId`, `inspectionDate` (default today, Asia/Jakarta), `notes`, and `defects` (`defectCategoryId`, `quantity`, `description`). The source status follows from `reinspectionOfId`. The inspector is the caller's linked, active employee; an account without one cannot inspect. A `PENDING` inspection moves no stock and `PATCH` replaces its values. Submitting an already submitted inspection returns it unchanged. `submit` accepts an optional `expectedUpdatedAt`; if the draft changed since then it is refused (409). Manual reclassification rejects the reference types that workflows record (`GOODS_RECEIPT`, `MATERIAL_CONSUMPTION`, `PRODUCTION_RESULT`, `QC_INSPECTION`, `QC_REWORK`). `GET /quality/defects` accepts the same `from`/`to` as the analysis. More than the batch still holds in the source status is `QUALITY_QUANTITY_MISMATCH` (409); quantities that do not add up are the same code with 422. `complete-rework` takes `quantity` and `idempotencyKey` (8–100 characters).

`GET /quality/batches` shows where each batch's units are (`uninspected`, `inRework`, `onHold`, `passed`, `quarantined`; `unresolved=true` lists batches not fully decided). `GET /quality/analysis?from&to` returns final passed and failed units from the ledger, pass and defect rates (`null` when nothing is decided) and defect quantities by category, by batch production date. Corrective actions belong to a submitted inspection and move `OPEN` → `IN_PROGRESS` → `COMPLETED` or `CANCELLED` (either may be skipped to from `OPEN`). `GET /quality/assignee-options` lists active employees for users without `employees.read`.

## 8. Maintenance
| Method | Endpoint | Permission |
|---|---|---|
| GET | `/maintenance/machines` | `maintenance.read` |
| GET | `/maintenance/machines/:id` | `maintenance.read` |
| GET | `/maintenance/work-orders` | `maintenance.read` |
| GET | `/maintenance/work-orders/:id` | `maintenance.read` |
| GET | `/maintenance/verifications` | `maintenance.read` |
| GET | `/maintenance/technician-options` | `maintenance.manage` |
| POST | `/maintenance/work-orders` | `maintenance.create` |
| PATCH | `/maintenance/work-orders/:id` | `maintenance.manage` |
| POST | `/maintenance/work-orders/:id/start` | `maintenance.manage` |
| POST | `/maintenance/work-orders/:id/complete` | `maintenance.manage` |
| GET | `/maintenance/downtime` | `maintenance.read` |
| POST | `/maintenance/downtime` | `maintenance.manage` |
| POST | `/maintenance/machines` | `maintenance.manage` |
| PATCH | `/maintenance/machines/:id` | `maintenance.manage` (master fields only, not `status`) |
| POST | `/maintenance/machines/:id/verify-readiness` | `maintenance.manage` |

Recording downtime, completing a work order, and verifying readiness are separate actions.

- `POST /maintenance/downtime` accepts machine, optional work order, `startTime`, `downtimeType`, `isLineStopping`, `reason`, and `machineStatus` (`MAINTENANCE` or `BREAKDOWN`). It does not accept `endTime`.
- Completing a work order does not end downtime or return the machine to service.
- `verify-readiness` accepts `result` (`PASSED` or `FAILED`), `resultingStatus` (`OPERATIONAL` or `IDLE`, required when passed), and `notes`. It is rejected while the machine has an `IN_PROGRESS` work order, or an open downtime whose linked work order is not `COMPLETED` or `CANCELLED`. `PASSED` ends all open downtime of the machine at the verification time and sets the machine status. `FAILED` is recorded and leaves downtime and status unchanged.

`PATCH` on a work order edits it, assigns a technician (`assignedToId`) and approves or cancels it (`status`). Title, description and type are fixed once approved, a finished work order cannot change, and starting needs a technician and an active machine. Starting and completing change neither downtime nor the machine status. A machine's downtime intervals never overlap, so it has at most one open downtime; `startTime` cannot be in the future. `verify-readiness` is refused when the machine is already in service. A machine with downtime history cannot move to another line, and one with open downtime cannot be deactivated.

Machine state and downtime must remain consistent with these actions. Work-order transitions are OPEN→APPROVED/CANCELLED, APPROVED→IN_PROGRESS/CANCELLED, and IN_PROGRESS→COMPLETED; terminal states cannot be reopened through ordinary API actions.

## 9. Procurement
| Method | Endpoint | Permission |
|---|---|---|
| GET | `/procurement/suppliers` | `procurement.read` |
| GET | `/procurement/suppliers/:id` | `procurement.read` |
| GET | `/procurement/material-options` | `procurement.request` (active materials; returns only `id`, `materialCode`, `name`, `unit`; paginated, searchable) |
| POST | `/procurement/suppliers` | `procurement.create` |
| PATCH | `/procurement/suppliers/:id` | `procurement.update` |
| GET | `/procurement/requisitions` | `procurement.read` (all) or `procurement.request` (own only) |
| GET | `/procurement/requisitions/:id` | `procurement.read` (all) or `procurement.request` (owner only) |
| POST | `/procurement/requisitions` | `procurement.request` (own requisition; `requestedBy` and department are derived from the authenticated user's active employee record, not trusted from the client) |
| PATCH | `/procurement/requisitions/:id` | `procurement.request` (owner DRAFT only) or `procurement.update` (Procurement Staff) |
| POST | `/procurement/requisitions/:id/submit` | `procurement.request` (owner DRAFT only) or `procurement.update` (Procurement Staff) |
| POST | `/procurement/requisitions/:id/approve` | `procurement.approve` |
| POST | `/procurement/requisitions/:id/reject` | `procurement.approve` |
| POST | `/procurement/requisitions/:id/cancel` | `procurement.request` (owner DRAFT only) or `procurement.update` (Procurement Staff) |
| GET | `/procurement/purchase-orders` | `procurement.read` |
| GET | `/procurement/purchase-orders/:id` | `procurement.read` |
| POST | `/procurement/purchase-orders` | `procurement.create` |
| PATCH | `/procurement/purchase-orders/:id` | `procurement.update` |
| POST | `/procurement/purchase-orders/:id/approve` | `procurement.approve` |
| POST | `/procurement/purchase-orders/:id/send` | `procurement.update` |
| POST | `/procurement/purchase-orders/:id/cancel` | `procurement.update` |
| POST | `/procurement/purchase-orders/:id/submit` | `procurement.update` |
| POST | `/procurement/purchase-orders/:id/close-short` | `procurement.approve` (not the PO creator) |
| GET | `/procurement/goods-receipts` | `procurement.read` |
| GET | `/procurement/goods-receipts/:id` | `procurement.read` |
| POST | `/procurement/goods-receipts` | `procurement.receive` |
| POST | `/procurement/goods-receipts/:id/confirm` | `procurement.receive` |
| POST | `/procurement/goods-receipts/:id/cancel` | `procurement.receive` |

Implementation conventions:
- Requisition lines are `{materialId, requestedQuantity, notes?}`; order lines are `{materialId, orderedQuantity, unitPrice}`; receipt lines are `{purchaseOrderItemId, receivedQuantity, acceptedQuantity, rejectedQuantity}`.
- `GET` lists accept `search` and `status`; requisitions also accept `orderable=true`, purchase orders `receivable=true`.
- `cancel` and `close-short` accept `{reason}`.
- A purchase order has at most one `DRAFT` goods receipt. Confirming a confirmed receipt returns it with `replayed: true`.
- Quantities above what the order still expects return `409 PURCHASE_ORDER_LIMIT_EXCEEDED`. Inactive materials cannot be requested, ordered, sent, or accepted.

PO creation requires an APPROVED requisition that has no existing PO; v1 creates one PO per requisition and PO lines must match the requisition items/quantities. Receipt creation/confirmation is allowed only for SENT or PARTIALLY_RECEIVED POs and validates PO item quantities, accepted/rejected quantities, and duplicate submission. A user with `procurement.request` must be linked to an active employee; requisition requester and department are derived server-side from that account. The requester can view/edit/submit/cancel only their own DRAFT requisition; Procurement Staff can view/manage all requisitions. The requester/creator of a requisition or PO cannot approve their own record; approval actions enforce maker-checker separation with no role exception. Anyone who edited or submitted the record is also refused `403`, for approve and reject. `submit` moves a `DRAFT` PO to `PENDING_APPROVAL`; only `DRAFT` POs can be edited. `close-short` requires a reason, a `PARTIALLY_RECEIVED` PO, an actor other than the PO creator, and no `DRAFT` goods receipt; it sets `CLOSED_SHORT` without changing received quantities or stock. Cancelling a `SENT` PO requires a reason, zero physical receipt, and no `DRAFT` goods receipt. Both are terminal, and remaining demand requires a new requisition. These actions and receipt confirmation must lock the PO so they cannot race. `received_quantity` on a PO item tracks cumulative physical receipt; `accepted_quantity` and `rejected_quantity` are tracked separately and must sum to received quantity. Only accepted quantity increases the `AVAILABLE` inventory balance; rejected quantity is retained in receipt records but not usable stock. All totals and stock updates are atomic. A PO does not increase stock by itself. PO status is derived from cumulative physical received quantities across all PO lines: SENT before any receipt, PARTIALLY_RECEIVED when at least one unit is received but at least one line remains short, and COMPLETED when every line reaches ordered quantity. Rejected physical quantity counts toward received quantity for PO completion but never enters AVAILABLE stock. A confirmed receipt is immutable; corrections use compensating records. Procurement Staff cannot confirm physical receipt unless separately granted `procurement.receive`.

## 10. Employees and Shifts
CRUD endpoints:
- `/employees`
- `/departments`
- `/shifts`
- `/employee-shift-assignments`

Reads require `employees.read`; create/update/deactivate and assignment changes require `employees.manage`. Employees, departments, and shifts are never hard-deleted; shift assignments may be removed, with an audit record. Validate department and employee references and prevent overlapping/conflicting assignments under the v1 one-shift-per-day rule.

`/employee-shift-assignments` supports list (filters `employeeId`, `shiftId`, `dateFrom`, `dateTo`, `search`), `POST`, `PATCH /:id` (`shiftId`, `workDate`), and `DELETE /:id`. Only an `ACTIVE` employee can be assigned or have an assignment changed. An employee is deactivated through `employmentStatus`.

## 11. Reports and Analytics
GET endpoints:
- `/reports/production`
- `/reports/inventory`
- `/reports/quality`
- `/reports/maintenance`
- `/reports/procurement`
- `/analytics/oee`
- `/analytics/production-trends`
- `/analytics/defect-analysis`
- `/analytics/inventory-turnover`

Report reads require `reports.read` plus read permission for each underlying domain included; exports require `reports.export` plus the same domain access. Analytics endpoints require `analytics.read` plus read permission for the underlying domains. Return period, filters, units, currency (IDR), business timezone (`Asia/Jakarta`), and KPI metadata. OEE is final only when the included output has final QC disposition; otherwise return a provisional flag or N/A with explanation. Return N/A or an explicit unavailable state when data is insufficient. In v1, inventory turnover returns `value: null`, `status: "NOT_AVAILABLE"`, and a `reason` stating that the costing method and data are not yet defined. Export is `GET /reports/:reportType/export` and is permission-checked independently. `:reportType` is `production`, `inventory`, `quality`, `maintenance` or `procurement`. Reports accept `page`, `limit`, `search`, `from`, `to`, `sortOrder` and `sortBy` (a column key of that report, listed in `meta.columns`); the inventory report is current stock and ignores dates. Exports are CSV (UTF-8 with a byte order mark), contain every row of the filters, neutralise text that a spreadsheet would read as a formula, and are audited.

## 12. AI Assistant
| Method | Endpoint | Permission |
|---|---|---|
| GET | `/ai/conversations` | `ai.chat` |
| POST | `/ai/conversations` | `ai.chat` |
| GET | `/ai/conversations/:id` | `ai.chat` |
| POST | `/ai/conversations/:id/messages` | `ai.chat` |
| DELETE | `/ai/conversations/:id` | `ai.chat` |

Conversation access is owner-scoped. AI tools are internal backend functions, not public endpoints. Tools must validate input, the role tool allowlist, and user permission. AI is read-only in v1; no arbitrary SQL or operational write actions.

- `GET /ai/conversations` is paginated, latest first. `POST` accepts an optional `title`; without one the first question becomes the title.
- `GET /ai/conversations/:id` returns the conversation with its latest 100 messages.
- `POST /ai/conversations/:id/messages` takes `content` (1–2000 characters) and returns both new messages (201). The answer's `sourceMetadata` lists each successful tool call with its domain, period, filters, definition and retrieval time, built by the server. Nothing is stored when the request fails. The last 10 messages are sent as history; if the user has lost any tool since an answer in the conversation, no earlier answer is sent to the model (the user can still read what they were shown). `POST /ai/conversations` has its own limit of the same size. One question allows at most 5 model rounds, 8 tool calls and 60 seconds, and one user may ask `AI_RATE_LIMIT` questions per 15 minutes (`RATE_LIMIT_EXCEEDED`).
- Without `OPENAI_API_KEY` and `OPENAI_MODEL`, or when the provider fails, the response is 503 `AI_SERVICE_UNAVAILABLE`.
- Deleting removes the messages and their metadata and records an audit entry (module `ai`) without content.

## 13. Notifications and Audit
- GET `/notifications` — authenticated owner only.
- GET `/notifications/unread-count` — authenticated owner only.
- PATCH `/notifications/:id/read` — authenticated owner only.
- POST `/notifications/read-all` — authenticated owner only.
- GET `/audit-logs` — `audit.read`.
- GET `/audit-logs/:id` — `audit.read`.

Notifications are user-scoped; a user cannot read or update another user's notifications. Audit reads require `audit.read`.

## 14. User and Role Administration
- GET `/users` — `users.manage`.
- POST `/users` — `users.manage`.
- GET `/users/:id` — `users.manage`.
- PATCH `/users/:id` — `users.manage`.
- GET `/roles` — `users.manage`.
- PATCH `/roles/:id/permissions` — `users.manage`; only documented permission keys may be assigned.

`POST` and `PATCH /users` accept an optional `employeeId` (`null` unlinks). It must be an `ACTIVE` employee not linked to another account.

Users cannot grant permissions they do not hold; changes to roles/permissions are audited.

## 15. Health Check
- GET `/api/v1/health` — public liveness/readiness endpoint; returns only safe application and dependency status, never credentials or internal diagnostics.

## 16. Validation and Error Codes
Common codes:
`VALIDATION_ERROR`, `UNAUTHORIZED`, `INVALID_CREDENTIALS`, `FORBIDDEN`, `RESOURCE_NOT_FOUND`, `INSUFFICIENT_STOCK`, `DUPLICATE_RESOURCE`, `INVALID_STATUS_TRANSITION`, `PRODUCTION_ORDER_CONFLICT`, `PURCHASE_ORDER_LIMIT_EXCEEDED`, `QUALITY_QUANTITY_MISMATCH`, `INVENTORY_STATUS_CONFLICT`, `IDEMPOTENCY_CONFLICT`, `RATE_LIMIT_EXCEEDED`, `INTERNAL_SERVER_ERROR`, `AI_SERVICE_UNAVAILABLE`.

Validate path params, query params, and bodies using Zod. Business rules are validated in services. Never trust client-calculated balances, totals, permissions, or KPI values.

## 17. HTTP Status Codes
- 200 success.
- 201 resource created.
- 204 successful operation with no body.
- 400 malformed/invalid request.
- 401 missing/invalid authentication.
- 403 authenticated but forbidden.
- 404 resource not found.
- 409 business conflict or duplicate.
- 422 business validation failure.
- 429 rate limited.
- 500 unexpected internal failure.
- 503 dependent service unavailable.

## 18. Security and Reliability
HTTPS, secure cookies, double-submit CSRF protection for cookie-authenticated endpoints, password hashing, RBAC, Zod validation, CORS allowlist, rate limiting, parameterized Prisma queries, secret management, AI prompt-injection defenses, owner-scoped conversations, idempotency for retryable stock/receipt operations, and DB transactions for critical workflows. Expose `GET /api/v1/health` as a documented public readiness endpoint; it must not expose secrets or internal diagnostics.

## 19. API Documentation and Acceptance
Publish OpenAPI/Swagger documentation for the implemented contract. Acceptance requires consistent envelopes, permission enforcement, pagination, validation, documented state transitions, safe status-specific stock operations, status reclassification, QC disposition, receipt idempotency, and AI read-only enforcement.
