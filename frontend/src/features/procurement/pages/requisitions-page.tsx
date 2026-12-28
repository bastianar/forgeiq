import { Link } from 'react-router';
import { dateTime, humanize } from '@/features/inventory/inventory';
import { ListView } from '@/features/inventory/list-view';
import { REQUISITION_STATUSES, type Requisition } from '@/features/procurement/procurement';
import { Badge, linkClass, RecordLink } from '@/components/data-display/record';
import { useCan } from '@/stores/auth-store';

export function Component() {
  const canRequest = useCan('procurement.request');
  return (
    <ListView<Requisition>
      domain="procurement"
      title="Purchase requisitions"
      description="Requests for materials. Without procurement access you see your own."
      path="/procurement/requisitions"
      empty="No requisitions yet."
      action={
        canRequest && (
          <Link to="/procurement/requisitions/new" className={linkClass}>
            New requisition
          </Link>
        )
      }
      filters={[
        { name: 'search', label: 'Number' },
        {
          name: 'status',
          label: 'Status',
          options: REQUISITION_STATUSES.map((value) => ({ value, label: humanize(value) })),
        },
      ]}
      columns={[
        {
          header: 'Number',
          cell: (row) => (
            <RecordLink to={`/procurement/requisitions/${row.id}`}>
              {row.requisitionNumber}
            </RecordLink>
          ),
        },
        { header: 'Status', cell: (row) => <Badge status={row.status} /> },
        { header: 'Requester', cell: (row) => row.requestedBy?.fullName },
        { header: 'Department', cell: (row) => row.department.name },
        { header: 'Lines', cell: (row) => row.items.length },
        { header: 'Created', cell: (row) => dateTime(row.createdAt) },
      ]}
    />
  );
}
