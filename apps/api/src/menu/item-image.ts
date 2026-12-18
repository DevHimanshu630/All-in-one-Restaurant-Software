import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { ApiException } from '../common/api-error.js';

/** The biggest upload accepted, in bytes. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const FORMATS = ['jpeg', 'png', 'webp'];
const MAX_SIDE = 8000;

const refuse = (message: string) =>
  new ApiException(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { field: 'image', message },
  ]);

export interface ItemImageFiles {
  /** Up to 1200 px on its longer side, for a menu page. */
  large: Buffer;
  /** A 320 px square, for lists and the billing screen. */
  small: Buffer;
}

/**
 * Checks that the bytes really are a photo and makes the two sizes we keep.
 * The file is decoded, not trusted by its name or declared type: something
 * that is not an image fails here whatever it calls itself. Both sizes are
 * re-encoded, which also drops location and camera details from the photo.
 */
export async function prepareItemImage(bytes: Buffer): Promise<ItemImageFiles> {
  if (bytes.length === 0) throw refuse('Choose a photo to upload.');
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw refuse('This photo is larger than 5 MB. Choose a smaller one.');
  }
  try {
    const image = sharp(bytes, {
      failOn: 'error',
      limitInputPixels: MAX_SIDE * MAX_SIDE,
    });
    const meta = await image.metadata();
    if (!meta.format || !FORMATS.includes(meta.format)) {
      throw refuse('Use a JPG, PNG or WebP photo.');
    }
    if (!meta.width || !meta.height || meta.width < 200 || meta.height < 200) {
      throw refuse(
        'This photo is too small. Use one at least 200 pixels wide and tall.',
      );
    }
    // rotate() with no angle turns the photo the way the camera recorded it.
    const upright = image.rotate();
    const [large, small] = await Promise.all([
      upright
        .clone()
        .resize({
          width: 1200,
          height: 1200,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 82 })
        .toBuffer(),
      upright
        .clone()
        .resize({ width: 320, height: 320, fit: 'cover' })
        .webp({ quality: 78 })
        .toBuffer(),
    ]);
    return { large, small };
  } catch (error) {
    if (error instanceof ApiException) throw error;
    throw refuse(
      'This file is not a photo we can read. Use a JPG, PNG or WebP photo.',
    );
  }
}

/** A new place for an item's photo. Each upload gets its own, so old addresses never show a new photo. */
export function newImageKey(tenantId: string, itemId: string): string {
  return `tenants/${tenantId}/menu/${itemId}/${randomBytes(12).toString('hex')}`;
}

export const imageFileKeys = (imageKey: string) => ({
  large: `${imageKey}-lg.webp`,
  small: `${imageKey}-sm.webp`,
});
