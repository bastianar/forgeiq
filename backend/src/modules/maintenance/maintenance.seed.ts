import { randomUUID } from 'node:crypto';
import type { MaintenanceType, Prisma, WorkOrderStatus } from '../../generated/prisma/client.js';
import type { Database } from '../../shared/db/prisma.js';
import { nextNumber } from '../../shared/db/workflow.js';
import { minutesBetween } from './downtime.service.js';

const MACHINES = 20;
const PER_MACHINE = 5;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Five orders per machine, two weeks apart, across the demo production period. */
const FIRST = Date.parse('2026-10-26T08:00:00+07:00');
/** The machines still down stopped after the last demo output. */
const STOPPED = Date.parse('2026-12-29T08:00:00+07:00');

/** The latest order of each machine shows the states that are still moving. */
const LATEST: WorkOrderStatus[] = ['IN_PROGRESS', 'IN_PROGRESS', 'APPROVED', 'OPEN', 'CANCELLED'];

const JOBS: [MaintenanceType, string, string][] = [
  ['PREVENTIVE', 'Scheduled lubrication', 'Lubricate and inspect the moving parts.'],
  ['CORRECTIVE', 'Replace worn bearing', 'Vibration above the usual level on the main shaft.'],
  ['PREVENTIVE', 'Calibrate sensors', 'Quarterly calibration of the position sensors.'],
  ['EMERGENCY', 'Restore hydraulic pressure', 'Pressure lost during operation.'],
];

/**
 * Work orders with their downtime and readiness checks. The first two machines
 * are still down. Inserted together so a second run adds nothing.
 */
export async function seedMaintenance(db: Database, staffUserId: string) {
  if (await db.maintenanceWorkOrder.findFirst({ where: { title: { startsWith: 'Demo: ' } } })) {
    return;
  }
  const machines = await db.machine.findMany({
    where: { machineCode: { startsWith: 'MCH-' } },
    orderBy: { machineCode: 'asc' },
    take: MACHINES,
  });
  const technicians = await db.employee.findMany({
    where: { employmentStatus: 'ACTIVE', department: { name: 'Maintenance' } },
    orderBy: { employeeNumber: 'asc' },
  });
  if (machines.length === 0 || technicians.length === 0) return;

  await db.$transaction(async (tx) => {
    const orders: Prisma.MaintenanceWorkOrderCreateManyInput[] = [];
    const verifications: Prisma.MachineReadinessVerificationCreateManyInput[] = [];
    const downtime: Prisma.MachineDowntimeCreateManyInput[] = [];

    for (let round = 0; round < PER_MACHINE; round += 1) {
      for (const [m, machine] of machines.entries()) {
        const n = round * machines.length + m;
        const latest = round === PER_MACHINE - 1;
        // The broken-down machine is being repaired as an emergency.
        const broken = latest && m === 0;
        const [maintenanceType, title, description] = JOBS[broken ? 3 : n % JOBS.length]!;
        const status = latest ? (LATEST[m] ?? 'COMPLETED') : 'COMPLETED';
        const start = new Date(
          status === 'IN_PROGRESS'
            ? STOPPED
            : FIRST + round * 14 * DAY + (m % 10) * DAY + (m % 4) * HOUR,
        );
        const end = new Date(start.getTime() + (1 + (n % 4)) * HOUR);
        const approved = status !== 'OPEN' && status !== 'CANCELLED';
        const started = status === 'IN_PROGRESS' || status === 'COMPLETED';
        const id = randomUUID();
        orders.push({
          id,
          workOrderNumber: await nextNumber(tx, 'WO'),
          machineId: machine.id,
          title: `Demo: ${title}`,
          description,
          maintenanceType,
          status,
          scheduledDate: new Date(start.toISOString().slice(0, 10)),
          assignedToId: approved ? technicians[n % technicians.length]!.id : null,
          approvedById: approved ? staffUserId : null,
          approvedAt: approved ? new Date(start.getTime() - DAY) : null,
          startedAt: started ? start : null,
          completedAt: status === 'COMPLETED' ? end : null,
          createdAt: new Date(start.getTime() - 2 * DAY),
        });
        if (!started) continue;

        const common = {
          machineId: machine.id,
          workOrderId: id,
          startTime: start,
          downtimeType:
            maintenanceType === 'PREVENTIVE' ? ('PLANNED' as const) : ('UNPLANNED' as const),
          isLineStopping: broken || n % 5 !== 0,
          reason: description,
        };
        if (status === 'IN_PROGRESS') {
          downtime.push(common);
          continue;
        }
        const verifiedAt = new Date(end.getTime() + HOUR / 4);
        const verificationId = randomUUID();
        verifications.push({
          id: verificationId,
          machineId: machine.id,
          result: 'PASSED',
          resultingStatus: 'OPERATIONAL',
          verifiedById: staffUserId,
          verifiedAt,
        });
        downtime.push({
          ...common,
          endTime: verifiedAt,
          durationMinutes: minutesBetween(start, verifiedAt),
          closedByVerificationId: verificationId,
        });
      }
    }

    await tx.maintenanceWorkOrder.createMany({ data: orders });
    await tx.machineReadinessVerification.createMany({ data: verifications });
    await tx.machineDowntime.createMany({ data: downtime });
    // The machines with open downtime are out of service.
    for (const [m, status] of [
      [0, 'BREAKDOWN'],
      [1, 'MAINTENANCE'],
    ] as const) {
      const machine = machines[m];
      if (machine) await tx.machine.update({ where: { id: machine.id }, data: { status } });
    }
  });
}
