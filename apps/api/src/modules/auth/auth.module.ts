import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppThrottlerGuard, RATE_LIMIT_TTL_MS, defaultLimit, isAuthEntry, rateLimits } from '../../common/rate-limit/rate-limit';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PasswordService } from './password.service';
import { AuthAuditService } from './auth-audit.service';
import { LoginAttemptTrackerService } from './login-attempt-tracker.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { RolesGuard } from '../../common/auth/roles.guard';

/**
 * AuthModule — Phase 1 (replaces the Phase 0 empty skeleton).
 *
 * Owns: users, roles, permissions, user_roles, role_permissions,
 * refresh_tokens, auth_audit_events (ARCHITECTURE.md §AC) and the
 * /auth/* + /users/* routes (API_CONTRACT.md).
 *
 * Registers JwtAuthGuard and RolesGuard as global APP_GUARDs — every route
 * in the application requires authentication by default from this point
 * on, unless explicitly marked @Public() (AGENT_DEVELOPMENT_RULES.md rule
 * 5: never bypass authorization; the safe default is "requires auth").
 * AppThrottlerGuard is also global (registered after JwtAuthGuard): signed-in
 * callers are limited per account, anonymous ones per IP, and /auth/login +
 * /auth/refresh per IP + account/session with a per-IP ceiling — see
 * common/rate-limit for why (a campus shares one public IP).
 */
@Module({
  imports: [
    JwtModule.register({}),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const testsDisableRateLimit = () => config.get<boolean>('security.disableRateLimitForTests') === true;
        return {
          throttlers: [
            // Per account when signed in, per IP otherwise (common/rate-limit). /auth/login and /auth/refresh override
            // the limit and key via @Throttle() in AuthController.
            { name: 'default', ttl: RATE_LIMIT_TTL_MS, limit: defaultLimit },
            // Per-IP ceiling on login/refresh only — high enough for a whole campus behind one IP, low enough to stop one
            // machine trying every account.
            {
              name: 'authIp',
              ttl: RATE_LIMIT_TTL_MS,
              limit: () => rateLimits().authPerIpPerMinute,
              // Its own skipIf replaces the shared one below, so it repeats the tests switch.
              skipIf: (context) => testsDisableRateLimit() || !isAuthEntry(context),
            },
          ],
          // See AppConfig.security.disableRateLimitForTests — never set outside
          // the e2e test harness; production/dev always keep rate limiting on.
          skipIf: testsDisableRateLimit,
        };
      },
    }),
  ],
  controllers: [AuthController, UsersController],
  providers: [
    AuthService,
    PasswordService,
    AuthAuditService,
    LoginAttemptTrackerService,
    UsersService,
    // Order matters: JwtAuthGuard first sets req.user, so AppThrottlerGuard can limit signed-in callers per account
    // (not per IP — a campus shares one IP).
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  // PasswordService exported starting Phase 3: student account provisioning
  // (students.service.ts) needs to hash a generated temporary password
  // through the exact same, single hashing implementation as login —
  // never a second, ad hoc hashing call site.
  exports: [AuthService, PasswordService],
})
export class AuthModule {}
