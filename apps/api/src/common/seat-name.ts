/**
 * How a seat is named to people (reports, audit log): "Row 3 · Column 12" — row and column numbers from 1, front row
 * first, seats from the left facing the board. The stored code ("C12": row letters + seat number, see
 * RoomsService.rowLabel) stays the internal id. Same rule as the web app's lib/seat-name.ts.
 */
export function seatNameFromLabel(label: string | null | undefined): string {
  if (!label) return '';
  const match = label.trim().match(/^([A-Za-z]+)(\d+)$/);
  if (!match) return label;
  let row = 0;
  for (const ch of match[1].toUpperCase()) row = row * 26 + (ch.charCodeAt(0) - 64);
  return `Row ${row} · Column ${Number(match[2])}`;
}
