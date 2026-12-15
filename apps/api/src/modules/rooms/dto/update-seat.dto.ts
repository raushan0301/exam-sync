import { IsBoolean, IsIn, IsOptional } from 'class-validator';

export const SEAT_INACTIVE_REASONS = ['DAMAGED', 'MAINTENANCE', 'RESERVED', 'OTHER'] as const;
export type SeatInactiveReasonName = (typeof SEAT_INACTIVE_REASONS)[number];

/** `PATCH /rooms/{id}/seats/{seatId}` — IMPLEMENTATION_PLAN.md Phase 11 test note: "individual seat disable." */
export class UpdateSeatDto {
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsBoolean()
  is_accessible?: boolean;

  /** Why the seat is out of use: sent when making it inactive, or to change the reason of an inactive seat. */
  @IsOptional()
  @IsIn(SEAT_INACTIVE_REASONS)
  inactive_reason?: SeatInactiveReasonName;
}
