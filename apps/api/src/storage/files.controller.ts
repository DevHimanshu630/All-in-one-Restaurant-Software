import {
  Controller,
  Get,
  Param,
  Req,
  Res,
  type StreamableFile,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { serveFile } from '@nestjs/storage';
import type { Request, Response } from 'express';
import { Public } from '../auth/auth.decorators.js';
import { ApiException } from '../common/api-error.js';
import { FILES_ROUTE, FilesService } from './files.service.js';

/**
 * Hands out stored files when they are kept on this machine. Menu photos are
 * meant to be seen by guests, so no sign-in is needed; a file is found only
 * by its full key, which contains a long random part.
 */
@ApiExcludeController()
@Controller(FILES_ROUTE)
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Get('*key')
  @Public()
  async serve(
    @Param('key') key: string | string[],
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile | undefined> {
    const path = Array.isArray(key) ? key.join('/') : key;
    // Only what was stored through FilesService, and nothing outside it.
    if (
      !/^tenants\/[0-9a-f-]{36}\/[\w\-./]+$/.test(path) ||
      path.includes('..')
    ) {
      throw new ApiException(404, 'NOT_FOUND', 'File not found.');
    }
    try {
      return await serveFile(this.files.disk, path, {
        req,
        res,
        disposition: 'inline',
      });
    } catch {
      throw new ApiException(404, 'NOT_FOUND', 'File not found.');
    }
  }
}
