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

function clientInfo(req: Request): ClientInfo {
  return { ip: req.ip, userAgent: req.header('user-agent')?.slice(0, 300) };
}

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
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
    return this.startSession(
      res,
      await this.auth.signup(body, clientInfo(req)),
    );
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
