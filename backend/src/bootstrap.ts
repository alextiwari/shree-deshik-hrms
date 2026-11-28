import { INestApplication, ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { config } from './common/config';

export function configure(app: INestApplication) {
  app.setGlobalPrefix('api/v1');
  app.use(helmet());
  app.enableCors({ origin: config.corsOrigins, credentials: true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  return app;
}
