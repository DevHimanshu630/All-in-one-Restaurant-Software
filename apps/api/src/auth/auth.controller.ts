import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { API_ERROR_EXAMPLE, apiErrorSchema } from '../common/api-error.js';
import { ENV, type Env } from '../config/env.js';
import {
  AllowedBeforePasswordChange,
  CurrentAuth,
  Public,
} from './auth.decorators.js';
import {
  type ChangePasswordInput,
  changePasswordSchema,
  type ForgotPasswordInput,
  forgotPasswordSchema,
  type ResetPasswordInput,
  resetPasswordSchema,
  type TokenInput,
  tokenSchema,
  type LoginInput,
  loginSchema,
  SESSION_USER_EXAMPLE,
  type SessionUser,
  sessionUserSchema,
  type SignupInput,
  signupSchema,
} from './auth.schemas.js';
import { AuthService, type ClientInfo, type SignedIn } from './auth.service.js';
import { type AuthContext, SESSION_COOKIE } from './auth.types.js';
import { RecoveryService } from './recovery.service.js';
import {
  SESSION_EXAMPLE,
  type SessionInfo,
  sessionListSchema,
  SessionsService,
} from './sessions.service.js';
import { AllowedWhenReadOnly } from '../subscriptions/subscription.decorators.js';

const sessionIdSchema = z.uuid({ error: 'Invalid session id.' });

function clientInfo(req: Request): ClientInfo {
  return { ip: req.ip, userAgent: req.header('user-agent')?.slice(0, 300) };
}

@ApiTags('Authentication')
@Controller('auth')
// Signing in and out, and changing a password, work whatever the subscription.
@AllowedWhenReadOnly()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly recovery: RecoveryService,
    private readonly sessions: SessionsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @Post('signup')
  @ApiOperation({
    summary: 'Create a restaurant and its owner account',
    description:
      'Creates the restaurant (tenant) and the owner in one step and signs the owner in. The session is returned in an HTTP-only cookie.',
  })
  @ApiResponse({
    status: 201,
    description: 'Account created and signed in.',
    standardSchema: sessionUserSchema,
    example: SESSION_USER_EXAMPLE,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid input, with one entry per field.',
    standardSchema: apiErrorSchema,
    example: API_ERROR_EXAMPLE,
  })
  @ApiResponse({
    status: 409,
    description: 'The email or mobile number is already registered.',
    standardSchema: apiErrorSchema,
  })
  async signup(
    @Body({ schema: signupSchema }) body: SignupInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionUser> {
    const signedIn = await this.auth.signup(body, clientInfo(req));
    // The account exists either way; a mail problem must not fail sign-up.
    await this.recovery
      .sendVerification(signedIn.session.user.id, { enforceLimit: false })
      .catch(() => undefined);
    return this.startSession(res, signedIn);
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Sign in with email or mobile number and password',
    description:
      'The same error is returned for an unknown account and a wrong password.',
  })
  @ApiResponse({
    status: 200,
    description: 'Signed in.',
    standardSchema: sessionUserSchema,
    example: SESSION_USER_EXAMPLE,
  })
  @ApiResponse({
    status: 401,
    description: 'Wrong email, mobile number or password.',
    standardSchema: apiErrorSchema,
  })
  @ApiResponse({
    status: 403,
    description: 'The user or the restaurant is not active.',
    standardSchema: apiErrorSchema,
  })
  @ApiResponse({
    status: 429,
    description: 'Too many wrong attempts; sign-in is paused for 15 minutes.',
    standardSchema: apiErrorSchema,
  })
  async login(
    @Body({ schema: loginSchema }) body: LoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionUser> {
    return this.startSession(res, await this.auth.login(body, clientInfo(req)));
  }

  @Post('logout')
  @AllowedBeforePasswordChange()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Sign out on this device',
    description: 'Other devices of the same user stay signed in.',
  })
  @ApiResponse({ status: 204, description: 'Signed out.' })
  async logout(
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(auth, clientInfo(req));
    res.clearCookie(SESSION_COOKIE, this.cookieOptions());
  }

  @Get('me')
  @AllowedBeforePasswordChange()
  @ApiOperation({
    summary: 'The signed-in user, their restaurant and what they may do',
  })
  @ApiResponse({
    status: 200,
    standardSchema: sessionUserSchema,
    example: SESSION_USER_EXAMPLE,
  })
  @ApiResponse({
    status: 401,
    description: 'Not signed in.',
    standardSchema: apiErrorSchema,
  })
  me(@CurrentAuth() auth: AuthContext): Promise<SessionUser> {
    return this.auth.currentUser(auth);
  }

  @Post('change-password')
  @AllowedBeforePasswordChange()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Change your own password',
    description:
      'Also used by staff to replace the temporary password they were given. Signs the user out on all other devices.',
  })
  @ApiResponse({ status: 204, description: 'Password changed.' })
  @ApiResponse({
    status: 400,
    description: 'Wrong current password, or the new one breaks a rule.',
    standardSchema: apiErrorSchema,
    example: API_ERROR_EXAMPLE,
  })
  async changePassword(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: changePasswordSchema }) body: ChangePasswordInput,
    @Req() req: Request,
  ): Promise<void> {
    await this.auth.changePassword(auth, body, clientInfo(req));
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Ask for a password reset link by email',
    description:
      'Always answers 202, whether or not the email is registered, so the reply cannot be used to find out which emails have accounts. At most 3 emails per account in 15 minutes.',
  })
  @ApiResponse({
    status: 202,
    description: 'If the email is registered, a link was sent.',
  })
  async forgotPassword(
    @Body({ schema: forgotPasswordSchema }) body: ForgotPasswordInput,
    @Req() req: Request,
  ): Promise<void> {
    await this.recovery.requestPasswordReset(body.email, clientInfo(req));
  }

  @Public()
  @Post('reset-password/check')
  @HttpCode(204)
  @ApiOperation({ summary: 'Check whether a reset link still works' })
  @ApiResponse({ status: 204, description: 'The link works.' })
  @ApiResponse({
    status: 400,
    description: 'The link has expired or was already used.',
    standardSchema: apiErrorSchema,
  })
  async checkResetToken(
    @Body({ schema: tokenSchema }) body: TokenInput,
  ): Promise<void> {
    await this.recovery.checkResetToken(body.token);
  }

  @Public()
  @Post('reset-password')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Set a new password from a reset link',
    description:
      'The link works once. All sessions of the user are ended and a confirmation email is sent.',
  })
  @ApiResponse({ status: 204, description: 'Password changed.' })
  @ApiResponse({
    status: 400,
    description: 'The link is not valid, or the password breaks a rule.',
    standardSchema: apiErrorSchema,
    example: API_ERROR_EXAMPLE,
  })
  async resetPassword(
    @Body({ schema: resetPasswordSchema }) body: ResetPasswordInput,
    @Req() req: Request,
  ): Promise<void> {
    await this.recovery.resetPassword(
      body.token,
      body.newPassword,
      clientInfo(req),
    );
  }

  @Public()
  @Post('verify-email')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Confirm an email address from the emailed link',
    description: 'The link works once and needs no sign-in.',
  })
  @ApiResponse({ status: 204, description: 'Email confirmed.' })
  @ApiResponse({
    status: 400,
    description: 'The link has expired or was already used.',
    standardSchema: apiErrorSchema,
  })
  async verifyEmail(
    @Body({ schema: tokenSchema }) body: TokenInput,
    @Req() req: Request,
  ): Promise<void> {
    await this.recovery.verifyEmail(body.token, clientInfo(req));
  }

  @Post('resend-verification')
  @AllowedBeforePasswordChange()
  @HttpCode(202)
  @ApiOperation({
    summary: 'Send the email confirmation link again',
    description: 'At most 3 emails in 15 minutes.',
  })
  @ApiResponse({
    status: 202,
    description: 'A new link was sent. Older links stop working.',
  })
  @ApiResponse({
    status: 409,
    description: 'The email is already confirmed, or the account has no email.',
    standardSchema: apiErrorSchema,
  })
  @ApiResponse({
    status: 429,
    description: 'Too many emails requested.',
    standardSchema: apiErrorSchema,
  })
  async resendVerification(@CurrentAuth() auth: AuthContext): Promise<void> {
    await this.recovery.resendVerification(auth);
  }

  @Get('sessions')
  @ApiOperation({
    summary: 'The devices you are signed in on',
    description: 'Your own sessions only. The current one is first.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: sessionListSchema,
    example: { data: [SESSION_EXAMPLE] },
  })
  async listSessions(
    @CurrentAuth() auth: AuthContext,
  ): Promise<{ data: SessionInfo[] }> {
    return { data: await this.sessions.list(auth) };
  }

  @Post('sessions/end-others')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Sign out on every other device',
    description: 'The device making the request stays signed in.',
  })
  @ApiResponse({
    status: 200,
    description: 'How many other sessions were ended.',
  })
  async endOtherSessions(
    @CurrentAuth() auth: AuthContext,
  ): Promise<{ ended: number }> {
    return { ended: await this.sessions.endOthers(auth) };
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Sign out one of your devices',
    description: 'Works at once: that device is rejected on its next request.',
  })
  @ApiResponse({ status: 204, description: 'Signed out on that device.' })
  @ApiResponse({
    status: 404,
    description: 'Not one of your sessions.',
    standardSchema: apiErrorSchema,
  })
  async endSession(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: sessionIdSchema }) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.sessions.end(auth, id);
    if (id === auth.sessionId)
      res.clearCookie(SESSION_COOKIE, this.cookieOptions());
  }

  private cookieOptions() {
    return {
      // Not readable by scripts in the page, so a script injected into the
      // page cannot steal the session.
      httpOnly: true,
      // Not sent on requests started by other websites.
      sameSite: 'lax' as const,
      // HTTPS only, except on a developer's machine.
      secure:
        this.env.NODE_ENV === 'production' || this.env.NODE_ENV === 'staging',
      path: '/',
    };
  }

  private startSession(res: Response, signedIn: SignedIn): SessionUser {
    res.cookie(SESSION_COOKIE, signedIn.token, {
      ...this.cookieOptions(),
      expires: signedIn.expiresAt,
    });
    res.setHeader('Cache-Control', 'no-store');
    return signedIn.session;
  }
}
