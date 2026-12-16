import Link from 'next/link';
import { cn } from '@/components/ui/utils';

/** Pieces shared by the admin, faculty and student shells, so the three look like one product. */

/** Logo tile + name, with an optional chip saying whose side of the app this is. */
export function BrandLink({ href, chip, className }: { href: string; chip?: string; className?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        'flex min-h-[44px] shrink-0 items-center gap-2.5 whitespace-nowrap rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500',
        className,
      )}
    >
      <span className="flex h-9 w-9 items-center justify-center rounded-md bg-primary-900 text-xs font-bold text-white" aria-hidden="true">
        ES
      </span>
      <span className="text-lg font-semibold text-text">Exam-Sync</span>
      {chip && <span className="hidden rounded-sm bg-neutral-100 px-2 py-0.5 text-2xs font-medium text-text-muted lg:inline">{chip}</span>}
    </Link>
  );
}

/** Small red count pill; renders nothing for 0 / unknown so quiet items stay clean. */
export function CountBadge({ count, label, className = 'ml-auto' }: { count: number; label: string; className?: string }) {
  if (count <= 0) return null;
  return (
    <span
      role="status"
      aria-label={`${count} ${label}`}
      className={cn(
        'flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-danger-text px-1 text-2xs font-semibold leading-none text-white',
        className,
      )}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

/** One sidebar row. Height is left to the caller: the admin list is long, so its rows are shorter. */
export function navItemClass(active: boolean, className?: string): string {
  return cn(
    'flex items-center gap-3 rounded-md px-3 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500',
    active ? 'bg-primary-100 font-semibold text-primary-900' : 'text-text-muted hover:bg-neutral-100 hover:text-text',
    className,
  );
}

const TITLE = /^(dr|prof|mr|mrs|ms|er)\.?$/i;

/** "Dr. Ananya Sharma" → "AS"; with no name, falls back to the email: "jaskirat.singh@x" → "JS". */
export function initialsOf(name: string | null | undefined, email?: string | null): string {
  const words = (name?.trim() || email?.split('@')[0] || '').split(/[\s._-]+/).filter(Boolean);
  const named = words.filter((w) => !TITLE.test(w));
  const parts = named.length > 0 ? named : words;
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}
