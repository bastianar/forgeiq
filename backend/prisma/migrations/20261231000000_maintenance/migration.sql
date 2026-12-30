-- CreateEnum
CREATE TYPE "MaintenanceType" AS ENUM ('PREVENTIVE', 'CORRECTIVE', 'EMERGENCY');
CREATE TYPE "WorkOrderStatus" AS ENUM ('OPEN', 'APPROVED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');
CREATE TYPE "DowntimeType" AS ENUM ('PLANNED', 'UNPLANNED');
CREATE TYPE "ReadinessResult" AS ENUM ('PASSED', 'FAILED');

CREATE TABLE "maintenance_work_orders" (
    "id" UUID NOT NULL,
    "work_order_number" TEXT NOT NULL,
    "machine_id" UUID NOT NULL,
    "assigned_to" UUID,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "maintenance_type" "MaintenanceType" NOT NULL,
    "status" "WorkOrderStatus" NOT NULL DEFAULT 'OPEN',
    "scheduled_date" DATE,
    "started_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "maintenance_work_orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "maintenance_work_orders_approval_check" CHECK (
        ("approved_by" IS NULL) = ("approved_at" IS NULL)
        AND ("status" NOT IN ('APPROVED', 'IN_PROGRESS', 'COMPLETED') OR "approved_at" IS NOT NULL)),
    CONSTRAINT "maintenance_work_orders_progress_check" CHECK (
        ("status" IN ('IN_PROGRESS', 'COMPLETED')) = ("started_at" IS NOT NULL)
        AND ("status" = 'COMPLETED') = ("completed_at" IS NOT NULL))
);

CREATE TABLE "machine_readiness_verifications" (
    "id" UUID NOT NULL,
    "machine_id" UUID NOT NULL,
    "result" "ReadinessResult" NOT NULL,
    "resulting_status" "MachineStatus",
    "notes" TEXT,
    "verified_by" UUID NOT NULL,
    "verified_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "machine_readiness_verifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "machine_readiness_verifications_result_check" CHECK (
        ("result" = 'PASSED' AND "resulting_status" IS NOT NULL
            AND "resulting_status" IN ('OPERATIONAL', 'IDLE'))
        OR ("result" = 'FAILED' AND "resulting_status" IS NULL))
);

CREATE TABLE "machine_downtime" (
    "id" UUID NOT NULL,
    "machine_id" UUID NOT NULL,
    "maintenance_work_order_id" UUID,
    "start_time" TIMESTAMPTZ(3) NOT NULL,
    "end_time" TIMESTAMPTZ(3),
    "duration_minutes" DECIMAL(12,2),
    "downtime_type" "DowntimeType" NOT NULL,
    "is_line_stopping" BOOLEAN NOT NULL DEFAULT true,
    "reason" TEXT NOT NULL,
    "closed_by_verification_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "machine_downtime_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "machine_downtime_interval_check" CHECK (
        ("end_time" IS NULL AND "duration_minutes" IS NULL AND "closed_by_verification_id" IS NULL)
        OR ("end_time" > "start_time" AND "duration_minutes" IS NOT NULL
            AND "closed_by_verification_id" IS NOT NULL))
);

CREATE UNIQUE INDEX "maintenance_work_orders_work_order_number_key" ON "maintenance_work_orders"("work_order_number");
CREATE INDEX "maintenance_work_orders_machine_id_idx" ON "maintenance_work_orders"("machine_id");
CREATE INDEX "maintenance_work_orders_status_idx" ON "maintenance_work_orders"("status");
CREATE INDEX "machine_downtime_machine_id_start_time_end_time_idx" ON "machine_downtime"("machine_id", "start_time", "end_time");
CREATE INDEX "machine_downtime_downtime_type_is_line_stopping_start_time_idx" ON "machine_downtime"("downtime_type", "is_line_stopping", "start_time");
CREATE INDEX "machine_readiness_verifications_machine_id_verified_at_idx" ON "machine_readiness_verifications"("machine_id", "verified_at");
-- A machine is down once at a time.
CREATE UNIQUE INDEX "machine_downtime_one_open_per_machine" ON "machine_downtime"("machine_id") WHERE "end_time" IS NULL;

ALTER TABLE "maintenance_work_orders" ADD CONSTRAINT "maintenance_work_orders_machine_id_fkey" FOREIGN KEY ("machine_id") REFERENCES "machines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "maintenance_work_orders" ADD CONSTRAINT "maintenance_work_orders_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "maintenance_work_orders" ADD CONSTRAINT "maintenance_work_orders_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "machine_readiness_verifications" ADD CONSTRAINT "machine_readiness_verifications_machine_id_fkey" FOREIGN KEY ("machine_id") REFERENCES "machines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "machine_readiness_verifications" ADD CONSTRAINT "machine_readiness_verifications_verified_by_fkey" FOREIGN KEY ("verified_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "machine_downtime" ADD CONSTRAINT "machine_downtime_machine_id_fkey" FOREIGN KEY ("machine_id") REFERENCES "machines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "machine_downtime" ADD CONSTRAINT "machine_downtime_maintenance_work_order_id_fkey" FOREIGN KEY ("maintenance_work_order_id") REFERENCES "maintenance_work_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "machine_downtime" ADD CONSTRAINT "machine_downtime_closed_by_verification_id_fkey" FOREIGN KEY ("closed_by_verification_id") REFERENCES "machine_readiness_verifications"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE FUNCTION "forbid_verification_change"() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'machine_readiness_verifications is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "machine_readiness_verifications_append_only" BEFORE UPDATE OR DELETE ON "machine_readiness_verifications"
    FOR EACH ROW EXECUTE FUNCTION "forbid_verification_change"();

CREATE SEQUENCE "maintenance_work_order_number_seq";
