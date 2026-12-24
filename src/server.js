import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { db, nowISO, seedDatabase, parsePermissions, getThresholds, STORAGE, DB_FILE_PATH } from './db.js';
import { can } from './permissions.js';
import { HttpError, sendJson, readJson, parseCookies, serveStatic } from './http.js';
import { registerRoutes } from './routes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const SESSION_COOKIE = 'wms_session';
const SESSION_HOURS = 12;

export class Router {
  constructor() {
    this.routes = [];
  }
  add(method, pattern, perm, handler) {
    const keys = [];
    const regex = new RegExp('^' + pattern.replace(/:[^/]+/g, m => {
      keys.push(m.slice(1));
      return '([^/]+)';
    }) + '/?$');
    this.routes.push({ method, pattern, regex, keys, perm, handler });
  }
  match(method, pathname) {
    for (const route of this.routes) {
      if (route.method !== method) continue;
      const m = route.regex.exec(pathname);
      if (!m) continue;
      const params = {};
      route.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { route, params };
    }
    return null;
  }
}

async function sessionUser(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const row = await db.prepare(`
    SELECT u.id, u.name, u.email, u.role_id, u.active, u.created_at, r.name AS role_name, r.permissions AS role_permissions
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    JOIN roles r ON r.id = u.role_id
    WHERE s.token = ? AND s.expires_at > ?
  `).get(token, nowISO());
  if (!row || !row.active) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role_id: row.role_id,
    role_name: row.role_name,
    active: !!row.active,
    permissions: parsePermissions(row.role_permissions),
    created_at: row.created_at
  };
}

export async function createApp() {
  await seedDatabase();
  const router = new Router();
  const helpers = {
    sessionUser,
    sessionCookie(token, maxAgeSeconds) {
      const parts = [
        `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
        'Path=/',
        'HttpOnly',
        'SameSite=Lax',
        `Max-Age=${maxAgeSeconds}`
      ];
      if (process.env.WMS_SECURE_COOKIE === '1') parts.push('Secure');
      return parts.join('; ');
    },
    clearSessionCookie() {
      return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
    },
    SESSION_HOURS
  };
  registerRoutes(router, helpers);

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'same-origin');
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');

      if (url.pathname.startsWith('/api/')) {
        const found = router.match(req.method, url.pathname);
        if (!found) throw new HttpError(404, 'Rota não encontrada.');
        const { route, params } = found;
        const ctx = {
          req,
          res,
          params,
          query: url.searchParams,
          body: {},
          user: null,
          status: 200,
          can: perm => can(ctx.user, perm),
          db,
          ...helpers
        };
        if (route.perm !== 'public') {
          ctx.user = await sessionUser(req);
          if (!ctx.user) throw new HttpError(401, 'Sessão expirada. Entre novamente.');
          if (typeof route.perm === 'string' && route.perm !== 'auth' && !can(ctx.user, route.perm)) {
            throw new HttpError(403, 'Você não tem permissão para esta ação.');
          }
        }
        if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
          ctx.body = await readJson(req);
        }
        const result = await route.handler(ctx);
        if (ctx.res.writableEnded) return;
        sendJson(res, ctx.status, result === undefined ? { ok: true } : result, ctx.headers || {});
        return;
      }

      if (!serveStatic(req, res, url, PUBLIC_DIR)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
      }
    } catch (err) {
      if (res.writableEnded) return;
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message, details: err.details });
        return;
      }
      const msg = String(err && err.message || '');
      if (msg.includes('UNIQUE constraint failed') || msg.includes('SQLITE_CONSTRAINT_UNIQUE') || msg.includes('SQLITE_CONSTRAINT_PRIMARYKEY')) {
        sendJson(res, 409, { error: 'Já existe um registro com esses dados únicos.' });
        return;
      }
      if (msg.includes('FOREIGN KEY constraint failed') || msg.includes('SQLITE_CONSTRAINT_FOREIGNKEY')) {
        sendJson(res, 409, { error: 'Operação bloqueada: existem registros vinculados.' });
        return;
      }
      console.error('[erro]', err);
      sendJson(res, 500, { error: 'Erro interno do servidor.' });
    }
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const port = Number(process.env.WMS_PORT || process.env.PORT || 4310);
  const host = process.env.WMS_HOST || '0.0.0.0';
  const handler = await createApp();
  const app = http.createServer(handler);
  app.listen(port, host, async () => {
    console.log(`URDUME WMS rodando em http://localhost:${port}`);
    console.log(`Armazenamento: ${STORAGE === 'd1' ? 'Cloudflare D1' : 'SQLite local (' + DB_FILE_PATH + ')'}`);
    console.log(`Acesso inicial: ${process.env.WMS_ADMIN_EMAIL || 'admin@urdume.dev'} / ${process.env.WMS_ADMIN_PASSWORD || 'urdume123'}`);
    try {
      const t = await getThresholds();
      console.log(`Criticidade de validade: crítico ≤ ${t.expiry_critical_days} dias · atenção ≤ ${t.expiry_warning_days} dias`);
    } catch (err) {
      console.error('[db] falha ao ler parâmetros:', err.message);
    }
  });
  const shutdown = () => { app.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
