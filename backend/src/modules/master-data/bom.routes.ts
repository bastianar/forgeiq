import type { Request, Router } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { authenticate, currentUser, requirePermission } from '../../middleware/authenticate.js';
import { validate, validatedInput } from '../../middleware/validate.js';
import type { Database, DbClient } from '../../shared/db/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';
import { sendPage } from '../../shared/utils/pagination.js';
import { sendSuccess } from '../../shared/utils/respond.js';
import { recordAudit } from '../audit/audit.service.js';
import { activeFilter, decimal, id, listShape, nonEmpty, optionalText } from './fields.js';
import { invalid, lockRow, mapUniqueViolation, requireUsable } from './references.js';

const items = z
  .array(
    z.strictObject({
      materialId: id,
      quantityRequired: decimal(14, 4, { positive: true }),
      wastePercentage: decimal(3, 2).default('0'),
    }),
  )
  .min(1, 'Add at least one material')
  .max(200)
  .refine(
    (list) => new Set(list.map((item) => item.materialId)).size === list.length,
    'Each material can appear only once',
  );

const versionSchema = z.strictObject({
  description: optionalText(1000),
  isActive: z.boolean().optional(),
  items,
});
const createSchema = versionSchema.extend({ productId: id });
const updateSchema = versionSchema.partial().refine(nonEmpty, 'Nothing to update');
const listSchema = z.strictObject({
  ...listShape,
  sortBy: z.enum(['product', 'createdAt']).default('product'),
  productId: id.optional(),
  isActive: activeFilter,
});
const idParams = z.object({ id });

type VersionInput = z.infer<typeof versionSchema>;

const summary = {
  id: true,
  version: true,
  description: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  product: { select: { id: true, sku: true, name: true, unit: true } },
  _count: { select: { items: true } },
} as const;

const detail = {
  ...summary,
  items: {
    select: {
      materialId: true,
      quantityRequired: true,
      wastePercentage: true,
      material: { select: { materialCode: true, name: true, unit: true } },
    },
    orderBy: { material: { materialCode: 'asc' } },
  },
} as const;

const flatten = <T extends { _count: { items: number } }>({ _count, ...bom }: T) => ({
  ...bom,
  itemCount: _count.items,
});

const notFound = () => new AppError(404, 'RESOURCE_NOT_FOUND', 'BOM not found');

async function readBom(db: DbClient, bomId: string) {
  const bom = await db.bomHeader.findUnique({ where: { id: bomId }, select: detail });
  if (!bom) throw notFound();
  return flatten(bom);
}

/** `kept` lists materials already on the BOM, which may stay even if since deactivated. */
async function checkMaterials(tx: DbClient, list: VersionInput['items'], kept: Set<string>) {
  // Lock in a stable order so concurrent BOM writers cannot deadlock.
  const ordered = list
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.materialId.localeCompare(b.item.materialId));
  for (const { item, index } of ordered) {
    if (kept.has(item.materialId)) continue;
    await requireUsable(tx, 'materials', item.materialId, `items.${index}.materialId`, 'Material');
  }
}

async function audit(
  tx: DbClient,
  req: Request,
  userId: string,
  action: string,
  next: Awaited<ReturnType<typeof readBom>>,
  previous?: Awaited<ReturnType<typeof readBom>>,
) {
  const json = (value: object) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  await recordAudit(tx, req, {
    userId,
    action,
    module: 'production',
    entityType: 'bom',
    entityId: next.id,
    ...(previous && { previousValue: json(previous) }),
    newValue: json(next),
  });
}

async function addVersion(
  tx: DbClient,
  productId: string,
  version: number,
  { items: list, description, isActive }: VersionInput,
) {
  await checkMaterials(tx, list, new Set());
  const created = await tx.bomHeader.create({
    data: {
      productId,
      version,
      description: description ?? null,
      isActive: isActive ?? true,
      items: { create: list },
    },
  });
  return created.id;
}

export function registerBomRoutes(router: Router, db: Database, env: Env): void {
  const auth = authenticate(db, env.JWT_ACCESS_SECRET);
  const read = [auth, requirePermission('production.read')] as const;
  const write = [auth, requirePermission('production.manage_master')] as const;
  const duplicate = mapUniqueViolation('This BOM version already exists');

  router.get('/production/boms', ...read, validate({ query: listSchema }), async (_req, res) => {
    const { query } = validatedInput<{ query: z.infer<typeof listSchema> }>(res);
    const { page, limit, search, productId, isActive, sortBy, sortOrder } = query;
    const where: Prisma.BomHeaderWhereInput = {
      ...(productId && { productId }),
      ...(isActive !== undefined && { isActive }),
      ...(search && {
        product: {
          OR: [
            { sku: { contains: search, mode: 'insensitive' } },
            { name: { contains: search, mode: 'insensitive' } },
          ],
        },
      }),
    };
    const [rows, totalRecords] = await db.$transaction([
      db.bomHeader.findMany({
        where,
        select: summary,
        orderBy:
          sortBy === 'product'
            ? [{ product: { name: sortOrder } }, { version: 'desc' }, { id: 'asc' }]
            : [{ createdAt: sortOrder }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      db.bomHeader.count({ where }),
    ]);
    sendPage(res, rows.map(flatten), { page, limit, totalRecords }, 'BOM list');
  });

  router.get('/production/boms/:id', ...read, validate({ params: idParams }), async (_req, res) => {
    const { params } = validatedInput<{ params: { id: string } }>(res);
    sendSuccess(res, await readBom(db, params.id), 'BOM retrieved');
  });

  router.post('/production/boms', ...write, validate({ body: createSchema }), async (req, res) => {
    const { body } = validatedInput<{ body: z.infer<typeof createSchema> }>(res);
    const { productId, ...input } = body;
    const actor = currentUser(res);
    const bom = await db
      .$transaction(async (tx) => {
        await requireUsable(tx, 'products', productId, 'productId', 'Product');
        if (await tx.bomHeader.findFirst({ where: { productId } })) {
          throw new AppError(
            409,
            'DUPLICATE_RESOURCE',
            'This product already has a BOM. Create a new version instead.',
          );
        }
        const created = await readBom(tx, await addVersion(tx, productId, 1, input));
        await audit(tx, req, actor.id, 'BOM_CREATED', created);
        return created;
      })
      .catch(duplicate);
    sendSuccess(res, bom, 'BOM created', 201);
  });

  router.post(
    '/production/boms/:id/versions',
    ...write,
    validate({ params: idParams, body: versionSchema }),
    async (req, res) => {
      const { params, body } = validatedInput<{ params: { id: string }; body: VersionInput }>(res);
      const actor = currentUser(res);
      const bom = await db
        .$transaction(async (tx) => {
          const source = await tx.bomHeader.findUnique({ where: { id: params.id } });
          if (!source) throw notFound();
          const { productId } = source;
          await requireUsable(tx, 'products', productId, 'productId', 'Product');
          // One writer per product picks the next number; others wait here.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${productId}))`;
          const latest = await tx.bomHeader.aggregate({
            where: { productId },
            _max: { version: true },
          });
          const version = (latest._max.version ?? 0) + 1;
          const created = await readBom(tx, await addVersion(tx, productId, version, body));
          await audit(tx, req, actor.id, 'BOM_VERSION_CREATED', created);
          return created;
        })
        .catch(duplicate);
      sendSuccess(res, bom, 'BOM version created', 201);
    },
  );

  router.patch(
    '/production/boms/:id',
    ...write,
    validate({ params: idParams, body: updateSchema }),
    async (req, res) => {
      const { params, body } = validatedInput<{
        params: { id: string };
        body: z.infer<typeof updateSchema>;
      }>(res);
      const actor = currentUser(res);
      const bom = await db.$transaction(async (tx) => {
        await lockRow(tx, 'bom_headers', params.id);
        const before = await readBom(tx, params.id);
        if (body.items) {
          if (await tx.productionOrder.count({ where: { bomId: params.id } })) {
            throw new AppError(
              409,
              'INVALID_STATUS_TRANSITION',
              'A production order uses this BOM. Create a new version instead.',
            );
          }
          await checkMaterials(tx, body.items, new Set(before.items.map((i) => i.materialId)));
          await tx.bomItem.deleteMany({ where: { bomId: params.id } });
          await tx.bomItem.createMany({
            data: body.items.map((item) => ({ ...item, bomId: params.id })),
          });
        }
        if (body.isActive && !before.isActive) {
          await requireUsable(tx, 'products', before.product.id, 'isActive', 'Product').catch(
            () => {
              throw invalid('isActive', 'Cannot activate a BOM of an inactive product');
            },
          );
        }
        await tx.bomHeader.update({
          where: { id: params.id },
          data: {
            ...(body.description !== undefined && { description: body.description }),
            ...(body.isActive !== undefined && { isActive: body.isActive }),
            // Item-only edits must still move the header's timestamp.
            updatedAt: new Date(),
          },
        });
        const after = await readBom(tx, params.id);
        await audit(tx, req, actor.id, 'BOM_UPDATED', after, before);
        return after;
      });
      sendSuccess(res, bom, 'BOM updated');
    },
  );
}
