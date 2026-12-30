import type {
  DowntimeType,
  MachineStatus,
  Prisma,
  ReadinessResult,
} from '../../generated/prisma/client.js';
import type { Database, DbClient } from '../../shared/db/prisma.js';
import { notFound, transaction, type PermittedActor } from '../../shared/db/workflow.js';
import { AppError } from '../../shared/errors/app-error.js';
import { invalid, lockRow } from '../master-data/references.js';
import { audit } from './audit.js';

const machineSummary = {
  select: { id: true, machineCode: true, name: true, status: true },
} as const;

const include = {
  machine: machineSummary,
  workOrder: { select: { id: true, workOrderNumber: true, status: true } },
} satisfies Prisma.MachineDowntimeInclude;

const conflict = (message: string) => new AppError(409, 'INVALID_STATUS_TRANSITION', message);

export async function listDowntime(
  db: Database,
  query: {
    skip: number;
    take: number;
    machineId?: string | undefined;
    downtimeType?: DowntimeType | undefined;
    open?: boolean | undefined;
  },
) {
  const where: Prisma.MachineDowntimeWhereInput = {
    ...(query.machineId && { machineId: query.machineId }),
    ...(query.downtimeType && { downtimeType: query.downtimeType }),
    ...(query.open !== undefined && { endTime: query.open ? null : { not: null } }),
  };
  const [rows, totalRecords] = await db.$transaction([
    db.machineDowntime.findMany({
      where,
      include,
      orderBy: [{ startTime: 'desc' }, { id: 'asc' }],
      skip: query.skip,
      take: query.take,
    }),
    db.machineDowntime.count({ where }),
  ]);
  return { rows, totalRecords };
}

export async function listVerifications(
  db: Database,
  query: { skip: number; take: number; machineId?: string | undefined },
) {
  const where = query.machineId ? { machineId: query.machineId } : {};
  const [rows, totalRecords] = await db.$transaction([
    db.machineReadinessVerification.findMany({
      where,
      include: { machine: machineSummary, verifiedBy: { select: { fullName: true } } },
      orderBy: [{ verifiedAt: 'desc' }, { id: 'asc' }],
      skip: query.skip,
      take: query.take,
    }),
    db.machineReadinessVerification.count({ where }),
  ]);
  return { rows, totalRecords };
}

/** Holds the machine until commit: its state and downtime change one request at a time. */
async function lockMachine(tx: DbClient, id: string) {
  await lockRow(tx, 'machines', id);
  return tx.machine.findUnique({ where: { id } });
}

export function recordDowntime(
  db: Database,
  actor: PermittedActor,
  input: {
    machineId: string;
    workOrderId?: string | null | undefined;
    startTime: Date;
    downtimeType: DowntimeType;
    isLineStopping: boolean;
    reason: string;
    machineStatus: Extract<MachineStatus, 'MAINTENANCE' | 'BREAKDOWN'>;
  },
) {
  return transaction(db, async (tx) => {
    const machine = await lockMachine(tx, input.machineId);
    if (!machine) throw invalid('machineId', 'Machine does not exist');
    if (!machine.isActive) throw invalid('machineId', 'Machine is inactive');
    if (input.startTime.getTime() > Date.now()) {
      throw invalid('startTime', 'Downtime cannot start in the future');
    }
    if (input.workOrderId) {
      // Held so the order cannot be cancelled while downtime is being linked to it.
      await lockRow(tx, 'maintenance_work_orders', input.workOrderId);
      const order = await tx.maintenanceWorkOrder.findUnique({ where: { id: input.workOrderId } });
      if (!order || order.machineId !== machine.id) {
        throw invalid('workOrderId', 'Choose a work order of this machine');
      }
      if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
        throw invalid('workOrderId', 'That work order is already closed');
      }
    }
    // One machine is never down twice over the same time.
    const overlapping = await tx.machineDowntime.findFirst({
      where: {
        machineId: machine.id,
        OR: [{ endTime: null }, { endTime: { gt: input.startTime } }],
      },
    });
    if (overlapping) {
      throw conflict(
        overlapping.endTime
          ? 'This overlaps downtime already recorded for the machine'
          : 'The machine already has open downtime',
      );
    }
    const { machineStatus, workOrderId, ...data } = input;
    const created = await tx.machineDowntime.create({
      data: { ...data, workOrderId: workOrderId ?? null },
    });
    await tx.machine.update({ where: { id: machine.id }, data: { status: machineStatus } });
    await audit(tx, actor, 'CREATE', 'machine_downtime', created.id, { ...created, machineStatus });
    return tx.machineDowntime.findUniqueOrThrow({ where: { id: created.id }, include });
  });
}

/** Only a passed verification ends downtime and returns the machine to service. */
export function verifyReadiness(
  db: Database,
  actor: PermittedActor,
  machineId: string,
  input: {
    result: ReadinessResult;
    resultingStatus?: 'OPERATIONAL' | 'IDLE' | undefined;
    notes?: string | null | undefined;
  },
) {
  return transaction(db, async (tx) => {
    const machine = await lockMachine(tx, machineId);
    if (!machine) throw notFound('Machine');
    const open = await tx.machineDowntime.findMany({
      where: { machineId, endTime: null },
      include: { workOrder: true },
    });
    const down = machine.status === 'MAINTENANCE' || machine.status === 'BREAKDOWN';
    if (!down && open.length === 0) throw conflict('The machine is already in service');

    const working = await tx.maintenanceWorkOrder.findFirst({
      where: { machineId, status: 'IN_PROGRESS' },
    });
    const unfinished = open.find(
      ({ workOrder }) =>
        workOrder && workOrder.status !== 'COMPLETED' && workOrder.status !== 'CANCELLED',
    );
    const blocking = working ?? unfinished?.workOrder;
    if (blocking) {
      throw conflict(`Finish work order ${blocking.workOrderNumber} first`);
    }

    const verifiedAt = new Date();
    const passed = input.result === 'PASSED';
    const created = await tx.machineReadinessVerification.create({
      data: {
        machineId,
        result: input.result,
        resultingStatus: passed ? input.resultingStatus! : null,
        notes: input.notes ?? null,
        verifiedById: actor.userId,
        verifiedAt,
      },
    });
    if (passed) {
      for (const downtime of open) {
        // The interval must not be empty, even if recorded this very millisecond.
        const endTime = new Date(Math.max(verifiedAt.getTime(), downtime.startTime.getTime() + 1));
        await tx.machineDowntime.update({
          where: { id: downtime.id },
          data: {
            endTime,
            durationMinutes: minutesBetween(downtime.startTime, endTime),
            closedByVerificationId: created.id,
          },
        });
      }
      await tx.machine.update({
        where: { id: machineId },
        data: { status: input.resultingStatus! },
      });
    }
    await audit(tx, actor, 'VERIFY', 'machine', machineId, created);
    return created;
  });
}

export const minutesBetween = (start: Date, end: Date) =>
  ((end.getTime() - start.getTime()) / 60_000).toFixed(2);
