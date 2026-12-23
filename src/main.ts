import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import compression from 'compression';
import { json, urlencoded } from 'express';
import { AppModule } from './app.module.js';
import { sealFolder } from './http/sealed-files.js';
import { filesDir, mediaDir } from './http/uploads.js';
import { StoreService } from './store/store.service.js';

function loadEnvFile() {
  if (!existsSync('.env')) return;
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

/** Uploads from before files were kept locked. They stay open for reading while this runs. */
async function sealOldFiles() {
  const logger = new Logger('Files');
  for (const folder of [filesDir(), join(filesDir(), 'plans'), mediaDir()]) {
    try {
      const sealed = await sealFolder(folder);
      if (sealed) logger.log(`Locked ${sealed} older files in ${folder}`);
    } catch (error) {
      logger.error(`Files in ${folder} are not all locked: ${(error as Error).message}`);
    }
  }
}

async function bootstrap() {
  loadEnvFile();
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.use(compression());
  app.use(json({ limit: '12mb' }));
  app.use(urlencoded({ extended: true, limit: '1mb' }));
  const store = app.get(StoreService);
  app.enableCors({
    origin(
      origin: string | undefined,
      callback: (error: Error | null, allow?: boolean) => void,
    ) {
      if (!origin) {
        callback(null, true);
        return;
      }
      const allowed = store.getSettings().api.corsOrigins;
      callback(null, allowed.includes(origin));
    },
  });
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port, '0.0.0.0');
  void sealOldFiles();
}
await bootstrap();
