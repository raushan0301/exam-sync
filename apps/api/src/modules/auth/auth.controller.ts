import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RefreshDto } from './dto/refresh.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { Public } from '../../common/auth/public.decorator';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthEntry, RATE_LIMIT_TTL_MS, loginTracker, rateLimits, refreshTracker } from '../../common/rate-limit/rate-limit';
import { AllowWhenPasswordChangeRequired } from '../../common/auth/allow-password-change-required.decorator';
import { AuthenticatedUser } from '../../common/auth/auth.types';

/**
 * Matches API_CONTRACT.md "Authentication" exactly:
 * POST /auth/login (none), POST /auth/refresh (refresh token),
 * POST /auth/logout (access token).
 */
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  // Per IP + email (not per IP alone: a campus shares one IP), plus the per-IP `authIp` ceiling. Repeated wrong
  // passwords also lock the account for 15 minutes (LoginAttemptTrackerService).
  @AuthEntry()
  @Throttle({ default: { limit: () => rateLimits().loginPerAccountPerMinute, ttl: RATE_LIMIT_TTL_MS, getTracker: loginTracker } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto.email, dto.password, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Public()
  // Per IP + refresh token (one browser session), plus the per-IP `authIp` ceiling.
  @AuthEntry()
  @Throttle({ default: { limit: () => rateLimits().refreshPerSessionPerMinute, ttl: RATE_LIMIT_TTL_MS, getTracker: refreshTracker } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Body() dto: RefreshDto, @Req() req: Request) {
    return this.authService.refresh(dto.refresh_token, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @AllowWhenPasswordChangeRequired()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@CurrentUser() user: AuthenticatedUser, @Req() req: Request): Promise<void> {
    await this.authService.logout(user.id, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @AllowWhenPasswordChangeRequired()
  @Post('change-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  async changePassword(
    @Body() dto: ChangePasswordDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<void> {
    await this.authService.changePassword(user.id, dto.current_password, dto.new_password, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }
}
