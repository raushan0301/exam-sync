import { createHash } from 'crypto';
import { ExecutionContext, Injectable, Logger, SetMetadata } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Rate limiting that works on a campus network.
 *
 * Hundreds of students on university Wi-Fi usually reach the server from ONE public IP address (NAT), so a limit
 * keyed only by IP would lock a whole campus out at the start of an exam. Instead:
 *
 * - a signed-in caller is limited per ACCOUNT (`user:<id>`), wherever they connect from;
 * - POST /auth/login is limited per IP + email (brute force on one account; the 15-minute account lockout in
 *   LoginAttemptTrackerService still applies on top), and POST /auth/refresh per IP + refresh token;
 * - login and refresh also have a generous per-IP ceiling (`authIp`) so one machine can't spray every account;
 * - anything else without a signed-in user (health checks, scanners) is limited per IP.
 *
 * All numbers come from the environment (see `.env.example` and docs/DEPLOYMENT.md) so a university can tune them
 * without a code change. Counters live in each server process's memory: with several API processes the effective
 * limit is per process.
 */

const MINUTE = 60_000;

function positiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    new Logger('RateLimit').warn(`${name}="${raw}" is not a positive whole number — using ${fallback}.`);
    return fallback;
  }
  return n;
}

export interface RateLimits {
  perUserPerMinute: number;
  anonymousPerIpPerMinute: number;
  loginPerAccountPerMinute: number;
  refreshPerSessionPerMinute: number;
  authPerIpPerMinute: number;
}

/** Read on each call (cheap) so tests and restarts pick up the current environment. */
export function rateLimits(): RateLimits {
  return {
    perUserPerMinute: positiveInt('RATE_LIMIT_PER_USER_PER_MINUTE', 300),
    anonymousPerIpPerMinute: positiveInt('RATE_LIMIT_ANONYMOUS_PER_IP_PER_MINUTE', 100),
    loginPerAccountPerMinute: positiveInt('RATE_LIMIT_LOGIN_PER_ACCOUNT_PER_MINUTE', 10),
    refreshPerSessionPerMinute: positiveInt('RATE_LIMIT_REFRESH_PER_SESSION_PER_MINUTE', 10),
    authPerIpPerMinute: positiveInt('RATE_LIMIT_AUTH_PER_IP_PER_MINUTE', 1000),
  };
}

type Req = { ip?: string; user?: { id?: string }; body?: Record<string, unknown> };

const ipOf = (req: Req) => req.ip ?? 'unknown';
const digest = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32);

/** Tracker for POST /auth/login: the caller's IP plus the (normalised) email being tried. */
export function loginTracker(req: Req): string {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  return `ip:${ipOf(req)}|email:${email}`;
}

/** Tracker for POST /auth/refresh: the caller's IP plus a hash of the refresh token (one browser session). */
export function refreshTracker(req: Req): string {
  const token = typeof req.body?.refresh_token === 'string' ? req.body.refresh_token : '';
  return `ip:${ipOf(req)}|rt:${digest(token)}`;
}

/** Marks a route that gets the per-IP `authIp` ceiling (login, refresh). Every other route skips that throttler. */
export const AUTH_ENTRY = 'rateLimit:authEntry';
export const AuthEntry = () => SetMetadata(AUTH_ENTRY, true);
export const isAuthEntry = (context: ExecutionContext) => Reflect.getMetadata(AUTH_ENTRY, context.getHandler()) === true;

/** Default limit: per account when signed in, per IP otherwise. */
export function defaultLimit(context: ExecutionContext): number {
  const req = context.switchToHttp().getRequest<Req>();
  const limits = rateLimits();
  return req.user?.id ? limits.perUserPerMinute : limits.anonymousPerIpPerMinute;
}

export const RATE_LIMIT_TTL_MS = MINUTE;

/**
 * Must run AFTER JwtAuthGuard (see the APP_GUARD order in AuthModule) so `req.user` is already set for signed-in
 * callers.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Req): Promise<string> {
    return req.user?.id ? `user:${req.user.id}` : `ip:${ipOf(req)}`;
  }
}

/**
 * Express's `trust proxy` setting, from TRUST_PROXY. Behind a reverse proxy (nginx, a load balancer, Vercel) the
 * TCP connection comes from the proxy, so without this every user looks like the proxy's IP.
 *
 * - unset: 1 hop on Vercel (VERCEL=1), otherwise off (the API is reached directly);
 * - a number: how many proxies sit in front (nginx alone = 1);
 * - "true"/"false";
 * - anything else: passed through as Express's list of trusted addresses, e.g. "loopback" or "10.0.0.0/8, 127.0.0.1".
 *
 * Never set "true" when clients can reach the API directly: they could then fake X-Forwarded-For.
 */
export function trustProxySetting(env: NodeJS.ProcessEnv = process.env): boolean | number | string {
  const raw = env.TRUST_PROXY?.trim();
  if (!raw) return env.VERCEL === '1' ? 1 : false;
  if (/^\d+$/.test(raw)) return Number(raw);
  if (raw.toLowerCase() === 'true') return true;
  if (raw.toLowerCase() === 'false') return false;
  return raw;
}
