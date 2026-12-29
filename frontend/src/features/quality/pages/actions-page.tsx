import { Badge, RecordLink } from '@/components/data-display/record';
import { humanize } from '@/features/inventory/inventory';
import { ListView } from '@/features/inventory/list-view';
import { day } from '@/features/production/production';
import { ActionControls } from '@/features/quality/action-controls';
import { ACTION_STATUSES, type CorrectiveAction } from '@/features/quality/quality';
import { useCan } from '@/stores/auth-store';

export function Component() {
  const canManage = useCan('quality.manage');
  return (
    <ListView<CorrectiveAction>
      domain="quality"
      title="Corrective actions"
      description="Added from a submitted inspection."
      path="/quality/corrective-actions"
      empty="No corrective actions yet."
      filters={[
        {
          name: 'status',
          label: 'Status',
          options: ACTION_STATUSES.map((value) => ({ value, label: humanize(value) })),
        },
      ]}
      columns={[
        { header: 'Action', cell: (row) => row.description },
        {
          header: 'Inspection',
          cell: (row) => (
            <RecordLink to={`/quality/inspections/${row.inspection!.id}`}>
              {row.inspection!.inspectionNumber}
            </RecordLink>
          ),
        },
        { header: 'Status', cell: (row) => <Badge status={row.status} /> },
        { header: 'Assigned to', cell: (row) => row.assignedTo.fullName },
        { header: 'Due', cell: (row) => (row.dueDate ? day(row.dueDate) : '—') },
        {
          header: 'Change',
          cell: (row) => (canManage ? <ActionControls action={row} /> : '—'),
        },
      ]}
    />
  );
}
