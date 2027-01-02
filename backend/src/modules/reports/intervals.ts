/** Half-open time ranges in milliseconds. */
export type Interval = [start: number, end: number];

/** Sorted, non-overlapping cover of the given ranges. Empty ranges are dropped. */
export function union(intervals: Interval[]): Interval[] {
  const sorted = intervals.filter(([start, end]) => end > start).sort((a, b) => a[0] - b[0]);
  const merged: Interval[] = [];
  for (const [start, end] of sorted) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

export function subtract(from: Interval[], remove: Interval[]): Interval[] {
  const holes = union(remove);
  return union(from).flatMap(([start, end]) => {
    const left: Interval[] = [];
    let cursor = start;
    for (const [holeStart, holeEnd] of holes) {
      if (holeEnd <= cursor || holeStart >= end) continue;
      if (holeStart > cursor) left.push([cursor, holeStart]);
      cursor = holeEnd;
    }
    if (cursor < end) left.push([cursor, end]);
    return left;
  });
}

export const length = (intervals: Interval[]) =>
  union(intervals).reduce((sum, [start, end]) => sum + (end - start), 0);
