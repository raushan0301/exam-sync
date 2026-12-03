import { ArgumentsHost } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '@exam-sync/db';
import { PrismaInvalidIdFilter } from './prisma-invalid-id.filter';

function prismaError(code: string) {
  return new Prisma.PrismaClientKnownRequestError('Inconsistent column data: Error creating UUID', {
    code,
    clientVersion: 'test',
  });
}

function httpHost() {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const host = {
    getType: () => 'http',
    switchToHttp: () => ({ getResponse: () => res }),
  } as unknown as ArgumentsHost;
  return { host, res };
}

describe('PrismaInvalidIdFilter', () => {
  afterEach(() => jest.restoreAllMocks());

  it('answers 400 for a non-UUID id (P2023) instead of a 500', () => {
    const { host, res } = httpHost();
    new PrismaInvalidIdFilter().catch(prismaError('P2023'), host);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400, message: 'Invalid id: expected a UUID.' }));
  });

  it('leaves every other Prisma error to the default handler', () => {
    const base = jest.spyOn(BaseExceptionFilter.prototype, 'catch').mockImplementation(() => undefined);
    const { host, res } = httpHost();
    const err = prismaError('P2002');
    new PrismaInvalidIdFilter().catch(err, host);
    expect(base).toHaveBeenCalledWith(err, host);
    expect(res.status).not.toHaveBeenCalled();
  });
});
