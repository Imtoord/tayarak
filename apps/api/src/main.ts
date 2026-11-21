import 'reflect-metadata';
import './env';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { clientOrigins } from './client-origins';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.enableShutdownHooks();
  app.enableCors({
    origin: clientOrigins(process.env.CLIENT_ORIGINS ?? process.env.ADMIN_ORIGIN ?? 'http://localhost:3000'),
    credentials: false,
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
  const port = Number(process.env.API_PORT ?? 3001);
  const host = process.env.API_HOST ?? '127.0.0.1';
  await app.listen(port, host);
}
void bootstrap().catch(() => {
  // Do not log connection URLs or credentials on startup errors.
  console.error('API startup failed. Check database connectivity and configuration.');
  process.exitCode = 1;
});
