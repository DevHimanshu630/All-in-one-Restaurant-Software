import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Encrypts small secrets (API keys) before they are stored, with AES-256-GCM
 * and a key that lives outside the database.
 *
 * A stored value looks like `v1:<iv>:<tag>:<data>`, each part base64. The
 * version in front is there so the key can be changed one day: new values
 * are written with the new key while old ones are still read with the old.
 * GCM also notices tampering: a value that was changed fails to open.
 */
export class SecretBox {
  constructor(private readonly key: Buffer) {
    if (key.length !== 32)
      throw new Error('The encryption key must be 32 bytes.');
  }

  seal(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return ['v1', iv, cipher.getAuthTag(), data]
      .map((part) =>
        typeof part === 'string' ? part : part.toString('base64'),
      )
      .join(':');
  }

  open(sealed: string): string {
    const [version, iv, tag, data] = sealed.split(':');
    if (version !== 'v1' || !iv || !tag || data === undefined)
      throw new Error('This stored secret is not in a form that can be read.');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.key,
      Buffer.from(iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(data, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  }
}

/** All that is ever shown of a secret again: its last four characters. A short one shows nothing. */
export function hint(secret: string): string {
  return secret.length >= 8 ? `••••${secret.slice(-4)}` : '••••';
}
