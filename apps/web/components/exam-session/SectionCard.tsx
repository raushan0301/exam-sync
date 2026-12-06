import type { ReactNode } from 'react';
import { cn } from '@/components/ui';

export interface SectionCardProps {
  /** Small uppercase line above the title ("Faculty view", "Admin approval"). */
  eyebrow?: string;
  eyebrowTone?: 'muted' | 'warning';
  title: string;
  /** Right side of the header: a status chip or a link-style action. */
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Accessible name for the card region; defaults to the title. */
  'aria-label'?: string;
}

/** White card with a header row (eyebrow, title, chip or action) and a rule under it — the redesign's section cards. */
export function SectionCard({ eyebrow, eyebrowTone = 'muted', title, aside, children, className, ...rest }: SectionCardProps) {
  return (
    <section aria-label={rest['aria-label'] ?? title} className={cn('rounded-xl border border-border bg-surface p-5 shadow-sm', className)}>
      <header className="mb-4 flex items-start justify-between gap-3 border-b border-border pb-3">
        <div className="min-w-0">
          {eyebrow && (
            <p
              className={cn('text-[11px] font-semibold uppercase tracking-wide', eyebrowTone === 'warning' ? 'text-warning-text' : 'text-text-muted')}
            >
              {eyebrow}
            </p>
          )}
          <h3 className="text-lg font-semibold text-text">{title}</h3>
        </div>
        {aside && <div className="shrink-0">{aside}</div>}
      </header>
      {children}
    </section>
  );
}

/** Small rounded status label used in card headers ("Before request", "Awaiting review"). */
export function HeaderChip({ tone = 'neutral', children }: { tone?: 'neutral' | 'warning' | 'success' | 'info' | 'danger'; children: ReactNode }) {
  const tones = {
    neutral: 'bg-neutral-100 text-text-muted',
    warning: 'bg-warning-bg text-warning-text',
    success: 'bg-success-bg text-success-text',
    info: 'bg-info-bg text-info-text',
    danger: 'bg-danger-bg text-danger-text',
  } as const;
  return <span className={cn('inline-flex items-center rounded px-2 py-1 text-xs font-medium', tones[tone])}>{children}</span>;
}
