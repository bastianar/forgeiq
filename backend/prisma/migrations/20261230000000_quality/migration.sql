-- CreateEnum
CREATE TYPE "InspectionStatus" AS ENUM ('PENDING', 'PASSED', 'FAILED', 'REWORK_REQUIRED', 'PARTIALLY_PASSED');
CREATE TYPE "CorrectiveActionStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "quality_inspections" (
    "id" UUID NOT NULL,
    "inspection_number" TEXT NOT NULL,
    "production_order_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "inspector_id" UUID NOT NULL,
    "reinspection_of_id" UUID,
    "source_inventory_status" "InventoryStatus" NOT NULL,
    "inspected_quantity" DECIMAL(18,4) NOT NULL,
    "passed_quantity" DECIMAL(18,4) NOT NULL,
    "failed_quantity" DECIMAL(18,4) NOT NULL,
    "rework_quantity" DECIMAL(18,4) NOT NULL,
    "status" "InspectionStatus" NOT NULL DEFAULT 'PENDING',
    "inspection_date" DATE NOT NULL,
    "submitted_at" TIMESTAMPTZ(3),
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "quality_inspections_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "quality_inspections_quantities_check" CHECK (
        "inspected_quantity" > 0 AND "passed_quantity" >= 0 AND "failed_quantity" >= 0
        AND "rework_quantity" >= 0
        AND "inspected_quantity" = "passed_quantity" + "failed_quantity" + "rework_quantity"),
    CONSTRAINT "quality_inspections_source_check" CHECK (
        ("source_inventory_status" = 'WORK_IN_PROGRESS' AND "reinspection_of_id" IS NULL)
        OR ("source_inventory_status" = 'QC_HOLD' AND "reinspection_of_id" IS NOT NULL)),
    CONSTRAINT "quality_inspections_submitted_check" CHECK (
        ("status" = 'PENDING') = ("submitted_at" IS NULL))
);

CREATE TABLE "defect_records" (
    "id" UUID NOT NULL,
    "quality_inspection_id" UUID NOT NULL,
    "defect_category_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "defect_records_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "defect_records_quantity_check" CHECK ("quantity" > 0)
);

CREATE TABLE "corrective_actions" (
    "id" UUID NOT NULL,
    "quality_inspection_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "assigned_to" UUID NOT NULL,
    "status" "CorrectiveActionStatus" NOT NULL DEFAULT 'OPEN',
    "due_date" DATE,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "corrective_actions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "corrective_actions_completed_check" CHECK (
        ("status" = 'COMPLETED') = ("completed_at" IS NOT NULL))
);

-- CreateIndex
CREATE UNIQUE INDEX "quality_inspections_inspection_number_key" ON "quality_inspections"("inspection_number");
CREATE INDEX "quality_inspections_batch_id_idx" ON "quality_inspections"("batch_id");
CREATE INDEX "quality_inspections_reinspection_of_id_idx" ON "quality_inspections"("reinspection_of_id");
CREATE INDEX "quality_inspections_inspection_date_idx" ON "quality_inspections"("inspection_date");
CREATE INDEX "defect_records_quality_inspection_id_idx" ON "defect_records"("quality_inspection_id");
CREATE INDEX "defect_records_defect_category_id_idx" ON "defect_records"("defect_category_id");
CREATE INDEX "corrective_actions_quality_inspection_id_idx" ON "corrective_actions"("quality_inspection_id");
CREATE INDEX "corrective_actions_status_idx" ON "corrective_actions"("status");

-- AddForeignKey
ALTER TABLE "quality_inspections" ADD CONSTRAINT "quality_inspections_production_order_id_fkey" FOREIGN KEY ("production_order_id") REFERENCES "production_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "quality_inspections" ADD CONSTRAINT "quality_inspections_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "production_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "quality_inspections" ADD CONSTRAINT "quality_inspections_inspector_id_fkey" FOREIGN KEY ("inspector_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "quality_inspections" ADD CONSTRAINT "quality_inspections_reinspection_of_id_fkey" FOREIGN KEY ("reinspection_of_id") REFERENCES "quality_inspections"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "defect_records" ADD CONSTRAINT "defect_records_quality_inspection_id_fkey" FOREIGN KEY ("quality_inspection_id") REFERENCES "quality_inspections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "defect_records" ADD CONSTRAINT "defect_records_defect_category_id_fkey" FOREIGN KEY ("defect_category_id") REFERENCES "defect_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_quality_inspection_id_fkey" FOREIGN KEY ("quality_inspection_id") REFERENCES "quality_inspections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Sequence for readable numbers
CREATE SEQUENCE "quality_inspection_number_seq";
