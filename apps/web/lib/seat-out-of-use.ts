/** Why a seat is out of use — set by an admin on the room's seat map (`room_seats.inactive_reason`). */
export type SeatInactiveReason = 'DAMAGED' | 'MAINTENANCE' | 'RESERVED' | 'OTHER';

/** The choices offered when an admin takes a seat out of use, in display order. */
export const SEAT_INACTIVE_REASONS: { value: SeatInactiveReason; label: string }[] = [
  { value: 'DAMAGED', label: 'Damaged' },
  { value: 'MAINTENANCE', label: 'Under maintenance' },
  { value: 'RESERVED', label: 'Reserved' },
  { value: 'OTHER', label: 'Other' },
];

/** Short label shown on an out-of-use seat ("Damaged", "Maintenance", "Reserved"); no or other reason: "Inactive". */
export function outOfUseLabel(reason?: string | null): string {
  switch (reason) {
    case 'DAMAGED':
      return 'Damaged';
    case 'MAINTENANCE':
      return 'Maintenance';
    case 'RESERVED':
      return 'Reserved';
    default:
      return 'Inactive';
  }
}

/** "3 out of use (2 damaged, 1 maintenance)" for a room's seats; empty when every seat is in use. */
export function outOfUseSummary(seats: { isActive: boolean; inactiveReason?: string | null }[]): string {
  const off = seats.filter((s) => !s.isActive);
  if (off.length === 0) return '';
  const counts = new Map<string, number>();
  for (const s of off) {
    const label = outOfUseLabel(s.inactiveReason).toLowerCase();
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const parts = [...counts].map(([label, n]) => `${n} ${label}`);
  return `${off.length} out of use (${parts.join(', ')})`;
}
