import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { ensureStorageDirs } from './server/config.ts';
import { getDb } from './server/db.ts';
import { createAuthMiddleware } from './server/middleware/auth.ts';
import { createAuthAndDashboardRouter } from './server/routes/authAndDashboard.ts';
import { createAnalyticsAndResearchRouter } from './server/routes/analyticsAndResearch.ts';
import { createStudioAndPublishingRouter } from './server/routes/studioAndPublishing.ts';
import { createOpsAndSettingsRouter } from './server/routes/opsAndSettings.ts';
import { startBackgroundScheduler } from './server/services/scheduler.ts';

export function createApp(customDb?: DatabaseSync) {
  ensureStorageDirs();
  const db = customDb || getDb();
  const app = express();

  app.set('trust proxy', 1);

  // Security headers (allow iframe embedding in AI Studio preview, block MIME sniffing)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(cookieParser());
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please try again shortly.' },
  });

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 240,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'API rate limit exceeded.' },
  });

  const requireAuth = createAuthMiddleware(db);

  app.use('/api/v1/auth/login', authLimiter);
  app.use('/api/v1/auth/setup', authLimiter);
  app.use('/api/v1/auth/reset-password', authLimiter);
  app.use('/api/v1', apiLimiter);

  app.use('/api/v1', createAuthAndDashboardRouter(db, requireAuth));
  app.use('/api/v1', createAnalyticsAndResearchRouter(db, requireAuth));
  app.use('/api/v1', createStudioAndPublishingRouter(db, requireAuth));
  app.use('/api/v1', createOpsAndSettingsRouter(db, requireAuth));

  // Global sanitized API error handler
  app.use('/api/v1', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('API Error:', err?.message || err);
    const status = Number(err?.status || 500);
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: err?.message || 'Internal server error',
    });
  });

  return { app, db };
}

async function startServer() {
  const { app, db } = createApp();
  const httpServer = http.createServer(app);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output missing. Run npm run build.');
      }
    });
  }

  startBackgroundScheduler(db);

  const PORT = Number(process.env.PORT || 3000);
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`AI Creator Growth Studio running on http://0.0.0.0:${PORT}`);
  });
}

// Start HTTP server only when executed directly (not imported by tests)
if (process.argv[1] && process.argv[1].endsWith('server.ts')) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
