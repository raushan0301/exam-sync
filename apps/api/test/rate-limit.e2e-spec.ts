// Re-enable real rate limiting for this file only (env-e2e.ts's setupFiles
// disable it by default for every other e2e spec — see that file). This
// line runs at module-evaluation time, before beforeAll/Nest bootstrap,
// which is early enough for ConfigService to pick it up.
process.env.DISABLE_RATE_LIMIT_FOR_TESTS = 'false';
// Behind one trusted proxy (as on Vercel or nginx), so each test can act as a different client IP with
// X-Forwarded-For. Small limits keep the tests quick; the others use their defaults.
process.env.TRUST_PROXY = '1';
process.env.RATE_LIMIT_PER_USER_PER_MINUTE = '20';
process.env.RATE_LIMIT_AUTH_PER_IP_PER_MINUTE = '15';

import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import * as argon2 from 'argon2';
import { AppModule } from '../src/app.module';
import { configureTrustProxy } from '../src/app-setup';
import { PrismaService } from '../src/common/prisma/prisma.service';

describe('Login rate limiting / brute-force protection (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const email = 'e2e-ratelimit@test.local';
  const password = 'CorrectHorseBatteryStaple1!';

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    configureTrustProxy(app); // as main.ts/serverless.ts do via configureApp
    await app.init();

    prisma = app.get(PrismaService);
    await prisma.user.deleteMany({ where: { email } }).catch(() => undefined);
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    await prisma.user.upsert({ where: { email }, create: { email, passwordHash, isActive: true }, update: { passwordHash, isActive: true } });
  });

  afterAll(async () => {
    await prisma.authAuditEvent.deleteMany({ where: { email } });
    await prisma.user.deleteMany({ where: { email } }).catch(() => undefined);
    await app.close();
  });

  it('limits login per IP + email: the 11th try for one account in a minute gets 429', async () => {
    const server = app.getHttpServer();
    const ip = '203.0.113.10';

    // 10 tries are allowed per account per minute. After 5 wrong passwords the account itself is locked (403).
    for (let i = 0; i < 10; i++) {
      const res = await request(server).post('/auth/login').set('X-Forwarded-For', ip).send({ email, password: 'wrong-on-purpose' });
      expect([401, 403]).toContain(res.status);
    }

    const eleventh = await request(server).post('/auth/login').set('X-Forwarded-For', ip).send({ email, password: 'wrong-on-purpose' });
    expect(eleventh.status).toBe(429);

    // A classmate on the same campus IP is NOT blocked by someone else's attempts.
    const classmate = await request(server)
      .post('/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email: 'someone-else@test.local', password: 'whatever-1' });
    expect(classmate.status).toBe(401);

    // Email case and spaces don't give an attacker a fresh allowance.
    const variant = await request(server).post('/auth/login').set('X-Forwarded-For', ip).send({ email: `  ${email.toUpperCase()} `, password: 'x' });
    expect(variant.status).toBe(429);
  });

  it('caps login per IP across all accounts (spraying many accounts from one machine)', async () => {
    const server = app.getHttpServer();
    const ip = '203.0.113.20';

    for (let i = 0; i < 15; i++) {
      const res = await request(server).post('/auth/login').set('X-Forwarded-For', ip).send({ email: `spray-${i}@test.local`, password: 'whatever-1' });
      expect(res.status).toBe(401);
    }
    const sixteenth = await request(server).post('/auth/login').set('X-Forwarded-For', ip).send({ email: 'spray-x@test.local', password: 'whatever-1' });
    expect(sixteenth.status).toBe(429);

    // Another IP is unaffected.
    const other = await request(server).post('/auth/login').set('X-Forwarded-For', '203.0.113.21').send({ email: 'spray-x@test.local', password: 'whatever-1' });
    expect(other.status).toBe(401);
  });

  it('limits signed-in users per ACCOUNT, so users sharing one IP do not use up each other\'s allowance', async () => {
    const server = app.getHttpServer();
    const campusIp = '203.0.113.30';
    const email2 = 'e2e-ratelimit-1@test.local';
    const otherEmail = 'e2e-ratelimit-2@test.local';
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    for (const e of [email2, otherEmail]) {
      await prisma.user.upsert({ where: { email: e }, create: { email: e, passwordHash, isActive: true }, update: { passwordHash, isActive: true } });
    }

    const login = async (who: string, ip: string) =>
      (await request(server).post('/auth/login').set('X-Forwarded-For', ip).send({ email: who, password }).expect(200)).body.access_token as string;
    const first = await login(email2, '203.0.113.31');
    const second = await login(otherEmail, '203.0.113.32');

    // Same campus IP for both. The first user uses their full 20/minute...
    for (let i = 0; i < 20; i++) {
      await request(server).get('/users/me').set('X-Forwarded-For', campusIp).set('Authorization', `Bearer ${first}`).expect(200);
    }
    await request(server).get('/users/me').set('X-Forwarded-For', campusIp).set('Authorization', `Bearer ${first}`).expect(429);
    // ...and it still counts when they move to another IP (it is their account's allowance).
    await request(server).get('/users/me').set('X-Forwarded-For', '198.51.100.7').set('Authorization', `Bearer ${first}`).expect(429);

    // The second user on the same IP is unaffected.
    await request(server).get('/users/me').set('X-Forwarded-For', campusIp).set('Authorization', `Bearer ${second}`).expect(200);

    // No token: still 401 (authentication runs first), not a rate-limit answer.
    await request(server).get('/users/me').set('X-Forwarded-For', campusIp).expect(401);

    for (const e of [email2, otherEmail]) {
      await prisma.authAuditEvent.deleteMany({ where: { email: e } });
      await prisma.refreshToken.deleteMany({ where: { user: { email: e } } });
      await prisma.user.deleteMany({ where: { email: e } });
    }
  });
});
