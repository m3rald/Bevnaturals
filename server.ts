import fsSync from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import { createApiApp } from './src/lib/api-app.server.ts';

const PORT = Number(process.env.PORT || 3000);
const isDevCommand =
  process.env.npm_lifecycle_event === 'dev' || process.env.NODE_ENV === 'development';
const isProduction =
  process.env.NODE_ENV === 'production' ||
  process.env.npm_lifecycle_event === 'start' ||
  (!isDevCommand && fsSync.existsSync(path.resolve(process.cwd(), 'dist', 'index.html')));

const COMPRESSIBLE_TYPES: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const STATIC_EXT_RE = /\.(?:js|mjs|css|map|png|jpg|jpeg|gif|webp|avif|svg|ico|woff|woff2|ttf|json)$/i;

async function startServer() {
  const app = createApiApp();
  app.disable('x-powered-by');

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });

    if (process.env.ENABLE_HMR !== 'true') {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    dispose() {},
    prune() {},
    invalidate() {},
    decline() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(id) {
  return id;
}
export class ErrorOverlay {}
`);
      });
    }

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const assetsDir = path.join(distDir, 'assets');
    const gzipCache = new Map<string, { mtimeMs: number; buffer: Buffer }>();

    app.use('/assets', (req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const acceptEncoding = String(req.headers['accept-encoding'] || '');
      if (!acceptEncoding.includes('gzip')) return next();

      try {
        const relPath = decodeURIComponent(req.path || '').replace(/^\/+/, '');
        if (!relPath || relPath.includes('..')) return next();

        const ext = path.extname(relPath).toLowerCase();
        const contentType = COMPRESSIBLE_TYPES[ext];
        if (!contentType) return next();

        const fullPath = path.resolve(assetsDir, relPath);
        if (!fullPath.startsWith(assetsDir + path.sep)) return next();

        const stat = fsSync.statSync(fullPath);
        if (!stat.isFile()) return next();

        let entry = gzipCache.get(fullPath);
        if (!entry || entry.mtimeMs !== stat.mtimeMs) {
          const raw = fsSync.readFileSync(fullPath);
          entry = { mtimeMs: stat.mtimeMs, buffer: zlib.gzipSync(raw) };
          gzipCache.set(fullPath, entry);
        }

        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.setHeader('Content-Length', String(entry.buffer.length));
        if (req.method === 'HEAD') {
          res.status(200).end();
        } else {
          res.status(200).send(entry.buffer);
        }
      } catch {
        next();
      }
    });

    app.use(
      express.static(distDir, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );

    app.get('*', (req, res) => {
      if (req.path.startsWith('/assets/') || STATIC_EXT_RE.test(req.path)) {
        res.status(404).type('text/plain').send('Asset not found.');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error('Unhandled server error:', err);
      if (!res.headersSent) {
        res.status(500).type('text/plain').send('Temporary server error. Please refresh.');
      }
    }
  );

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Bev Naturals Cosmetics listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
