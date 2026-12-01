import type { INestApplication } from '@nestjs/common';
import type { EventEmitter } from 'node:events';
import { DeadlineScheduler } from './modules/loans/infrastructure/deadline-scheduler.service.js';
import { HttpExceptionFilter } from './shared/infrastructure/filters/http-exception.filter.js';
import { installRequestBodyParser } from './shared/infrastructure/http/request-body-parser.js';
import { Logger, ValidationPipe } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';

/** Una instancia: el cierre temprano espera el bootstrap; el cierre ready espera HTTP y jobs. */
export async function bootstrap(
  create: () => Promise<INestApplication>,
  signals: Pick<EventEmitter, 'once' | 'removeListener'> = process,
): Promise<void> {
  let shuttingDown = false;
  let ready = false;
  let close: (() => Promise<void>) | null = null;
  let scheduler: DeadlineScheduler | null = null;
  const signal = () => {
    shuttingDown = true;
    scheduler?.stop();
    if (ready) void close?.().catch(() => {
      new Logger('Bootstrap').error('SERVER_SHUTDOWN_FAILURE');
      process.exitCode = 1;
    });
  };
  signals.once('SIGTERM', signal);
  signals.once('SIGINT', signal);
  let app: INestApplication;
  try { app = await create(); }
  catch (error) {
    signals.removeListener('SIGTERM', signal);
    signals.removeListener('SIGINT', signal);
    throw error;
  }
  let closing: Promise<void> | null = null;
  close = () => closing ??= app.close().finally(() => {
    signals.removeListener('SIGTERM', signal);
    signals.removeListener('SIGINT', signal);
  });
  // Rechazar admisiones desde la señal, incluso mientras Nest comienza a cerrar.
  app.use((_request: Request, response: Response, next: NextFunction) => {
    if (shuttingDown) { response.status(503).end(); return; }
    next();
  });
  installRequestBodyParser(app);
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true, forbidNonWhitelisted: true, transform: true,
  }));
  try {
    if (!shuttingDown) await app.init();
    if (!shuttingDown) {
      const loadingScheduler = app.get(DeadlineScheduler);
      scheduler = loadingScheduler;
      if (!shuttingDown) await loadingScheduler.start();
    }
    if (!shuttingDown) await app.listen(process.env.PORT ?? 3000);
    if (shuttingDown) await close();
    else ready = true;
  } catch (error) {
    try { await close(); }
    catch { /* Conservar el fallo de arranque sanitizado. */ }
    throw error;
  }
}
