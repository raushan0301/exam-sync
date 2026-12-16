'use client';

import type { ReactNode } from 'react';
import { Ban, CheckCircle2, CircleDot, Clock3, Hourglass, Smile, MinusCircle, Presentation, XCircle } from 'lucide-react';
import { cn } from '@/components/ui/utils';
import { attendanceResult, dateBlock, type StudentExamState } from '@/lib/student-exams';
import { seatName } from '@/lib/seat-name';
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
        'flex h-12 w-14 shrink-0 flex-col items-center justify-center rounded-md tabular-nums leading-none',
        tone === 'danger' ? 'bg-danger-bg text-danger-text' : 'bg-neutral-100 text-text',
      )}
      aria-hidden="true"
    >
      <span className="text-base font-semibold">{day}</span>
      <span className="mt-0.5 text-2xs font-semibold tracking-wide">{month}</span>
    </span>
  );
}

/**
 * The small room map, seen from above: the board along the front, column numbers across the top, row numbers down the
 * left, one flat desk per seat. The student's row and column are tinted (a crosshair) and their desk is solid with a
 * pin. Big rooms are capped so the map stays readable on a phone (the student's row and column always show).
 */
export function SeatMap({
  rows,
  columns,
  seat,
}: {
  rows: number;
  columns: number;
  seat: { row: number; col: number };
}) {
  const cols = Math.max(1, Math.min(columns, 12));
  const colStart = Math.min(Math.max(0, seat.col - Math.floor(cols / 2)), Math.max(0, columns - cols));
  const shownRows = Math.max(1, Math.min(rows, 10));
  const rowStart = Math.min(Math.max(0, seat.row - Math.floor(shownRows / 2)), Math.max(0, rows - shownRows));
  const name = seatName(seat.row, seat.col);
  const grid = { gridTemplateColumns: `1.75rem repeat(${cols}, minmax(0, 2.75rem))`, justifyContent: 'center' } as const;
  return (
    <figure className="rounded-xl border border-border bg-surface p-3 sm:p-4" aria-label={`Room map — your seat is ${name}`} data-testid="seat-map">
      <BoardLine />
      <div className="mx-auto mt-3 grid w-full" style={grid}>
        <span aria-hidden="true" />
        {Array.from({ length: cols }).map((_, c) => {
          const mineCol = colStart + c === seat.col;
          return (
            <span
              key={`c${c}`}
              className={cn(
                'rounded-t-md pt-0.5 text-center text-xs tabular-nums',
                mineCol ? 'bg-primary-50 font-semibold text-primary-800' : 'text-text-subtle',
              )}
              aria-hidden="true"
            >
              {colStart + c + 1}
            </span>
          );
        })}
        {Array.from({ length: shownRows }).flatMap((_, r) => {
          const row = rowStart + r;
          const myRow = row === seat.row;
          return [
            <span
              key={`l${row}`}
              className={cn(
                'flex items-center justify-center rounded-l-md text-xs tabular-nums',
                myRow ? 'bg-primary-50 font-semibold text-primary-800' : 'text-text-subtle',
              )}
              aria-hidden="true"
            >
              {row + 1}
            </span>,
            ...Array.from({ length: cols }).map((__, c) => {
              const col = colStart + c;
              const mine = myRow && col === seat.col;
              const band = myRow || col === seat.col;
              return (
                <span key={`${row}-${col}`} className={cn('p-1', band && 'bg-primary-50')} data-testid={mine ? 'my-seat' : undefined}>
                  {mine ? (
                    <span className="flex h-7 items-center justify-center rounded-md bg-primary-700 text-white shadow-sm ring-2 ring-primary-300 sm:h-8" aria-hidden="true">
                      <Smile size={15} strokeWidth={2.5} />
                    </span>
                  ) : (
                    <span className="block h-7 rounded-md border border-neutral-200 bg-neutral-100 sm:h-8" aria-hidden="true" />
                  )}
                </span>
              );
            }),
          ];
        })}
      </div>
      <figcaption className="mt-3 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-xs text-text-muted">
        <span className="flex items-center gap-1.5">
          <span className="flex h-4 w-4 items-center justify-center rounded bg-primary-700 text-white" aria-hidden="true">
            <Smile size={10} strokeWidth={3} />
          </span>
          You · {name}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-4 w-4 rounded border border-neutral-200 bg-neutral-100" aria-hidden="true" />
          Other desks
        </span>
        {(rows > shownRows || columns > cols) && <span className="w-full text-center text-text-subtle">Showing the part of the room around your seat.</span>}
      </figcaption>
    </figure>
  );
}

/** The front of the room: a thin board line with a small label — shared by the seat maps. */
export function BoardLine({ hint }: { hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-1" aria-hidden="true">
      <span className="flex items-center gap-1 text-2xs font-medium uppercase tracking-wide text-text-subtle">
        <Presentation size={12} /> Board{hint ? <span className="normal-case tracking-normal"> · {hint}</span> : null}
      </span>
      <span className="h-1.5 w-full max-w-sm rounded-full bg-primary-200" />
    </div>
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
    <section className={cn('rounded-xl border border-border bg-surface p-5 shadow-card sm:p-6', className)} data-testid={testId}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-text">{title}</h2>
          {subtitle && <p className="mt-0.5 text-sm text-text-muted">{subtitle}</p>}
        </div>
        {aside}
      </div>
      {children && <div className="mt-4">{children}</div>}
    </section>
  );
}
