'use client';

import { Hourglass } from 'lucide-react';

/** Shown to the faculty while a submitted quiz is with someone else: hard to miss, and still for people who turned animations off. */
export function WaitingForReview({ title, detail }: { title: string; detail: string }) {
  return (
    <div
      role="status"
      className="flex items-center gap-4 rounded-xl border border-warning-border bg-warning-bg px-5 py-4 text-warning-text shadow-sm"
      data-testid="waiting-for-review"
    >
      <span className="relative flex h-11 w-11 shrink-0 items-center justify-center" aria-hidden="true">
        <span className="absolute inset-0 rounded-full bg-warning-border opacity-60 [animation-duration:2s] motion-safe:animate-ping" />
        <span className="relative flex h-11 w-11 items-center justify-center rounded-full bg-warning-text text-white">
          <Hourglass size={20} />
        </span>
      </span>
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2.5 text-lg font-semibold">
          {title}
          <span className="inline-flex items-end gap-1" aria-hidden="true">
            {[0, 150, 300].map((delay) => (
              <span key={delay} className="h-1.5 w-1.5 rounded-full bg-warning-text motion-safe:animate-bounce" style={{ animationDelay: `${delay}ms` }} />
            ))}
          </span>
        </p>
        <p className="mt-0.5 text-sm">{detail}</p>
      </div>
    </div>
  );
}
