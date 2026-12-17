import 'reflect-metadata';
import './env';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { ConfigError, loadConfig } from './config';
import { configureHttp } from './http';
import { JsonLogger } from './logger';
import { PrismaService } from './database/prisma.service';
import { databasePrivilegeProblems } from './database/privileges';

async function bootstrap(): Promise<void> {
  // Refuse unsafe settings before anything connects to the database or listens.
  const config = loadConfig();
  const logger = new JsonLogger(config.logLevel);
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  app.useLogger(logger);
  // A deployment must not run as the owner of its tables (deploy/db/roles.sql). Development usually does: warn only.
  if (config.environment !== 'test') {
    const problems = await databasePrivilegeProblems(app.get(PrismaService));
    if (problems.length && (config.environment === 'staging' || config.environment === 'production')) {
      await app.close();
      throw new ConfigError(problems.map(problem => `DATABASE_URL: ${problem}; use the tayarak_app login (deploy/db/roles.sql)`));
    }
    for (const problem of problems) logger.warn({ event: 'database.privileges', problem }, 'Database');
  }
  app.enableShutdownHooks();
  configureHttp(app, config, logger);
  // Idle keep-alive sockets stay open longer than the proxy's (Caddy keeps idle upstream connections for 2 minutes):
  // with Node's default of 5 s, the proxy or an app could reuse a socket Node had just closed, and the request failed
  // as "no connection" (QA 2026-12-17). headersTimeout must stay above keepAliveTimeout.
  const server = app.getHttpServer() as { keepAliveTimeout: number; headersTimeout: number };
  server.keepAliveTimeout = 125_000;
  server.headersTimeout = 126_000;
  await app.listen(config.port, config.host);
}
void bootstrap().catch((error: unknown) => {
  // Configuration problems name settings, never their values. Other errors may carry connection URLs, so stay generic.
  console.error(error instanceof ConfigError ? error.message : 'API startup failed. Check database connectivity and configuration.');
  process.exitCode = 1;
});
