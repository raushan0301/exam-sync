-- A quiz whose session was suspended (admin-approved) no longer shows as Approved.
ALTER TYPE "QuizStatus" ADD VALUE 'SUSPENDED';
ALTER TYPE "QuizApprovalAction" ADD VALUE 'SUSPENDED';
