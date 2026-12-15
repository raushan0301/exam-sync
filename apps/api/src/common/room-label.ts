/**
 * One name for a room in messages, reports and the audit log. "B-107" when the number is plain digits. A number that
 * already carries letters ("A-101", "LT-1") stands on its own with the building in brackets, so it never reads as
 * "Academic Block A-A-101"; the brackets are dropped when the number already starts with the building. Same rule as the
 * web app's lib/room-labels.ts.
 */
export function roomLabel(room: { building: string; roomNumber: string }): string {
  const building = room.building.trim();
  const number = room.roomNumber.trim();
  if (!/[a-z]/i.test(number)) return `${building}-${number}`;
  return number.toLowerCase().startsWith(building.toLowerCase()) ? number : `${number} (${building})`;
}
