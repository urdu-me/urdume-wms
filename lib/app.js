import { db, nowISO, seedDatabase, parsePermissions } from './db.js';
import { can } from './permissions.js';
import { HttpError, parseCookies } from './http.js';
import { registerRoutes } from './routes.js';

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

async function sessionUser(cookieHeader) {
  const token = parseCookies({ headers: { cookie: cookieHeader || '' } })[SESSION_COOKIE];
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
    if (process.env.WMS_SECURE_COOKIE === '1' || process.env.VERCEL === '1') parts.push('Secure');
    return parts.join('; ');
  },
  clearSessionCookie() {
    return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  },
  SESSION_HOURS
};

const router = new Router();
registerRoutes(router, helpers);

let readyPromise = null;
export function ensureReady() {
  if (!readyPromise) {
    readyPromise = seedDatabase().catch(err => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

export function mapError(err) {
  if (err instanceof HttpError) {
    return { status: err.status, body: { error: err.message, details: err.details }, headers: {} };
  }
  const msg = String((err && err.message) || '');
  if (msg.includes('UNIQUE constraint failed') || msg.includes('SQLITE_CONSTRAINT_UNIQUE') || msg.includes('SQLITE_CONSTRAINT_PRIMARYKEY')) {
    return { status: 409, body: { error: 'Já existe um registro com esses dados únicos.' }, headers: {} };
  }
  if (msg.includes('FOREIGN KEY constraint failed') || msg.includes('SQLITE_CONSTRAINT_FOREIGNKEY')) {
    return { status: 409, body: { error: 'Operação bloqueada: existem registros vinculados.' }, headers: {} };
  }
  console.error('[erro]', err);
  return { status: 500, body: { error: 'Erro interno do servidor.' }, headers: {} };
}

export async function handleApiRequest({ method, pathname, searchParams = new URLSearchParams(), cookieHeader = '', remoteAddress = 'local', body = {} }) {
  await ensureReady();
  const found = router.match(method, pathname);
  if (!found) {
    return mapError(new HttpError(404, 'Rota não encontrada.'));
  }
  const { route, params } = found;
  const req = {
    headers: { cookie: cookieHeader || '' },
    socket: { remoteAddress: remoteAddress || 'local' }
  };
  const ctx = {
    req,
    res: {},
    params,
    query: searchParams,
    body,
    user: null,
    status: 200,
    can: perm => can(ctx.user, perm),
    db,
    ...helpers
  };
  try {
    if (route.perm !== 'public') {
      ctx.user = await sessionUser(cookieHeader || '');
      if (!ctx.user) throw new HttpError(401, 'Sessão expirada. Entre novamente.');
      if (typeof route.perm === 'string' && route.perm !== 'auth' && !can(ctx.user, route.perm)) {
        throw new HttpError(403, 'Você não tem permissão para esta ação.');
      }
    }
    const result = await route.handler(ctx);
    return { status: ctx.status, body: result === undefined ? { ok: true } : result, headers: ctx.headers || {} };
  } catch (err) {
    return mapError(err);
  }
}
