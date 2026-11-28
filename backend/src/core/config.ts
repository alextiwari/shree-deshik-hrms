import path from 'node:path';
function req(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing required environment variable ${name}`);
  return v;
}
const isProd = process.env.NODE_ENV === 'production';
export const config = {
  isProd,
  port: Number(process.env.PORT || 4000),
  databaseUrl: req('DATABASE_URL', isProd ? undefined : 'postgres://hrms:hrms@127.0.0.1:54329/hrms'),
  jwtSecret: req('JWT_SECRET', isProd ? undefined : 'dev-only-jwt-secret-change-me-0123456789'),
  jwtTtl: process.env.JWT_TTL || '12h',
  // 32-byte key, base64. Used for bank account / PAN / Aadhaar encryption.
  dataKey: Buffer.from(req('DATA_ENCRYPTION_KEY', isProd ? undefined : Buffer.alloc(32, 7).toString('base64')), 'base64'),
  storageDir: process.env.STORAGE_DIR || path.resolve(process.cwd(), 'storage'),
  migrationsDir: process.env.MIGRATIONS_DIR || path.resolve(__dirname, '../../../database/migrations'),
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:3000,tauri://localhost,http://tauri.localhost').split(','),
  publicBaseUrl: process.env.PUBLIC_BASE_URL || '',
};
if (config.dataKey.length !== 32) throw new Error('DATA_ENCRYPTION_KEY must decode to 32 bytes');
if (isProd && config.jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters in production');
