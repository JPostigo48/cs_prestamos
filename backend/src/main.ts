import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { HttpExceptionFilter } from './shared/infrastructure/filters/http-exception.filter.js';
import { installRequestBodyParser } from './shared/infrastructure/http/request-body-parser.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  installRequestBodyParser(app);
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  try {
    await app.init(); // Connect and verify before any bootstrap job or HTTP listener.
    await app.listen(process.env.PORT ?? 3000);
  } catch (error) {
    try {
      await app.close();
    } catch {
      // Preserve the sanitized startup failure if cleanup also fails.
    }
    throw error;
  }
}
await bootstrap();
