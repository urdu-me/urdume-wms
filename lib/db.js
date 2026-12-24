import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DEFAULT_ROLES } from './permissions.js';

const ROOT = process.cwd();

/* Carrega .env (se existir) sem sobrescrever variáveis já definidas no ambiente. */
try {
  const envFile = path.join(ROOT, '.env');
  if (process.env.WMS_NO_DOTENV !== '1' && typeof process.loadEnvFile === 'function' && fs.existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
} catch (err) {
  console.warn('[db] não foi possível carregar .env:', err.message);
}

const DB_FILE = process.env.WMS_DB || path.join(ROOT, 'data', 'wms.db');

/* ---------- armazenamento: Cloudflare D1 (remoto) ou SQLite local ---------- */
const STORAGE_MODE = String(process.env.WMS_STORAGE || '').trim().toLowerCase();
const D1_ACCOUNT_ID = String(process.env.CLOUDFLARE_ACCOUNT_ID || process.env.CF_ACCOUNT_ID || '').trim();
const D1_DATABASE_ID = String(process.env.CLOUDFLARE_D1_DATABASE_ID || process.env.D1_DATABASE_ID || '').trim();
const D1_API_TOKEN = String(process.env.CLOUDFLARE_API_TOKEN || process.env.D1_API_TOKEN || '').trim();
const D1_API_BASE = String(process.env.CLOUDFLARE_API_BASE || 'https://api.cloudflare.com/client/v4').replace(/\/+$/, '');
const D1_TIMEOUT_MS = Math.max(5000, Number(process.env.WMS_D1_TIMEOUT_MS || 60000));
const HAS_D1 = !!(D1_ACCOUNT_ID && D1_DATABASE_ID && D1_API_TOKEN);
const USE_D1 = STORAGE_MODE === 'd1' || (STORAGE_MODE !== 'sqlite' && HAS_D1);

export const DB_FILE_PATH = DB_FILE;

/* ---------- schema (SQLite — aceito nativamente pelo D1) ---------- */
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  permissions TEXT NOT NULL DEFAULT '[]',
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role_id INTEGER NOT NULL REFERENCES roles(id),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS zones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'storage',
  color TEXT NOT NULL DEFAULT '#A3B86C',
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  barcode TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT 'UN',
  controls_batch INTEGER NOT NULL DEFAULT 0,
  controls_expiry INTEGER NOT NULL DEFAULT 0,
  shelf_life_days INTEGER NOT NULL DEFAULT 0,
  weight_kg REAL NOT NULL DEFAULT 0,
  max_stack INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  zone_id INTEGER NOT NULL REFERENCES zones(id) ON DELETE RESTRICT,
  type TEXT NOT NULL DEFAULT 'pallet',
  aisle TEXT NOT NULL DEFAULT '',
  bay INTEGER NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 0,
  capacity INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active',
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  pick_min REAL NOT NULL DEFAULT 0,
  pick_max REAL NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pallets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  batch TEXT NOT NULL DEFAULT '',
  expiry_date TEXT,
  qty REAL NOT NULL DEFAULT 0,
  location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'loose',
  received_at TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pallet_id INTEGER NOT NULL REFERENCES pallets(id) ON DELETE CASCADE,
  pallet_code TEXT NOT NULL DEFAULT '',
  from_location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
  to_location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
  from_code TEXT NOT NULL DEFAULT '',
  to_code TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 0,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS label_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  width_mm REAL NOT NULL DEFAULT 100,
  height_mm REAL NOT NULL DEFAULT 50,
  elements TEXT NOT NULL DEFAULT '[]',
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pallets_location ON pallets(location_id);
CREATE INDEX IF NOT EXISTS idx_pallets_product ON pallets(product_id);
CREATE INDEX IF NOT EXISTS idx_locations_zone ON locations(zone_id);
CREATE INDEX IF NOT EXISTS idx_movements_created ON movements(created_at);
CREATE INDEX IF NOT EXISTS idx_movements_pallet ON movements(pallet_id);
`;

/* ============================================================
   ADAPTER — Cloudflare D1 (REST) ou SQLite local (node:sqlite)
   Interface assíncrona mínima:
     get(sql, params) / all(sql, params) / run(sql, params)
     batch([{ sql, params }])  -> execução atômica (transação)
     exec(sql)                 -> script DDL/DML
     close()
   ============================================================ */
function normalizeParams(params = []) {
  return params.map(v => {
    if (v === undefined) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'bigint') return Number(v);
    return v;
  });
}

async function createSqliteAdapter() {
  const { DatabaseSync } = await import('node:sqlite');
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const raw = new DatabaseSync(DB_FILE);
  raw.exec('PRAGMA foreign_keys = ON;');
  try { raw.exec('PRAGMA journal_mode = WAL;'); } catch { /* alguns filesystems não suportam WAL */ }

  const returnsRows = sql => /^\s*(SELECT|WITH|PRAGMA|EXPLAIN)\b/i.test(sql) || /\bRETURNING\b/i.test(sql);

  function execOne(sql, params = []) {
    const ps = normalizeParams(params);
    if (returnsRows(sql)) {
      const rows = raw.prepare(sql).all(...ps);
      return { rows, changes: 0, lastInsertRowid: 0 };
    }
    const r = raw.prepare(sql).run(...ps);
    return { rows: [], changes: Number(r.changes || 0), lastInsertRowid: Number(r.lastInsertRowid || 0) };
  }

  return {
    dialect: 'sqlite',
    async get(sql, params = []) {
      return raw.prepare(sql).get(...normalizeParams(params)) || undefined;
    },
    async all(sql, params = []) {
      return raw.prepare(sql).all(...normalizeParams(params));
    },
    async run(sql, params = []) {
      const r = raw.prepare(sql).run(...normalizeParams(params));
      return { changes: Number(r.changes || 0), lastInsertRowid: Number(r.lastInsertRowid || 0) };
    },
    async batch(statements = []) {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const out = [];
        for (const st of statements) out.push(execOne(st.sql, st.params || []));
        raw.exec('COMMIT');
        return out;
      } catch (err) {
        try { raw.exec('ROLLBACK'); } catch { /* ignore */ }
        throw err;
      }
    },
    async exec(sql) {
      raw.exec(sql);
    },
    async close() {
      raw.close();
    }
  };
}

function splitSqlStatements(sql) {
  const out = [];
  let cur = '';
  let inSingle = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingle && sql[i + 1] === "'") { cur += "''"; i++; continue; }
      inSingle = !inSingle;
    }
    if (ch === ';' && !inSingle) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function createD1Adapter() {
  if (!HAS_D1) {
    throw new Error('Cloudflare D1 incompleto: defina CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID e CLOUDFLARE_API_TOKEN.');
  }
  const endpoint = `${D1_API_BASE}/accounts/${encodeURIComponent(D1_ACCOUNT_ID)}/d1/database/${encodeURIComponent(D1_DATABASE_ID)}/query`;

  function d1Error(message) {
    const err = new Error(`Cloudflare D1: ${message}`);
    return err;
  }

  async function call(body) {
    let res;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${D1_API_TOKEN}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(D1_TIMEOUT_MS)
      });
    } catch (err) {
      throw d1Error(`falha de rede/timeout (${err.message}).`);
    }

    const text = await res.text();
    let payload = null;
    try { payload = text ? JSON.parse(text) : null; } catch { /* tratado abaixo */ }
    if (!payload || typeof payload !== 'object') {
      throw d1Error(`resposta inválida (HTTP ${res.status}).`);
    }

    const apiErrors = Array.isArray(payload.errors) && payload.errors.length
      ? payload.errors.map(e => (e && e.message) || JSON.stringify(e)).join('; ')
      : '';
    if (!res.ok || payload.success === false || !Array.isArray(payload.result)) {
      throw d1Error(apiErrors || `HTTP ${res.status}.`);
    }

    for (const item of payload.result) {
      if (item && item.success === false) {
        const msg = Array.isArray(item.errors) && item.errors.length
          ? item.errors.map(e => (e && e.message) || JSON.stringify(e)).join('; ')
          : 'falha ao executar a consulta.';
        throw d1Error(msg);
      }
    }
    return payload.result;
  }

  function normalizeResult(item) {
    return {
      rows: item && Array.isArray(item.results) ? item.results : [],
      changes: Number((item && item.meta && item.meta.changes) || 0),
      lastInsertRowid: Number((item && item.meta && item.meta.last_row_id) || 0)
    };
  }

  async function single(sql, params) {
    const result = await call({ sql, params: normalizeParams(params) });
    if (!result.length) throw d1Error('resposta sem resultado para a consulta.');
    return normalizeResult(result[0]);
  }

  const adapter = {
    dialect: 'd1',
    async get(sql, params = []) {
      const r = await single(sql, params);
      return r.rows[0] || undefined;
    },
    async all(sql, params = []) {
      const r = await single(sql, params);
      return r.rows;
    },
    async run(sql, params = []) {
      const r = await single(sql, params);
      return { changes: r.changes, lastInsertRowid: r.lastInsertRowid };
    },
    async batch(statements = []) {
      if (!statements.length) return [];
      const result = await call({
        batch: statements.map(st => ({ sql: st.sql, params: normalizeParams(st.params || []) }))
      });
      if (result.length !== statements.length) {
        throw d1Error(`retornou ${result.length} resultado(s) para ${statements.length} instrução(ões).`);
      }
      return result.map(normalizeResult);
    },
    async exec(sql) {
      const statements = splitSqlStatements(sql);
      if (!statements.length) return;
      await adapter.batch(statements.map(s => ({ sql: s, params: [] })));
    },
    async close() { /* REST não mantém conexão */ }
  };
  return adapter;
}

if (STORAGE_MODE === 'd1' && !HAS_D1) {
  throw new Error('WMS_STORAGE=d1 exige CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID e CLOUDFLARE_API_TOKEN.');
}
if (!USE_D1 && STORAGE_MODE !== 'sqlite' && process.env.VERCEL) {
  throw new Error('Na Vercel configure o Cloudflare D1 (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID, CLOUDFLARE_API_TOKEN) ou use WMS_STORAGE=sqlite.');
}

const adapter = USE_D1 ? createD1Adapter() : await createSqliteAdapter();

export const STORAGE = adapter.dialect;
export const db = {
  prepare(sql) {
    return {
      get: (...params) => adapter.get(sql, params),
      all: (...params) => adapter.all(sql, params),
      run: (...params) => adapter.run(sql, params)
    };
  },
  batch(statements) {
    return adapter.batch(statements);
  },
  exec(sql) {
    return adapter.exec(sql);
  }
};
export function closeDb() {
  return adapter.close();
}

/* ============================================================
   SCHEMA + HELPERS
   ============================================================ */
let schemaPromise = null;
export function initSchema() {
  if (!schemaPromise) {
    schemaPromise = db.exec(SCHEMA_SQL).catch(err => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

export function nowISO() {
  return new Date().toISOString();
}

export function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseJson(text, fallback) {
  try {
    const v = JSON.parse(text);
    return v == null ? fallback : v;
  } catch {
    return fallback;
  }
}

export function parsePermissions(text) {
  const arr = parseJson(text, []);
  return Array.isArray(arr) ? arr : [];
}

/* ---------- settings ---------- */
export async function getSetting(key, fallback = null) {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export async function setSetting(key, value) {
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}

export async function getThresholds() {
  const rows = await db.prepare("SELECT key, value FROM settings WHERE key IN ('expiry_critical_days', 'expiry_warning_days')").all();
  const map = Object.fromEntries(rows.map(r => [r.key, r.value]));
  const crit = Number(map.expiry_critical_days ?? 30);
  const warn = Number(map.expiry_warning_days ?? 60);
  return {
    expiry_critical_days: Number.isFinite(crit) && crit >= 0 ? crit : 30,
    expiry_warning_days: Number.isFinite(warn) && warn >= 0 ? warn : 60
  };
}

/* ---------- expiry helpers ---------- */
export function daysUntil(dateStr, today = todayISO()) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  const target = Date.UTC(y, m - 1, d);
  const base = Date.UTC(ty, tm - 1, td);
  return Math.round((target - base) / 86400000);
}

export function expiryStatus(days) {
  if (days == null) return 'sem_validade';
  return 'ok';
}

export function decoratePallet(row, thresholds = { expiry_critical_days: 30, expiry_warning_days: 60 }, today = todayISO()) {
  if (!row) return null;
  const days = row.expiry_date ? daysUntil(row.expiry_date, today) : null;
  let exp = 'sem_validade';
  if (days != null) {
    if (days < 0) exp = 'vencido';
    else if (days <= thresholds.expiry_critical_days) exp = 'critico';
    else if (days <= thresholds.expiry_warning_days) exp = 'atencao';
    else exp = 'ok';
  }
  return {
    ...row,
    days_to_expiry: days,
    expiry_status: exp
  };
}

export const PALLET_SELECT = `
  SELECT p.*, pr.sku AS product_sku, pr.name AS product_name, pr.unit AS product_unit,
         pr.barcode AS product_barcode, pr.description AS product_description,
         pr.weight_kg AS product_weight_kg, pr.max_stack AS product_max_stack,
         pr.shelf_life_days AS product_shelf_life_days,
         pr.controls_batch, pr.controls_expiry,
         l.code AS location_code, l.aisle AS location_aisle, l.bay AS location_bay,
         l.level AS location_level, l.type AS location_type, l.zone_id AS location_zone_id,
         z.code AS zone_code, z.name AS zone_name
  FROM pallets p
  JOIN products pr ON pr.id = p.product_id
  LEFT JOIN locations l ON l.id = p.location_id
  LEFT JOIN zones z ON z.id = l.zone_id
`;

export async function getPalletRow(id) {
  return db.prepare(`${PALLET_SELECT} WHERE p.id = ?`).get(id);
}

export async function getPalletByCode(code) {
  return db.prepare(`${PALLET_SELECT} WHERE p.code = ?`).get(code);
}

/* ---------- password hashing ---------- */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  try {
    const [salt, hash] = String(stored).split(':');
    if (!salt || !hash) return false;
    const test = crypto.scryptSync(String(password), salt, 64);
    const expected = Buffer.from(hash, 'hex');
    return test.length === expected.length && crypto.timingSafeEqual(test, expected);
  } catch {
    return false;
  }
}

/* ---------- default label template ---------- */
export const DEFAULT_LABEL_ELEMENTS = [
  { id: 'brand', type: 'text', field: 'static', text: 'URDUME · WMS', x: 4, y: 3, w: 60, font_size: 3.2, bold: true, align: 'left', mono: true },
  { id: 'loc_cap', type: 'text', field: 'static', text: 'ENDEREÇO', x: 62, y: 3, w: 34, font_size: 2.2, bold: false, align: 'left', mono: true },
  { id: 'loc', type: 'text', field: 'location', x: 62, y: 6, w: 34, font_size: 5.4, bold: true, align: 'left', mono: true },
  { id: 'bar', type: 'barcode', field: 'pallet_code', x: 4, y: 10, w: 54, h: 11 },
  { id: 'code', type: 'text', field: 'pallet_code', x: 4, y: 22, w: 54, font_size: 3.2, bold: true, align: 'left', mono: true },
  { id: 'prod', type: 'text', field: 'product_name', x: 4, y: 27.5, w: 92, font_size: 3.4, bold: true, align: 'left', mono: false },
  { id: 'sku', type: 'text', field: 'product_sku', prefix: 'SKU ', x: 4, y: 34, w: 42, font_size: 2.8, bold: false, align: 'left', mono: true },
  { id: 'qty', type: 'text', field: 'qty', prefix: 'QTD ', x: 68, y: 34, w: 28, font_size: 2.8, bold: true, align: 'right', mono: true },
  { id: 'batch', type: 'text', field: 'batch', prefix: 'LOTE ', x: 4, y: 38.8, w: 34, font_size: 2.8, bold: false, align: 'left', mono: true },
  { id: 'exp', type: 'text', field: 'expiry', prefix: 'VAL ', x: 38, y: 38.8, w: 32, font_size: 2.8, bold: true, align: 'left', mono: true },
  { id: 'rec', type: 'text', field: 'received_at', prefix: 'REC ', x: 70, y: 38.8, w: 26, font_size: 2.5, bold: false, align: 'right', mono: true },
  { id: 'foot', type: 'text', field: 'static', text: 'feito à mão · preço de gente', x: 4, y: 44.6, w: 70, font_size: 2.1, bold: false, align: 'left', mono: true }
];

export function parseTemplate(row) {
  if (!row) return null;
  const elements = parseJson(row.elements, []);
  return { ...row, elements: Array.isArray(elements) ? elements : [], is_default: !!row.is_default };
}

/* ---------- seed ---------- */
export const SEED_ADMIN = {
  name: process.env.WMS_ADMIN_NAME || 'Administrador',
  email: (process.env.WMS_ADMIN_EMAIL || 'admin@urdume.dev').toLowerCase(),
  password: process.env.WMS_ADMIN_PASSWORD || 'urdume123'
};

export async function seedDatabase() {
  await initSchema();
  const ts = nowISO();

  const counts = await db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM roles) AS roles,
      (SELECT COUNT(*) FROM users) AS users,
      (SELECT COUNT(*) FROM label_templates) AS templates,
      (SELECT COUNT(*) FROM settings WHERE key IN ('expiry_critical_days', 'expiry_warning_days')) AS settings
  `).get();

  const stmts = [];
  if (Number(counts.settings) < 2) {
    stmts.push({ sql: "INSERT INTO settings (key, value) VALUES ('expiry_critical_days', '30') ON CONFLICT(key) DO NOTHING", params: [] });
    stmts.push({ sql: "INSERT INTO settings (key, value) VALUES ('expiry_warning_days', '60') ON CONFLICT(key) DO NOTHING", params: [] });
  }
  if (Number(counts.roles) === 0) {
    for (const role of DEFAULT_ROLES) {
      stmts.push({
        sql: 'INSERT INTO roles (name, description, permissions, is_system, created_at) VALUES (?, ?, ?, ?, ?)',
        params: [role.name, role.description, JSON.stringify(role.permissions), role.is_system || 0, ts]
      });
    }
  }
  if (Number(counts.templates) === 0) {
    stmts.push({
      sql: 'INSERT INTO label_templates (name, width_mm, height_mm, elements, is_default, created_at) VALUES (?, ?, ?, ?, 1, ?)',
      params: ['Palete padrão · 100×50 mm', 100, 50, JSON.stringify(DEFAULT_LABEL_ELEMENTS), ts]
    });
  }
  if (stmts.length) await db.batch(stmts);

  let createdAdmin = false;
  if (Number(counts.users) === 0) {
    const adminRole = (await db.prepare('SELECT id FROM roles WHERE is_system = 1 ORDER BY id LIMIT 1').get())
      || (await db.prepare('SELECT id FROM roles ORDER BY id LIMIT 1').get());
    if (adminRole) {
      await db.prepare('INSERT INTO users (name, email, password_hash, role_id, active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
        .run(SEED_ADMIN.name, SEED_ADMIN.email, hashPassword(SEED_ADMIN.password), adminRole.id, ts);
      createdAdmin = true;
    }
  }

  return { createdAdmin };
}

export { DB_FILE, ROOT };
