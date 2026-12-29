import { Link, useParams } from 'react-router';
import { DataTable } from '@/components/data-display/data-table';
import { PageHeader } from '@/components/layout/page-header';
import { quantity } from '@/features/inventory/inventory';
import { materialLabel, type Requisition } from '@/features/procurement/procurement';
import {
  Actions,
  Badge,
  Details,
  linkClass,
  Pending,
  RecordLink,
  useRecord,
  type Action,
} from '@/components/data-display/record';
import { useCurrentUser } from '@/stores/auth-store';

export function Component() {
  const { id } = useParams();
  const user = useCurrentUser();
  const record = useRecord<Requisition>('/procurement/requisitions', id);
  const data = record.data;
  if (!data) return <Pending query={record} />;

  const has = (permission: string) => Boolean(user?.permissions.includes(permission));
  const own = data.requestedById === user?.id;
  const manages = (own && has('procurement.request')) || has('procurement.update');
  const url = (action: string) => `/procurement/requisitions/${data.id}/${action}`;
  const actions: Action[] = [];
  if (data.status === 'DRAFT' && manages) {
    actions.push(
      { label: 'Submit for approval', url: url('submit'), confirm: 'It can no longer be edited.' },
      { label: 'Cancel requisition', url: url('cancel'), confirm: 'This cannot be undone.' },
    );
  }
  if (data.status === 'PENDING_APPROVAL' && has('procurement.approve') && !own) {
    actions.push(
      { label: 'Approve', url: url('approve'), confirm: 'A purchase order can then be created.' },
      { label: 'Reject', url: url('reject'), confirm: 'This cannot be undone.' },
    );
  }

  return (
    <>
      <PageHeader title={data.requisitionNumber} description="Purchase requisition" />
      <Details
        rows={[
          ['Status', <Badge key="status" status={data.status} />],
          ['Requester', `${data.requestedBy?.fullName} · ${data.department.name}`],
          ['Approved by', data.approvedBy?.fullName ?? '—'],
          [
            'Purchase order',
            data.purchaseOrder ? (
              has('procurement.read') ? (
                <RecordLink to={`/procurement/orders/${data.purchaseOrder.id}`}>
                  {data.purchaseOrder.poNumber}
                </RecordLink>
              ) : (
                data.purchaseOrder.poNumber
              )
            ) : (
              '—'
            ),
          ],
          ['Notes', data.notes ?? '—'],
        ]}
      />
      <Actions actions={actions}>
        {data.status === 'DRAFT' && manages && (
          <Link to="edit" relative="path" className={linkClass}>
            Edit
          </Link>
        )}
        {data.status === 'APPROVED' && !data.purchaseOrder && has('procurement.create') && (
          <Link to={`/procurement/orders/new?requisition=${data.id}`} className={linkClass}>
            Create purchase order
          </Link>
        )}
      </Actions>
      {data.status === 'PENDING_APPROVAL' && own && has('procurement.approve') && (
        <p className="mb-4 text-sm text-muted">Someone else has to approve your requisition.</p>
      )}
      <DataTable
        caption="Requested materials"
        rows={data.items}
        rowKey={(row) => row.id}
        columns={[
          { header: 'Material', cell: (row) => materialLabel(row.material) },
          { header: 'Quantity', cell: (row) => quantity(row.requestedQuantity) },
        ]}
      />
    </>
  );
}
