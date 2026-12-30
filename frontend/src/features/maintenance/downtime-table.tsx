import { RecordLink } from '@/components/data-display/record';
import type { Column } from '@/components/data-display/data-table';
import { humanize } from '@/features/inventory/inventory';
import { minutes, moment, type Downtime } from '@/features/maintenance/maintenance';

/** Columns shared by the downtime list and the records of one machine or work order. */
export const downtimeColumns: Column<Downtime>[] = [
  { header: 'Started', cell: (row) => moment(row.startTime) },
  { header: 'Ended', cell: (row) => moment(row.endTime) },
  { header: 'Duration', cell: (row) => minutes(row.durationMinutes) },
  { header: 'Type', cell: (row) => humanize(row.downtimeType) },
  { header: 'Stops line', cell: (row) => (row.isLineStopping ? 'Yes' : 'No') },
  { header: 'Reason', cell: (row) => row.reason },
  {
    header: 'Work order',
    cell: (row) =>
      row.workOrder ? (
        <RecordLink to={`/maintenance/work-orders/${row.workOrder.id}`}>
          {row.workOrder.workOrderNumber}
        </RecordLink>
      ) : (
        '—'
      ),
  },
];
