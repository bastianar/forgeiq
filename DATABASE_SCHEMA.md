# ForgeIQ — Database Schema

**Version:** 1.3  
**Status:** Approved data model baseline
**Database:** PostgreSQL  
**ORM:** Prisma

## 1. Conventions
- UUID primary keys for domain entities.
- `snake_case` database names; Prisma model names use PascalCase.
- Timestamps use `TIMESTAMPTZ` and are stored in UTC.
- Use `created_at` and `updated_at`; use `deleted_at` only for appropriate master records.
- Use `DECIMAL` for quantities and monetary values; avoid floating-point arithmetic for stock and money. Monetary master values (`unit_cost`, `standard_cost`, `unit_price`, `total_amount`) are IDR in v1.
- Use foreign keys, unique constraints, check constraints, and indexes.
- Confirmed financial/stock/quality records are not hard-deleted through normal application flows.

## 2. Enums
- `EmploymentStatus`: `ACTIVE`, `INACTIVE`, `ON_LEAVE`, `RESIGNED`.
- `ProductionStatus`: `DRAFT`, `PLANNED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`.
- `Priority`: `LOW`, `MEDIUM`, `HIGH`, `URGENT`.
- `InventoryItemType`: `RAW_MATERIAL`, `COMPONENT`, `PRODUCT`. This classifies the catalog item; operational stock condition is represented separately by `InventoryStatus`.
- `InventoryStatus`: `AVAILABLE`, `WORK_IN_PROGRESS`, `QC_HOLD`, `QUARANTINED`, `REWORK`. These are balance buckets, not item types.
- `InventoryTransactionType`: `STOCK_IN`, `STOCK_OUT`, `ADJUSTMENT_IN`, `ADJUSTMENT_OUT`, `TRANSFER_IN`, `TRANSFER_OUT`, `PRODUCTION_CONSUMPTION`, `PRODUCTION_OUTPUT`, `GOODS_RECEIPT`, `STATUS_RECLASSIFICATION`. Reservation create/consume/release changes reserved quantity and reservation state, not physical on-hand; it is not an inventory movement type. Record reservation lifecycle in reservation rows and audit logs.
- `ReservationStatus`: `ACTIVE`, `PARTIALLY_CONSUMED`, `CONSUMED`, `RELEASED`.
- `InspectionStatus`: `PENDING`, `PASSED`, `FAILED`, `REWORK_REQUIRED`, `PARTIALLY_PASSED`. Submitted status is derived from the disposition quantities; `PARTIALLY_PASSED` means at least two disposition categories have a positive quantity.
- `DefectSeverity`: `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`.
- `CorrectiveActionStatus`: `OPEN`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`.
- `MachineStatus`: `OPERATIONAL`, `IDLE`, `MAINTENANCE`, `BREAKDOWN`.
- `MaintenanceType`: `PREVENTIVE`, `CORRECTIVE`, `EMERGENCY`.
- `WorkOrderStatus`: `OPEN`, `APPROVED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`.
- `RequisitionStatus`: `DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `CANCELLED`.
- `PurchaseOrderStatus`: `DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `SENT`, `PARTIALLY_RECEIVED`, `COMPLETED`, `CLOSED_SHORT`, `CANCELLED`.
- `ReadinessResult`: `PASSED`, `FAILED`.
- `GoodsReceiptStatus`: `DRAFT`, `CONFIRMED`, `CANCELLED`. Only DRAFT may transition to CONFIRMED or CANCELLED; CONFIRMED is terminal and immutable.
- `ProductionLineScheduleStatus`: `PLANNED`, `CONFIRMED`, `CANCELLED`.
- `DowntimeType`: `PLANNED`, `UNPLANNED`.
- `MessageRole`: `USER`, `ASSISTANT`, `TOOL`.
- `NotificationType`: `LOW_STOCK`, `PRODUCTION_DELAY`, `HIGH_DEFECT_RATE`, `MACHINE_BREAKDOWN`, `MAINTENANCE_DUE`, `PURCHASE_ORDER_UPDATE`, `SYSTEM`.

## 3. Identity and Access
### `users`
`id UUID PK`, `employee_id UUID NULL UNIQUE FK employees`, `full_name`, `email UNIQUE`, `password_hash`, `is_active BOOLEAN`, `last_login_at NULL`, `created_at`, `updated_at`.

Delivery note: `employee_id` is created in Phase 2 without the foreign key; the constraint is added with the `employees` table in Phase 3.

### `roles`
`id UUID PK`, `name UNIQUE`, `description`, `created_at`.

### `permissions`
`id UUID PK`, `key UNIQUE`, `description`.

### `user_roles`
`user_id FK users`, `role_id FK roles`, composite unique `(user_id, role_id)`.

### `role_permissions`
`role_id FK roles`, `permission_id FK permissions`, composite unique `(role_id, permission_id)`.

### `refresh_tokens`
`id UUID PK`, `user_id FK users`, `token_hash UNIQUE`, `expires_at`, `revoked_at NULL`, `created_at`. Store only a hash of the refresh token; rotate on refresh and revoke the previous token.

## 4. Organization
### `departments`
`id UUID PK`, `name UNIQUE`, `description`, `is_active`, `created_at`, `updated_at`.

### `employees`
`id UUID PK`, `employee_number UNIQUE`, `full_name`, `email NULL`, `phone NULL`, `department_id FK departments`, `position`, `employment_status`, `hire_date`, `created_at`, `updated_at`, `deleted_at NULL`.

### `shifts`
`id UUID PK`, `name UNIQUE`, `start_time TIME`, `end_time TIME`, `description`, `is_active`.

### `employee_shift_assignments`
`id UUID PK`, `employee_id FK employees`, `shift_id FK shifts`, `work_date DATE`, `created_at`; unique `(employee_id, work_date)` for the one-shift-per-day v1 rule.

## 5. Product, Material, and BOM
### `products`
`id UUID PK`, `sku UNIQUE`, `name`, `description NULL`, `category`, `unit`, `standard_cost DECIMAL`, `ideal_cycle_time_seconds DECIMAL NULL`, `is_active`, `created_at`, `updated_at`.

### `materials`
`id UUID PK`, `material_code UNIQUE`, `name`, `description NULL`, `unit`, `unit_cost DECIMAL`, `minimum_stock DECIMAL`, `is_active`, `created_at`, `updated_at`.

### `bom_headers`
`id UUID PK`, `product_id FK products`, `version`, `description NULL`, `is_active`, `created_at`, `updated_at`; unique `(product_id, version)`. An order references the exact BOM version used.

### `bom_items`
`id UUID PK`, `bom_id FK bom_headers`, `material_id FK materials`, `quantity_required DECIMAL`, `waste_percentage DECIMAL DEFAULT 0`; unique `(bom_id, material_id)`. Quantities must be positive and waste percentage non-negative.

## 6. Production
### `production_lines`
`id UUID PK`, `line_code UNIQUE`, `name`, `description NULL`, `capacity_per_shift DECIMAL`, `is_active`, `created_at`, `updated_at`.

### `production_line_schedules`
`id UUID PK`, `production_line_id FK production_lines`, `shift_id FK shifts`, `work_date DATE`, `planned_start_at TIMESTAMPTZ`, `planned_end_at TIMESTAMPTZ`, `status` (`PLANNED`, `CONFIRMED`, `CANCELLED`), `created_by FK users`, `created_at`, `updated_at`; unique `(production_line_id, shift_id, work_date)`. End must be after start. Planned breaks/stops are represented by child `production_schedule_exclusions` intervals; exclusions must be non-overlapping and fully contained within the schedule. confirmed schedules cannot overlap another confirmed schedule on the same production line, including across different shift IDs. Approved/confirmed schedules define planned production time for OEE. Work date is interpreted in `Asia/Jakarta`; timestamps remain UTC.

### `production_schedule_exclusions`
`id UUID PK`, `production_line_schedule_id FK production_line_schedules`, `start_at TIMESTAMPTZ`, `end_at TIMESTAMPTZ`, `reason`, `created_at`; end must be after start; interval must be fully contained in its parent schedule; exclusions for one schedule must not overlap. Planned production time is the schedule duration minus the union of these exclusion intervals.

### `production_orders`
`id UUID PK`, `order_number UNIQUE`, `product_id FK products`, `production_line_id FK production_lines`, `output_warehouse_id FK warehouses`, `bom_id FK bom_headers`, `target_quantity DECIMAL`, `planned_start_date DATE`, `planned_end_date DATE`, `actual_start_at TIMESTAMPTZ NULL`, `actual_end_at TIMESTAMPTZ NULL`, `priority`, `status`, `created_by FK users`, `created_at`, `updated_at`. Target must be positive; selected BOM must belong to selected product; planned end date cannot precede planned start date. `output_warehouse_id` identifies the warehouse where production output first enters WORK_IN_PROGRESS and where the batch is initially held for QC. An order may be allocated across one or more production-line shift schedules through `production_order_schedule_allocations`.

### `production_order_schedule_allocations`
`id UUID PK`, `production_order_id FK production_orders`, `production_line_schedule_id FK production_line_schedules`, `planned_quantity DECIMAL`, `sequence INTEGER`, `created_at`; unique `(production_order_id, production_line_schedule_id)`. Planned quantity must be positive. When an order becomes PLANNED, the sum of its allocation quantities must equal its target quantity. For each line-shift schedule, the sum of allocations across orders must not exceed `production_lines.capacity_per_shift`. Every allocated schedule must belong to the order's production line.

### `production_batches`
`id UUID PK`, `batch_number UNIQUE`, `production_order_id FK production_orders`, `product_id FK products`, `quantity_produced DECIMAL`, `production_date`, `created_at`. Batch product must match its order product; batch quantity must reconcile with the sum of its production result quantities.

### `production_results`
`id UUID PK`, `production_order_id FK production_orders`, `batch_id FK production_batches`, `production_line_schedule_id FK production_line_schedules`, `employee_id FK employees NULL`, `produced_quantity DECIMAL`, `inventory_transaction_id UUID UNIQUE FK inventory_transactions`, `production_date`, `notes NULL`, `created_at`. Produced quantity must be positive; batch/order references must agree; schedule must be allocated to the production order and belong to the same production line. Each result creates exactly one PRODUCTION_OUTPUT ledger transaction into the order output warehouse and the product WORK_IN_PROGRESS balance.

### `material_consumptions`
`id UUID PK`, `production_order_id FK production_orders`, `material_id FK materials`, `quantity_consumed DECIMAL`, `inventory_transaction_id UUID UNIQUE FK inventory_transactions`, `created_at`. Consumption and stock movement must be committed atomically.

## 7. Inventory
### `warehouses`
`id UUID PK`, `warehouse_code UNIQUE`, `name`, `location`, `is_active`, `created_at`, `updated_at`.

### `inventory_items`
`id UUID PK`, `material_id UUID NULL UNIQUE FK materials`, `product_id UUID NULL UNIQUE FK products`, `item_type`, `created_at`. A CHECK constraint requires exactly one of `material_id` or `product_id` to be non-null. `RAW_MATERIAL`/`COMPONENT` must reference a material; `PRODUCT` must reference a product. WIP/finished-good condition is not an item type; it is represented by the balance status.

### `inventory_balances`
`id UUID PK`, `inventory_item_id FK inventory_items`, `warehouse_id FK warehouses`, `status InventoryStatus`, `quantity_on_hand DECIMAL DEFAULT 0`, `quantity_reserved DECIMAL DEFAULT 0`, `updated_at`; unique `(inventory_item_id, warehouse_id, status)`. Both quantities are non-negative and reserved cannot exceed on-hand. Only `AVAILABLE` balances may have `quantity_reserved > 0`; all other statuses must have `quantity_reserved = 0`. Available-to-issue quantity for an AVAILABLE balance = on-hand − reserved. Status is part of the balance identity: one inventory item can have several status balances in the same warehouse.

### `inventory_reservations`
`id UUID PK`, `inventory_item_id FK inventory_items`, `warehouse_id FK warehouses`, `production_order_id FK production_orders` (the foreign key is added together with `production_orders` in Phase 6), `reserved_quantity DECIMAL`, `consumed_quantity DECIMAL DEFAULT 0`, `released_quantity DECIMAL DEFAULT 0`, `status`, `created_at`, `updated_at`; unique `(inventory_item_id, warehouse_id, production_order_id)`. Quantities must be non-negative and `consumed_quantity + released_quantity <= reserved_quantity`. Outstanding reserved quantity is `reserved_quantity - consumed_quantity - released_quantity`; the sum of outstanding quantities for ACTIVE/PARTIALLY_CONSUMED reservations must equal the corresponding AVAILABLE balance `quantity_reserved`. Reservation rows and balance changes are atomic. On consumption, both on-hand and reserved decrease by the consumed amount. On release, reserved decreases by the released outstanding amount while on-hand is unchanged. Completing a production order releases all outstanding quantities in the completion transaction and sets those reservations to `RELEASED`.

### `inventory_transactions`
`id UUID PK`, `inventory_item_id FK inventory_items`, `warehouse_id FK warehouses`, `transaction_type`, `quantity DECIMAL`, `from_status InventoryStatus NULL`, `to_status InventoryStatus NULL`, `reference_type`, `reference_id UUID NULL`, `transfer_group_id UUID NULL`, `idempotency_key VARCHAR NULL UNIQUE`, `notes NULL`, `created_by FK users`, `created_at`. Quantity is strictly positive. STOCK_IN, ADJUSTMENT_IN, GOODS_RECEIPT, and PRODUCTION_OUTPUT have `from_status = NULL` and a destination `to_status`; STOCK_OUT, ADJUSTMENT_OUT, and PRODUCTION_CONSUMPTION have a source `from_status` and `to_status = NULL`; STATUS_RECLASSIFICATION has both statuses populated and applies within one warehouse. A transfer is represented by exactly two rows sharing `transfer_group_id`: TRANSFER_OUT has `warehouse_id` equal to the source warehouse, `from_status` equal to the preserved status, and null `to_status`; TRANSFER_IN has `warehouse_id` equal to the destination warehouse, null `from_status`, and `to_status` equal to the same status. The pair must match item and quantity, use distinct warehouses, and commit atomically. Enforce at most one TRANSFER_OUT and one TRANSFER_IN per `transfer_group_id` with partial unique indexes; the service must ensure exactly one of each before commit. `idempotency_key` is globally unique when present. Confirmed records are append-only, which a database trigger enforces.

**Inventory rules:** the balance is a current projection; the ledger is the audit history. Every physical stock change or status reclassification updates the ledger and affected balance bucket(s) in one DB transaction. `reference_type/reference_id` identify the source domain record: production result for PRODUCTION_OUTPUT, material consumption for PRODUCTION_CONSUMPTION, goods receipt item for GOODS_RECEIPT, and quality inspection for QC disposition. `AVAILABLE` is the only reservable/issuable status. Reservations reduce available-to-issue quantity but do not physically consume on-hand stock. Consumption reduces on-hand from `AVAILABLE` and releases the corresponding reservation. Status reclassification moves quantity between status buckets in the same warehouse and preserves total physical on-hand across those buckets. `WORK_IN_PROGRESS`, `QC_HOLD`, `QUARANTINED`, and `REWORK` quantities cannot be reserved or issued as ordinary available stock. For stock movement reporting, status reclassification must not be counted as a net stock-in or stock-out. Generic STOCK_IN is restricted to AVAILABLE; production output is the only standard flow that posts to WORK_IN_PROGRESS. Goods Receipt accepted quantity posts as GOODS_RECEIPT to AVAILABLE.

## 8. Quality Control
### `defect_categories`
`id UUID PK`, `name UNIQUE`, `description NULL`, `severity`, `is_active`.

### `quality_inspections`
`id UUID PK`, `inspection_number UNIQUE`, `production_order_id FK production_orders`, `batch_id FK production_batches`, `inspector_id FK employees`, `reinspection_of_id UUID NULL FK quality_inspections`, `source_inventory_status InventoryStatus`, `inspected_quantity DECIMAL`, `passed_quantity DECIMAL`, `failed_quantity DECIMAL`, `rework_quantity DECIMAL`, `status`, `inspection_date`, `submitted_at NULL`, `notes NULL`, `created_at`, `updated_at`. `source_inventory_status` is `WORK_IN_PROGRESS` for first inspection and `QC_HOLD` for reinspection. Inspection submission is allowed only once and inspected quantity must be greater than zero; a correction after submission requires a compensating QC workflow, not editing the submitted quantities. For submitted inspection: inspected = passed + failed + rework; quantities are non-negative and batch/order agree. A reinspection references the single prior inspection whose rework quantity it is processing; if rework originates from multiple inspections, create separate reinspection records per source inspection. It may inspect only units currently in QC_HOLD and must not exceed the remaining quantity attributable to that prior inspection. A pending draft does not move inventory.

### `defect_records`
`id UUID PK`, `quality_inspection_id FK quality_inspections`, `defect_category_id FK defect_categories`, `quantity DECIMAL`, `description NULL`, `created_at`. Defect occurrences may exceed failed units if one unit can have multiple defects; do not equate total defect occurrences with failed quantity. Quality pass/defect KPIs use final batch disposition from the inventory ledger, not summed inspection rows, so reinspection does not double-count units.

### `corrective_actions`
`id UUID PK`, `quality_inspection_id FK quality_inspections`, `description`, `assigned_to FK employees`, `status`, `due_date NULL`, `completed_at NULL`, `created_at`, `updated_at`.

**QC disposition:** production output is first posted to the product's `WORK_IN_PROGRESS` balance in the designated warehouse. Before inspection, the batch quantity is not available stock. At inspection submission, only the inspected quantity is reclassified from `WORK_IN_PROGRESS` to its resulting status buckets: passed → `AVAILABLE`, failed → `QUARANTINED`, rework → `REWORK`. Any uninspected remainder stays in `WORK_IN_PROGRESS`. After rework, the reworked quantity is reclassified from `REWORK` to `QC_HOLD` through the authorized QC rework-completion workflow for a new inspection; its final disposition is then applied from `QC_HOLD`. Each reclassification references the batch and inspection and is idempotent. Batch-specific remaining quantity in the source status is derived from the ledger movements referencing that batch; an inspection cannot disposition more than that batch-specific quantity even if the warehouse balance contains other batches of the same item. A unit must exist in exactly one status bucket at a time; the total quantity across statuses must reconcile to physical stock. `PARTIALLY_PASSED` is used when submitted inspection quantities have more than one positive disposition category.

## 9. Maintenance
### `machines`
`id UUID PK`, `machine_code UNIQUE`, `name`, `production_line_id FK production_lines`, `manufacturer NULL`, `status`, `is_active`, `installation_date NULL`, `created_at`, `updated_at`.

### `maintenance_work_orders`
In v1, a maintenance request is an intake stage represented by a `maintenance_work_orders` record with status `OPEN`; there is no separate `maintenance_requests` table. Review/approval updates the same work order to `APPROVED` or `CANCELLED`. A separate request entity may be introduced only through an approved schema change.
`id UUID PK`, `work_order_number UNIQUE`, `machine_id FK machines`, `assigned_to FK employees NULL`, `approved_by UUID NULL FK users`, `approved_at TIMESTAMPTZ NULL`, `title`, `description`, `maintenance_type`, `status`, `scheduled_date NULL`, `started_at NULL`, `completed_at NULL`, `created_at`, `updated_at`.

### `machine_downtime`
`id UUID PK`, `machine_id FK machines`, `maintenance_work_order_id FK maintenance_work_orders NULL`, `start_time TIMESTAMPTZ`, `end_time TIMESTAMPTZ NULL`, `duration_minutes DECIMAL NULL`, `downtime_type DowntimeType`, `is_line_stopping BOOLEAN DEFAULT true`, `reason`, `created_at`. End must be after start; final duration is derived or validated from timestamps. Only UNPLANNED downtime with `is_line_stopping = true` counts toward line OEE Availability. Planned downtime is recorded for history and, when it falls inside a scheduled production window, its interval must also be represented as a schedule exclusion. It is subtracted only once through the exclusion interval. For an open qualifying downtime record, calculate through the report as-of timestamp. `end_time` is set only by a passed readiness verification, recorded in `closed_by_verification_id UUID NULL FK machine_readiness_verifications`.

### `machine_readiness_verifications`
`id UUID PK`, `machine_id FK machines`, `result ReadinessResult`, `resulting_status MachineStatus NULL`, `notes NULL`, `verified_by FK users`, `verified_at TIMESTAMPTZ`, `created_at`. `resulting_status` is `OPERATIONAL` or `IDLE` for `PASSED` and null for `FAILED`. Records are append-only.

## 10. Procurement
### `suppliers`
`id UUID PK`, `supplier_code UNIQUE`, `name`, `contact_person NULL`, `email NULL`, `phone NULL`, `address NULL`, `is_active`, `created_at`, `updated_at`.

### `purchase_requisitions`
`id UUID PK`, `requisition_number UNIQUE`, `requested_by FK users`, `department_id FK departments`, `status`, `notes NULL`, `submitted_at NULL`, `approved_by FK users NULL`, `approved_at NULL`, `created_at`, `updated_at`.

### `requisition_items`
`id UUID PK`, `requisition_id FK purchase_requisitions`, `material_id FK materials`, `requested_quantity DECIMAL`, `notes NULL`; unique `(requisition_id, material_id)`. Requested quantity must be positive.

### `purchase_orders`
`id UUID PK`, `po_number UNIQUE`, `supplier_id FK suppliers`, `requisition_id UUID UNIQUE NOT NULL FK purchase_requisitions`, `status`, `order_date DATE`, `expected_delivery_date DATE NULL`, `total_amount DECIMAL`, `approved_by FK users NULL`, `approved_at NULL`, `closed_by FK users NULL`, `closed_at NULL`, `close_reason NULL`, `cancelled_by FK users NULL`, `cancelled_at NULL`, `cancel_reason NULL`, `created_by FK users`, `created_at`, `updated_at`. `closed_*` fields are required for `CLOSED_SHORT`; `cancel_reason` is required when a `SENT` PO is cancelled. `approved_by` must differ from `created_by`.

### `purchase_order_items`
`id UUID PK`, `purchase_order_id FK purchase_orders`, `material_id FK materials`, `ordered_quantity DECIMAL`, `unit_price DECIMAL`, `received_quantity DECIMAL DEFAULT 0`, `accepted_quantity DECIMAL DEFAULT 0`, `rejected_quantity DECIMAL DEFAULT 0`, `created_at`, `updated_at`; unique `(purchase_order_id, material_id)`. Each PO must reference one APPROVED requisition; v1 creates at most one PO per requisition and uses one supplier per PO. PO item materials and ordered quantities must match the approved requisition items. Ordered quantity is positive; received quantity is between zero and ordered quantity unless an explicit tolerance policy is introduced. `received_quantity` is the cumulative physical quantity physically received, regardless of acceptance; `accepted_quantity + rejected_quantity = received_quantity` across confirmed receipts. PO completion is based on cumulative physical received quantity reaching ordered quantity for every line, not accepted quantity. A fully received PO can therefore be COMPLETED while some quantity is rejected; rejected quantities remain visible and are not available stock. Replacements after a completed PO require a new PO or an explicitly approved PO amendment before completion. Over-receipt is rejected unless a documented tolerance is approved.

### `goods_receipts`
`id UUID PK`, `receipt_number UNIQUE`, `purchase_order_id FK purchase_orders`, `warehouse_id FK warehouses`, `received_by FK users`, `status`, `received_at NULL`, `created_at`, `updated_at`. A receipt must contain at least one item before confirmation.

### `goods_receipt_items`
`id UUID PK`, `goods_receipt_id FK goods_receipts`, `purchase_order_item_id FK purchase_order_items`, `received_quantity DECIMAL`, `accepted_quantity DECIMAL`, `rejected_quantity DECIMAL`, `inventory_transaction_id UUID NULL UNIQUE FK inventory_transactions`; unique `(goods_receipt_id, purchase_order_item_id)`. Quantities are non-negative and on confirmation `received = accepted + rejected`. If accepted quantity is greater than zero, exactly one linked inventory transaction is required; if accepted quantity is zero, no inventory transaction is created. Only accepted quantity creates one GOODS_RECEIPT ledger movement into AVAILABLE. Rejected quantity remains in receipt history and does not enter usable stock. Partial receipt is allowed. Confirmation is idempotent and updates PO item cumulative totals, receipt status, ledger, and balance atomically.

## 11. AI, Notifications, Audit
### `ai_conversations`
`id UUID PK`, `user_id FK users`, `title NULL`, `created_at`, `updated_at`. Access is owner-only in v1. User deletion of a conversation hard-deletes its messages; audit/diagnostic logs must not retain message content.

### `ai_messages`
`id UUID PK`, `conversation_id FK ai_conversations ON DELETE CASCADE`, `role`, `content TEXT`, `tool_metadata JSONB NULL`, `source_metadata JSONB NULL`, `token_usage INTEGER NULL`, `created_at`. Never store credentials or secrets in message metadata.

### `notifications`
`id UUID PK`, `user_id FK users`, `title`, `message`, `type`, `reference_type NULL`, `reference_id UUID NULL`, `is_read BOOLEAN DEFAULT false`, `created_at`.

### `audit_logs`
`id UUID PK`, `user_id FK users NULL`, `action`, `module`, `entity_type`, `entity_id UUID NULL`, `previous_value JSONB NULL`, `new_value JSONB NULL`, `ip_address NULL`, `created_at`. Append-only to ordinary users; redact secrets and sensitive values.

## 12. Relationship Summary
- User ↔ Role is many-to-many through `user_roles`.
- Role ↔ Permission is many-to-many through `role_permissions`.
- Department has many employees.
- Employee has optional one-to-one User account.
- Product has many BOM versions; BOM has many material items.
- Product, line, and BOM are referenced by production orders.
- Production order has many batches, results, material consumptions, and schedule allocations; each production result belongs to one allocated line-shift schedule. A line-shift schedule has planned exclusion intervals and may be allocated to multiple production orders within capacity.
- Inventory item has status-specific balances per warehouse and many ledger transactions/reservations.
- Batch has many quality inspections; inspection has defect records and corrective actions.
- Production line has machines, shift schedules, and production orders; machine has work orders and downtime records.
- Supplier has purchase orders; PO has items and goods receipts.
- Goods receipt items create inventory transactions on confirmation.
- User owns AI conversations and notifications; conversations contain messages.
- User may be referenced by audit records.

## 13. Indexes
Create indexes on:
- `users.email`, `employees.employee_number`
- `products.sku`, `materials.material_code`
- `production_orders.order_number`, `(status, planned_start_date)`, `production_line_id`
- `production_batches.batch_number`, `production_order_id`
- `production_line_schedules(production_line_id, shift_id, work_date)` unique; `(production_line_id, work_date, status)`
- `production_schedule_exclusions(production_line_schedule_id, start_at, end_at)`
- `production_order_schedule_allocations(production_order_id, production_line_schedule_id)` unique
- `machine_downtime(machine_id, start_time, end_time)`, `(downtime_type, is_line_stopping, start_time)`
- `inventory_balances(inventory_item_id, warehouse_id, status)` unique
- `inventory_transactions(created_at)`, `(reference_type, reference_id)`, `inventory_item_id`; partial unique indexes on `(transfer_group_id, transaction_type)` for TRANSFER_OUT/TRANSFER_IN
- `inventory_reservations(production_order_id, status)`
- `machine_readiness_verifications(machine_id, verified_at)`
- `quality_inspections(inspection_date)`, `batch_id`
- `machines.machine_code`, `maintenance_work_orders(status)`
- `purchase_orders(po_number, status)`, `goods_receipts(purchase_order_id)`
- `notifications(user_id, is_read, created_at)`
- `audit_logs(created_at)`, `(module, entity_type, entity_id)`

## 14. KPI Data Sources
- Production Achievement: production results attributed to line-shift schedules divided by schedule allocation quantities for the same reporting period; at order level use the order target.
- Defect Rate and Pass Rate: final batch disposition from inventory ledger movements/current batch-level status quantities (AVAILABLE vs QUARANTINED); do not sum inspection rows because reinspection can include the same units more than once.
- Availability: confirmed production-line schedule intervals minus their planned exclusion intervals and minus the union of overlapping UNPLANNED, line-stopping downtime intervals intersecting the remaining scheduled windows for machines on that line. Machine downtime that does not stop the line is excluded from line OEE Availability.
- Performance: sum of (product ideal cycle time × total output for that product) divided by line operating time; convert ideal cycle time and operating time to the same unit (seconds) before calculation. For a single-product period this is (ideal cycle time × total output / operating time) × 100%.
- OEE: Availability × Performance × Quality, where displayed percentages are normalized to ratios before multiplication. If schedule, downtime, ideal-cycle, output, or final QC disposition data is incomplete, the affected component/OEE is N/A or explicitly marked provisional; do not present incomplete quality disposition as final OEE.
- Inventory Value: physical on-hand across all statuses × applicable material/product cost (materials use `unit_cost`; products use `standard_cost`; currency is IDR). Available Inventory Value uses AVAILABLE on-hand including reserved quantities; any unreserved/issuable value uses AVAILABLE on-hand minus reserved. Low-stock evaluation compares AVAILABLE quantity_available with `materials.minimum_stock`.
- Inventory Turnover: COGS and average inventory value; do not infer COGS from stock movements alone without a documented costing method. In v1 the result is N/A with a reason.

If a denominator is zero or source data is incomplete, return N/A and explain why.

## 15. Synthetic Seed Strategy
Seed 8 users, 50 employees, 7 departments, 30 products, 50 materials, 15 suppliers, 3 warehouses, 4 lines, 20 machines, production-line schedules covering the demo reporting periods, 200 production orders, at least 500 inventory transactions (QC dispositions add their own rows), 300 inspections, 100 defect records, 100 maintenance work orders, and 100 purchase orders. Ensure every OEE demo period has valid schedule, output, ideal-cycle, and downtime inputs; ensure PO receipt quantities reconcile. Maintain valid references, realistic timestamps, stock ledger/balance reconciliation, and consistent PO/receipt quantities. Seeds must be repeatable and safe; never reset production data as part of ordinary startup.

## 16. Acceptance Criteria
All entities have keys and valid relationships; constraints protect quantities and uniqueness; critical workflows use transactions; inventory ledger and status-specific balances reconcile; status reclassification preserves total physical stock; only AVAILABLE stock can be reserved/issued; QC governs finished-goods release; partial receipts are supported; AI conversations are owner-scoped; indexes support common queries; synthetic data is internally consistent.
