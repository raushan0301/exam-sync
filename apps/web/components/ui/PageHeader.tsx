import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { cn } from './utils';

const EYEBROW = 'text-2xs font-semibold uppercase tracking-[0.12em] text-primary-700';

export interface PageHeaderProps {
  /** Small teal line above the title saying which part of the app this is. */
  eyebrow?: ReactNode;
  /** The same small line as a link back to the parent page; used instead of `eyebrow`. */
  back?: { href: string; label: string };
  title: ReactNode;
  /** Shown beside the title, quieter: "· 120". */
  count?: ReactNode;
  /** Chips beside the title. */
  aside?: ReactNode;
  subtitle?: ReactNode;
  /** Buttons on the right (below the title on phones). */
  actions?: ReactNode;
  className?: string;
}

/** The one page heading: small teal line, big title, one grey line. Space separates it from the page, not a rule. */
export function PageHeader({ eyebrow, back, title, count, aside, subtitle, actions, className }: PageHeaderProps) {
  return (
    <header className={cn('flex flex-wrap items-end justify-between gap-x-4 gap-y-3 pb-1', className)}>
      <div className="min-w-0">
        {back ? (
          <Link href={back.href} className={cn(EYEBROW, 'mb-1.5 inline-flex items-center gap-1.5 hover:underline')}>
            <ArrowLeft size={13} aria-hidden="true" />
            {back.label}
          </Link>
        ) : (
          eyebrow && <p className={cn(EYEBROW, 'mb-1.5')}>{eyebrow}</p>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="text-2xl font-semibold text-text md:text-3xl">{title}</h1>
          {count != null && <span className="text-lg font-medium text-text-muted">· {count}</span>}
          {aside}
        </div>
        {subtitle && <div className="mt-1.5 text-base text-text-muted">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
