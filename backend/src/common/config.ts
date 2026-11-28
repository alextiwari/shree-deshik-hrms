import { randomBytes } from 'crypto';

function required(name: string, fallbackForTests?: string): string {
  const v = process.env[name] ?? (process.env.NODE_ENV === 'test' ? fallbackForTests : undefined);
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export const config = {
  port: Number(process.env.PORT || 4000),
  databaseUrl: required('DATABASE_URL', 'postgres://hrms:hrms@localhost:5432/sdi_hrms_test'),
  jwtSecret: required('JWT_SECRET', randomBytes(32).toString('hex')),
  jwtExpires: process.env.JWT_EXPIRES_IN || '8h',
  // 32-byte key, base64. Encrypts bank account / PAN at rest.
  encryptionKey: Buffer.from(required('ENCRYPTION_KEY', randomBytes(32).toString('base64')), 'base64'),
  uploadDir: process.env.UPLOAD_DIR || './storage',
  timezone: 'Asia/Kolkata',
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:3000').split(','),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES || 5 * 1024 * 1024),
};
if (config.encryptionKey.length !== 32) throw new Error('ENCRYPTION_KEY must be 32 bytes (base64)');
