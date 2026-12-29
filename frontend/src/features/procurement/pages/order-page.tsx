import { Link, useParams } from 'react-router';
import { DataTable } from '@/components/data-display/data-table';
import { PageHeader } from '@/components/layout/page-header';
import { money, quantity } from '@/features/inventory/inventory';
import { materialLabel, type Order } from '@/features/procurement/procurement';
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
  const record = useRecord<Order>('/procurement/purchase-orders', id);
  const data = record.data;
  if (!data) return <Pending query={record} />;

  const has = (permission: string) => Boolean(user?.permissions.includes(permission));
  const creator = data.createdById === user?.id;
  const draftReceipt = data.receipts.some((receipt) => receipt.status === 'DRAFT');
  const receivable = data.status === 'SENT' || data.status === 'PARTIALLY_RECEIVED';
  const url = (action: string) => `/procurement/purchase-orders/${data.id}/${action}`;

  const actions: Action[] = [];
  if (has('procurement.update')) {
    if (data.status === 'DRAFT') {
      actions.push({
        label: 'Submit for approval',
        url: url('submit'),
        confirm: 'It can no longer be edited.',
      });
    }
    if (data.status === 'APPROVED') {
      actions.push({
        label: 'Send to supplier',
        url: url('send'),
        confirm: 'Marks the order as sent. Deliveries can then be received.',
      });
    }
    const unsent = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(data.status);
    if (unsent || (data.status === 'SENT' && !draftReceipt)) {
      actions.push({
        label: 'Cancel order',
        url: url('cancel'),
        confirm: 'This cannot be undone. The requisition cannot be ordered again.',
        reason: data.status === 'SENT' ? 'required' : 'optional',
      });
    }
  }
  if (has('procurement.approve') && !creator) {
    if (data.status === 'PENDING_APPROVAL') {
      actions.push({
        label: 'Approve',
        url: url('approve'),
        confirm: 'The order can then be sent.',
      });
    }
    if (data.status === 'PARTIALLY_RECEIVED' && !draftReceipt) {
      actions.push({
        label: 'Close short',
        url: url('close-short'),
        confirm: 'The missing quantity will not be delivered. This cannot be undone.',
        reason: 'required',
      });
    }
  }

  return (
    <>
      <PageHeader title={data.poNumber} description="Purchase order" />
      <Details
        rows={[
          ['Status', <Badge key="status" status={data.status} />],
          ['Supplier', data.supplier.name],
          [
            'Requisition',
            <RecordLink key="pr" to={`/procurement/requisitions/${data.requisitionId}`}>
              {data.requisition.requisitionNumber}
            </RecordLink>,
          ],
          ['Order date', data.orderDate.slice(0, 10)],
          ['Expected delivery', data.expectedDeliveryDate?.slice(0, 10) ?? '—'],
          ['Total', money(data.totalAmount)],
          ['Created by', data.createdBy?.fullName],
          ['Approved by', data.approvedBy?.fullName ?? '—'],
          ['Reason', data.closeReason ?? data.cancelReason ?? '—'],
        ]}
      />
      <Actions actions={actions}>
        {data.status === 'DRAFT' && has('procurement.update') && (
          <Link to="edit" relative="path" className={linkClass}>
            Edit
          </Link>
        )}
        {receivable && !draftReceipt && has('procurement.receive') && (
          <Link to={`/procurement/receipts/new?order=${data.id}`} className={linkClass}>
            Receive goods
          </Link>
        )}
      </Actions>
      {data.status === 'PENDING_APPROVAL' && creator && has('procurement.approve') && (
        <p className="mb-4 text-sm text-muted">Someone else has to approve your order.</p>
      )}
      <DataTable
        caption="Order lines"
        rows={data.items}
        rowKey={(row) => row.id}
        columns={[
          { header: 'Material', cell: (row) => materialLabel(row.material) },
          { header: 'Ordered', cell: (row) => quantity(row.orderedQuantity) },
          { header: 'Unit price', cell: (row) => money(row.unitPrice) },
          { header: 'Received', cell: (row) => quantity(row.receivedQuantity) },
          { header: 'Accepted', cell: (row) => quantity(row.acceptedQuantity) },
          { header: 'Rejected', cell: (row) => quantity(row.rejectedQuantity) },
        ]}
      />
      {data.receipts.length > 0 && (
        <>
          <h2 className="mt-6 mb-2 text-lg font-semibold">Goods receipts</h2>
          <ul className="space-y-1 text-sm">
            {data.receipts.map((receipt) => (
              <li key={receipt.id} className="flex items-center gap-2">
                <RecordLink to={`/procurement/receipts/${receipt.id}`}>
                  {receipt.receiptNumber}
                </RecordLink>
                <Badge status={receipt.status} />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
