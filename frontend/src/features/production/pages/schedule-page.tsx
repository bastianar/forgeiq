import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
import { Badge, Details, Pending, RecordLink, useRecord } from '@/components/data-display/record';
import { FormError } from '@/components/feedback/form-message';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field } from '@/components/ui/field';
import { quantity } from '@/features/inventory/inventory';
import { clock, day, instant, type Schedule } from '@/features/production/production';
import { ScheduleFields, timeFields, useShifts } from '@/features/production/schedule-fields';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest } from '@/services/api-client';
import { useCan } from '@/stores/auth-store';

const heading = 'mt-6 mb-2 text-lg font-semibold';

function Editor({ record }: { record: Schedule }) {
  const queryClient = useQueryClient();
  const shifts = useShifts();
  const [times, setTimes] = useState({
    shiftId: record.shiftId,
    workDate: day(record.workDate),
    start: clock(record.plannedStartAt),
    end: clock(record.plannedEndAt),
  });
  const [stops, setStops] = useState(() =>
    record.exclusions.map((e) => ({
      key: e.id,
      from: clock(e.startAt),
      to: clock(e.endAt),
      reason: e.reason,
    })),
  );
  const [submitted, setSubmitted] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const url = `/production/line-schedules/${record.id}`;

  async function send(method: 'PATCH' | 'PUT', path: string, data: object) {
    setBusy(true);
    setFailure(null);
    try {
      await apiRequest({ method, url: path, data });
    } catch (error) {
      setFailure(error);
    } finally {
      await queryClient.invalidateQueries({ queryKey: queryKeys.all('production') });
      setBusy(false);
    }
  }

  function saveTimes(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (Object.values(times).some((value) => !value)) return;
    void send('PATCH', url, timeFields(times));
  }

  function saveStops(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (stops.some((s) => !s.from || !s.to || !s.reason.trim())) return;
    const opening = record.plannedStartAt;
    const startDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(
      new Date(opening),
    );
    void send('PUT', `${url}/exclusions`, {
      exclusions: stops.map((stop) => {
        // Times before the schedule opens belong to the next morning.
        const beforeOpening = stop.from < clock(opening);
        const startAt = instant(startDay, stop.from, beforeOpening ? opening : undefined);
        return {
          startAt,
          endAt: instant(startDay, stop.to, startAt),
          reason: stop.reason.trim(),
        };
      }),
    });
  }

  const change = (key: string, patch: Partial<(typeof stops)[number]>) =>
    setStops((all) => all.map((s) => (s.key === key ? { ...s, ...patch } : s)));

  return (
    <>
      <div className="my-4 flex flex-wrap gap-2">
        {record.status === 'PLANNED' && (
          <Button disabled={busy} onClick={() => void send('PATCH', url, { status: 'CONFIRMED' })}>
            Confirm schedule
          </Button>
        )}
        <Button variant="outline" disabled={busy} onClick={() => setCancelling(true)}>
          Cancel schedule
        </Button>
      </div>
      <FormError error={failure ?? shifts.error} />
      <ConfirmDialog
        open={cancelling}
        title="Cancel schedule?"
        confirmLabel="Confirm"
        onCancel={() => setCancelling(false)}
        onConfirm={() => {
          setCancelling(false);
          void send('PATCH', url, { status: 'CANCELLED' });
        }}
      >
        <p>A cancelled schedule cannot be reopened, and keeps its line, shift and date.</p>
      </ConfirmDialog>

      <h2 className={heading}>Time</h2>
      <Card className="max-w-2xl">
        <form noValidate onSubmit={saveTimes} className="space-y-4">
          <ScheduleFields
            values={times}
            submitted={submitted}
            shifts={shifts.data ?? []}
            onChange={(patch) => setTimes((current) => ({ ...current, ...patch }))}
          />
          <Button type="submit" variant="outline" disabled={busy}>
            Save time
          </Button>
        </form>
      </Card>

      <h2 className={heading}>Planned stops</h2>
      <Card className="max-w-3xl">
        <form noValidate onSubmit={saveStops} className="space-y-3">
          {stops.length === 0 && <p className="text-sm text-muted">No planned stops.</p>}
          {stops.map((stop, index) => (
            <fieldset key={stop.key} className="grid gap-3 sm:grid-cols-[8rem_8rem_1fr_auto]">
              <legend className="sr-only">Stop {index + 1}</legend>
              <Field
                label="From"
                type="time"
                required
                value={stop.from}
                error={submitted && !stop.from ? 'Enter a time' : undefined}
                onChange={(event) => change(stop.key, { from: event.target.value })}
              />
              <Field
                label="To"
                type="time"
                required
                value={stop.to}
                error={submitted && !stop.to ? 'Enter a time' : undefined}
                onChange={(event) => change(stop.key, { to: event.target.value })}
              />
              <Field
                label="Reason"
                required
                maxLength={200}
                value={stop.reason}
                error={submitted && !stop.reason.trim() ? 'Enter a reason' : undefined}
                onChange={(event) => change(stop.key, { reason: event.target.value })}
              />
              <Button
                variant="ghost"
                className="self-end"
                aria-label={`Remove stop ${index + 1}`}
                onClick={() => setStops((all) => all.filter((s) => s.key !== stop.key))}
              >
                Remove
              </Button>
            </fieldset>
          ))}
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() =>
                setStops((all) => [
                  ...all,
                  { key: crypto.randomUUID(), from: '', to: '', reason: '' },
                ])
              }
            >
              Add stop
            </Button>
            <Button type="submit" variant="outline" disabled={busy}>
              Save stops
            </Button>
          </div>
        </form>
      </Card>
    </>
  );
}

export function Component() {
  const { id } = useParams();
  const canPlan = useCan('production.plan');
  const record = useRecord<Schedule>('/production/line-schedules', id);
  const data = record.data;
  if (!data) return <Pending query={record} />;

  const locked =
    data.status === 'CANCELLED' ||
    data.allocations.some((a) => ['IN_PROGRESS', 'COMPLETED'].includes(a.productionOrder.status));

  return (
    <>
      <PageHeader
        title={`${data.productionLine.lineCode} · ${day(data.workDate)}`}
        description="Line schedule"
      />
      <Details
        rows={[
          ['Status', <Badge key="status" status={data.status} />],
          ['Line', data.productionLine.name],
          ['Shift', data.shift.name],
          ['Time', `${clock(data.plannedStartAt)}–${clock(data.plannedEndAt)}`],
          ['Capacity', quantity(data.productionLine.capacityPerShift)],
          [
            'Planned stops',
            data.exclusions.length === 0
              ? '—'
              : data.exclusions
                  .map((e) => `${clock(e.startAt)}–${clock(e.endAt)} ${e.reason}`)
                  .join(', '),
          ],
        ]}
      />
      <h2 className={heading}>Allocated orders</h2>
      {data.allocations.length === 0 ? (
        <p className="text-sm text-muted">No order is allocated.</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {data.allocations.map((a) => (
            <li key={a.productionOrder.id} className="flex items-center gap-2">
              <RecordLink to={`/production/orders/${a.productionOrder.id}`}>
                {a.productionOrder.orderNumber}
              </RecordLink>
              <Badge status={a.productionOrder.status} />
              {quantity(a.plannedQuantity)}
            </li>
          ))}
        </ul>
      )}
      {locked ? (
        <p className="mt-4 text-sm text-muted">This schedule can no longer change.</p>
      ) : (
        // Remounted after each save so the fields show what was stored.
        canPlan &&
        (record.isFetchedAfterMount ? (
          <Editor
            key={JSON.stringify([
              data.status,
              data.shiftId,
              data.workDate,
              data.plannedStartAt,
              data.plannedEndAt,
              data.exclusions,
            ])}
            record={data}
          />
        ) : (
          <Pending query={record} />
        ))
      )}
    </>
  );
}
