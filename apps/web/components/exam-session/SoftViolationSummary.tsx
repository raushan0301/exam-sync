'use client';

import { AlertTriangle, ChevronDown } from 'lucide-react';
import { seatName } from '@/lib/seat-name';
import type { StoredSeatingStrategyName } from '@/lib/queries/types';

type Kind = 'SUBJECT_ADJACENCY' | 'QUIZ_ADJACENCY' | 'BATCH_ADJACENCY' | 'ROLL_ADJACENCY';

const KIND_LABEL: Record<Kind, string> = {
  SUBJECT_ADJACENCY: 'Same subject',
  QUIZ_ADJACENCY: 'Same quiz',
  BATCH_ADJACENCY: 'Same batch',
  ROLL_ADJACENCY: 'Close roll no.',
};
const KIND_ORDER: Kind[] = ['SUBJECT_ADJACENCY', 'QUIZ_ADJACENCY', 'BATCH_ADJACENCY', 'ROLL_ADJACENCY'];

/** Strategies that put same-group students next to each other on purpose — the summary says so instead of alarming. */
const EXPECTED_BY_STRATEGY: Partial<Record<StoredSeatingStrategyName, string>> = {
  SEQUENTIAL:
    'Expected with Sequential: students sit in roll-number order, so neighbours usually share a subject and batch. Choose Alternate Subject or Alternate Batch to separate them.',
  ALTERNATE_BATCH: 'Alternate Batch separates batches first, so neighbours may still share a subject.',
};

interface Pair {
  key: string;
  a: { row: number; col: number } | null;
  b: { row: number; col: number } | null;
  kinds: Set<Kind>;
}

/**
 * Soft-constraint result as a short summary: how many neighbour pairs share something, a count per kind, and the
 * pairs themselves (one row each, with tags) behind a "Show the pairs" toggle — instead of one sentence per kind per
 * pair, which buried the panel.
 */
export function SoftViolationSummary({
  violations,
  seats,
  strategy,
}: {
  violations: unknown[];
  seats: { id: string; rowIndex: number; colIndex: number }[];
  strategy: StoredSeatingStrategyName;
}) {
  const position = new Map(seats.map((s) => [s.id, { row: s.rowIndex, col: s.colIndex }]));
  const pairs = new Map<string, Pair>();
  const counts = new Map<Kind, number>();
  for (const v of violations) {
    const { type, seatIdA, seatIdB } = (v ?? {}) as { type?: string; seatIdA?: string; seatIdB?: string };
    if (!type || !(type in KIND_LABEL) || !seatIdA || !seatIdB) continue;
    const kind = type as Kind;
    const key = `${seatIdA}|${seatIdB}`;
    const pair = pairs.get(key) ?? { key, a: position.get(seatIdA) ?? null, b: position.get(seatIdB) ?? null, kinds: new Set<Kind>() };
    if (!pair.kinds.has(kind)) counts.set(kind, (counts.get(kind) ?? 0) + 1);
    pair.kinds.add(kind);
    pairs.set(key, pair);
  }
  const list = [...pairs.values()].sort(
    (x, y) => (x.a?.row ?? 0) - (y.a?.row ?? 0) || (x.a?.col ?? 0) - (y.a?.col ?? 0) || (x.b?.row ?? 0) - (y.b?.row ?? 0),
  );
  const expected = EXPECTED_BY_STRATEGY[strategy];
  const name = (p: { row: number; col: number } | null) => (p ? seatName(p.row, p.col) : 'a seat');

  return (
    <div className="flex flex-col gap-2 rounded-md border border-warning-border bg-warning-bg px-3 py-2.5 text-xs text-warning-text" data-testid="soft-violations">
      <p className="flex items-center gap-1.5 font-semibold">
        <AlertTriangle size={14} aria-hidden="true" />
        {list.length} neighbour pair{list.length === 1 ? '' : 's'} share{list.length === 1 ? 's' : ''} something
      </p>
      <ul className="flex flex-wrap gap-1.5" aria-label="By kind">
        {KIND_ORDER.filter((k) => counts.has(k)).map((k) => (
          <li key={k} className="rounded-full border border-warning-border bg-surface px-2 py-0.5 font-medium text-text">
            {KIND_LABEL[k]} <span className="tabular-nums text-text-muted">{counts.get(k)}</span>
          </li>
        ))}
      </ul>
      {expected && <p className="text-text-muted">{expected}</p>}
      {list.length > 0 && (
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-1 font-medium text-text hover:underline">
            <ChevronDown size={14} className="transition group-open:rotate-180" aria-hidden="true" />
            Show the {list.length} pair{list.length === 1 ? '' : 's'}
          </summary>
          <ul className="mt-2 max-h-56 divide-y divide-warning-border/60 overflow-y-auto rounded border border-warning-border bg-surface">
            {list.map((p) => (
              <li key={p.key} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-2 py-1.5 text-text">
                <span className="whitespace-nowrap">
                  {name(p.a)} <span className="text-text-subtle">&amp;</span> {name(p.b)}
                </span>
                <span className="flex flex-wrap gap-1">
                  {KIND_ORDER.filter((k) => p.kinds.has(k)).map((k) => (
                    <span key={k} className="rounded bg-warning-bg px-1.5 py-px text-[11px] text-warning-text">
                      {KIND_LABEL[k].replace('Same ', '')}
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
