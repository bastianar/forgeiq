import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { FormError } from '@/components/feedback/form-message';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SelectField } from '@/components/ui/field';
import { useLookup } from '@/features/master-data/services/api';
import { PRODUCTION_LOOKUPS, type Schedule } from '@/features/production/production';
import { ScheduleFields, timeFields, useShifts } from '@/features/production/schedule-fields';
import { queryKeys } from '@/lib/query-keys';
import { apiRequest } from '@/services/api-client';

export function Component() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const lines = useLookup(PRODUCTION_LOOKUPS.lines);
  const shifts = useShifts();
  const [lineId, setLineId] = useState('');
  const [times, setTimes] = useState({ shiftId: '', workDate: '', start: '', end: '' });
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (!lineId || Object.values(times).some((value) => !value)) return;
    setBusy(true);
    setFailure(null);
    try {
      const saved = await apiRequest<Schedule>({
        method: 'POST',
        url: '/production/line-schedules',
        data: { productionLineId: lineId, ...timeFields(times) },
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.all('production') });
      await navigate(`/production/schedules/${saved.id}`);
    } catch (error) {
      setFailure(error);
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="New schedule" description="Confirm it from the next screen." />
      <Card className="max-w-2xl">
        <form noValidate onSubmit={(event) => void save(event)} className="space-y-4">
          <SelectField
            label="Production line"
            required
            value={lineId}
            error={submitted && !lineId ? 'Choose a line' : undefined}
            onChange={(event) => setLineId(event.target.value)}
          >
            <option value="">Choose…</option>
            {(lines.data ?? []).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <ScheduleFields
            values={times}
            submitted={submitted}
            shifts={shifts.data ?? []}
            onChange={(patch) => setTimes((current) => ({ ...current, ...patch }))}
          />
          <FormError error={failure ?? lines.error ?? shifts.error} />
          <Button type="submit" disabled={busy}>
            Save schedule
          </Button>
        </form>
      </Card>
    </>
  );
}
