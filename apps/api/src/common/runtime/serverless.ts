/**
 * True when the API runs as a serverless function (Vercel sets `VERCEL=1`; `SERVERLESS=true` forces it elsewhere).
 * There the process only runs while a request is being handled, so nothing may rely on timers or standing
 * consumers: the two `@Interval` jobs are triggered by cron calls instead (`ScheduledJobsController`), and
 * reports are generated inside the request that asks for them instead of by the in-process BullMQ worker.
 */
export const isServerless = process.env.VERCEL === '1' || process.env.SERVERLESS === 'true';
