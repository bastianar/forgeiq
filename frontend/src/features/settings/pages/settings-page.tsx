import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { FormError, SuccessMessage } from '@/components/feedback/form-message';
import { PageHeader } from '@/components/layout/page-header';
import { ThemeSelector } from '@/components/layout/theme-selector';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { changePassword, updateProfile } from '@/features/auth/services/session';
import { useCurrentUser } from '@/stores/auth-store';

const profileSchema = z.object({ fullName: z.string().trim().min(1, 'Enter your name').max(120) });

const passwordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: z.string().min(12, 'Use at least 12 characters').max(128),
    confirmation: z.string(),
  })
  .refine((values) => values.newPassword === values.confirmation, {
    path: ['confirmation'],
    message: 'The passwords do not match',
  });

function ProfileForm() {
  const user = useCurrentUser();
  const [failure, setFailure] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(profileSchema),
    defaultValues: { fullName: user?.fullName ?? '' },
  });

  const submit = handleSubmit(async ({ fullName }) => {
    setFailure(null);
    setSaved(false);
    try {
      await updateProfile(fullName);
      setSaved(true);
    } catch (error) {
      setFailure(error);
    }
  });

  return (
    <Card>
      <h2 className="text-lg font-semibold">Profile</h2>
      <p className="mt-1 text-sm text-muted">
        {user?.email} · {user?.roles.join(', ')}
      </p>
      <form noValidate onSubmit={(event) => void submit(event)} className="mt-4 space-y-4">
        <Field
          label="Full name"
          required
          error={errors.fullName?.message}
          {...register('fullName')}
        />
        <FormError error={failure} />
        <SuccessMessage show={saved}>Profile saved</SuccessMessage>
        <Button type="submit" disabled={isSubmitting}>
          Save profile
        </Button>
      </form>
    </Card>
  );
}

function PasswordForm() {
  const [failure, setFailure] = useState<unknown>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(passwordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmation: '' },
  });

  const submit = handleSubmit(async ({ currentPassword, newPassword }) => {
    setFailure(null);
    try {
      await changePassword(currentPassword, newPassword);
    } catch (error) {
      setFailure(error);
    }
  });

  return (
    <Card>
      <h2 className="text-lg font-semibold">Password</h2>
      <p className="mt-1 text-sm text-muted">
        Changing your password signs you out on every device.
      </p>
      <form noValidate onSubmit={(event) => void submit(event)} className="mt-4 space-y-4">
        <Field
          label="Current password"
          type="password"
          autoComplete="current-password"
          required
          error={errors.currentPassword?.message}
          {...register('currentPassword')}
        />
        <Field
          label="New password"
          type="password"
          autoComplete="new-password"
          required
          hint="At least 12 characters"
          error={errors.newPassword?.message}
          {...register('newPassword')}
        />
        <Field
          label="Repeat new password"
          type="password"
          autoComplete="new-password"
          required
          error={errors.confirmation?.message}
          {...register('confirmation')}
        />
        <FormError error={failure} />
        <Button type="submit" disabled={isSubmitting}>
          Change password
        </Button>
      </form>
    </Card>
  );
}

export function Component() {
  return (
    <>
      <PageHeader title="Settings" description="Your profile and preferences." />
      <div className="max-w-xl space-y-4">
        <ProfileForm />
        <PasswordForm />
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold">Appearance</h2>
          <p className="text-sm text-muted">
            System follows your device setting. The choice is saved in this browser only.
          </p>
          <ThemeSelector showLabels />
        </Card>
      </div>
    </>
  );
}
