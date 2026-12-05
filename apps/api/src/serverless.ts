import 'reflect-metadata';
import type { IncomingMessage, ServerResponse } from 'http';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './app-setup';

type RequestListener = (req: IncomingMessage, res: ServerResponse) => void;

/**
 * Serverless entry (Vercel, `apps/api/api/index.js`). Nest is started once per function instance and the same app
 * answers every later request that instance receives, so only a cold start pays the start-up cost. A failed start is
 * not cached, so the next request tries again.
 */
let server: Promise<RequestListener> | null = null;

async function start(): Promise<RequestListener> {
  const app = await NestFactory.create(AppModule, { logger: ['log', 'error', 'warn'] });
  configureApp(app);
  await app.init();
  return app.getHttpAdapter().getInstance() as RequestListener;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!server) {
    server = start().catch((err) => {
      server = null;
      throw err;
    });
  }
  const listener = await server;
  listener(req, res);
}
