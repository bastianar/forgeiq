/**
 * Query keys are `[domain, resource, params?]`. A mutation invalidates the
 * narrowest prefix it affects, for example `queryKeys.all('inventory')`.
 */
export const queryKeys = {
  all: (domain: string) => [domain] as const,
  list: (domain: string, resource: string, params: Record<string, unknown> = {}) =>
    [domain, resource, params] as const,
};
