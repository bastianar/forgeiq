import { useId, type ComponentProps, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const controlClass =
  'h-10 w-full rounded-md border border-border bg-surface px-3 text-sm aria-invalid:border-danger disabled:opacity-60';

interface FieldProps extends ComponentProps<'input'> {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
}

function Labelled({
  label,
  required,
  error,
  hint,
  children,
}: {
  label: string;
  required?: boolean | undefined;
  error?: string | undefined;
  hint?: string | undefined;
  children: (props: {
    id: string;
    'aria-invalid': true | undefined;
    'aria-describedby': string | undefined;
  }) => ReactNode;
}) {
  const id = useId();
  const note = error ?? hint;

  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
        {required && <span aria-hidden="true"> *</span>}
      </label>
      {children({
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': note ? `${id}-note` : undefined,
      })}
      {note && (
        <p id={`${id}-note`} className={cn('text-sm', error ? 'text-danger' : 'text-muted')}>
          {note}
        </p>
      )}
    </div>
  );
}

export function Field({ label, error, hint, className, ...props }: FieldProps) {
  return (
    <Labelled label={label} required={props.required} error={error} hint={hint}>
      {(aria) => <input className={cn(controlClass, className)} {...aria} {...props} />}
    </Labelled>
  );
}

type SelectProps = ComponentProps<'select'> & Pick<FieldProps, 'label' | 'error' | 'hint'>;

export function SelectField({ label, error, hint, className, ...props }: SelectProps) {
  return (
    <Labelled label={label} required={props.required} error={error} hint={hint}>
      {(aria) => <select className={cn(controlClass, className)} {...aria} {...props} />}
    </Labelled>
  );
}

type TextareaProps = ComponentProps<'textarea'> & Pick<FieldProps, 'label' | 'error' | 'hint'>;

export function TextareaField({ label, error, hint, className, ...props }: TextareaProps) {
  return (
    <Labelled label={label} required={props.required} error={error} hint={hint}>
      {(aria) => (
        <textarea
          rows={3}
          className={cn(controlClass, 'h-auto py-2', className)}
          {...aria}
          {...props}
        />
      )}
    </Labelled>
  );
}
