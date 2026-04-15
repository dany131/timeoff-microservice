import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { mkdirSync } from 'fs';
import { dirname } from 'path';
import helmet from 'helmet';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { apiReference } from '@scalar/nestjs-api-reference';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from '@common/filters/http-exception.filter';
import { CorrelationIdInterceptor } from '@common/interceptors/correlation-id.interceptor';
import { CorrelationLogger } from '@common/logger/correlation.logger';

async function bootstrap(): Promise<void> {
  // Ensure ./data exists before TypeORM opens the SQLite file. mkdirSync with
  // recursive:true is a no-op when the directory already exists.
  mkdirSync('./data', { recursive: true });

  const dbPath = process.env.DATABASE_PATH || './data/timeoff.sqlite';
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(new CorrelationLogger());
  app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
  app.useGlobalInterceptors(new CorrelationIdInterceptor());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Time-Off Microservice')
    .setDescription(
      "Manages employee time-off request lifecycles with HCM balance integrity. Run 'npm run seed' to populate demo data, then explore the API below. Use X-Employee-Id and X-User-Role headers for authentication. Example: X-Employee-Id: EMP001, X-User-Role: EMPLOYEE",
    )
    .setVersion('1.0')
    .addApiKey({ type: 'apiKey', name: 'X-API-Key', in: 'header' }, 'HCM-API-Key')
    .addGlobalParameters(
      {
        name: 'X-Employee-Id',
        in: 'header',
        required: true,
        description: 'Employee ID from API gateway',
      },
      {
        name: 'X-User-Role',
        in: 'header',
        required: true,
        description: 'User role: EMPLOYEE, MANAGER, or ADMIN',
      },
    )
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  app.use('/api/docs', apiReference({ spec: { content: document } }));

  const config = app.get(ConfigService);
  const port = config.get<number>('PORT', 3000);
  await app.listen(port);
  Logger.log(`Time-Off Microservice listening on :${port}`, 'Bootstrap');
}

bootstrap();
