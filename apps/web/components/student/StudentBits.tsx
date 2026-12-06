'use client';

import type { ReactNode } from 'react';
import { Ban, CheckCircle2, CircleDot, Clock3, DoorOpen, Hourglass, MinusCircle, XCircle } from 'lucide-react';
import { cn } from '@/components/ui/utils';
import { attendanceResult, dateBlock, rowLetter, type StudentExamState } from '@/lib/student-exams';
import type { AttendanceStatus } from '@/lib/queries/types';

export type ChipTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const TONES: Record<ChipTone, string> = {
  success: 'bg-success-bg text-success-text',
  warning: 'bg-warning-bg text-warning-text',
  danger: 'bg-danger-bg text-danger-text',
  info: 'bg-info-bg text-info-text',
  neutral: 'bg-neutral-100 text-text-muted',
};

export function Chip({ tone, icon, children, className }: { tone: ChipTone; icon?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium', TONES[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

export function CodeChip({ code, muted }: { code: string; muted?: boolean }) {
  return (
    <span
      className={cn(
        'rounded px-1.5 py-0.5 font-mono text-xs font-medium',
        muted ? 'bg-neutral-100 text-text-muted' : 'bg-primary-50 text-primary-800',
      )}
    >
      {code}
    </span>
  );
}

const STATE_CHIP: Record<StudentExamState, { tone: ChipTone; label: string; Icon: typeof Clock3 }> = {
  SEAT_ASSIGNED: { tone: 'success', label: 'Seat assigned', Icon: CheckCircle2 },
  SEAT_PENDING: { tone: 'neutral', label: 'Seat pending', Icon: Hourglass },
  WAITLISTED: { tone: 'warning', label: 'Waitlisted', Icon: Hourglass },
  NOT_PERMITTED: { tone: 'danger', label: 'Not permitted', Icon: Ban },
  IN_PROGRESS: { tone: 'info', label: 'In progress', Icon: CircleDot },
  COMPLETED: { tone: 'neutral', label: 'Completed', Icon: CheckCircle2 },
};

export function ExamStateChip({ state }: { state: StudentExamState }) {
  const { tone, label, Icon } = STATE_CHIP[state];
  return (
    <Chip tone={tone} icon={<Icon size={12} aria-hidden="true" />}>
      {label}
    </Chip>
  );
}

export function AttendanceChip({ status, detained }: { status: AttendanceStatus | null; detained?: boolean }) {
  if (detained)
    return (
      <Chip tone="neutral" icon={<Ban size={12} aria-hidden="true" />}>
        Not permitted
      </Chip>
    );
  const result = attendanceResult(status);
  if (result === 'PRESENT')
    return (
      <Chip tone="success" icon={<CheckCircle2 size={12} aria-hidden="true" />}>
        Present
      </Chip>
    );
  if (result === 'ABSENT')
    return (
      <Chip tone="danger" icon={<XCircle size={12} aria-hidden="true" />}>
        Absent
      </Chip>
    );
  return (
    <Chip tone="neutral" icon={<MinusCircle size={12} aria-hidden="true" />}>
      Not marked yet
    </Chip>
  );
}

export function DateBlock({ date, tone = 'neutral' }: { date: string; tone?: 'neutral' | 'danger' }) {
  const { day, month } = dateBlock(date);
  return (
    <span
      className={cn(
        'flex h-12 w-14 shrink-0 flex-col items-center justify-center rounded-md font-mono leading-none',
        tone === 'danger' ? 'bg-danger-bg text-danger-text' : 'bg-neutral-100 text-text',
      )}
      aria-hidden="true"
    >
      <span className="text-base font-semibold">{day}</span>
      <span className="mt-0.5 text-[10px] font-semibold tracking-wide">{month}</span>
    </span>
  );
}

/**
 * The small room map: plain seats with no names, the board at the front, the door, and only the student's own seat
 * highlighted. Big rooms are capped so the map stays readable on a phone (the row of the student's seat always shows).
 */
export function SeatMap({
  rows,
  columns,
  seat,
  seatLabel,
}: {
  rows: number;
  columns: number;
  seat: { row: number; col: number };
  seatLabel: string;
}) {
  const cols = Math.max(1, Math.min(columns, 12));
  const colStart = Math.min(Math.max(0, seat.col - Math.floor(cols / 2)), Math.max(0, columns - cols));
  const shownRows = Math.max(1, Math.min(rows, 10));
  const rowStart = Math.min(Math.max(0, seat.row - Math.floor(shownRows / 2)), Math.max(0, rows - shownRows));
  return (
    <figure
      className="rounded-lg border border-border bg-neutral-50 p-3 sm:p-4"
      aria-label={`Room map — your seat is ${seatLabel}`}
      data-testid="seat-map"
    >
      <div className="mb-3 flex items-center gap-2">
        <span className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
          <DoorOpen size={12} aria-hidden="true" /> Door
        </span>
        <span className="flex-1 rounded bg-neutral-200/70 py-1.5 text-center text-[10px] font-semibold uppercase tracking-[0.2em] text-text-muted">
          Front / Board
        </span>
      </div>
      <div>
        <div
          className="mx-auto grid w-full gap-1 sm:gap-1.5"
          style={{ gridTemplateColumns: `1rem repeat(${cols}, minmax(0, 2.75rem))`, justifyContent: 'center' }}
        >
          {Array.from({ length: shownRows }).map((_, r) => {
            const row = rowStart + r;
            const mine = row === seat.row;
            return [
              <span
                key={`l${row}`}
                className={cn('flex items-center justify-center font-mono text-xs', mine ? 'font-bold text-primary-800' : 'text-text-subtle')}
              >
                {rowLetter(row)}
              </span>,
              ...Array.from({ length: cols }).map((__, c) => {
                const col = colStart + c;
                const isMine = mine && col === seat.col;
                return isMine ? (
                  <span
                    key={`${row}-${col}`}
                    className="relative flex h-8 items-center justify-center rounded bg-primary-900 text-[11px] font-semibold text-white ring-4 ring-primary-200 motion-safe:animate-pulse sm:h-9"
                    data-testid="my-seat"
                  >
                    You
                  </span>
                ) : (
                  <span key={`${row}-${col}`} className="h-8 rounded bg-neutral-200 sm:h-9" aria-hidden="true" />
                );
              }),
            ];
          })}
        </div>
      </div>
      {(rows > shownRows || columns > cols) && (
        <figcaption className="mt-2 text-center text-[11px] text-text-subtle">Showing the part of the room around your seat.</figcaption>
      )}
    </figure>
  );
}

export function SectionCard({
  title,
  subtitle,
  aside,
  children,
  className,
  testId,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <section className={cn('rounded-lg border border-border bg-surface p-4 sm:p-5', className)} data-testid={testId}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-text">{title}</h2>
          {subtitle && <p className="mt-0.5 text-sm text-text-muted">{subtitle}</p>}
        </div>
        {aside}
      </div>
      {children && <div className="mt-4">{children}</div>}
    </section>
  );
}
