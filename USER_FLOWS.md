# ForgeIQ — User Flows

**Version:** 1.3  
**Status:** Approved workflow baseline


## 1. Purpose
This document describes the main user journeys and business transitions. Backend services must enforce the rules regardless of frontend behavior.

## 2. Authentication
1. User opens login page.
2. Enters email and password.
3. Backend validates credentials and account status.
4. Backend issues short-lived access token and secure HttpOnly refresh cookie.
5. Frontend loads user profile, roles, and permissions.
6. User sees permitted navigation.
7. On access-token expiry, frontend attempts refresh.
8. Logout revokes refresh session and clears client session.

Do not reveal whether a specific email exists in an authentication error.

## 3. Dashboard
1. User opens Dashboard.
2. Backend checks `dashboard.read`.
3. User selects date range and permitted filters.
4. Backend returns KPI aggregates, charts, alerts, and recent activity.
5. UI shows loading, empty, partial-error, or data states.
6. KPI values include period/units and show N/A when calculation inputs are insufficient.

## 4. Production Order
### Create
1. Production Manager opens Production Orders.
2. Selects product, BOM version, production line, output warehouse, target quantity, planned dates, and priority.
3. Backend validates active product/BOM relationship and target quantity.
4. Order is created as `DRAFT`.

### Plan
1. User requests planning.
2. Backend calculates material requirements from selected BOM.
3. Checks `AVAILABLE` inventory balances by warehouse (other statuses are excluded).
4. Reserves material atomically from `AVAILABLE` balances only if sufficient quantity exists.
5. Production Manager allocates the order across one or more production-line shift schedules, with planned quantities for each schedule. Each schedule records exact planned exclusion intervals for breaks or planned stops.
6. Backend rejects any overlapping confirmed schedule on the same line, including schedules assigned to different shifts; validates each schedule capacity; and requires allocation quantities to sum to the order target.
7. Order becomes `PLANNED`; otherwise return a clear conflict/shortage response.

### Start
1. User starts a planned order.
2. Backend validates state, reservation, line readiness, and required machine readiness where modeled.
3. Order becomes `IN_PROGRESS`; actual start time is recorded.

### Record output and consumption
1. Authorized user records production output.
2. Backend creates batch and production result linked to the line-shift schedule where output occurred, plus a `PRODUCTION_OUTPUT` ledger movement into the product's `WORK_IN_PROGRESS` balance in the designated warehouse.
3. Actual material consumption is recorded.
4. Material consumption reduces on-hand from `AVAILABLE` and decreases the matching reservation outstanding quantity by the same amount. Unused reservation is released when the order is cancelled, replanned, or completed; on-hand remains unchanged on release.
5. All related updates are atomic.

### Complete
1. User completes the order.
2. Backend validates transition and records actual end time.
3. Order becomes `COMPLETED` and all outstanding reservations are released in the same transaction.
4. Completion does not automatically release output as available finished goods; QC is a separate process.

## 5. Inventory
### Stock In
1. Warehouse Staff selects item, warehouse, quantity, and reference.
2. Backend validates permission and quantity.
3. Generic manual stock-in creates a ledger transaction into `AVAILABLE` only. Supplier receipts use the separate Goods Receipt workflow; production output is posted to `WORK_IN_PROGRESS` by the production workflow, not through generic stock-in.
4. UI refreshes balance and transaction history.

### Stock Out
1. User selects item, warehouse, quantity, and reason/reference.
2. Backend checks `AVAILABLE` quantity only (on-hand minus reserved); WIP, QC Hold, Quarantined, and Rework stock cannot be issued.
3. Reject if insufficient.
4. Create transaction and update balance atomically.

### Adjustment
Require a reason and permission. Record a compensating adjustment transaction; do not edit old ledger entries.

### Transfer
1. Select source and destination warehouses.
2. Select item and quantity.
3. Check source quantity for the selected status; for `AVAILABLE`, transferable quantity is on-hand minus reserved, while other status buckets have no reservations and use on-hand quantity.
4. Create a TRANSFER_OUT row at the source warehouse and a TRANSFER_IN row at the destination warehouse, linked by one `transfer_group_id`; preserve item, quantity, and status. Update both warehouse balances in one transaction.

### Reservation
Planning a production order reserves required material. Reservation reduces available-to-issue quantity but not on-hand. Outstanding reservation = original reserved − consumed − released. Consumption reduces on-hand and reserved by the same quantity. Release reduces reserved only. The sum of outstanding ACTIVE/PARTIALLY_CONSUMED reservation quantities must equal `quantity_reserved` on the AVAILABLE balance.

## 6. Quality Control
1. Inspector selects a production batch whose unreleased quantity is held in `WORK_IN_PROGRESS` (or `QC_HOLD` for reinspection).
2. Records inspected, passed, failed, and rework quantities.
3. Adds defect categories and notes.
4. Backend validates inspected = passed + failed + rework.
5. Inspector submits inspection.
6. Passed quantity is reclassified to `AVAILABLE`.
7. Failed quantity is reclassified to `QUARANTINED`.
8. Rework quantity is reclassified to `REWORK`; it is not available stock.
9. After physical rework is completed, an authorized Quality Control user submits the rework-completion action for the quantity repaired. Backend verifies the remaining REWORK quantity attributable to the originating inspection and atomically moves it to `QC_HOLD`.
10. Quality Control creates a new inspection with source status `QC_HOLD` and `reinspection_of_id` pointing to the originating inspection. Reinspection applies the resulting disposition. Any quantity not yet reworked/reinspected remains in its prior unreleased status.
11. For mixed outcomes, inspection status is `PARTIALLY_PASSED`; otherwise it reflects the single disposition. All status moves are atomic, idempotent, and quantity-conserving.
12. Audit and inventory disposition records are preserved.

## 7. Maintenance
1. User submits a maintenance request; v1 creates a `maintenance_work_orders` record in `OPEN` (there is no separate request table).
2. Authorized manager reviews and approves/cancels the work order, then assigns a technician.
3. Machine state is updated according to workflow.
4. Downtime start is recorded.
5. Technician performs work and adds notes.
6. Technician completes the work order. The downtime stays open.
7. An authorized user verifies machine readiness as a separate action.
8. If it passes, downtime ends at the verification time and the machine returns to Operational or Idle. If it fails, downtime stays open and a new work order may be created.
9. Maintenance history remains available.

## 8. Procurement
1. An authorized department user creates their own Purchase Requisition with material items and quantities. The requester can view/edit/cancel only their own DRAFT requisition; Procurement Staff can manage all requisitions.
   Materials are picked from a limited list (code, name, unit) available to `procurement.request`.
2. Request is submitted for approval.
3. Approver approves or rejects; the requester cannot approve their own requisition. A draft requisition may be cancelled by its requester or an authorized user.
4. Procurement creates one Purchase Order from the approved requisition and assigns one supplier/prices. PO lines match the approved requisition items and quantities; v1 does not split one requisition across multiple POs/suppliers.
5. The draft PO is submitted for approval, then approved and sent; the PO creator cannot approve their own PO, and neither can anyone who edited or submitted it (the same applies to requisitions). An approved but unsent PO may be cancelled by an authorized Procurement user. A sent PO with no physical receipt may also be cancelled with a reason.
6. Warehouse records Goods Receipt against PO items.
7. Partial receipt is allowed.
8. Each receipt item records received, accepted, and rejected quantity.
9. On confirmation, accepted quantity updates the `AVAILABLE` balance; rejected quantity is recorded but does not enter usable inventory. Cumulative physical received, accepted, and rejected totals are tracked separately.
10. PO status is derived from cumulative physical receipt across all lines: PARTIALLY_RECEIVED while at least one line remains short after a receipt; COMPLETED when every line reaches ordered quantity. Rejected quantity counts as physically received for PO completion but never enters AVAILABLE stock.
11. If the supplier will not deliver the remainder of a partially received PO, a user with `procurement.approve` who did not create the PO closes it as `CLOSED_SHORT` with a reason, after any draft receipt is confirmed or cancelled. Remaining demand requires a new requisition.
12. A completed PO with rejected quantity requires a new PO or approved amendment for replacement material. Confirmation is idempotent and confirmed receipts are immutable.

## 9. Employee and Shift Management
1. HR creates/updates employee and department.
2. HR assigns shift for a work date.
3. Backend validates references and v1 one-shift-per-day rule.
4. Conflicting assignment is rejected with a clear message.

## 10. Reports and Analytics
1. User opens report with required permission.
2. Selects report type, period, and filters.
3. Backend aggregates authorized data.
4. UI displays KPI definitions, period, and source context.
5. User exports only if `reports.export` is granted.
6. Missing data/zero denominator is represented as N/A. Inventory Turnover shows N/A with its reason in v1.

## 11. AI Assistant
1. User opens AI Assistant; backend checks `ai.chat`.
2. User asks a natural-language question.
3. Backend verifies conversation ownership and loads relevant context.
4. Orchestrator selects registered read-only tool(s).
5. Each tool checks the role allowlist, validates inputs, and checks underlying data permissions.
6. Domain service retrieves bounded data.
7. Backend supplies data to the model.
8. Response is validated, stored, and returned with source/period metadata where available.
9. If data is insufficient, AI states the limitation.
10. AI cannot execute operational writes in v1.

## 12. Notifications
Business event → notification service → user-scoped notification record → frontend notification center → user marks read. Users cannot read another user's notifications.

## 13. Cross-module Workflows
- Procurement → Goods Receipt → Inventory → Production reservation/consumption.
- Production → Batch → Quality Inspection → QC release/quarantine → Finished Goods.
- Maintenance → Machine status/downtime → Production line availability.
- Operational modules → Dashboard/Analytics → AI read-only tools.

## 14. Error and Recovery Flows
- 401: refresh session or return to login.
- 403: show access denied; do not retry unauthorized action.
- Validation error: preserve form values and show field errors.
- 404: show resource not found.
- 409: explain state conflict, duplicate, or idempotency conflict.
- Insufficient stock: show required and available quantities where safe.
- Network failure: allow safe retry; use idempotency keys for retryable writes.
- AI service unavailable: preserve user question and show service-unavailable feedback; do not fabricate an answer.

## 15. Acceptance Criteria
All flows enforce permissions and server-side business rules; inventory movements, status reclassification, and receipt/QC operations are atomic and quantity-conserving; production completion is distinct from QC release; users receive clear error and recovery feedback; AI remains read-only and owner-scoped.
