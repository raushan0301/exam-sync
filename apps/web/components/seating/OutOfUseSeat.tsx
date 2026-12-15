import { Ban } from 'lucide-react';
import { seatName } from '@/lib/seat-name';
import { outOfUseLabel } from '@/lib/seat-out-of-use';

/**
 * A seat that is out of use (damaged, under maintenance, reserved…), drawn as a hatched grey tile with the reason,
 * so nobody reads it as a free seat or a gap in the room. `compact` shows only the icon (small grids); the reason is
 * still in the tooltip and the accessible name.
 */
export function OutOfUseSeat({
  seat,
  compact = false,
  className = '',
}: {
  seat: { rowIndex: number; colIndex: number; inactiveReason?: string | null };
  compact?: boolean;
  className?: string;
}) {
  const label = outOfUseLabel(seat.inactiveReason);
  const name = seatName(seat.rowIndex, seat.colIndex);
  return (
    <div
      role="img"
      data-testid="seat-out-of-use"
      title={`${name} — out of use: ${label}`}
      aria-label={`${name}, out of use: ${label}`}
      className={`flex h-full w-full flex-col items-center justify-center gap-0.5 rounded-md border border-neutral-300 text-text-subtle ${className}`}
      style={{ backgroundImage: 'repeating-linear-gradient(135deg, #f3f4f6 0 6px, #e5e7eb 6px 12px)' }}
    >
      <Ban size={compact ? 12 : 13} aria-hidden="true" />
      {!compact && <span className="font-sans text-[10px] font-medium leading-none">{label}</span>}
    </div>
  );
}
