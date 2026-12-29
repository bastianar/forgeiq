CREATE TYPE "ProductionOrderStatus" AS ENUM ('DRAFT', 'PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

CREATE TYPE "ScheduleStatus" AS ENUM ('PLANNED', 'CONFIRMED', 'CANCELLED');

CREATE TYPE "Priority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

CREATE TABLE "production_line_schedules" (
    "id" UUID NOT NULL,
    "production_line_id" UUID NOT NULL,
    "shift_id" UUID NOT NULL,
    "work_date" DATE NOT NULL,
    "planned_start_at" TIMESTAMPTZ(3) NOT NULL,
    "planned_end_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "ScheduleStatus" NOT NULL DEFAULT 'PLANNED',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "production_line_schedules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "schedule_times_check" CHECK ("planned_end_at" > "planned_start_at")
);

CREATE TABLE "production_schedule_exclusions" (
    "id" UUID NOT NULL,
    "production_line_schedule_id" UUID NOT NULL,
    "start_at" TIMESTAMPTZ(3) NOT NULL,
    "end_at" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "production_schedule_exclusions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exclusion_times_check" CHECK ("end_at" > "start_at")
);

CREATE TABLE "production_orders" (
    "id" UUID NOT NULL,
    "order_number" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "production_line_id" UUID NOT NULL,
    "output_warehouse_id" UUID NOT NULL,
    "bom_id" UUID NOT NULL,
    "target_quantity" DECIMAL(18,4) NOT NULL,
    "planned_start_date" DATE NOT NULL,
    "planned_end_date" DATE NOT NULL,
    "actual_start_at" TIMESTAMPTZ(3),
    "actual_end_at" TIMESTAMPTZ(3),
    "priority" "Priority" NOT NULL DEFAULT 'MEDIUM',
    "status" "ProductionOrderStatus" NOT NULL DEFAULT 'DRAFT',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "production_orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "production_order_values_check" CHECK ("target_quantity" > 0 AND "planned_end_date" >= "planned_start_date")
);

CREATE TABLE "production_order_schedule_allocations" (
    "id" UUID NOT NULL,
    "production_order_id" UUID NOT NULL,
    "production_line_schedule_id" UUID NOT NULL,
    "planned_quantity" DECIMAL(18,4) NOT NULL,
    "sequence" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "production_order_schedule_allocations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "allocation_quantity_check" CHECK ("planned_quantity" > 0)
);

CREATE TABLE "production_batches" (
    "id" UUID NOT NULL,
    "batch_number" TEXT NOT NULL,
    "production_order_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity_produced" DECIMAL(18,4) NOT NULL,
    "production_date" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "production_batches_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "batch_quantity_check" CHECK ("quantity_produced" > 0)
);

CREATE TABLE "production_results" (
    "id" UUID NOT NULL,
    "production_order_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "production_line_schedule_id" UUID NOT NULL,
    "employee_id" UUID,
    "produced_quantity" DECIMAL(18,4) NOT NULL,
    "inventory_transaction_id" UUID NOT NULL,
    "production_date" DATE NOT NULL,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "production_results_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "result_quantity_check" CHECK ("produced_quantity" > 0)
);

CREATE TABLE "material_consumptions" (
    "id" UUID NOT NULL,
    "production_order_id" UUID NOT NULL,
    "material_id" UUID NOT NULL,
    "quantity_consumed" DECIMAL(18,4) NOT NULL,
    "inventory_transaction_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "material_consumptions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "consumption_quantity_check" CHECK ("quantity_consumed" > 0)
);

CREATE UNIQUE INDEX "production_line_schedules_line_shift_date_key" ON "production_line_schedules"("production_line_id", "shift_id", "work_date");

CREATE INDEX "production_schedule_exclusions_production_line_schedule_id_idx" ON "production_schedule_exclusions"("production_line_schedule_id");

CREATE UNIQUE INDEX "production_orders_order_number_key" ON "production_orders"("order_number");

CREATE INDEX "production_orders_status_idx" ON "production_orders"("status");

CREATE INDEX "production_orders_production_line_id_idx" ON "production_orders"("production_line_id");

CREATE UNIQUE INDEX "production_order_schedule_allocations_order_schedule_key" ON "production_order_schedule_allocations"("production_order_id", "production_line_schedule_id");

CREATE INDEX "production_order_schedule_allocations_schedule_idx" ON "production_order_schedule_allocations"("production_line_schedule_id");

CREATE UNIQUE INDEX "production_batches_batch_number_key" ON "production_batches"("batch_number");

CREATE INDEX "production_batches_production_order_id_idx" ON "production_batches"("production_order_id");

CREATE UNIQUE INDEX "production_results_inventory_transaction_id_key" ON "production_results"("inventory_transaction_id");

CREATE INDEX "production_results_production_order_id_idx" ON "production_results"("production_order_id");

CREATE UNIQUE INDEX "material_consumptions_inventory_transaction_id_key" ON "material_consumptions"("inventory_transaction_id");

CREATE INDEX "material_consumptions_production_order_id_idx" ON "material_consumptions"("production_order_id");

ALTER TABLE "production_line_schedules" ADD CONSTRAINT "production_line_schedules_production_line_id_fkey" FOREIGN KEY ("production_line_id") REFERENCES "production_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_line_schedules" ADD CONSTRAINT "production_line_schedules_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_line_schedules" ADD CONSTRAINT "production_line_schedules_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_schedule_exclusions" ADD CONSTRAINT "production_schedule_exclusions_production_line_schedule_id_fkey" FOREIGN KEY ("production_line_schedule_id") REFERENCES "production_line_schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_production_line_id_fkey" FOREIGN KEY ("production_line_id") REFERENCES "production_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_output_warehouse_id_fkey" FOREIGN KEY ("output_warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_bom_id_fkey" FOREIGN KEY ("bom_id") REFERENCES "bom_headers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_orders" ADD CONSTRAINT "production_orders_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_order_schedule_allocations" ADD CONSTRAINT "production_order_schedule_allocations_production_order_id_fkey" FOREIGN KEY ("production_order_id") REFERENCES "production_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_order_schedule_allocations" ADD CONSTRAINT "production_order_schedule_allocations_production_line_sche_fkey" FOREIGN KEY ("production_line_schedule_id") REFERENCES "production_line_schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_batches" ADD CONSTRAINT "production_batches_production_order_id_fkey" FOREIGN KEY ("production_order_id") REFERENCES "production_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_batches" ADD CONSTRAINT "production_batches_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_results" ADD CONSTRAINT "production_results_production_order_id_fkey" FOREIGN KEY ("production_order_id") REFERENCES "production_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_results" ADD CONSTRAINT "production_results_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "production_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_results" ADD CONSTRAINT "production_results_production_line_schedule_id_fkey" FOREIGN KEY ("production_line_schedule_id") REFERENCES "production_line_schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_results" ADD CONSTRAINT "production_results_inventory_transaction_id_fkey" FOREIGN KEY ("inventory_transaction_id") REFERENCES "inventory_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "production_results" ADD CONSTRAINT "production_results_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "material_consumptions" ADD CONSTRAINT "material_consumptions_production_order_id_fkey" FOREIGN KEY ("production_order_id") REFERENCES "production_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "material_consumptions" ADD CONSTRAINT "material_consumptions_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "material_consumptions" ADD CONSTRAINT "material_consumptions_inventory_transaction_id_fkey" FOREIGN KEY ("inventory_transaction_id") REFERENCES "inventory_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_production_order_id_fkey" FOREIGN KEY ("production_order_id") REFERENCES "production_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE SEQUENCE "production_order_number_seq";
CREATE SEQUENCE "production_batch_number_seq";
