import { resolve } from 'node:path';
import { Global, Module } from '@nestjs/common';
import { LocalDisk, S3Disk, type StorageDisk } from '@nestjs/storage';
import { ENV, type Env } from '../config/env.js';
import { FilesController } from './files.controller.js';
import { FILES_DISK, FilesService } from './files.service.js';

/**
 * Where uploaded files live. One place decides it: a folder on this machine
 * (`STORAGE_DRIVER=local`, the default) or an S3-compatible bucket
 * (`STORAGE_DRIVER=s3`: Amazon S3, Cloudflare R2, MinIO and so on). Nothing
 * else in the code knows which.
 */
function createDisk(env: Env): StorageDisk {
  if (env.STORAGE_DRIVER === 's3') {
    return new S3Disk({
      bucket: env.STORAGE_S3_BUCKET!,
      region: env.STORAGE_S3_REGION,
      endpoint: env.STORAGE_S3_ENDPOINT,
      forcePathStyle: env.STORAGE_S3_FORCE_PATH_STYLE,
      publicUrl: env.STORAGE_PUBLIC_URL,
    });
  }
  return new LocalDisk({ root: resolve(env.STORAGE_LOCAL_DIR) });
}

@Global()
@Module({
  controllers: [FilesController],
  providers: [
    { provide: FILES_DISK, inject: [ENV], useFactory: createDisk },
    FilesService,
  ],
  exports: [FilesService],
})
export class FilesModule {}
