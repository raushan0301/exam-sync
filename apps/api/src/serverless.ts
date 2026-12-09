import 'reflect-metadata';
import type { IncomingMessage, ServerResponse } from 'http';
import { Logger, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './app-setup';
import { NotificationRelayService } from './common/queue/notification-relay.service';
import { takeDeliveryRequest } from './common/queue/delivery-kick';

type RequestListener = (req: IncomingMessage, res: ServerResponse) => void;

/**
 * Serverless entry (Vercel, `apps/api/api/index.js`). Nest is started once per function instance and the same app
 * answers every later request that instance receives, so only a cold start pays the start-up cost. A failed start is
 * not cached, so the next request tries again.
 */
let server: Promise<{ app: INestApplication; listener: RequestListener }> | null = null;
const logger = new Logger('Serverless');

async function start() {
  const app = await NestFactory.create(AppModule, { logger: ['log', 'error', 'warn'] });
  configureApp(app);
  await app.init();
  return { app, listener: app.getHttpAdapter().getInstance() as RequestListener };
}

/**
 * Vercel's `waitUntil` (the same hook `@vercel/functions` uses): keeps the function alive for work started after the
 * response was sent. Undefined outside Vercel, where the promise simply runs on.
 */
function waitUntil(promise: Promise<unknown>): void {
  const ctx = (globalThis as Record<symbol, { get?: () => { waitUntil?: (p: Promise<unknown>) => void } } | undefined>)[
    Symbol.for('@vercel/request-context')
  ];
  ctx?.get?.()?.waitUntil?.(promise);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!server) {
    server = start().catch((err) => {
      server = null;
      throw err;
    });
  }
  const { app, listener } = await server;
  // There is no timer here to send queued notifications, so a request that queued some delivers them once its
  // response is out — the user never waits for it.
  res.once('finish', () => {
    if (!takeDeliveryRequest()) return;
    waitUntil(
      app
        .get(NotificationRelayService)
        .pollAndDispatch()
        .catch((err: Error) => logger.error(`Background notification delivery failed: ${err.message}`)),
    );
  });
  listener(req, res);
}
