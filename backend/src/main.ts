import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import path from 'node:path';
import fs from 'node:fs';
import { AppModule } from './app.module';
import { config } from './core/config';
import { migrate } from './db/migrate';
import { Db } from './core/db';
import { syncSystemRoles } from './modules/auth';
import { ErrorTracker } from './core/errors';

async function bootstrap() {
  await migrate();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn', 'log'] });
  app.setGlobalPrefix('api');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' }, contentSecurityPolicy: false }));
  app.enableCors({ origin: config.corsOrigins, credentials: true });
  app.set('trust proxy', 1);
  // rawBody is kept so Facebook / WhatsApp webhooks can be checked against the app secret (X-Hub-Signature-256)
  app.useBodyParser('json', { limit: '2mb', verify: (req: any, _res: any, buf: Buffer) => { if (req.url?.includes('/public/crm/')) req.rawBody = buf; } });
  app.useBodyParser('urlencoded', { extended: false, limit: '100kb' });
  await syncSystemRoles(app.get(Db));
  // Optionally serve the built admin web (static export) from the same origin
  const web = process.env.WEB_DIR || path.resolve(__dirname, '../../admin-web/out');
  if (fs.existsSync(web)) app.useStaticAssets(web, { extensions: ['html'] });
  // Public downloads (e.g. the Android APK) at https://<domain>/download/<file>; files live in <storage>/public
  const pub = path.join(config.storageDir, 'public'); fs.mkdirSync(pub, { recursive: true });
  app.useStaticAssets(pub, { prefix: '/download/', index: false, setHeaders: (res: any, f: string) => { if (f.endsWith('.apk')) { res.setHeader('Content-Type', 'application/vnd.android.package-archive'); res.setHeader('Content-Disposition', 'attachment; filename="SDI-Employee.apk"'); } } });
  // Errors outside a request (timers, daily jobs) are logged and alerted too; the server keeps running.
  const tracker = app.get(ErrorTracker);
  process.on('unhandledRejection', (e: any) => { console.error('Unhandled rejection', e); void tracker.record({ source: 'process', message: e?.message ?? String(e), stack: e?.stack }); });
  await app.listen(config.port, '0.0.0.0');
  console.log(`SDI HRMS API listening on :${config.port}`);
}
bootstrap().catch(e => { console.error(e); process.exit(1); });
