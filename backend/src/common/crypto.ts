import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { config } from './config';

/** AES-256-GCM: iv(12) | tag(16) | ciphertext, base64 */
export function encrypt(plain: string | null | undefined): string | null {
  if (!plain) return null;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', config.encryptionKey, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
export function decrypt(blob: string | null | undefined): string | null {
  if (!blob) return null;
  const b = Buffer.from(blob, 'base64');
  const d = createDecipheriv('aes-256-gcm', config.encryptionKey, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
export const mask = (v: string | null | undefined, keep = 4) => (v ? `${'X'.repeat(Math.max(0, v.length - keep))}${v.slice(-keep)}` : null);
