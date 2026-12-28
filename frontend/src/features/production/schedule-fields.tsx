import { useQuery } from '@tanstack/react-query';
import { Field, SelectField } from '@/components/ui/field';
import { fetchAll } from '@/features/master-data/services/api';
import { instant, type ShiftOption } from '@/features/production/production';
import { queryKeys } from '@/lib/query-keys';

export interface Times {
  shiftId: string;
  workDate: string;
  start: string;
  end: string;
}

export const useShifts = () =>
  useQuery({
    queryKey: queryKeys.list('lookup', '/production/shift-options'),
    queryFn: () => fetchAll<ShiftOption>('/production/shift-options'),
  });

/** The API fields. An end at or before the start is on the next day. */
export function timeFields({ shiftId, workDate, start, end }: Times) {
  const plannedStartAt = instant(workDate, start);
  return {
    shiftId,
    workDate,
    plannedStartAt,
    plannedEndAt: instant(workDate, end, plannedStartAt),
  };
}

export function ScheduleFields({
  values,
  submitted,
  shifts,
  onChange,
}: {
  values: Times;
  submitted: boolean;
  shifts: ShiftOption[];
  onChange: (patch: Partial<Times>) => void;
}) {
  const missing = (value: string, message: string) => (submitted && !value ? message : undefined);
  return (
    <>
      <SelectField
        label="Shift"
        required
        value={values.shiftId}
        error={missing(values.shiftId, 'Choose a shift')}
        onChange={(event) => {
          // Choosing a shift fills in its usual hours.
          const shift = shifts.find((s) => s.id === event.target.value);
          onChange({
            shiftId: event.target.value,
            ...(shift && { start: shift.startTime, end: shift.endTime }),
          });
        }}
      >
        <option value="">Choose…</option>
        {shifts.map((shift) => (
          <option key={shift.id} value={shift.id}>
            {shift.name} ({shift.startTime}–{shift.endTime})
          </option>
        ))}
      </SelectField>
      <Field
        label="Work date"
        type="date"
        required
        value={values.workDate}
        error={missing(values.workDate, 'Choose a date')}
        onChange={(event) => onChange({ workDate: event.target.value })}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Start time"
          type="time"
          required
          value={values.start}
          error={missing(values.start, 'Enter a time')}
          onChange={(event) => onChange({ start: event.target.value })}
        />
        <Field
          label="End time"
          type="time"
          required
          hint="An end before the start is on the next day"
          value={values.end}
          error={missing(values.end, 'Enter a time')}
          onChange={(event) => onChange({ end: event.target.value })}
        />
      </div>
    </>
  );
}
