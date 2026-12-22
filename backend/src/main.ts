import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { getRepositoryToken } from '@nestjs/typeorm';
import { User, UserRole } from './auth/entities/user.entity';
import * as bcrypt from 'bcrypt';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const expressApp = app.getHttpAdapter().getInstance();
  expressApp.disable('x-powered-by');
  if (process.env.TRUST_PROXY === 'true') {
    expressApp.set('trust proxy', 1);
  }

  // Baseline security headers
  app.use((_req: any, res: any, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(self)');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains',
      );
    }
    next();
  });

  // Brute-force protection on auth endpoints (disabled only in explicit test mode)
  const authRateLimitMax = Number(process.env.AUTH_RATE_LIMIT_MAX || 30);
  const authWindowMs = 15 * 60 * 1000;
  const authHits = new Map<string, number[]>();
  app.use((req: any, res: any, next: () => void) => {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.DISABLE_AUTH_RATE_LIMIT === 'true'
    ) {
      next();
      return;
    }

    const reqPath = String(req.path || req.originalUrl || '');
    if (
      req.method === 'POST' &&
      (reqPath === '/auth/login' || reqPath === '/auth/register')
    ) {
      const now = Date.now();
      const ip = String(
        req.ip || req.headers?.['x-forwarded-for'] || 'unknown',
      );
      const recent = (authHits.get(ip) || []).filter(
        (ts) => now - ts < authWindowMs,
      );
      if (recent.length >= authRateLimitMax) {
        res.status(429).json({
          statusCode: 429,
          message: 'Too many authentication attempts. Please try again later.',
        });
        return;
      }
      recent.push(now);
      authHits.set(ip, recent);
      if (authHits.size > 5000) {
        authHits.clear();
      }
    }
    next();
  });

  const configuredOrigins = (
    process.env.FRONTEND_URL || 'http://localhost:5173'
  )
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  // Enable CORS - Allow Frontend to connect
  app.enableCors({
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }

      const normalizedOrigin = origin.replace(/\/+$/, '');
      if (configuredOrigins.includes(normalizedOrigin)) {
        callback(null, true);
        return;
      }

      callback(new Error('Not allowed by CORS'), false);
    },
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
  });

  // Enable automatic validation
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // SUPER ADMIN SEEDER START
  const userRepository = app.get(getRepositoryToken(User));
  const adminEmail = process.env.SUPER_ADMIN_EMAIL || 'admin@mealbridge.org';

  const existingAdmin = await userRepository.findOne({
    where: { role: UserRole.ADMIN },
  });

  if (!existingAdmin) {
    console.log('🌱 Seeding Super Admin account...');
    const hashedPassword = await bcrypt.hash(
      process.env.SUPER_ADMIN_PASSWORD || 'SecureAdmin123!',
      10,
    );

    await userRepository.save({
      name: 'System Admin',
      email: adminEmail,
      password: hashedPassword,
      phone: '0000000000',
      role: UserRole.ADMIN,
      isVerified: true,
    });
    console.log('✅ Super Admin seeded successfully!');
  }
  // SUPER ADMIN SEEDER END

  // Setup Swagger Documentation
  const config = new DocumentBuilder()
    .setTitle('MealBridge Food Redistribution API')
    .setDescription('API for connecting donors, NGOs, and volunteers')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, document);

  const port = Number(process.env.PORT) || 3000;
  await app.listen(port);
  console.log(`🚀 Backend running on http://localhost:${port}`);
  console.log(`📚 Swagger docs at http://localhost:${port}/api`);
}
bootstrap();
