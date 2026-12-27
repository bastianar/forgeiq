CREATE TYPE "InventoryStatus" AS ENUM ('AVAILABLE', 'WORK_IN_PROGRESS', 'QC_HOLD', 'QUARANTINED', 'REWORK');

CREATE TYPE "InventoryTransactionType" AS ENUM ('STOCK_IN', 'STOCK_OUT', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'TRANSFER_IN', 'TRANSFER_OUT', 'PRODUCTION_CONSUMPTION', 'PRODUCTION_OUTPUT', 'GOODS_RECEIPT', 'STATUS_RECLASSIFICATION');

CREATE TYPE "ReservationStatus" AS ENUM ('ACTIVE', 'PARTIALLY_CONSUMED', 'CONSUMED', 'RELEASED');

CREATE TABLE "inventory_balances" (
    "id" UUID NOT NULL,
    "inventory_item_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "status" "InventoryStatus" NOT NULL,
    "quantity_on_hand" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "quantity_reserved" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "inventory_balances_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inventory_transactions" (
    "id" UUID NOT NULL,
    "inventory_item_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "transaction_type" "InventoryTransactionType" NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "from_status" "InventoryStatus",
    "to_status" "InventoryStatus",
    "reference_type" TEXT NOT NULL,
    "reference_id" UUID,
    "transfer_group_id" UUID,
    "idempotency_key" VARCHAR(100),
    "notes" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "inventory_transactions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inventory_reservations" (
    "id" UUID NOT NULL,
    "inventory_item_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "production_order_id" UUID NOT NULL,
    "reserved_quantity" DECIMAL(18,4) NOT NULL,
    "consumed_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "released_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "status" "ReservationStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "inventory_reservations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "inventory_balances_inventory_item_id_warehouse_id_status_key" ON "inventory_balances"("inventory_item_id", "warehouse_id", "status");
CREATE UNIQUE INDEX "inventory_transactions_idempotency_key_key" ON "inventory_transactions"("idempotency_key");
CREATE INDEX "inventory_transactions_created_at_idx" ON "inventory_transactions"("created_at");
CREATE INDEX "inventory_transactions_reference_type_reference_id_idx" ON "inventory_transactions"("reference_type", "reference_id");
CREATE INDEX "inventory_transactions_inventory_item_id_idx" ON "inventory_transactions"("inventory_item_id");
CREATE UNIQUE INDEX "inventory_reservations_inventory_item_id_warehouse_id_produ_key" ON "inventory_reservations"("inventory_item_id", "warehouse_id", "production_order_id");
CREATE INDEX "inventory_reservations_production_order_id_status_idx" ON "inventory_reservations"("production_order_id", "status");

ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_inventory_item_id_fkey" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Rules Prisma cannot express (DATABASE_SCHEMA.md section 7).
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_quantities" CHECK (
    "quantity_on_hand" >= 0 AND "quantity_reserved" >= 0 AND "quantity_reserved" <= "quantity_on_hand"
    AND ("status" = 'AVAILABLE' OR "quantity_reserved" = 0)
);
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_quantities" CHECK (
    "reserved_quantity" >= 0 AND "consumed_quantity" >= 0 AND "released_quantity" >= 0
    AND "consumed_quantity" + "released_quantity" <= "reserved_quantity"
);
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_quantity" CHECK ("quantity" > 0);
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_statuses" CHECK (
    CASE
        WHEN "transaction_type" IN ('STOCK_IN', 'ADJUSTMENT_IN', 'GOODS_RECEIPT', 'PRODUCTION_OUTPUT', 'TRANSFER_IN')
            THEN "from_status" IS NULL AND "to_status" IS NOT NULL
        WHEN "transaction_type" IN ('STOCK_OUT', 'ADJUSTMENT_OUT', 'PRODUCTION_CONSUMPTION', 'TRANSFER_OUT')
            THEN "from_status" IS NOT NULL AND "to_status" IS NULL
        ELSE "from_status" IS NOT NULL AND "to_status" IS NOT NULL AND "from_status" <> "to_status"
    END
);
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_transfer_group" CHECK (
    ("transaction_type" IN ('TRANSFER_IN', 'TRANSFER_OUT')) = ("transfer_group_id" IS NOT NULL)
);
CREATE UNIQUE INDEX "inventory_transactions_transfer_out_key" ON "inventory_transactions"("transfer_group_id") WHERE "transaction_type" = 'TRANSFER_OUT';
CREATE UNIQUE INDEX "inventory_transactions_transfer_in_key" ON "inventory_transactions"("transfer_group_id") WHERE "transaction_type" = 'TRANSFER_IN';

CREATE FUNCTION "forbid_ledger_change"() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'inventory_transactions is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "inventory_transactions_append_only" BEFORE UPDATE OR DELETE ON "inventory_transactions"
    FOR EACH ROW EXECUTE FUNCTION "forbid_ledger_change"();
