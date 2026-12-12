import './config/env.js';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { PROJECT_ROOT } from './config/env.js';
import { apiRouter, MAX_FILE_SIZE_MB } from './routes/api.js';

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const API_ONLY = process.argv.includes('--api-only') || process.env.BACKEND_ONLY === 'true';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(express.json({ limit: '12mb' }));

  // CORS middleware for local dev (e.g., separate frontend on localhost:5173) and API access
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use('/api', apiRouter);

  // Express error handler (including multer file size/type validation errors)
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: `File exceeds the maximum allowed size of ${MAX_FILE_SIZE_MB} MB.`,
          code: 'FILE_TOO_LARGE',
        });
        return;
      }
      res.status(400).json({ error: err.message, code: err.code });
      return;
    }
    if (err instanceof Error) {
      res.status(400).json({ error: err.message, code: 'BAD_REQUEST' });
      return;
    }
    next(err);
  });

  if (API_ONLY) {
    app.get('/', (_req: Request, res: Response) => {
      res.json({
        service: 'PDF AI Assistant Backend API',
        status: 'running',
        healthEndpoint: '/api/health',
        frontendDevUrl: process.env.FRONTEND_ORIGIN || 'http://localhost:5173',
      });
    });
  } else if (!IS_PRODUCTION) {
    const vite = await createViteServer({
      configFile: path.join(PROJECT_ROOT, 'vite.config.ts'),
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(vite.middlewares);

    app.use(async (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      try {
        const templatePath = path.join(PROJECT_ROOT, 'frontend', 'index.html');
        let html = fs.readFileSync(templatePath, 'utf-8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (err) {
        vite.ssrFixStacktrace(err as Error);
        next(err);
      }
    });
  } else {
    const distDir = path.join(PROJECT_ROOT, 'dist');
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      API_ONLY
        ? `PDF AI Assistant backend API running on http://localhost:${PORT}`
        : `PDF AI Assistant server running on http://localhost:${PORT}`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
