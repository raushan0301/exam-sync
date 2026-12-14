-- "Subject + Batch Mix" is removed. It used the same rules as "Alternate Subject" (papers apart first, batches second),
-- so plans made with it are relabelled ALTERNATE_SUBJECT; their seating is not touched.
UPDATE "seating_plans" SET "strategy" = 'ALTERNATE_SUBJECT' WHERE "strategy" = 'SUBJECT_BATCH_MIX';

ALTER TYPE "SeatingStrategy" RENAME TO "SeatingStrategy_old";
CREATE TYPE "SeatingStrategy" AS ENUM ('SEQUENTIAL', 'RANDOMIZED', 'ALTERNATE_SUBJECT', 'ALTERNATE_BATCH', 'ANTI_CHEATING');
ALTER TABLE "seating_plans"
  ALTER COLUMN "strategy" TYPE "SeatingStrategy" USING ("strategy"::text::"SeatingStrategy");
DROP TYPE "SeatingStrategy_old";
