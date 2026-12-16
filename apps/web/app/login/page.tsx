'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import Link from 'next/link';
import { AlertCircle, AlertTriangle, Armchair, BellRing, CheckCircle2, Eye, EyeOff, Loader2, Smartphone, WifiOff } from 'lucide-react';
import { cn } from '@/components/ui/utils';
import { SeatPattern } from '@/components/shell/SeatPattern';
import { useLogin } from '@/lib/mutations/useLogin';
import { useIdentity } from '@/lib/identity/IdentityProvider';
import { ApiError, NetworkError } from '@/lib/api-client';
import { dashboardPathForRole, isPathAllowedForRole } from '@/lib/navigation';

// Matches the backend's actual class-validator rules exactly:
// email must be @IsEmail, password just @IsString @MinLength(1).
const loginSchema = z.object({
  email: z.string().min(1, 'Enter your university email.').email('Enter a valid university email.'),
  password: z.string().min(1, 'Password is required.'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

type BannerState =
  { kind: 'invalid-credentials'; message: string } | { kind: 'network' } | { kind: 'rate-limited' } | { kind: 'server-error' } | null;

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginPageInner />
    </Suspense>
  );
}

/**
 * useSearchParams() opts the page out of static rendering unless wrapped
 * in Suspense (Next.js requirement) — split into an inner component so the
 * exported page itself provides that boundary.
 */
function LoginPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isAuthenticated, isLoading, primaryRole } = useIdentity();
  const login = useLogin();
  const [banner, setBanner] = useState<BannerState>(null);
  const [showPassword, setShowPassword] = useState(false);

  const form = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const redirectParam = searchParams?.get('redirect') ?? null;

  // Already-authenticated user visiting /login: bounce to their dashboard immediately.
  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      router.replace(resolveDestination(redirectParam, primaryRole));
    }
  }, [isLoading, isAuthenticated, primaryRole, redirectParam, router]);

  function resolveDestination(redirect: string | null, role: string | null): string {
    if (redirect && isPathAllowedForRole(redirect, role)) return redirect;
    return dashboardPathForRole(role);
  }

  async function onSubmit(values: LoginFormValues) {
    setBanner(null);
    try {
      const result = await login.mutateAsync(values);
      // useLogin's onSuccess already refetches identity; read the freshly
      // fetched role off the mutation result's own query invalidation by
      // deferring to the identity hook via a short redirect after settle.
      void result;
      // primaryRole may not have propagated to this render yet — read the
      // dashboard target from the next tick via router navigation to
      // "dashboard by role" once IdentityProvider updates. We navigate
      // optimistically to the role-agnostic root and let AuthGuard/RoleGate
      // resolve, but per spec we redirect to the exact dashboard, so we
      // wait one microtask for the identity query to settle.
    } catch (err) {
      if (err instanceof NetworkError) {
        setBanner({ kind: 'network' });
      } else if (err instanceof ApiError) {
        if (err.status === 429) {
          setBanner({ kind: 'rate-limited' });
        } else if (err.status === 401 || err.status === 400) {
          setBanner({ kind: 'invalid-credentials', message: err.message || 'Invalid email or password.' });
        } else if (err.status >= 500) {
          setBanner({ kind: 'server-error' });
        } else {
          setBanner({ kind: 'invalid-credentials', message: err.message || 'Invalid email or password.' });
        }
      } else {
        setBanner({ kind: 'server-error' });
      }
    }
  }

  // Once login succeeds and identity resolves, redirect to the correct
  // destination (role dashboard, or an authorized ?redirect= target).
  useEffect(() => {
    if (login.isSuccess && isAuthenticated && primaryRole) {
      router.replace(resolveDestination(redirectParam, primaryRole));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [login.isSuccess, isAuthenticated, primaryRole]);

  if (isLoading || isAuthenticated) {
    return null;
  }

  const changed = searchParams?.get('changed') === '1';
  const { errors } = form.formState;

  return (
    <main className="flex min-h-screen bg-background">
      <BrandPanel />

      <div className="flex min-h-screen flex-1 flex-col px-4 py-8 sm:px-8">
        <div className="flex justify-center lg:hidden">
          <Logo />
        </div>

        <div className="flex flex-1 items-center justify-center py-8">
          <div className="w-full max-w-[400px]">
            <div>
              <p className="text-2xs font-semibold uppercase tracking-[0.12em] text-primary-700">Examination portal</p>
              <h1 className="mt-1.5 text-3xl font-semibold text-text">Sign in</h1>
              <p className="mt-1.5 text-base text-text-muted">Use your university email</p>

              <div className="mt-5 flex flex-col gap-3 empty:hidden">
                {changed && !banner && (
                  <Banner tone="success" icon={<CheckCircle2 size={16} />}>
                    Password updated — sign in with your new password.
                  </Banner>
                )}
                {banner && (
                  <Banner
                    tone={banner.kind === 'rate-limited' ? 'warning' : 'danger'}
                    icon={bannerIcon(banner.kind)}
                    title={bannerTitle(banner.kind)}
                  >
                    {bannerMessage(banner)}
                  </Banner>
                )}
              </div>

              <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="mt-7 flex flex-col gap-5">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="login-email" className="text-sm font-semibold text-text">
                    Email
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    autoComplete="email"
                    inputMode="email"
                    placeholder="name@thapar.edu"
                    disabled={login.isPending}
                    aria-invalid={!!errors.email || undefined}
                    aria-describedby={errors.email ? 'login-email-error' : undefined}
                    className={cn(inputClass, errors.email ? 'border-danger-border' : 'border-border-strong')}
                    {...form.register('email')}
                  />
                  {errors.email && (
                    <p id="login-email-error" className="text-sm text-danger-text">
                      {errors.email.message}
                    </p>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="login-password" className="text-sm font-semibold text-text">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      disabled={login.isPending}
                      aria-invalid={!!errors.password || undefined}
                      aria-describedby={errors.password ? 'login-password-error' : undefined}
                      className={cn(inputClass, 'pr-12', errors.password ? 'border-danger-border' : 'border-border-strong')}
                      {...form.register('password')}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                      className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-text-muted hover:text-text"
                    >
                      {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                    </button>
                  </div>
                  {errors.password && (
                    <p id="login-password-error" className="text-sm text-danger-text">
                      {errors.password.message}
                    </p>
                  )}
                </div>

                <p className="text-xs text-text-muted">Forgot password? Contact your exam cell.</p>

                <button
                  type="submit"
                  disabled={login.isPending}
                  className="flex h-12 items-center justify-center gap-2 rounded-md bg-primary-900 text-base font-semibold text-white transition-colors hover:bg-primary-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 disabled:cursor-wait disabled:opacity-80"
                >
                  {login.isPending && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                  {login.isPending ? 'Signing in…' : 'Sign in'}
                </button>
              </form>
            </div>
          </div>
        </div>

        <footer className="flex flex-col items-center gap-1 text-xs text-text-muted">
          <span>Exam-Sync · Thapar Institute</span>
          <Link href="/developers" className="hover:text-text">
            Meet the team →
          </Link>
        </footer>
      </div>
    </main>
  );
}

const inputClass =
  'h-12 w-full rounded-md border bg-surface px-3.5 text-base text-text placeholder:text-text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:bg-neutral-50';

function Logo({ inverted }: { inverted?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span
        className={cn(
          'flex h-9 w-9 items-center justify-center rounded-md text-sm font-bold',
          inverted ? 'bg-white text-primary-900' : 'bg-primary-900 text-white',
        )}
        aria-hidden="true"
      >
        ES
      </span>
      <span className={cn('text-lg font-semibold', inverted ? 'text-white' : 'text-text')}>Exam-Sync</span>
    </span>
  );
}

const FEATURES = [
  { Icon: Armchair, text: 'Seat & room before the exam' },
  { Icon: BellRing, text: 'Live updates if anything changes' },
  { Icon: Smartphone, text: 'Works on your phone' },
];

/** Desktop-only brand side: logo, one line, three features. Hidden on phones, where the card is all that matters. */
function BrandPanel() {
  return (
    <aside className="relative hidden w-[55%] shrink-0 flex-col justify-between overflow-hidden bg-primary-900 p-12 text-white lg:flex xl:p-16">
      <SeatPattern className="absolute inset-0 h-full w-full [mask-image:linear-gradient(100deg,transparent_38%,black_85%)]" />
      <div className="relative">
        <Logo inverted />
      </div>
      <div className="relative max-w-md">
        <p className="text-[2.75rem] font-semibold leading-[1.1]">Your exams, rooms and seats — in one place</p>
        <ul className="mt-8 flex flex-col gap-4">
          {FEATURES.map(({ Icon, text }) => (
            <li key={text} className="flex items-center gap-3 text-md text-primary-50">
              <span className="flex h-9 w-9 items-center justify-center rounded-md bg-white/10" aria-hidden="true">
                <Icon size={18} />
              </span>
              {text}
            </li>
          ))}
        </ul>
      </div>
      <p className="relative text-xs text-primary-100/80">Exam-Sync · Thapar Institute</p>
    </aside>
  );
}

const BANNER_TONES = {
  danger: 'border-danger-border bg-danger-bg text-danger-text',
  warning: 'border-warning-text/30 bg-warning-bg text-warning-text',
  success: 'border-success-text/30 bg-success-bg text-success-text',
};

function Banner({
  tone,
  icon,
  title,
  children,
}: {
  tone: keyof typeof BANNER_TONES;
  icon: React.ReactNode;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role={tone === 'success' ? 'status' : 'alert'}
      className={cn('flex items-start gap-2 rounded-md border px-3 py-2.5 text-sm', BANNER_TONES[tone])}
    >
      <span className="mt-0.5 shrink-0" aria-hidden="true">
        {icon}
      </span>
      <p>
        {title && <span className="font-semibold">{title}. </span>}
        {children}
      </p>
    </div>
  );
}

function bannerIcon(kind: NonNullable<BannerState>['kind']) {
  if (kind === 'rate-limited') return <AlertTriangle size={16} />;
  if (kind === 'network') return <WifiOff size={16} />;
  return <AlertCircle size={16} />;
}

function bannerTitle(kind: NonNullable<BannerState>['kind']): string {
  switch (kind) {
    case 'invalid-credentials':
      return 'Sign-in failed';
    case 'network':
      return 'Connection problem';
    case 'rate-limited':
      return 'Too many attempts';
    case 'server-error':
      return 'Something went wrong';
  }
}

function bannerMessage(banner: NonNullable<BannerState>): string {
  switch (banner.kind) {
    case 'invalid-credentials':
      // The backend deliberately never distinguishes wrong-password from
      // unknown-email (account-enumeration protection) — surfaced verbatim.
      return banner.message;
    case 'network':
      return 'Check your connection and try again.';
    case 'rate-limited':
      return 'Try again in 1 minute.';
    case 'server-error':
      return 'Please try again later.';
  }
}
