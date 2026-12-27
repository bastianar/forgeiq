/** Drops keys whose value is undefined, as `exactOptionalPropertyTypes` requires for Prisma. */
export function definedOnly<T extends object>(value: T) {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}
