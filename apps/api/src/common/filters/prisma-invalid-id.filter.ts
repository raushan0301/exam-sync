import { ArgumentsHost, Catch, HttpStatus } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '@exam-sync/db';
import type { Response } from 'express';

/**
 * Turns Prisma's "inconsistent column data" error (P2023 — e.g. a route id
 * like `/faculty/assignments` that is not a UUID reaching a uuid column)
 * into `400 Bad Request` instead of a 500. Every other Prisma error keeps
 * Nest's default handling, so nothing else changes.
 */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaInvalidIdFilter extends BaseExceptionFilter {
  catch(exception: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost): void {
    if (exception.code !== 'P2023' || host.getType() !== 'http') {
      super.catch(exception, host);
      return;
    }
    const res = host.switchToHttp().getResponse<Response>();
    res.status(HttpStatus.BAD_REQUEST).json({
      statusCode: HttpStatus.BAD_REQUEST,
      message: 'Invalid id: expected a UUID.',
      error: 'Bad Request',
    });
  }
}
