'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, CheckCircle2, Circle, Eye, EyeOff } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/utils';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { useIdentity } from '@/lib/identity/IdentityProvider';
import { useChangePassword } from '@/lib/mutations/useChangePassword';
import { useLogout } from '@/lib/mutations/useLogout';
import { ApiError, NetworkError } from '@/lib/api-client';

// Mirrors the backend's ChangePasswordDto (min 8 chars, at least one digit); the live checklist shows the same rules.
const changePasswordSchema = z
  .object({
    current_password: z.string().min(1, 'Enter your current password.'),
    new_password: z.string().min(8, 'Password must be at least 8 characters.').regex(/\d/, 'Password must contain at least one number.'),
    confirm_password: z.string().min(1, 'Re-enter your new password.'),
  })
  .refine((v) => v.new_password === v.confirm_password, { message: 'Passwords do not match.', path: ['confirm_password'] })
  .refine((v) => v.new_password !== v.current_password, { message: 'Pick a password different from the current one.', path: ['new_password'] });

type ChangePasswordFormValues = z.infer<typeof changePasswordSchema>;

export function passwordChecks(password: string, current: string, temporary = false) {
  return [
    { label: 'At least 8 characters', ok: password.length >= 8 },
    { label: 'One number', ok: /\d/.test(password) },
    { label: 'One letter', ok: /[a-z]/i.test(password) },
    { label: temporary ? 'Not the same as the temporary one' : 'Not the same as the current one', ok: !!password && password !== current },
  ];
}

/** 0–3: how many of length ≥ 8, letters+digits, and (length ≥ 12 or a symbol) hold. */
export function passwordStrength(password: string): number {
  if (!password) return 0;
  let score = 0;
  if (password.length >= 8) score++;
  if (/\d/.test(password) && /[a-z]/i.test(password)) score++;
  if (password.length >= 12 || /[^a-z0-9]/i.test(password)) score++;
  return score;
}

const STRENGTH = [
  { label: '', bar: 'bg-neutral-200', text: '' },
  { label: 'Weak', bar: 'bg-danger-text', text: 'text-danger-text' },
  { label: 'Fair', bar: 'bg-warning-text', text: 'text-warning-text' },
  { label: 'Strong', bar: 'bg-success-text', text: 'text-success-text' },
];

function PasswordField({
  label,
  error,
  autoComplete,
  registration,
  children,
}: {
  label: string;
  error?: string;
  autoComplete: string;
  registration: ReturnType<ReturnType<typeof useForm<ChangePasswordFormValues>>['register']>;
  children?: React.ReactNode;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-text">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={shown ? 'text' : 'password'}
          autoComplete={autoComplete}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className={cn(
            'h-11 w-full rounded-md border bg-surface pl-3 pr-12 text-base text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
            error ? 'border-danger-border' : 'border-border-strong',
          )}
          {...registration}
        />
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          aria-label={shown ? 'Hide password' : 'Show password'}
          aria-pressed={shown}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-text-muted hover:text-text"
        >
          {shown ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
        </button>
      </div>
      {children}
      {error && (
        <p id={`${id}-error`} className="text-sm text-danger-text">
          {error}
        </p>
      )}
    </div>
  );
}

export default function ChangePasswordPage() {
  return (
    <AuthGuard>
      <ChangePasswordForm />
    </AuthGuard>
  );
}

/**
 * Screen 25 — set a new password. Forced on first sign-in (temporary password), also reachable from the account menu.
 * The backend revokes the session on success, so the user signs in again with the new password.
 */
function ChangePasswordForm() {
  const router = useRouter();
  const { user } = useIdentity();
  const changePassword = useChangePassword();
  const logout = useLogout();
  const [banner, setBanner] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const firstSignIn = !!user?.mustChangePassword;

  const form = useForm<ChangePasswordFormValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { current_password: '', new_password: '', confirm_password: '' },
  });
  const { errors } = form.formState;
  const newPassword = form.watch('new_password');
  const currentPassword = form.watch('current_password');
  const strength = passwordStrength(newPassword);

  async function onSubmit(values: ChangePasswordFormValues) {
    setBanner(null);
    try {
      await changePassword.mutateAsync({ current_password: values.current_password, new_password: values.new_password });
      setDone(true);
      router.replace('/login?changed=1');
    } catch (err) {
      if (err instanceof NetworkError) setBanner('Check your connection and try again.');
      else if (err instanceof ApiError) setBanner(err.message || 'Could not update your password.');
      else setBanner('Something went wrong. Please try again.');
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-[480px] rounded-xl border border-border bg-surface p-6 sm:p-8">
        {firstSignIn && (
          <span className="inline-block rounded bg-info-bg px-2 py-0.5 text-xs font-semibold text-info-text">Step 1 of 1 · First sign-in</span>
        )}
        <h1 className="mt-2 text-2xl font-semibold text-text">{firstSignIn ? 'Choose a new password' : 'Change password'}</h1>
        <p className="mt-1 text-sm text-text-muted">
          {firstSignIn
            ? "You're signed in with a temporary password. Pick your own to continue."
            : 'Enter your current password, then choose a new one.'}
        </p>

        <form className="mt-6 flex flex-col gap-5" onSubmit={form.handleSubmit(onSubmit)} noValidate>
          {banner && (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-md border border-danger-border bg-danger-bg px-3 py-2.5 text-sm text-danger-text"
            >
              <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              {banner}
            </p>
          )}
          {done && (
            <p
              role="status"
              className="flex items-center gap-2 rounded-md border border-success-text/30 bg-success-bg px-3 py-2.5 text-sm font-medium text-success-text"
            >
              <CheckCircle2 size={16} aria-hidden="true" />
              Password updated — sign in with your new password.
            </p>
          )}

          <PasswordField
            label={firstSignIn ? 'Current (temporary) password' : 'Current password'}
            autoComplete="current-password"
            error={errors.current_password?.message}
            registration={form.register('current_password')}
          />

          <PasswordField
            label="New password"
            autoComplete="new-password"
            error={errors.new_password?.message}
            registration={form.register('new_password')}
          >
            <div className="mt-1" aria-live="polite">
              <div className="grid grid-cols-3 gap-1.5" aria-hidden="true">
                {[1, 2, 3].map((step) => (
                  <span key={step} className={cn('h-1.5 rounded-full', strength >= step ? STRENGTH[strength].bar : 'bg-neutral-200')} />
                ))}
              </div>
              {strength > 0 && <p className={cn('mt-1 text-xs font-medium', STRENGTH[strength].text)}>Strength: {STRENGTH[strength].label}</p>}
              <ul className="mt-2 flex flex-col gap-1.5" data-testid="password-checklist">
                {passwordChecks(newPassword, currentPassword, firstSignIn).map((c) => (
                  <li key={c.label} className={cn('flex items-center gap-2 text-sm', c.ok ? 'text-text' : 'text-text-muted')}>
                    {c.ok ? (
                      <CheckCircle2 size={16} className="text-success-text" aria-hidden="true" />
                    ) : (
                      <Circle size={16} className="text-text-subtle" aria-hidden="true" />
                    )}
                    <span>
                      {c.label}
                      <span className="sr-only">{c.ok ? ' — done' : ' — not yet'}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </PasswordField>

          <PasswordField
            label="Confirm new password"
            autoComplete="new-password"
            error={errors.confirm_password?.message}
            registration={form.register('confirm_password')}
          />

          <Button type="submit" size="lg" loading={changePassword.isPending} className="w-full">
            {firstSignIn ? 'Save and continue' : 'Update password'}
          </Button>
          {firstSignIn ? (
            <button type="button" onClick={() => logout.mutate()} className="min-h-[44px] text-sm font-medium text-text-muted hover:text-text">
              Sign out
            </button>
          ) : (
            <button type="button" onClick={() => router.back()} className="min-h-[44px] text-sm font-medium text-text-muted hover:text-text">
              Cancel
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
