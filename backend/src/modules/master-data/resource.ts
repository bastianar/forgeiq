import type { Request, Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { authenticate, currentUser, requirePermission } from '../../middleware/authenticate.js';
import { validate, validatedInput } from '../../middleware/validate.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PermissionKey } from '../../shared/constants/permissions.js';
import type { Database, DbClient } from '../../shared/db/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';
import { definedOnly } from '../../shared/utils/defined.js';
import { sendPage } from '../../shared/utils/pagination.js';
import { sendSuccess } from '../../shared/utils/respond.js';
import { recordAudit, type AuditModule } from '../audit/audit.service.js';
import { id, listShape, nonEmpty } from './fields.js';
import { invalid, lockRow, mapUniqueViolation } from './references.js';

export type Row = Record<string, unknown> & { id: string };
export type Input = Record<string, unknown>;

/** The subset of a Prisma model delegate that master data needs. */
interface Delegate {
  findMany(args: object): Prisma.PrismaPromise<Row[]>;
  findUnique(args: object): Prisma.PrismaPromise<Row | null>;
  findFirst(args: object): Prisma.PrismaPromise<Row | null>;
  count(args: object): Prisma.PrismaPromise<number>;
  create(args: object): Prisma.PrismaPromise<Row>;
  update(args: object): Prisma.PrismaPromise<Row>;
}

type ModelName =
  | 'department'
  | 'employee'
  | 'shift'
  | 'product'
  | 'material'
  | 'warehouse'
  | 'productionLine'
  | 'machine'
  | 'defectCategory'
  | 'supplier';

export interface Resource {
  path: string;
  model: ModelName;
  table: string;
  label: string;
  module: AuditModule;
  permissions: { read: PermissionKey; create: PermissionKey; update: PermissionKey };
  createSchema: z.ZodType<Input>;
  /** Every field optional; unknown fields rejected. */
  updateSchema: z.ZodType<Input>;
  searchFields: string[];
  sortFields: [string, ...string[]];
  /** Extra query parameters, and how they narrow the list. */
  filters?: z.ZodRawShape;
  where?: (query: Input) => object;
  include?: object;
  toDto?: (row: Row) => object;
  /** Field whose value must be unique regardless of letter case. */
  uniqueName?: string;
  duplicateMessage: string;
  /** Business rules, run inside the write transaction. `existing` is set on update. */
  check?: (tx: DbClient, input: Input, existing?: Row) => Promise<void>;
  /** Turns validated input into Prisma create data when it is not one-to-one. */
  createData?: (input: Input) => object;
}

const idParams = z.object({ id });

const delegate = (db: DbClient, model: ModelName) => db[model] as unknown as Delegate;

async function assertNameFree(tx: DbClient, resource: Resource, input: Input, existing?: Row) {
  const field = resource.uniqueName;
  if (!field || typeof input[field] !== 'string') return;
  const table = resource.table;
  // Serialise writers of this table so two names differing only in case cannot slip through.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${table}))`;
  const clash = await delegate(tx, resource.model).findFirst({
    where: {
      // Insensitive `equals` is an ILIKE, so its wildcards must be taken literally.
      [field]: { equals: input[field].replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' },
      ...(existing && { id: { not: existing.id } }),
    },
  });
  if (clash) throw new AppError(409, 'DUPLICATE_RESOURCE', resource.duplicateMessage);
}

/** Registers list, detail, create and update routes. There is deliberately no delete. */
export function registerResource(router: Router, db: Database, env: Env, resource: Resource): void {
  const auth = authenticate(db, env.JWT_ACCESS_SECRET);
  const { permissions, path } = resource;
  const toDto = resource.toDto ?? ((row: Row) => row);
  const include = resource.include && { include: resource.include };
  const notFound = () => new AppError(404, 'RESOURCE_NOT_FOUND', `${resource.label} not found`);

  const listSchema = z.strictObject({
    ...listShape,
    sortBy: z.enum(resource.sortFields).default(resource.sortFields[0]),
    ...resource.filters,
  });

  const read = async (client: DbClient, recordId: string) => {
    const row = await delegate(client, resource.model).findUnique({
      where: { id: recordId },
      ...include,
    });
    if (!row) throw notFound();
    return toDto(row);
  };

  const audit =
    (tx: DbClient, req: Request, userId: string, action: string, entityId: string) =>
    async (previous: object | undefined, next: object) => {
      const json = (value: object) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
      await recordAudit(tx, req, {
        userId,
        action: `${resource.table.toUpperCase()}_${action}`,
        module: resource.module,
        entityType: resource.label.toLowerCase().replaceAll(' ', '_'),
        entityId,
        ...(previous && { previousValue: json(previous) }),
        newValue: json(next),
      });
    };

  router.get(
    path,
    auth,
    requirePermission(permissions.read),
    validate({ query: listSchema }),
    async (_req, res) => {
      const { query } = validatedInput<{
        query: Input & { page: number; limit: number; sortBy: string; sortOrder: string };
      }>(res);
      const where = {
        AND: [
          resource.where?.(query) ?? {},
          query.search
            ? {
                OR: resource.searchFields.map((field) => ({
                  [field]: { contains: query.search, mode: 'insensitive' },
                })),
              }
            : {},
        ],
      };
      const model = delegate(db, resource.model);
      const [rows, totalRecords] = await db.$transaction([
        model.findMany({
          where,
          ...include,
          orderBy: [{ [query.sortBy]: query.sortOrder }, { id: 'asc' }],
          skip: (query.page - 1) * query.limit,
          take: query.limit,
        }),
        model.count({ where }),
      ]);
      const { page, limit } = query;
      sendPage(res, rows.map(toDto), { page, limit, totalRecords }, `${resource.label} list`);
    },
  );

  router.get(
    `${path}/:id`,
    auth,
    requirePermission(permissions.read),
    validate({ params: idParams }),
    async (_req, res) => {
      const { params } = validatedInput<{ params: { id: string } }>(res);
      sendSuccess(res, await read(db, params.id), `${resource.label} retrieved`);
    },
  );

  router.post(
    path,
    auth,
    requirePermission(permissions.create),
    validate({ body: resource.createSchema }),
    async (req, res) => {
      const { body } = validatedInput<{ body: Input }>(res);
      const actor = currentUser(res);
      const created = await db
        .$transaction(async (tx) => {
          await assertNameFree(tx, resource, body);
          await resource.check?.(tx, body);
          const row = await delegate(tx, resource.model).create({
            data: resource.createData?.(body) ?? definedOnly(body),
          });
          const dto = await read(tx, row.id);
          await audit(tx, req, actor.id, 'CREATED', row.id)(undefined, dto);
          return dto;
        })
        .catch(mapUniqueViolation(resource.duplicateMessage));
      sendSuccess(res, created, `${resource.label} created`, 201);
    },
  );

  router.patch(
    `${path}/:id`,
    auth,
    requirePermission(permissions.update),
    validate({ params: idParams, body: resource.updateSchema }),
    async (req, res) => {
      const { params, body } = validatedInput<{ params: { id: string }; body: Input }>(res);
      if (!nonEmpty(body)) throw invalid('', 'Nothing to update');
      const actor = currentUser(res);
      const updated = await db
        .$transaction(async (tx) => {
          await lockRow(tx, resource.table, params.id);
          const model = delegate(tx, resource.model);
          const existing = await model.findUnique({ where: { id: params.id } });
          if (!existing) throw notFound();
          const before = await read(tx, params.id);
          await assertNameFree(tx, resource, body, existing);
          await resource.check?.(tx, body, existing);
          await model.update({ where: { id: params.id }, data: definedOnly(body) });
          const after = await read(tx, params.id);
          await audit(tx, req, actor.id, 'UPDATED', params.id)(before, after);
          return after;
        })
        .catch(mapUniqueViolation(resource.duplicateMessage));
      sendSuccess(res, updated, `${resource.label} updated`);
    },
  );
}
