-- When the faculty moved a rejected quiz to their History instead of fixing it. NULL = still waiting on them.
ALTER TABLE "quizzes" ADD COLUMN "archived_at" TIMESTAMP(3);
