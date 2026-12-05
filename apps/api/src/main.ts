import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { AppModule } from './app.module';
import { configureApp } from './app-setup';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: ['log', 'error', 'warn', 'debug'],
  });

  configureApp(app);

  // Phase 15 — QueueModule's BullMQ/Redis connections (and the relay's
  // polling interval) need their `onModuleDestroy`/`onApplicationShutdown`
  // hooks to actually run on a process signal (container stop/restart),
  // not just on an explicit `app.close()` call — this wires that up.
  app.enableShutdownHooks();

  const logger = new Logger('Bootstrap');
  const port = process.env.PORT ? Number(process.env.PORT) : 3000;

  await app.listen(port);
  logger.log(`Exam-Sync API listening on port ${port}`);
}

bootstrap();
