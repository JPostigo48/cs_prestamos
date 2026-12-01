import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { bootstrap } from './server-lifecycle.js';

await bootstrap(() => NestFactory.create(AppModule, { bodyParser: false }));
