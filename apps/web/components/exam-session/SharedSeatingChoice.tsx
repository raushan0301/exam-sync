'use client';

import { Users } from 'lucide-react';
import { cn } from '@/components/ui';
import { formatTime } from '@/lib/format-time';
import type { SeatingStrategyName, SharedRoomPartner } from '@/lib/queries/types';

/** The chosen partner session, or OWN_CLASS to seat only this exam's students. */
export const OWN_CLASS = 'OWN';

export function partnerName(p: SharedRoomPartner): string {
  return p.facultyNames.join(' and ') || 'the other faculty';
}

/** What is chosen until the person picks: the first exam that can be seated together with this one. */
export function defaultSharedChoice(partners: SharedRoomPartner[]): string {
  return partners.find((p) => !p.blockedReason)?.examSessionId ?? OWN_CLASS;
}

/** Sequential does not mix two classes, so seating together falls back to Alternate Subject. */
export function strategyFor(choice: string, strategy: SeatingStrategyName): SeatingStrategyName {
  return choice !== OWN_CLASS && strategy === 'SEQUENTIAL' ? 'ALTERNATE_SUBJECT' : strategy;
}

/** What will happen to the other teacher's seating — said before the click. */
function consequence(p: SharedRoomPartner, severalShared: boolean): string {
  const who = partnerName(p);
  const mayMove = severalShared ? ' If one class is too big for this room, students of both classes may change between the rooms you share.' : '';
  if (p.mode === 'AROUND') return `${who} already finalized, so those seats stay where they are and your students are placed around them.`;
  if (p.planStatus === 'VALIDATED') return `${who} already has seating here. It will be arranged again, and ${who} will be told.${mayMove}`;
  return `Seats for both classes are made in one go, and ${who} will be told. Each of you still finalizes your own exam.${mayMove}`;
}

/**
 * In a room two exams share: seat both classes in one A, B, A, B pattern, or only this class in the seats left free.
 * Renders nothing when no other exam uses the room.
 */
export function SharedSeatingChoice({
  partners,
  value,
  onChange,
  name,
  disabled = false,
  severalShared = false,
}: {
  partners: SharedRoomPartner[];
  value: string;
  onChange: (value: string) => void;
  /** Unique radio group name. */
  name: string;
  disabled?: boolean;
  /** The two exams share other rooms too, so students may be evened out between them. */
  severalShared?: boolean;
}) {
  if (partners.length === 0) return null;
  const option = (id: string, title: string, text: string, off = false) => (
    <label
      key={id}
      className={cn(
        'flex items-start gap-2.5 rounded-lg border px-3 py-2.5',
        value === id ? 'border-primary-600 bg-primary-50 ring-1 ring-primary-600' : 'border-border bg-surface',
        off || disabled ? 'cursor-not-allowed opacity-70' : 'cursor-pointer hover:bg-neutral-50',
      )}
    >
      <input type="radio" name={name} value={id} checked={value === id} disabled={off || disabled} onChange={() => onChange(id)} className="mt-1 accent-primary-600" />
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-text">{title}</span>
        <span className="block text-xs text-text-muted">{text}</span>
      </span>
    </label>
  );
  return (
    <fieldset className="flex flex-col gap-2" data-testid="shared-seating-choice">
      <legend className="mb-2 flex items-start gap-2 text-xs text-text-muted">
        <Users size={14} className="mt-0.5 shrink-0 text-primary-800" aria-hidden="true" />
        <span>
          This room is shared with{' '}
          {partners
            .map((p) => `${p.quizTitles.join(', ')} (${partnerName(p)}, ${formatTime(p.startTime)}–${formatTime(p.endTime)}, ${p.students} students)`)
            .join(' and ')}
          .
        </span>
      </legend>
      {partners.map((p) =>
        option(
          p.examSessionId,
          p.mode === 'AROUND' ? `Alternate around ${partnerName(p)}'s class` : partners.length > 1 ? `Seat both classes together: ${p.quizTitles.join(', ')}` : 'Seat both classes together',
          p.blockedReason ?? consequence(p, severalShared),
          !!p.blockedReason,
        ),
      )}
      {option(OWN_CLASS, 'Seat only my class', 'Your students get the seats that are still free. The other class is not changed.')}
    </fieldset>
  );
}
