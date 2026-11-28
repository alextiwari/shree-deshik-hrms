import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configure } from './bootstrap';
import { config } from './common/config';

async function main() {
  const app = configure(await NestFactory.create(AppModule, { bodyParser: true }));
  (app as any).set?.('trust proxy', 1);
  await app.listen(config.port);
  console.log(`Shree Deshik Infra HRMS API listening on :${config.port}/api/v1`);
}
main();
