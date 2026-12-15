import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { queryCountEnabled, queryCountMiddleware } from './common/diagnostics/query-count';
import { trustProxySetting } from './common/rate-limit/rate-limit';

/**
 * Who is the real client? Behind a reverse proxy every request arrives from the proxy, so rate limits, audit logs and
 * login records would all see one IP. TRUST_PROXY (see common/rate-limit) tells Express how many proxies to trust.
 * If it is off but requests carry X-Forwarded-For, warn once: the API is probably behind a proxy that isn't trusted.
 */
export function configureTrustProxy(app: INestApplication): void {
  const setting = trustProxySetting();
  const express = (app as NestExpressApplication).getHttpAdapter().getInstance() as { set: (k: string, v: unknown) => void };
  express.set('trust proxy', setting);
  if (setting === false) {
    let warned = false;
    app.use((req: { headers: Record<string, unknown> }, _res: unknown, next: () => void) => {
      if (!warned && req.headers['x-forwarded-for']) {
        warned = true;
        new Logger('TrustProxy').warn(
          'Requests carry X-Forwarded-For but TRUST_PROXY is not set, so every user looks like the proxy\'s IP. Set TRUST_PROXY=1 behind one reverse proxy (e.g. nginx).',
        );
      }
      next();
    });
  }
}

/**
 * JSON bodies up to 1 MB. Express's 100 KB default refuses a full bulk request before validation sees it: the bulk
 * endpoints take up to 1,000 rows (~170 KB for enrollments). The row caps on each DTO stay the real limit.
 */
export function configureBodyLimits(app: INestApplication): void {
  (app as NestExpressApplication).useBodyParser('json', { limit: '1mb' });
}

/** Middleware, CORS and validation shared by the long-running server (`main.ts`) and the serverless entry (`serverless.ts`). */
export function configureApp(app: INestApplication): void {
  // Security headers (Phase 22 hardening). This is a pure JSON API with no
  // HTML views of its own, so:
  //  - `contentSecurityPolicy` is disabled — helmet's default CSP is
  //    designed for HTML-serving apps (script-src/style-src directives
  //    etc.) and has nothing meaningful to restrict here; a default CSP
  //    would just be dead weight, not a real protection, for a JSON API.
  //  - `crossOriginResourcePolicy` is set to `cross-origin` rather than
  //    helmet's default `same-origin`: this API is deliberately called
  //    cross-origin by apps/web (see the CORS config immediately below),
  //    and the default CORP value would have browsers block those
  //    legitimate cross-origin JSON responses via `no-cors`/opaque
  //    response blocking — CORS above is the actual access-control layer,
  //    CORP here must not fight it.
  // Everything else (X-Content-Type-Options: nosniff, X-Frame-Options,
  // Strict-Transport-Security, X-DNS-Prefetch-Control, etc.) stays at
  // helmet's sensible defaults.
  configureBodyLimits(app);
  configureTrustProxy(app);
  if (queryCountEnabled) app.use(queryCountMiddleware);
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );


  // CORS — Phase 2 is the first phase with a real browser client
  // (apps/web) calling this API cross-origin (different port in dev,
  // different origin in production). Restricted to an explicit allowlist,
  // never a wildcard, since requests carry a bearer token.
  app.enableCors({
    origin: (process.env.CORS_ALLOWED_ORIGINS ?? 'http://localhost:3001').split(','),
    credentials: false, // bearer-token auth, not cookies — no credentials mode needed
    // Response headers are otherwise invisible to cross-origin JS (the CORS
    // "safelist" is tiny by default and doesn't include this one) — without
    // it, `GET /report-jobs/{id}/download`'s `Content-Disposition` header
    // reads back as null in the browser even though curl/Postman see it
    // fine, and apps/web's `downloadReportJob` silently falls back to a
    // meaningless `report-${jobId}` filename.
    exposedHeaders: ['Content-Disposition'],
    // Every call carries an Authorization header, so browsers send an OPTIONS "preflight" before it — a full extra
    // round trip to the API. Letting them remember the answer (browsers cap this at 2 h) removes it from almost every click.
    maxAge: 7200,
  });

  // Input validation at the API boundary (ARCHITECTURE.md §AG) — every DTO
  // decorated with class-validator is enforced here, application-wide, not
  // per-controller. `whitelist` strips unknown fields; `forbidNonWhitelisted`
  // rejects a request that sent them, rather than silently dropping data the
  // caller thought was being used.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}
