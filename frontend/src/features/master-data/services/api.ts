import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query-keys';
import { apiPage, apiRequest } from '@/services/api-client';

/** Master data records differ per resource; pages read the fields their config names. */
export type MasterRecord = Record<string, unknown> & { id: string };

export type Params = Record<string, string | number>;

export const fetchPage = <T = MasterRecord>(path: string, params: Params) =>
  apiPage<T>({ url: path, params });

export const fetchRecord = <T = MasterRecord>(path: string, id: string) =>
  apiRequest<T>({ url: `${path}/${id}` });

export const saveRecord = <T = MasterRecord>(path: string, data: object, id?: string) =>
  apiRequest<T>(
    id ? { method: 'PATCH', url: `${path}/${id}`, data } : { method: 'POST', url: path, data },
  );

/** Every page of a list, for drop-downs. Master data volumes are small. */
export async function fetchAll<T = MasterRecord>(path: string, params: Params = {}): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; ; page += 1) {
    const result = await apiPage<T>({ url: path, params: { ...params, page, limit: 100 } });
    rows.push(...result.data);
    if (page >= result.meta.totalPages) return rows;
  }
}

export interface Option {
  value: string;
  label: string;
}

export interface Lookup {
  path: string;
  params?: Params;
  label: (record: MasterRecord) => string;
}

export function useLookup(lookup: Lookup | undefined, enabled = true) {
  return useQuery({
    queryKey: queryKeys.list('lookup', lookup?.path ?? '', lookup?.params ?? {}),
    queryFn: async (): Promise<Option[]> =>
      (await fetchAll(lookup!.path, lookup!.params)).map((record) => ({
        value: record.id,
        label: lookup!.label(record),
      })),
    enabled: enabled && lookup !== undefined,
    refetchOnMount: 'always',
  });
}

/** Keeps the record's current choice selectable even when it is no longer offered. */
export function withCurrent(options: Option[], current: Option | undefined): Option[] {
  if (!current || options.some((option) => option.value === current.value)) return options;
  return [...options, { value: current.value, label: `${current.label} (inactive)` }];
}

export const LOOKUPS = {
  departments: {
    path: '/departments',
    params: { isActive: 'true' },
    label: (r) => String(r.name),
  },
  lines: {
    path: '/production/lines',
    params: { isActive: 'true' },
    label: (r) => `${String(r.lineCode)} · ${String(r.name)}`,
  },
  employees: {
    path: '/employees',
    params: { employmentStatus: 'ACTIVE' },
    label: (r) => `${String(r.employeeNumber)} · ${String(r.fullName)}`,
  },
  shifts: {
    path: '/shifts',
    params: { isActive: 'true' },
    label: (r) => String(r.name),
  },
  products: {
    path: '/inventory/products',
    params: { isActive: 'true' },
    label: (r) => `${String(r.sku)} · ${String(r.name)}`,
  },
  materials: {
    path: '/inventory/materials',
    params: { isActive: 'true' },
    label: (r) => `${String(r.materialCode)} · ${String(r.name)} (${String(r.unit)})`,
  },
} satisfies Record<string, Lookup>;
