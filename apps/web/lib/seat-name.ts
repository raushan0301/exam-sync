/**
 * How a seat is named to people everywhere in the app: "Row 3 · Column 12" — row and column numbers counted from 1, front
 * row first, seats from the left when facing the board. The stored seat code ("C12": row letters + seat number) is an
 * internal id and is never shown on its own.
 */
export function seatName(rowIndex: number, colIndex: number): string {
  return `Row ${rowIndex + 1} · Column ${colIndex + 1}`;
}

/** Row/seat numbers (from 1) from a stored seat code like "C12" or "AA3"; null if it isn't one. */
export function seatNumbersFromLabel(label: string | null | undefined): { row: number; seat: number } | null {
  const match = label?.trim().match(/^([A-Za-z]+)(\d+)$/);
  if (!match) return null;
  let row = 0;
  for (const ch of match[1].toUpperCase()) row = row * 26 + (ch.charCodeAt(0) - 64);
  return { row, seat: Number(match[2]) };
}

/** "Row 3 · Column 12" for a stored seat code; anything that isn't a seat code is returned as it is. */
export function seatNameFromLabel(label: string): string;
export function seatNameFromLabel(label: string | null | undefined): string | null;
export function seatNameFromLabel(label: string | null | undefined): string | null {
  if (!label) return null;
  const n = seatNumbersFromLabel(label);
  return n ? `Row ${n.row} · Column ${n.seat}` : label;
}

/** Sorts seat codes front to back, then left to right ("B2" before "A10" would be wrong: A10 is row 1). */
export function compareSeatLabels(a: string, b: string): number {
  const x = seatNumbersFromLabel(a);
  const y = seatNumbersFromLabel(b);
  if (x && y) return x.row - y.row || x.seat - y.seat;
  return a.localeCompare(b, undefined, { numeric: true });
}

/** Seat for use inside a sentence: "row 3, column 12" (lower case, no dot); a non-code label as "seat X". */
export function seatPhraseFromLabel(label: string): string {
  const n = seatNumbersFromLabel(label);
  return n ? `row ${n.row}, column ${n.seat}` : `seat ${label}`;
}
