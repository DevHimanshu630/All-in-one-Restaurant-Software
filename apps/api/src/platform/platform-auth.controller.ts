import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Public } from '../auth/auth.decorators.js';
import { apiErrorSchema } from '../common/api-error.js';
import { ENV, type Env } from '../config/env.js';
import { PlatformAuthService } from './platform-auth.service.js';
import { CurrentPlatformUser, PlatformArea } from './platform.decorators.js';
import {
  type PlatformLoginInput,
  platformLoginInput,
  type PlatformMe,
  platformMeSchema,
  type PlatformVerifyInput,
  platformVerifyInput,
  type SetPasswordInput,
  setPasswordInput,
  tokenInput,
} from './platform.schemas.js';
import { PLATFORM_COOKIE, type PlatformAuth } from './platform.types.js';

@ApiTags('Platform: sign-in')
@Controller('platform/auth')
export class PlatformAuthController {
  constructor(
    private readonly auth: PlatformAuthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post('login')
  @Public()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Platform sign-in, step 1: email and password',
    description:
      'Sends a six-digit code to the email address. Nobody is signed in yet: finish with `verify`.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: z.object({ challengeId: z.uuid() }),
  })
  @ApiResponse({ status: 401, standardSchema: apiErrorSchema })
  login(
    @Body({ schema: platformLoginInput }) input: PlatformLoginInput,
  ): Promise<{ challengeId: string }> {
    return this.auth.login(input);
  }

  @Post('verify')
  @Public()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Platform sign-in, step 2: the code from the email',
    description: 'On success the session is returned in an HTTP-only cookie.',
  })
  @ApiResponse({ status: 200, standardSchema: platformMeSchema })
  @ApiResponse({ status: 401, standardSchema: apiErrorSchema })
  async verify(
    @Body({ schema: platformVerifyInput }) input: PlatformVerifyInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PlatformMe> {
    const signedIn = await this.auth.verify(input, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    res.cookie(PLATFORM_COOKIE, signedIn.token, {
      ...this.cookieOptions(),
      expires: signedIn.expiresAt,
    });
    res.setHeader('Cache-Control', 'no-store');
    return signedIn.user;
  }

  @Post('set-password/check')
  @Public()
  @HttpCode(200)
  @ApiOperation({ summary: 'Whose invitation or reset link this is' })
  @ApiResponse({
    status: 200,
    standardSchema: z.object({ name: z.string(), email: z.string() }),
  })
  @ApiResponse({ status: 400, standardSchema: apiErrorSchema })
  check(
    @Body({ schema: tokenInput }) input: { token: string },
  ): Promise<{ name: string; email: string }> {
    return this.auth.checkLink(input.token);
  }

  @Post('set-password')
  @Public()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Choose a password with an invitation or reset link',
    description: 'The link works once. Every open session of the person ends.',
  })
  @ApiResponse({ status: 204, description: 'Password stored. Sign in next.' })
  @ApiResponse({ status: 400, standardSchema: apiErrorSchema })
  setPassword(
    @Body({ schema: setPasswordInput }) input: SetPasswordInput,
  ): Promise<void> {
    return this.auth.setPassword(input);
  }

  @Get('me')
  @PlatformArea()
  @ApiOperation({ summary: 'The signed-in platform user and what they may do' })
  @ApiResponse({ status: 200, standardSchema: platformMeSchema })
  me(@CurrentPlatformUser() user: PlatformAuth): PlatformMe {
    return this.auth.me(user);
  }

  @Post('logout')
  @PlatformArea()
  @HttpCode(204)
  @ApiOperation({ summary: 'Sign out of the platform area on this device' })
  @ApiResponse({ status: 204, description: 'Signed out.' })
  async logout(
    @CurrentPlatformUser() user: PlatformAuth,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(user);
    res.clearCookie(PLATFORM_COOKIE, this.cookieOptions());
  }

  private cookieOptions() {
    return {
      httpOnly: true,
      // Stricter than the restaurant cookie: never sent when arriving from another site.
      sameSite: 'strict' as const,
      secure:
        this.env.NODE_ENV === 'production' || this.env.NODE_ENV === 'staging',
      path: '/',
    };
  }
}
