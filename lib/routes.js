import crypto from 'node:crypto';
import {
  db, nowISO, todayISO, getSetting, setSetting, getThresholds, daysUntil, decoratePallet,
  PALLET_SELECT, getPalletRow, getPalletByCode, parseJson, parsePermissions, parseTemplate,
  hashPassword, verifyPassword, DEFAULT_LABEL_ELEMENTS
} from './db.js';
import {
  PERMISSIONS, ALL_PERMISSION_KEYS, cleanPermissions, can,
  ZONE_TYPES, LOCATION_TYPES, LOCATION_STATUS
} from './permissions.js';
import { HttpError } from './http.js';

export const LABEL_FIELDS = [
  { id: 'pallet_code', label: 'Código do palete' },
  { id: 'product_sku', label: 'SKU do produto' },
  { id: 'product_name', label: 'Nome do produto' },
  { id: 'product_barcode', label: 'Código de barras do produto' },
  { id: 'product_description', label: 'Descrição do produto' },
  { id: 'product_unit', label: 'Unidade do produto' },
  { id: 'product_weight', label: 'Peso do produto (kg)' },
  { id: 'batch', label: 'Lote' },
  { id: 'expiry', label: 'Validade' },
  { id: 'qty', label: 'Quantidade' },
  { id: 'location', label: 'Endereço atual' },
  { id: 'zone', label: 'Zona / área' },
  { id: 'received_at', label: 'Data de recebimento' },
  { id: 'static', label: 'Texto fixo' }
];

const LABEL_BARCODE_FIELDS = ['pallet_code', 'product_barcode'];

const ZONE_TYPE_IDS = ZONE_TYPES.map(t => t.id);
const LOCATION_TYPE_IDS = LOCATION_TYPES.map(t => t.id);
const LOCATION_STATUS_IDS = LOCATION_STATUS.map(t => t.id);
const LABEL_FIELD_IDS = LABEL_FIELDS.map(f => f.id);
const CODE39_RE = /^[A-Z0-9\-. $/+%]+$/;

/* ---------- validation helpers ---------- */
function text(value, label, { required = false, max = 200, upper = false } = {}) {
  let v = value == null ? '' : String(value).trim();
  if (upper) v = v.toUpperCase();
  if (required && !v) throw new HttpError(400, `${label} é obrigatório.`);
  if (v.length > max) throw new HttpError(400, `${label} deve ter no máximo ${max} caracteres.`);
  return v;
}

function integer(value, label, { min = 0, max = 1000000, fallback = 0, required = false } = {}) {
  if (value === '' || value == null) {
    if (required) throw new HttpError(400, `${label} é obrigatório.`);
    return fallback;
  }
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n)) throw new HttpError(400, `${label} deve ser um número inteiro.`);
  if (n < min || n > max) throw new HttpError(400, `${label} deve estar entre ${min} e ${max}.`);
  return n;
}

function number(value, label, { min = 0, max = 100000000, fallback = 0 } = {}) {
  if (value === '' || value == null) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new HttpError(400, `${label} deve ser um número.`);
  if (n < min || n > max) throw new HttpError(400, `${label} deve estar entre ${min} e ${max}.`);
  return n;
}

function bool(value) {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 'on';
}

function dateValue(value, label, { required = false } = {}) {
  const v = value == null ? '' : String(value).trim();
  if (!v) {
    if (required) throw new HttpError(400, `${label} é obrigatória.`);
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new HttpError(400, `${label} deve estar no formato AAAA-MM-DD.`);
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new HttpError(400, `${label} inválida.`);
  }
  return v;
}

function emailValue(value) {
  const v = text(value, 'E-mail', { required: true, max: 160 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new HttpError(400, 'E-mail inválido.');
  return v;
}

function passwordValue(value, label = 'Senha') {
  const v = value == null ? '' : String(value);
  if (v.length < 6) throw new HttpError(400, `${label} deve ter pelo menos 6 caracteres.`);
  if (v.length > 200) throw new HttpError(400, `${label} é muito longa.`);
  return v;
}

function idParam(ctx, name = 'id') {
  const n = Number(ctx.params[name]);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'Identificador inválido.');
  return n;
}

/* ---------- user / role serializers ---------- */
function serializeUser(row) {
  if (!row) return null;
  const perms = parsePermissions(row.role_permissions);
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role_id: row.role_id,
    role_name: row.role_name,
    permissions: perms.includes('*') ? ['*'] : perms,
    active: !!row.active,
    created_at: row.created_at
  };
}

async function getUserRow(id) {
  return await db.prepare(`
    SELECT u.id, u.name, u.email, u.role_id, u.active, u.created_at,
           r.name AS role_name, r.permissions AS role_permissions
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE u.id = ?
  `).get(id);
}

async function getUserByEmail(email) {
  return await db.prepare(`
    SELECT u.*, r.name AS role_name, r.permissions AS role_permissions
    FROM users u JOIN roles r ON r.id = u.role_id
    WHERE u.email = ?
  `).get(email);
}

function serializeRole(row) {
  if (!row) return null;
  const perms = parsePermissions(row.permissions);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    permissions: row.is_system ? ['*'] : perms,
    is_system: !!row.is_system,
    user_count: row.user_count != null ? row.user_count : undefined,
    created_at: row.created_at
  };
}

async function activeAdminCount(excludeUserId = 0) {
  const rows = await db.prepare(`
    SELECT u.id, r.permissions FROM users u JOIN roles r ON r.id = u.role_id
    WHERE u.active = 1 AND u.id != ?
  `).all(excludeUserId);
  return rows.filter(r => parsePermissions(r.permissions).includes('*')).length;
}

async function roleUsesAdmin(roleId) {
  const role = await db.prepare('SELECT permissions FROM roles WHERE id = ?').get(roleId);
  return role ? parsePermissions(role.permissions).includes('*') : false;
}

/* ---------- structure helpers ---------- */
const LOCATION_SELECT = `
  SELECT l.*, z.code AS zone_code, z.name AS zone_name, z.color AS zone_color, z.type AS zone_type,
         pr.sku AS product_sku, pr.name AS product_name, pr.unit AS product_unit,
         (SELECT COUNT(*) FROM pallets p WHERE p.location_id = l.id) AS pallets,
         (SELECT COALESCE(SUM(p.qty), 0) FROM pallets p WHERE p.location_id = l.id) AS qty
  FROM locations l
  JOIN zones z ON z.id = l.zone_id
  LEFT JOIN products pr ON pr.id = l.product_id
`;

async function getLocationRow(id) {
  const row = await db.prepare(`${LOCATION_SELECT} WHERE l.id = ?`).get(id);
  return row || null;
}

async function getZoneRow(id) {
  return await db.prepare('SELECT * FROM zones WHERE id = ?').get(id);
}

function validateZonePayload(body, existing = null) {
  const code = text(body.code ?? existing?.code, 'Código da zona', { required: true, max: 12, upper: true });
  if (!/^[A-Z0-9_-]+$/.test(code)) throw new HttpError(400, 'Código da zona deve usar apenas letras, números, hífen ou sublinhado.');
  const name = text(body.name ?? existing?.name, 'Nome da zona', { required: true, max: 80 });
  const type = text(body.type ?? existing?.type ?? 'storage', 'Tipo da zona', { required: true });
  if (!ZONE_TYPE_IDS.includes(type)) throw new HttpError(400, 'Tipo de zona inválido.');
  const color = text(body.color ?? existing?.color ?? '#A3B86C', 'Cor', { required: true, max: 7 });
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new HttpError(400, 'Cor deve estar no formato hexadecimal (#RRGGBB).');
  const description = text(body.description ?? existing?.description ?? '', 'Descrição', { max: 300 });
  return { code, name, type, color: color.toUpperCase(), description };
}

async function validateLocationPayload(body, existing = null) {
  const code = text(body.code ?? existing?.code, 'Código da posição', { required: true, max: 40, upper: true });
  if (/\s/.test(code)) throw new HttpError(400, 'Código da posição não pode conter espaços.');
  const zoneId = integer(body.zone_id ?? existing?.zone_id, 'Zona', { min: 1, required: true });
  const zone = await getZoneRow(zoneId);
  if (!zone) throw new HttpError(400, 'Zona não encontrada.');
  const type = text(body.type ?? existing?.type ?? 'pallet', 'Tipo da posição', { required: true });
  if (!LOCATION_TYPE_IDS.includes(type)) throw new HttpError(400, 'Tipo de posição inválido.');
  const aisle = text(body.aisle ?? existing?.aisle ?? '', 'Rua', { max: 16, upper: true });
  const bay = integer(body.bay ?? existing?.bay ?? 0, 'Coluna', { min: 0, max: 100000, fallback: 0 });
  const level = integer(body.level ?? existing?.level ?? 0, 'Nível', { min: 0, max: 100000, fallback: 0 });
  const capacity = integer(body.capacity ?? existing?.capacity ?? 1, 'Capacidade (paletes)', { min: 0, max: 9999, fallback: 1 });
  const status = text(body.status ?? existing?.status ?? 'active', 'Status', { required: true });
  if (!LOCATION_STATUS_IDS.includes(status)) throw new HttpError(400, 'Status de posição inválido.');

  let productId = body.product_id !== undefined ? body.product_id : existing?.product_id;
  if (productId === '' || productId == null) productId = null;
  else {
    productId = integer(productId, 'Produto fixo', { min: 1 });
    const prod = await db.prepare('SELECT id, name FROM products WHERE id = ?').get(productId);
    if (!prod) throw new HttpError(400, 'Produto fixo não encontrado.');
  }
  const pickMin = number(body.pick_min ?? existing?.pick_min ?? 0, 'Estoque mínimo de picking', { min: 0, max: 1000000 });
  const pickMax = number(body.pick_max ?? existing?.pick_max ?? 0, 'Estoque máximo de picking', { min: 0, max: 1000000 });
  if (pickMax > 0 && pickMax < pickMin) throw new HttpError(400, 'O máximo de picking não pode ser menor que o mínimo.');
  if ((pickMin > 0 || pickMax > 0) && !productId) {
    throw new HttpError(400, 'Posições com mínimo/máximo de picking precisam de um produto fixo.');
  }
  if (pickMin > 0 && type !== 'picking') {
    throw new HttpError(400, 'Mínimo de picking só é permitido em posições do tipo "Face de picking".');
  }
  const notes = text(body.notes ?? existing?.notes ?? '', 'Observações', { max: 300 });
  return { code, zone_id: zoneId, type, aisle, bay, level, capacity, status, product_id: productId, pick_min: pickMin, pick_max: pickMax, notes };
}

function decorateLocation(row) {
  if (!row) return null;
  return {
    ...row,
    capacity: row.capacity,
    free_slots: row.capacity > 0 ? Math.max(0, row.capacity - Number(row.pallets || 0)) : null,
    is_picking: row.pick_min > 0 || row.type === 'picking'
  };
}

/* ---------- movement helpers ---------- */
function classifyMove(from, to) {
  if (!from) return 'alocacao';
  const horizontal = (from.aisle || '') !== (to.aisle || '') || Number(from.bay) !== Number(to.bay);
  const vertical = Number(from.level) !== Number(to.level);
  if (horizontal && vertical) return 'horizontal_vertical';
  if (horizontal) return 'horizontal';
  if (vertical) return 'vertical';
  return 'transferencia';
}

async function occupancy(locationId) {
  return await db.prepare('SELECT COUNT(*) AS pallets, COALESCE(SUM(qty), 0) AS qty FROM pallets WHERE location_id = ?').get(locationId);
}

async function movePallet({ pallet, fromLoc, toLoc, type, user, note = '' }) {
  const ts = nowISO();
  const results = await db.batch([
    {
      sql: "UPDATE pallets SET location_id = ?, status = 'stored' WHERE id = ?",
      params: [toLoc.id, pallet.id]
    },
    {
      sql: `
        INSERT INTO movements (pallet_id, pallet_code, from_location_id, to_location_id, from_code, to_code, type, qty, user_id, user_name, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING *
      `,
      params: [
        pallet.id, pallet.code,
        fromLoc ? fromLoc.id : null, toLoc.id,
        fromLoc ? fromLoc.code : '', toLoc.code,
        type, pallet.qty, user ? user.id : null, user ? user.name : '', note, ts
      ]
    }
  ]);
  return results[1].rows[0];
}

async function checkDestination(toLoc, pallet, fromLocId) {
  if (!toLoc) throw new HttpError(404, 'Posição de destino não encontrada.');
  if (toLoc.status !== 'active') throw new HttpError(400, `Posição ${toLoc.code} está bloqueada.`);
  if (fromLocId && toLoc.id === fromLocId) throw new HttpError(400, 'O palete já está nesta posição.');
  if (toLoc.product_id && toLoc.product_id !== pallet.product_id) {
    throw new HttpError(409, `A posição ${toLoc.code} é fixa para outro produto.`);
  }
  if (toLoc.capacity > 0) {
    const occ = (await occupancy(toLoc.id)).pallets;
    if (occ >= toLoc.capacity) throw new HttpError(409, `Posição ${toLoc.code} está cheia (${occ}/${toLoc.capacity}).`);
  }
}

/* ---------- pallet code ---------- */
async function nextPalletCode() {
  const rows = await db.prepare("SELECT code FROM pallets WHERE code LIKE 'PLT-%'").all();
  const used = new Set();
  let max = 0;
  for (const r of rows) {
    used.add(r.code);
    const m = /^PLT-(\d+)$/.exec(r.code);
    if (m) max = Math.max(max, Number(m[1]));
  }
  let n = max + 1;
  let code;
  do {
    code = 'PLT-' + String(n).padStart(5, '0');
    n++;
  } while (used.has(code));
  return code;
}

/* ---------- picking helpers ---------- */
async function buildPickingSuggestions(thresholds, today = todayISO()) {
  const locs = await db.prepare(`
    SELECT l.*, z.code AS zone_code, z.name AS zone_name,
           pr.sku AS product_sku, pr.name AS product_name, pr.unit AS product_unit,
           (SELECT COUNT(*) FROM pallets p WHERE p.location_id = l.id) AS occ_pallets,
           (SELECT COALESCE(SUM(p.qty), 0) FROM pallets p WHERE p.location_id = l.id) AS occ_qty
    FROM locations l
    JOIN zones z ON z.id = l.zone_id
    LEFT JOIN products pr ON pr.id = l.product_id
    WHERE l.pick_min > 0 AND l.status = 'active'
    ORDER BY z.code, l.aisle, l.bay, l.level, l.code
  `).all();

  // Uma única consulta para todos os paletes candidatos a origem (FEFO) das faces abaixo do mínimo.
  const candidates = await db.prepare(`
    SELECT p.*, pr.sku AS product_sku, pr.name AS product_name, pr.unit AS product_unit,
           l.code AS location_code, l.aisle AS location_aisle, l.bay AS location_bay,
           l.level AS location_level, l.type AS location_type, l.zone_id AS location_zone_id,
           z.code AS zone_code, z.name AS zone_name
    FROM pallets p
    JOIN products pr ON pr.id = p.product_id
    JOIN locations l ON l.id = p.location_id
    LEFT JOIN zones z ON z.id = l.zone_id
    WHERE p.location_id IS NOT NULL AND p.status = 'stored'
      AND l.type != 'picking' AND l.status = 'active'
      AND (p.expiry_date IS NULL OR p.expiry_date >= ?)
    ORDER BY (p.expiry_date IS NULL) ASC, p.expiry_date ASC, p.received_at ASC, p.id ASC
  `).all(today);

  const byProduct = new Map();
  for (const p of candidates) {
    const key = Number(p.product_id);
    if (!byProduct.has(key)) byProduct.set(key, []);
    byProduct.get(key).push(p);
  }

  const out = [];
  for (const loc of locs) {
    const occQty = Number(loc.occ_qty || 0);
    if (occQty >= loc.pick_min) continue;
    const target = loc.pick_max > 0 ? loc.pick_max : loc.pick_min;
    const deficit = Math.max(0, target - occQty);
    let source = null;
    let alternatives = 0;
    if (loc.product_id) {
      const list = (byProduct.get(Number(loc.product_id)) || []).filter(p => Number(p.location_id) !== Number(loc.id));
      if (list.length) {
        source = decoratePallet(list[0], thresholds, today);
        alternatives = list.length - 1;
      }
    }
    out.push({
      location_id: loc.id,
      location_code: loc.code,
      zone_code: loc.zone_code,
      zone_name: loc.zone_name,
      aisle: loc.aisle,
      bay: loc.bay,
      level: loc.level,
      capacity: loc.capacity,
      product_id: loc.product_id,
      product_sku: loc.product_sku,
      product_name: loc.product_name,
      product_unit: loc.product_unit,
      current_qty: occQty,
      pick_min: loc.pick_min,
      pick_max: loc.pick_max,
      target_qty: target,
      deficit: deficit > 0 ? deficit : loc.pick_min - occQty,
      source,
      alternatives,
      has_source: !!source
    });
  }
  return out;
}

/* ---------- consultas em lote (evita N+1 no D1) ---------- */
async function fetchRowsByIds(selectSql, aliasColumn, ids, chunkSize = 90) {
  const unique = [...new Set(ids.map(Number).filter(Number.isFinite))];
  const out = [];
  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await db.prepare(`${selectSql} WHERE ${aliasColumn} IN (${placeholders})`).all(...chunk);
    out.push(...rows);
  }
  return out;
}

async function runInChunks(statements, chunkSize = 200) {
  for (let i = 0; i < statements.length; i += chunkSize) {
    await db.batch(statements.slice(i, i + chunkSize));
  }
}

/* ---------- label template validation ---------- */
const LABEL_FONT_FAMILIES = ['sans', 'mono', 'serif'];
const LABEL_BORDER_STYLES = ['solid', 'dashed', 'dotted'];
const LABEL_VALIGNS = ['top', 'middle', 'bottom'];
function labelColor(value, fallback = '') {
  const s = String(value || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : fallback;
}

function validateTemplate(body, existing = null) {
  const name = text(body.name ?? existing?.name, 'Nome do modelo', { required: true, max: 80 });
  const width = number(body.width_mm ?? existing?.width_mm ?? 100, 'Largura (mm)', { min: 20, max: 300, fallback: 100 });
  const height = number(body.height_mm ?? existing?.height_mm ?? 50, 'Altura (mm)', { min: 15, max: 300, fallback: 50 });
  const rawEls = body.elements ?? parseJson(existing?.elements || '[]', []);
  if (!Array.isArray(rawEls)) throw new HttpError(400, 'Elementos do modelo inválidos.');
  if (rawEls.length > 80) throw new HttpError(400, 'O modelo pode ter no máximo 80 elementos.');
  const seen = new Set();
  const elements = rawEls.map((raw, i) => {
    const r = raw && typeof raw === 'object' ? raw : {};
    const type = text(r.type, `Tipo do elemento ${i + 1}`, { required: true });
    if (!['text', 'barcode', 'box'].includes(type)) throw new HttpError(400, 'Tipo de elemento inválido (use texto, código de barras ou caixa).');
    let id = text(r.id || `${type}-${i + 1}`, 'ID do elemento', { max: 40 });
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || seen.has(id)) id = `${type}-${i + 1}-${Math.random().toString(36).slice(2, 6)}`;
    seen.add(id);
    const x = number(r.x, 'X do elemento', { min: 0, max: width, fallback: 0 });
    const y = number(r.y, 'Y do elemento', { min: 0, max: height, fallback: 0 });
    const w = number(r.w, 'Largura do elemento', { min: 1, max: width, fallback: width * 0.5 });
    const el = {
      id, type, x, y, w,
      opacity: number(r.opacity, 'Opacidade do elemento', { min: 0, max: 1, fallback: 1 }),
      rotation: number(r.rotation, 'Rotação do elemento', { min: -180, max: 180, fallback: 0 })
    };
    if (type === 'box') {
      el.h = number(r.h, 'Altura da caixa', { min: 1, max: height, fallback: height * 0.5 });
      el.border = r.border === undefined ? true : bool(r.border);
      el.border_width = number(r.border_width, 'Espessura da borda', { min: 0, max: 5, fallback: 0.35 });
      el.border_color = labelColor(r.border_color, '#000000');
      el.border_style = LABEL_BORDER_STYLES.includes(r.border_style) ? r.border_style : 'solid';
      el.fill = labelColor(r.fill, '');
      el.radius = number(r.radius, 'Arredondamento da caixa', { min: 0, max: 50, fallback: 0 });
    } else if (type === 'barcode') {
      el.h = number(r.h, 'Altura do código de barras', { min: 3, max: height, fallback: 12 });
      el.field = text(r.field || 'pallet_code', 'Campo do código de barras', { required: true });
      if (!LABEL_BARCODE_FIELDS.includes(el.field)) {
        throw new HttpError(400, 'O código de barras usa apenas os campos "Código do palete" ou "Código de barras do produto".');
      }
      el.color = labelColor(r.color, '#000000');
      el.background = labelColor(r.background, '');
      el.show_text = bool(r.show_text);
      el.text_size = number(r.text_size, 'Tamanho do texto do código de barras', { min: 1, max: 8, fallback: 2.6 });
    } else {
      el.field = text(r.field || 'static', 'Campo do texto', { required: true });
      if (!LABEL_FIELD_IDS.includes(el.field)) throw new HttpError(400, 'Campo de texto inválido no modelo.');
      el.text = text(r.text ?? (el.field === 'static' ? 'Texto' : ''), 'Texto fixo', { max: 200 });
      el.prefix = text(r.prefix ?? '', 'Prefixo', { max: 40 });
      el.font_size = number(r.font_size, 'Tamanho da fonte', { min: 1, max: 50, fallback: 3 });
      el.font_family = LABEL_FONT_FAMILIES.includes(r.font_family)
        ? r.font_family
        : (bool(r.mono) ? 'mono' : 'sans');
      el.bold = bool(r.bold);
      el.italic = bool(r.italic);
      el.underline = bool(r.underline);
      el.uppercase = bool(r.uppercase);
      el.align = ['left', 'center', 'right'].includes(r.align) ? r.align : 'left';
      el.valign = LABEL_VALIGNS.includes(r.valign) ? r.valign : 'top';
      el.mono = el.font_family === 'mono';
      el.color = labelColor(r.color, '#000000');
      el.background = labelColor(r.background, '');
      el.line_height = number(r.line_height, 'Altura da linha', { min: 0.8, max: 3, fallback: 1.18 });
      el.letter_spacing = number(r.letter_spacing, 'Espaçamento entre letras', { min: -2, max: 5, fallback: 0 });
      el.padding = number(r.padding, 'Margem interna do texto', { min: 0, max: 20, fallback: 0 });
      el.h = r.h == null || r.h === '' || Number(r.h) === 0
        ? 0
        : number(r.h, 'Altura do texto', { min: 1, max: height, fallback: 0 });
      if (el.field === 'static' && !el.text.trim()) throw new HttpError(400, 'Um texto fixo não pode ficar vazio.');
    }
    return el;
  });
  return { name, width_mm: width, height_mm: height, elements, is_default: bool(body.is_default) };
}

/* ============================================================
   ROUTES
   ============================================================ */
export function registerRoutes(router, helpers) {
  const loginAttempts = new Map();

  function requireAny(ctx, perms) {
    if (!perms.some(p => can(ctx.user, p))) throw new HttpError(403, 'Você não tem permissão para esta ação.');
  }

  async function bootstrapPayload(user) {
    const row = await getUserRow(user.id);
    const settings = await getThresholds();
    return {
      user: serializeUser({ ...row }),
      catalog: PERMISSIONS,
      settings,
      zone_types: ZONE_TYPES,
      location_types: LOCATION_TYPES,
      location_status: LOCATION_STATUS,
      label_fields: LABEL_FIELDS
    };
  }

  /* ---------------- auth ---------------- */
  router.add('POST', '/api/auth/login', 'public', async (ctx) => {
    const ip = ctx.req.socket.remoteAddress || 'local';
    const attempt = loginAttempts.get(ip);
    const now = Date.now();
    if (attempt && attempt.reset > now && attempt.count >= 15) {
      throw new HttpError(429, 'Muitas tentativas de login. Aguarde alguns minutos.');
    }
    const email = String(ctx.body.email || '').trim().toLowerCase();
    const password = String(ctx.body.password || '');
    const row = email ? await getUserByEmail(email) : null;
    if (!row || !row.active || !verifyPassword(password, row.password_hash)) {
      const next = attempt && attempt.reset > now ? { count: attempt.count + 1, reset: attempt.reset } : { count: 1, reset: now + 10 * 60 * 1000 };
      loginAttempts.set(ip, next);
      throw new HttpError(401, 'E-mail ou senha incorretos.');
    }
    loginAttempts.delete(ip);
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(now + helpers.SESSION_HOURS * 3600 * 1000).toISOString();
    await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowISO());
    await db.prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(token, row.id, expires, nowISO());
    ctx.headers = { 'Set-Cookie': helpers.sessionCookie(token, helpers.SESSION_HOURS * 3600) };
    return await bootstrapPayload(row);
  });

  router.add('POST', '/api/auth/logout', 'auth', async (ctx) => {
    const token = (ctx.req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('wms_session='));
    if (token) {
      const value = decodeURIComponent(token.split('=').slice(1).join('='));
      await db.prepare('DELETE FROM sessions WHERE token = ?').run(value);
    }
    ctx.headers = { 'Set-Cookie': helpers.clearSessionCookie() };
    return { ok: true };
  });

  router.add('GET', '/api/auth/me', 'auth', async (ctx) => bootstrapPayload(ctx.user));

  router.add('POST', '/api/auth/password', 'auth', async (ctx) => {
    const row = await getUserRow(ctx.user.id);
    const full = await db.prepare('SELECT password_hash FROM users WHERE id = ?').get(ctx.user.id);
    if (!verifyPassword(String(ctx.body.current_password || ''), full.password_hash)) {
      throw new HttpError(400, 'Senha atual incorreta.');
    }
    const next = passwordValue(ctx.body.new_password, 'Nova senha');
    await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(next), ctx.user.id);
    return { ok: true, user: serializeUser(row) };
  });

  /* ---------------- users ---------------- */
  router.add('GET', '/api/users', 'users.manage', async () => {
    const rows = await db.prepare(`
      SELECT u.id, u.name, u.email, u.role_id, u.active, u.created_at,
             r.name AS role_name, r.permissions AS role_permissions
      FROM users u JOIN roles r ON r.id = u.role_id
      ORDER BY u.name COLLATE NOCASE
    `).all();
    return { users: rows.map(serializeUser) };
  });

  router.add('POST', '/api/users', 'users.manage', async (ctx) => {
    const name = text(ctx.body.name, 'Nome', { required: true, max: 100 });
    const email = emailValue(ctx.body.email);
    const password = passwordValue(ctx.body.password);
    const roleId = integer(ctx.body.role_id, 'Papel', { min: 1, required: true });
    const role = await db.prepare('SELECT * FROM roles WHERE id = ?').get(roleId);
    if (!role) throw new HttpError(400, 'Papel não encontrado.');
    const active = ctx.body.active === undefined ? 1 : (bool(ctx.body.active) ? 1 : 0);
    if (await db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'Já existe um usuário com este e-mail.');
    const info = await db.prepare('INSERT INTO users (name, email, password_hash, role_id, active, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(name, email, hashPassword(password), roleId, active, nowISO());
    ctx.status = 201;
    return { user: serializeUser(await getUserRow(Number(info.lastInsertRowid))) };
  });

  router.add('PUT', '/api/users/:id', 'users.manage', async (ctx) => {
    const id = idParam(ctx);
    const existing = await getUserRow(id);
    if (!existing) throw new HttpError(404, 'Usuário não encontrado.');
    const name = text(ctx.body.name ?? existing.name, 'Nome', { required: true, max: 100 });
    const email = emailValue(ctx.body.email ?? existing.email);
    const roleId = integer(ctx.body.role_id ?? existing.role_id, 'Papel', { min: 1, required: true });
    const role = await db.prepare('SELECT * FROM roles WHERE id = ?').get(roleId);
    if (!role) throw new HttpError(400, 'Papel não encontrado.');
    const active = ctx.body.active === undefined ? existing.active : (bool(ctx.body.active) ? 1 : 0);
    if (id === ctx.user.id && !active) throw new HttpError(400, 'Você não pode desativar a própria conta.');
    const dup = await db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(email, id);
    if (dup) throw new HttpError(409, 'Já existe um usuário com este e-mail.');
    const wasAdmin = existing.active && parsePermissions(existing.role_permissions).includes('*');
    const willBeAdmin = active && await roleUsesAdmin(roleId);
    if (wasAdmin && !willBeAdmin && (await activeAdminCount(id)) === 0) {
      throw new HttpError(400, 'O sistema precisa de pelo menos um administrador ativo.');
    }
    await db.prepare('UPDATE users SET name = ?, email = ?, role_id = ?, active = ? WHERE id = ?').run(name, email, roleId, active, id);
    if (ctx.body.password !== undefined && String(ctx.body.password) !== '') {
      const pw = passwordValue(ctx.body.password, 'Nova senha');
      await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(pw), id);
    }
    if (!active) await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    return { user: serializeUser(await getUserRow(id)) };
  });

  router.add('DELETE', '/api/users/:id', 'users.manage', async (ctx) => {
    const id = idParam(ctx);
    if (id === ctx.user.id) throw new HttpError(400, 'Você não pode excluir a própria conta.');
    const existing = await getUserRow(id);
    if (!existing) throw new HttpError(404, 'Usuário não encontrado.');
    if (existing.active && parsePermissions(existing.role_permissions).includes('*') && (await activeAdminCount(id)) === 0) {
      throw new HttpError(400, 'O sistema precisa de pelo menos um administrador ativo.');
    }
    await db.prepare('DELETE FROM users WHERE id = ?').run(id);
    return { ok: true };
  });

  /* ---------------- roles ---------------- */
  router.add('GET', '/api/roles', 'users.manage', async () => {
    const rows = await db.prepare(`
      SELECT r.*, (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) AS user_count
      FROM roles r ORDER BY r.is_system DESC, r.name COLLATE NOCASE
    `).all();
    return { roles: rows.map(serializeRole) };
  });

  router.add('POST', '/api/roles', 'users.manage', async (ctx) => {
    const name = text(ctx.body.name, 'Nome do papel', { required: true, max: 60 });
    const description = text(ctx.body.description, 'Descrição', { max: 240 });
    if (await db.prepare('SELECT 1 FROM roles WHERE name = ?').get(name)) throw new HttpError(409, 'Já existe um papel com este nome.');
    const perms = cleanPermissions(ctx.body.permissions);
    if (!perms.length) throw new HttpError(400, 'Selecione pelo menos uma permissão para o papel.');
    const info = await db.prepare('INSERT INTO roles (name, description, permissions, is_system, created_at) VALUES (?, ?, ?, 0, ?)')
      .run(name, description, JSON.stringify(perms), nowISO());
    ctx.status = 201;
    const row = await db.prepare('SELECT r.*, 0 AS user_count FROM roles r WHERE r.id = ?').get(Number(info.lastInsertRowid));
    return { role: serializeRole(row) };
  });

  router.add('PUT', '/api/roles/:id', 'users.manage', async (ctx) => {
    const id = idParam(ctx);
    const existing = await db.prepare('SELECT * FROM roles WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Papel não encontrado.');
    const name = text(ctx.body.name ?? existing.name, 'Nome do papel', { required: true, max: 60 });
    const description = text(ctx.body.description ?? existing.description, 'Descrição', { max: 240 });
    const dup = await db.prepare('SELECT id FROM roles WHERE name = ? AND id != ?').get(name, id);
    if (dup) throw new HttpError(409, 'Já existe um papel com este nome.');
    let perms;
    if (existing.is_system) {
      perms = ['*'];
    } else {
      perms = cleanPermissions(ctx.body.permissions);
      if (!perms.length) throw new HttpError(400, 'Selecione pelo menos uma permissão para o papel.');
    }
    await db.prepare('UPDATE roles SET name = ?, description = ?, permissions = ? WHERE id = ?')
      .run(name, description, JSON.stringify(perms), id);
    const row = await db.prepare(`
      SELECT r.*, (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) AS user_count FROM roles r WHERE r.id = ?
    `).get(id);
    return { role: serializeRole(row) };
  });

  router.add('DELETE', '/api/roles/:id', 'users.manage', async (ctx) => {
    const id = idParam(ctx);
    const existing = await db.prepare('SELECT * FROM roles WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Papel não encontrado.');
    if (existing.is_system) throw new HttpError(400, 'O papel Administrador é protegido pelo sistema.');
    const users = (await db.prepare('SELECT COUNT(*) AS n FROM users WHERE role_id = ?').get(id)).n;
    if (users > 0) throw new HttpError(409, 'Existem usuários usando este papel. Reatribua-os antes de excluir.');
    await db.prepare('DELETE FROM roles WHERE id = ?').run(id);
    return { ok: true };
  });

  /* ---------------- zones ---------------- */
  router.add('GET', '/api/zones', 'auth', async () => {
    const rows = await db.prepare(`
      SELECT z.*,
        (SELECT COUNT(*) FROM locations l WHERE l.zone_id = z.id) AS locations,
        (SELECT COUNT(*) FROM locations l WHERE l.zone_id = z.id AND EXISTS (SELECT 1 FROM pallets p WHERE p.location_id = l.id)) AS occupied
      FROM zones z ORDER BY z.code
    `).all();
    return { zones: rows };
  });

  router.add('POST', '/api/zones', 'structure.manage', async (ctx) => {
    const data = validateZonePayload(ctx.body);
    if (await db.prepare('SELECT 1 FROM zones WHERE code = ?').get(data.code)) throw new HttpError(409, 'Já existe uma zona com este código.');
    const info = await db.prepare('INSERT INTO zones (code, name, type, color, description, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(data.code, data.name, data.type, data.color, data.description, nowISO());
    ctx.status = 201;
    return { zone: await getZoneRow(Number(info.lastInsertRowid)) };
  });

  router.add('PUT', '/api/zones/:id', 'structure.manage', async (ctx) => {
    const id = idParam(ctx);
    const existing = await getZoneRow(id);
    if (!existing) throw new HttpError(404, 'Zona não encontrada.');
    const data = validateZonePayload(ctx.body, existing);
    const dup = await db.prepare('SELECT id FROM zones WHERE code = ? AND id != ?').get(data.code, id);
    if (dup) throw new HttpError(409, 'Já existe uma zona com este código.');
    await db.prepare('UPDATE zones SET code = ?, name = ?, type = ?, color = ?, description = ? WHERE id = ?')
      .run(data.code, data.name, data.type, data.color, data.description, id);
    return { zone: await getZoneRow(id) };
  });

  router.add('DELETE', '/api/zones/:id', 'structure.manage', async (ctx) => {
    const id = idParam(ctx);
    const existing = await getZoneRow(id);
    if (!existing) throw new HttpError(404, 'Zona não encontrada.');
    const n = (await db.prepare('SELECT COUNT(*) AS n FROM locations WHERE zone_id = ?').get(id)).n;
    if (n > 0) throw new HttpError(409, 'Exclua ou mova as posições desta zona antes de removê-la.');
    await db.prepare('DELETE FROM zones WHERE id = ?').run(id);
    return { ok: true };
  });

  /* ---------------- locations ---------------- */
  router.add('GET', '/api/locations', 'auth', async (ctx) => {
    const where = [];
    const params = [];
    const zoneId = ctx.query.get('zone_id');
    if (zoneId) { where.push('l.zone_id = ?'); params.push(Number(zoneId)); }
    const type = ctx.query.get('type');
    if (type) { where.push('l.type = ?'); params.push(type); }
    const status = ctx.query.get('status');
    if (status) { where.push('l.status = ?'); params.push(status); }
    const q = (ctx.query.get('q') || '').trim();
    if (q) {
      where.push('(l.code LIKE ? OR l.aisle LIKE ? OR z.code LIKE ? OR pr.name LIKE ?)');
      const like = `%${q}%`;
      params.push(like, like, like, like);
    }
    const sql = `${LOCATION_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY z.code, l.aisle, l.bay, l.level, l.code LIMIT 5000`;
    const rows = await db.prepare(sql).all(...params);
    return { locations: rows.map(r => decorateLocation(r)) };
  });

  router.add('GET', '/api/locations/:id', 'auth', async (ctx) => {
    const id = idParam(ctx);
    const loc = await getLocationRow(id);
    if (!loc) throw new HttpError(404, 'Posição não encontrada.');
    const thresholds = await getThresholds();
    const palletRows = await db.prepare(`${PALLET_SELECT} WHERE p.location_id = ? ORDER BY (p.expiry_date IS NULL), p.expiry_date, p.code`).all(id);
    const pallets = palletRows.map(p => decoratePallet(p, thresholds));
    return { location: decorateLocation(loc), pallets };
  });

  router.add('POST', '/api/locations', 'structure.manage', async (ctx) => {
    const data = await validateLocationPayload(ctx.body);
    if (await db.prepare('SELECT 1 FROM locations WHERE code = ?').get(data.code)) throw new HttpError(409, 'Já existe uma posição com este código.');
    const info = await db.prepare(`
      INSERT INTO locations (code, zone_id, type, aisle, bay, level, capacity, status, product_id, pick_min, pick_max, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(data.code, data.zone_id, data.type, data.aisle, data.bay, data.level, data.capacity, data.status, data.product_id, data.pick_min, data.pick_max, data.notes, nowISO());
    ctx.status = 201;
    return { location: decorateLocation(await getLocationRow(Number(info.lastInsertRowid))) };
  });

  router.add('PUT', '/api/locations/:id', 'structure.manage', async (ctx) => {
    const id = idParam(ctx);
    const existing = await db.prepare('SELECT * FROM locations WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Posição não encontrada.');
    const data = await validateLocationPayload(ctx.body, existing);
    const dup = await db.prepare('SELECT id FROM locations WHERE code = ? AND id != ?').get(data.code, id);
    if (dup) throw new HttpError(409, 'Já existe uma posição com este código.');
    const occ = await occupancy(id);
    if (data.capacity > 0 && Number(occ.pallets) > data.capacity) {
      throw new HttpError(409, `A posição tem ${occ.pallets} palete(s); a capacidade não pode ser menor que isso.`);
    }
    if (data.product_id) {
      const mismatch = (await db.prepare('SELECT COUNT(*) AS n FROM pallets WHERE location_id = ? AND product_id != ?').get(id, data.product_id)).n;
      if (mismatch > 0) throw new HttpError(409, 'Há paletes de outro produto nesta posição; não é possível torná-la fixa para este produto.');
    }
    await db.prepare(`
      UPDATE locations SET code = ?, zone_id = ?, type = ?, aisle = ?, bay = ?, level = ?, capacity = ?, status = ?,
        product_id = ?, pick_min = ?, pick_max = ?, notes = ? WHERE id = ?
    `).run(data.code, data.zone_id, data.type, data.aisle, data.bay, data.level, data.capacity, data.status, data.product_id, data.pick_min, data.pick_max, data.notes, id);
    return { location: decorateLocation(await getLocationRow(id)) };
  });

  router.add('DELETE', '/api/locations/:id', 'structure.manage', async (ctx) => {
    const id = idParam(ctx);
    const existing = await db.prepare('SELECT * FROM locations WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Posição não encontrada.');
    const occ = await occupancy(id);
    if (occ.pallets > 0) throw new HttpError(409, 'A posição ainda tem paletes. Movimente-os antes de excluir.');
    await db.prepare('DELETE FROM locations WHERE id = ?').run(id);
    return { ok: true };
  });

  router.add('POST', '/api/locations/generate', 'structure.manage', async (ctx) => {
    const b = ctx.body;
    const zoneId = integer(b.zone_id, 'Zona', { min: 1, required: true });
    const zone = await getZoneRow(zoneId);
    if (!zone) throw new HttpError(400, 'Zona não encontrada.');
    const prefix = text(b.aisle_prefix ?? '', 'Prefixo da rua', { max: 3, upper: true });
    if (prefix && !/^[A-Z0-9]+$/.test(prefix)) throw new HttpError(400, 'Prefixo da rua deve ser alfanumérico.');
    const aisleStart = integer(b.aisle_start ?? 1, 'Rua inicial', { min: 0, max: 999, required: true });
    const aisleEnd = integer(b.aisle_end ?? 1, 'Rua final', { min: 0, max: 999, required: true });
    if (aisleEnd < aisleStart) throw new HttpError(400, 'A rua final deve ser maior ou igual à inicial.');
    const bays = integer(b.bays ?? 1, 'Colunas por rua', { min: 1, max: 500, required: true });
    const levels = integer(b.levels ?? 1, 'Níveis por rua', { min: 1, max: 200, required: true });
    const bayStart = integer(b.bay_start ?? 1, 'Coluna inicial', { min: 0, max: 9999, fallback: 1 });
    const levelStart = integer(b.level_start ?? 1, 'Nível inicial', { min: 0, max: 9999, fallback: 1 });
    const pattern = text(b.code_pattern ?? '{zone}-{aisle}-{bay:2}-{level:2}', 'Padrão de código', { required: true, max: 80 });
    const baseType = text(b.type ?? 'pallet', 'Tipo de posição', { required: true });
    if (!LOCATION_TYPE_IDS.includes(baseType)) throw new HttpError(400, 'Tipo de posição inválido.');
    const capacity = integer(b.capacity ?? 1, 'Capacidade', { min: 0, max: 9999, fallback: 1 });
    const status = text(b.status ?? 'active', 'Status', { required: true });
    if (!LOCATION_STATUS_IDS.includes(status)) throw new HttpError(400, 'Status inválido.');
    let productId = b.product_id === '' || b.product_id == null ? null : integer(b.product_id, 'Produto fixo', { min: 1 });
    if (productId) {
      if (!await db.prepare('SELECT 1 FROM products WHERE id = ?').get(productId)) throw new HttpError(400, 'Produto fixo não encontrado.');
    }
    const pickMin = number(b.pick_min ?? 0, 'Mínimo de picking', { min: 0, max: 1000000 });
    const pickMax = number(b.pick_max ?? 0, 'Máximo de picking', { min: 0, max: 1000000 });
    if (pickMax > 0 && pickMax < pickMin) throw new HttpError(400, 'O máximo de picking não pode ser menor que o mínimo.');
    if ((pickMin > 0 || pickMax > 0) && !productId) throw new HttpError(400, 'Posições com mínimo/máximo de picking precisam de um produto fixo.');
    if (pickMin > 0 && baseType !== 'picking') throw new HttpError(400, 'Mínimo de picking só é permitido em posições de picking.');

    const total = (aisleEnd - aisleStart + 1) * bays * levels;
    if (total > 5000) throw new HttpError(400, 'Geração muito grande: limite de 5.000 posições por vez.');
    const pad = (v, n) => String(v).padStart(n, '0');
    const codes = [];
    for (let a = aisleStart; a <= aisleEnd; a++) {
      const aisle = `${prefix}${pad(a, 2)}`;
      for (let bi = 0; bi < bays; bi++) {
        const bay = bayStart + bi;
        for (let li = 0; li < levels; li++) {
          const level = levelStart + li;
          const code = pattern.replace(/\{(\w+)(?::(\d+))?\}/g, (_, key, width) => {
            const map = { zone: zone.code, aisle, bay, level };
            const val = map[key] != null ? map[key] : '';
            return width ? pad(val, Number(width)) : String(val);
          }).toUpperCase().replace(/\s+/g, '');
          if (!code) throw new HttpError(400, 'O padrão gerou um código vazio.');
          codes.push({ code, aisle, bay, level });
        }
      }
    }
    const existing = new Set((await db.prepare('SELECT code FROM locations').all()).map(r => r.code));
    const seen = new Set();
    for (const c of codes) {
      if (existing.has(c.code) || seen.has(c.code)) throw new HttpError(409, `O código ${c.code} já existe. Ajuste o padrão ou o intervalo.`);
      seen.add(c.code);
    }
    const ts = nowISO();
    const insertSql = `
      INSERT INTO locations (code, zone_id, type, aisle, bay, level, capacity, status, product_id, pick_min, pick_max, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    await runInChunks(codes.map(c => ({
      sql: insertSql,
      params: [c.code, zoneId, baseType, c.aisle, c.bay, c.level, capacity, status, productId, pickMin, pickMax, '', ts]
    })), 200);
    ctx.status = 201;
    return { created: codes.length, first_code: codes[0].code, last_code: codes[codes.length - 1].code };
  });

  /* ---------------- products ---------------- */
  router.add('GET', '/api/products', 'auth', async (ctx) => {
    const rows = await db.prepare(`
      SELECT pr.*,
        (SELECT COUNT(*) FROM pallets p WHERE p.product_id = pr.id) AS pallets,
        (SELECT COUNT(*) FROM pallets p WHERE p.product_id = pr.id AND p.status = 'stored') AS stored_pallets,
        (SELECT COUNT(*) FROM pallets p WHERE p.product_id = pr.id AND p.status = 'loose') AS loose_pallets,
        (SELECT COALESCE(SUM(p.qty), 0) FROM pallets p WHERE p.product_id = pr.id) AS total_qty
      FROM products pr ORDER BY pr.name COLLATE NOCASE
    `).all();
    return { products: rows };
  });

  function validateProductPayload(body, existing = null) {
    const sku = text(body.sku ?? existing?.sku, 'SKU', { required: true, max: 40, upper: true });
    if (/\s/.test(sku)) throw new HttpError(400, 'SKU não pode conter espaços.');
    const name = text(body.name ?? existing?.name, 'Nome do produto', { required: true, max: 120 });
    const description = text(body.description ?? existing?.description ?? '', 'Descrição', { max: 400 });
    const barcode = text(body.barcode ?? existing?.barcode ?? '', 'Código de barras', { max: 60 });
    const unit = text(body.unit ?? existing?.unit ?? 'UN', 'Unidade', { required: true, max: 10, upper: true });
    const controls_batch = body.controls_batch === undefined ? (existing?.controls_batch || 0) : (bool(body.controls_batch) ? 1 : 0);
    const controls_expiry = body.controls_expiry === undefined ? (existing?.controls_expiry || 0) : (bool(body.controls_expiry) ? 1 : 0);
    const shelf_life_days = integer(body.shelf_life_days ?? existing?.shelf_life_days ?? 0, 'Vida útil (dias)', { min: 0, max: 36500, fallback: 0 });
    const weight_kg = number(body.weight_kg ?? existing?.weight_kg ?? 0, 'Peso (kg)', { min: 0, max: 100000, fallback: 0 });
    const max_stack = integer(body.max_stack ?? existing?.max_stack ?? 0, 'Empilhamento máximo', { min: 0, max: 999, fallback: 0 });
    const active = body.active === undefined ? (existing ? existing.active : 1) : (bool(body.active) ? 1 : 0);
    return { sku, name, description, barcode, unit, controls_batch, controls_expiry, shelf_life_days, weight_kg, max_stack, active };
  }

  router.add('POST', '/api/products', 'products.manage', async (ctx) => {
    const d = validateProductPayload(ctx.body);
    if (await db.prepare('SELECT 1 FROM products WHERE sku = ?').get(d.sku)) throw new HttpError(409, 'Já existe um produto com este SKU.');
    const info = await db.prepare(`
      INSERT INTO products (sku, name, description, barcode, unit, controls_batch, controls_expiry, shelf_life_days, weight_kg, max_stack, active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(d.sku, d.name, d.description, d.barcode, d.unit, d.controls_batch, d.controls_expiry, d.shelf_life_days, d.weight_kg, d.max_stack, d.active, nowISO());
    ctx.status = 201;
    return { product: await db.prepare('SELECT * FROM products WHERE id = ?').get(Number(info.lastInsertRowid)) };
  });

  router.add('PUT', '/api/products/:id', 'products.manage', async (ctx) => {
    const id = idParam(ctx);
    const existing = await db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Produto não encontrado.');
    const d = validateProductPayload(ctx.body, existing);
    const dup = await db.prepare('SELECT id FROM products WHERE sku = ? AND id != ?').get(d.sku, id);
    if (dup) throw new HttpError(409, 'Já existe um produto com este SKU.');
    if (!d.controls_batch || !d.controls_expiry) {
      const pallets = await db.prepare('SELECT batch, expiry_date FROM pallets WHERE product_id = ?').all(id);
      if (!d.controls_batch && pallets.some(p => p.batch)) throw new HttpError(409, 'Há paletes com lote; mantenha o controle de lote ativo.');
      if (!d.controls_expiry && pallets.some(p => p.expiry_date)) throw new HttpError(409, 'Há paletes com validade; mantenha o controle de validade ativo.');
    }
    await db.prepare(`
      UPDATE products SET sku = ?, name = ?, description = ?, barcode = ?, unit = ?, controls_batch = ?, controls_expiry = ?,
        shelf_life_days = ?, weight_kg = ?, max_stack = ?, active = ? WHERE id = ?
    `).run(d.sku, d.name, d.description, d.barcode, d.unit, d.controls_batch, d.controls_expiry, d.shelf_life_days, d.weight_kg, d.max_stack, d.active, id);
    return { product: await db.prepare('SELECT * FROM products WHERE id = ?').get(id) };
  });

  router.add('DELETE', '/api/products/:id', 'products.manage', async (ctx) => {
    const id = idParam(ctx);
    const existing = await db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Produto não encontrado.');
    const pallets = (await db.prepare('SELECT COUNT(*) AS n FROM pallets WHERE product_id = ?').get(id)).n;
    if (pallets > 0) throw new HttpError(409, 'O produto possui paletes no estoque e não pode ser excluído. Desative-o se necessário.');
    const locs = (await db.prepare('SELECT COUNT(*) AS n FROM locations WHERE product_id = ?').get(id)).n;
    if (locs > 0) throw new HttpError(409, 'O produto está vinculado a posições de picking. Desvincule antes de excluir.');
    await db.prepare('DELETE FROM products WHERE id = ?').run(id);
    return { ok: true };
  });

  /* ---------------- endereçamento automático (recebimento) ---------------- */
  function effectiveLocationCapacity(loc, product) {
    const cap = Number(loc.capacity) || 0;
    const maxStack = Number(product.max_stack) || 0;
    if (cap > 0 && maxStack > 0) return Math.min(cap, maxStack);
    if (cap > 0) return cap;
    if (maxStack > 0) return maxStack;
    return 0;
  }

  async function findAutoAllocationLocation(product, palletData) {
    const batch = String(palletData.batch || '');
    const expiry = String(palletData.expiry_date || '');
    const rows = await db.prepare(`
      SELECT l.*, z.code AS zone_code, z.name AS zone_name, z.type AS zone_type,
        (SELECT COUNT(*) FROM pallets p WHERE p.location_id = l.id) AS occ_pallets,
        (SELECT COUNT(*) FROM pallets p WHERE p.location_id = l.id AND p.product_id != ?) AS other_products,
        (SELECT COUNT(*) FROM pallets p WHERE p.location_id = l.id AND p.product_id = ?
           AND COALESCE(p.batch, '') = ? AND COALESCE(p.expiry_date, '') = ?) AS same_pallets
      FROM locations l
      JOIN zones z ON z.id = l.zone_id
      WHERE l.status = 'active'
        AND z.type = 'storage'
        AND l.type IN ('pallet', 'floor')
        AND l.pick_min = 0 AND l.pick_max = 0
        AND (l.product_id IS NULL OR l.product_id = ?)
    `).all(product.id, product.id, batch, expiry, product.id);

    const controlsBatchOrExpiry = !!product.controls_batch || !!product.controls_expiry;
    const candidates = [];
    for (const loc of rows) {
      const occ = Number(loc.occ_pallets || 0);
      if (Number(loc.other_products || 0) > 0) continue; // normalização: não mistura produtos no endereço
      const limit = effectiveLocationCapacity(loc, product);
      if (limit > 0 && occ >= limit) continue; // capacidade e empilhamento máximo do produto
      // Produtos com controle de lote/validade não compartilham endereço com outro lote/validade.
      if (controlsBatchOrExpiry && occ > 0 && Number(loc.same_pallets || 0) === 0) continue;
      candidates.push({
        loc,
        fixed: Number(loc.product_id) === Number(product.id) ? 0 : 1,
        same: occ > 0 ? 0 : 1,
        sameBatch: Number(loc.same_pallets || 0) > 0 ? 0 : 1,
        level: Number(loc.level) || 0,
        bay: Number(loc.bay) || 0,
        aisle: String(loc.aisle || ''),
        code: String(loc.code || '')
      });
    }
    candidates.sort((a, b) => {
      if (a.fixed !== b.fixed) return a.fixed - b.fixed; // posição fixa do produto primeiro
      if (a.same !== b.same) return a.same - b.same; // aproveita endereço já com o mesmo produto
      if (a.sameBatch !== b.sameBatch) return a.sameBatch - b.sameBatch; // agrupa mesmo lote/validade
      // níveis inferiores primeiro (segurança/peso); depois rua, coluna e código
      return a.level - b.level
        || a.aisle.localeCompare(b.aisle, 'pt-BR', { numeric: true })
        || a.bay - b.bay
        || a.code.localeCompare(b.code, 'pt-BR', { numeric: true });
    });
    return candidates.length ? candidates[0].loc : null;
  }

  /* ---------------- pallets ---------------- */
  router.add('GET', '/api/pallets', 'auth', async (ctx) => {
    requireAny(ctx, ['receiving.manage', 'pallets.manage', 'movements.manage', 'picking.manage', 'map.view', 'reports.view']);
    const where = [];
    const params = [];
    const status = ctx.query.get('status');
    if (status === 'loose' || status === 'stored') { where.push('p.status = ?'); params.push(status); }
    const locId = ctx.query.get('location_id');
    if (locId) { where.push('p.location_id = ?'); params.push(Number(locId)); }
    const prodId = ctx.query.get('product_id');
    if (prodId) { where.push('p.product_id = ?'); params.push(Number(prodId)); }
    const q = (ctx.query.get('q') || '').trim();
    if (q) {
      where.push('(p.code LIKE ? OR p.batch LIKE ? OR pr.sku LIKE ? OR pr.name LIKE ?)');
      const like = `%${q}%`;
      params.push(like, like, like, like);
    }
    const order = status === 'loose'
      ? 'ORDER BY p.received_at DESC, p.id DESC'
      : 'ORDER BY (p.expiry_date IS NULL) ASC, p.expiry_date ASC, p.code ASC';
    const rows = await db.prepare(`${PALLET_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ${order} LIMIT 3000`).all(...params);
    const thresholds = await getThresholds();
    return { pallets: rows.map(r => decoratePallet(r, thresholds)) };
  });

  router.add('GET', '/api/pallets/lookup', 'auth', async (ctx) => {
    requireAny(ctx, ['receiving.manage', 'pallets.manage', 'movements.manage', 'picking.manage', 'map.view']);
    const code = text(ctx.query.get('code'), 'Código', { required: true, max: 40, upper: true });
    const row = await getPalletByCode(code);
    if (!row) throw new HttpError(404, 'Palete não encontrado.');
    return { pallet: decoratePallet(row, await getThresholds()) };
  });

  router.add('POST', '/api/pallets', 'receiving.manage', async (ctx) => {
    const b = ctx.body;
    const productId = integer(b.product_id, 'Produto', { min: 1, required: true });
    const product = await db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!product) throw new HttpError(400, 'Produto não encontrado.');
    if (!product.active) throw new HttpError(400, 'Produto inativo não pode ser recebido.');
    const qty = number(b.qty, 'Quantidade', { min: 0.001, max: 100000000 });
    const batch = text(b.batch, 'Lote', { max: 40 });
    if (product.controls_batch && !batch) throw new HttpError(400, 'Este produto exige lote.');
    const expiry = dateValue(b.expiry_date, 'Validade', { required: !!product.controls_expiry });
    let code = text(b.code, 'Código do palete', { max: 40, upper: true });
    if (code) {
      if (!CODE39_RE.test(code)) throw new HttpError(400, 'Código do palete aceita apenas letras, números e - . espaço $ / + %.');
      if (await db.prepare('SELECT 1 FROM pallets WHERE code = ?').get(code)) throw new HttpError(409, 'Já existe um palete com este código.');
    } else {
      code = await nextPalletCode();
    }
    const note = text(b.note, 'Observação', { max: 200 });
    const autoAllocate = bool(b.auto_allocate);
    const info = await db.prepare(`
      INSERT INTO pallets (code, product_id, batch, expiry_date, qty, location_id, status, received_at, created_by, note)
      VALUES (?, ?, ?, ?, ?, NULL, 'loose', ?, ?, ?)
    `).run(code, productId, batch, expiry, qty, nowISO(), ctx.user.id, note);
    const palletId = Number(info.lastInsertRowid);

    let allocation = null;
    if (autoAllocate) {
      const loc = await findAutoAllocationLocation(product, { batch, expiry_date: expiry });
      if (loc) {
        const ts = nowISO();
        await db.batch([
          {
            sql: "UPDATE pallets SET location_id = ?, status = 'stored' WHERE id = ?",
            params: [loc.id, palletId]
          },
          {
            sql: `
              INSERT INTO movements (pallet_id, pallet_code, from_location_id, to_location_id, from_code, to_code, type, qty, user_id, user_name, note, created_at)
              VALUES (?, ?, NULL, ?, '', ?, 'alocacao', ?, ?, ?, ?, ?)
            `,
            params: [palletId, code, loc.id, loc.code, qty, ctx.user.id, ctx.user.name, 'Endereçamento automático no recebimento', ts]
          }
        ]);
        allocation = {
          allocated: true,
          location_id: loc.id,
          location_code: loc.code,
          zone_code: loc.zone_code,
          zone_name: loc.zone_name
        };
      } else {
        allocation = {
          allocated: false,
          reason: 'Nenhuma posição de armazenagem compatível e livre foi encontrada.'
        };
      }
    }

    ctx.status = 201;
    return {
      pallet: decoratePallet(await getPalletRow(palletId), await getThresholds()),
      allocation
    };
  });

  router.add('PUT', '/api/pallets/:id', 'pallets.manage', async (ctx) => {
    const id = idParam(ctx);
    const pallet = await db.prepare(`${PALLET_SELECT} WHERE p.id = ?`).get(id);
    if (!pallet) throw new HttpError(404, 'Palete não encontrado.');
    const product = await db.prepare('SELECT * FROM products WHERE id = ?').get(pallet.product_id);
    const qty = number(ctx.body.qty ?? pallet.qty, 'Quantidade', { min: 0.001, max: 100000000 });
    const batch = text(ctx.body.batch ?? pallet.batch, 'Lote', { max: 40 });
    if (product.controls_batch && !batch) throw new HttpError(400, 'Este produto exige lote.');
    const expiry = dateValue(ctx.body.expiry_date !== undefined ? ctx.body.expiry_date : pallet.expiry_date, 'Validade', { required: !!product.controls_expiry });
    const note = text(ctx.body.note ?? pallet.note, 'Observação', { max: 200 });
    await db.prepare('UPDATE pallets SET batch = ?, expiry_date = ?, qty = ?, note = ? WHERE id = ?').run(batch, expiry, qty, note, id);
    return { pallet: decoratePallet(await getPalletRow(id)) };
  });

  router.add('POST', '/api/pallets/allocate', 'pallets.manage', async (ctx) => {
    let assignments = ctx.body.assignments;
    if (!Array.isArray(assignments)) {
      const ids = Array.isArray(ctx.body.pallet_ids) ? ctx.body.pallet_ids : [];
      const locId = ctx.body.location_id;
      assignments = ids.map(pallet_id => ({ pallet_id, location_id: locId }));
    }
    if (!Array.isArray(assignments) || assignments.length === 0) throw new HttpError(400, 'Selecione ao menos um palete e um destino.');
    if (assignments.length > 500) throw new HttpError(400, 'Máximo de 500 paletes por vez.');
    const seen = new Set();
    const items = assignments.map(a => {
      const palletId = integer(a && a.pallet_id, 'Palete', { min: 1, required: true });
      if (seen.has(palletId)) throw new HttpError(400, 'Palete repetido na lista.');
      seen.add(palletId);
      const locId = integer(a && (a.location_id ?? a.locationId), 'Endereço de destino', { min: 1, required: true });
      return { palletId, locId };
    });

    const palletRows = await fetchRowsByIds(PALLET_SELECT, 'p.id', items.map(it => it.palletId));
    const palletMap = new Map(palletRows.map(p => [Number(p.id), p]));
    const pallets = items.map(it => {
      const p = palletMap.get(it.palletId);
      if (!p) throw new HttpError(404, `Palete ${it.palletId} não encontrado.`);
      if (p.location_id || p.status !== 'loose') throw new HttpError(409, `O palete ${p.code} não está mais avulso.`);
      return { ...it, pallet: p };
    });

    const locRows = await fetchRowsByIds('SELECT * FROM locations', 'id', items.map(it => it.locId));
    const locMap = new Map(locRows.map(l => [Number(l.id), l]));
    const adds = new Map();
    for (const it of pallets) {
      const loc = locMap.get(it.locId);
      if (!loc) throw new HttpError(404, 'Posição de destino não encontrada.');
      if (loc.status !== 'active') throw new HttpError(409, `A posição ${loc.code} está bloqueada.`);
      if (loc.product_id && Number(loc.product_id) !== Number(it.pallet.product_id)) {
        throw new HttpError(409, `A posição ${loc.code} é fixa para outro produto.`);
      }
      adds.set(Number(loc.id), (adds.get(Number(loc.id)) || 0) + 1);
    }

    const capLocIds = [...adds.keys()].filter(id => Number(locMap.get(id).capacity) > 0);
    if (capLocIds.length) {
      const occMap = new Map();
      for (let i = 0; i < capLocIds.length; i += 90) {
        const chunk = capLocIds.slice(i, i + 90);
        const ph = chunk.map(() => '?').join(', ');
        const rows = await db.prepare(`SELECT location_id, COUNT(*) AS pallets FROM pallets WHERE location_id IN (${ph}) GROUP BY location_id`).all(...chunk);
        for (const r of rows) occMap.set(Number(r.location_id), Number(r.pallets || 0));
      }
      for (const [locId, add] of adds) {
        const loc = locMap.get(locId);
        const capacity = Number(loc.capacity);
        if (capacity > 0) {
          const occ = occMap.get(locId) || 0;
          if (occ + add > capacity) {
            throw new HttpError(409, `A posição ${loc.code} tem ${Math.max(0, capacity - occ)} vaga(s) livre(s) para ${add} palete(s) selecionado(s).`);
          }
        }
      }
    }

    const ts = nowISO();
    const stmts = [];
    for (const it of pallets) {
      const loc = locMap.get(it.locId);
      stmts.push({
        sql: "UPDATE pallets SET location_id = ?, status = 'stored' WHERE id = ?",
        params: [loc.id, it.pallet.id]
      });
      stmts.push({
        sql: `
          INSERT INTO movements (pallet_id, pallet_code, from_location_id, to_location_id, from_code, to_code, type, qty, user_id, user_name, note, created_at)
          VALUES (?, ?, NULL, ?, '', ?, 'alocacao', ?, ?, ?, '', ?)
        `,
        params: [it.pallet.id, it.pallet.code, loc.id, loc.code, it.pallet.qty, ctx.user.id, ctx.user.name, ts]
      });
    }
    await db.batch(stmts);

    const thresholds = await getThresholds();
    const allocRows = await fetchRowsByIds(PALLET_SELECT, 'p.id', items.map(it => it.palletId));
    const allocMap = new Map(allocRows.map(p => [Number(p.id), p]));
    const allocated = items.map(it => decoratePallet(allocMap.get(it.palletId), thresholds));
    return { allocated, count: allocated.length };
  });

  /* ---------------- movements ---------------- */
  router.add('GET', '/api/movements', 'movements.manage', async (ctx) => {
    const limit = Math.min(200, Math.max(1, Number(ctx.query.get('limit') || 50)));
    const params = [];
    let where = '';
    const palletId = ctx.query.get('pallet_id');
    if (palletId) { where = 'WHERE m.pallet_id = ?'; params.push(Number(palletId)); }
    params.push(limit);
    const rows = await db.prepare(`
      SELECT m.*, pr.name AS product_name, pr.sku AS product_sku
      FROM movements m
      LEFT JOIN pallets p ON p.id = m.pallet_id
      LEFT JOIN products pr ON pr.id = p.product_id
      ${where}
      ORDER BY m.created_at DESC, m.id DESC LIMIT ?
    `).all(...params);
    return { movements: rows };
  });

  router.add('POST', '/api/movements', 'movements.manage', async (ctx) => {
    const b = ctx.body;
    let pallet = null;
    if (b.pallet_id != null && b.pallet_id !== '') {
      pallet = await getPalletRow(integer(b.pallet_id, 'Palete', { min: 1, required: true }));
    } else if (b.pallet_code) {
      pallet = await getPalletByCode(text(b.pallet_code, 'Código do palete', { required: true, max: 40, upper: true }));
    } else {
      throw new HttpError(400, 'Informe o palete.');
    }
    if (!pallet) throw new HttpError(404, 'Palete não encontrado.');
    if (!pallet.location_id || pallet.status !== 'stored') {
      throw new HttpError(400, 'Este palete está avulso. Use a alocação de paletes avulsos.');
    }
    let dest = null;
    if (b.to_location_id != null && b.to_location_id !== '') {
      dest = await getLocationRow(integer(b.to_location_id, 'Destino', { min: 1, required: true }));
    } else if (b.to_location_code) {
      dest = await getLocationRowByCode(text(b.to_location_code, 'Endereço de destino', { required: true, max: 40, upper: true }));
    } else {
      throw new HttpError(400, 'Informe o endereço de destino.');
    }
    if (!dest) throw new HttpError(404, 'Posição de destino não encontrada.');
    if (!dest.id || dest.status === undefined) throw new HttpError(404, 'Posição de destino não encontrada.');
    const fromLoc = await db.prepare('SELECT * FROM locations WHERE id = ?').get(pallet.location_id);
    await checkDestination(dest, pallet, pallet.location_id);
    const type = classifyMove(fromLoc, dest);
    const note = text(b.note, 'Observação', { max: 200 });
    const movement = await movePallet({ pallet, fromLoc, toLoc: dest, type, user: ctx.user, note });
    return { movement, type, pallet: decoratePallet(await getPalletRow(pallet.id)) };
  });

  async function getLocationRowByCode(code) {
    return await db.prepare(`${LOCATION_SELECT} WHERE l.code = ?`).get(code);
  }

  /* ---------------- picking ---------------- */
  router.add('GET', '/api/picking/suggestions', 'picking.manage', async (ctx) => {
    const thresholds = await getThresholds();
    const today = todayISO();
    const suggestions = await buildPickingSuggestions(thresholds, today);
    return { suggestions, thresholds, generated_at: nowISO() };
  });

  router.add('POST', '/api/picking/execute', 'picking.manage', async (ctx) => {
    const locId = integer(ctx.body.location_id, 'Posição de picking', { min: 1, required: true });
    const palletId = integer(ctx.body.pallet_id, 'Palete', { min: 1, required: true });
    const loc = await db.prepare(`${LOCATION_SELECT} WHERE l.id = ?`).get(locId);
    if (!loc) throw new HttpError(404, 'Posição de picking não encontrada.');
    if (loc.pick_min <= 0) throw new HttpError(400, 'Esta posição não é uma posição de picking gerenciada.');
    if (loc.status !== 'active') throw new HttpError(400, 'A posição de picking está bloqueada.');
    const pallet = await getPalletRow(palletId);
    if (!pallet) throw new HttpError(404, 'Palete não encontrado.');
    if (Number(pallet.location_id) === Number(loc.id)) throw new HttpError(400, 'O palete já está nesta posição.');
    if (!pallet.location_id || pallet.status !== 'stored') throw new HttpError(400, 'O palete precisa estar armazenado em uma posição.');
    if (loc.product_id && Number(pallet.product_id) !== Number(loc.product_id)) throw new HttpError(409, 'O palete não é do produto fixo desta posição de picking.');
    if (loc.product_id === null || loc.product_id === undefined) throw new HttpError(400, 'A posição de picking não tem produto fixo configurado.');
    if (pallet.expiry_date && pallet.expiry_date < todayISO()) throw new HttpError(400, 'Palete vencido não pode abastecer o picking.');
    await checkDestination(loc, pallet, pallet.location_id);
    const fromLoc = await db.prepare('SELECT * FROM locations WHERE id = ?').get(pallet.location_id);
    const cls = classifyMove(fromLoc, loc);
    const note = `Abastecimento FEFO · ${cls === 'horizontal_vertical' ? 'horizontal + vertical' : cls}`;
    const movement = await movePallet({ pallet, fromLoc, toLoc: loc, type: 'abastecimento', user: ctx.user, note });
    return { ok: true, movement, pallet: decoratePallet(await getPalletRow(pallet.id)) };
  });

  // Abastecimento FEFO guiado: escolhe origem de menor validade (ou a posição de picking do produto).
  router.add('POST', '/api/picking/replenish', 'picking.manage', async (ctx) => {
    const b = ctx.body;
    const today = todayISO();
    let loc = null;
    if (b.location_id != null && b.location_id !== '') {
      const locId = integer(b.location_id, 'Posição de picking', { min: 1, required: true });
      loc = await db.prepare(`${LOCATION_SELECT} WHERE l.id = ?`).get(locId);
      if (!loc) throw new HttpError(404, 'Posição de picking não encontrada.');
      if (loc.pick_min <= 0) throw new HttpError(400, 'Esta posição não é uma posição de picking gerenciada.');
    } else {
      const productId = integer(b.product_id, 'Produto', { min: 1, required: true });
      const prod = await db.prepare('SELECT id, name FROM products WHERE id = ?').get(productId);
      if (!prod) throw new HttpError(404, 'Produto não encontrado.');
      const picks = await db.prepare(`
        SELECT l.id, l.pick_min, l.pick_max,
               (SELECT COALESCE(SUM(p.qty), 0) FROM pallets p WHERE p.location_id = l.id) AS occ_qty
        FROM locations l
        WHERE l.product_id = ? AND l.pick_min > 0 AND l.status = 'active'
        ORDER BY (l.pick_min - (SELECT COALESCE(SUM(p.qty), 0) FROM pallets p WHERE p.location_id = l.id)) DESC, l.code
      `).all(productId);
      if (!picks.length) throw new HttpError(404, `${prod.name} não possui posição de picking ativa configurada.`);
      const pick = picks.find(p => Number(p.occ_qty) < Number(p.pick_min));
      if (!pick) throw new HttpError(409, `As posições de picking de ${prod.name} já estão abastecidas (no mínimo ou acima).`);
      loc = await db.prepare(`${LOCATION_SELECT} WHERE l.id = ?`).get(pick.id);
    }
    if (loc.status !== 'active') throw new HttpError(400, `Posição ${loc.code} está bloqueada.`);
    if (!loc.product_id) throw new HttpError(400, 'A posição de picking não tem produto fixo configurado.');
    const occ = await occupancy(loc.id);
    const currentQty = Number(occ.qty || 0);
    if (Number(loc.pick_max) > 0 && currentQty >= Number(loc.pick_max)) {
      throw new HttpError(409, `Posição ${loc.code} já está no máximo de picking (${loc.pick_max}).`);
    }
    const source = await db.prepare(`
      SELECT p.*
      FROM pallets p
      JOIN locations l ON l.id = p.location_id
      WHERE p.product_id = ?
        AND p.location_id IS NOT NULL
        AND p.location_id != ?
        AND p.status = 'stored'
        AND l.type != 'picking'
        AND l.status = 'active'
        AND (p.expiry_date IS NULL OR p.expiry_date >= ?)
      ORDER BY (p.expiry_date IS NULL) ASC, p.expiry_date ASC, p.received_at ASC, p.id ASC
      LIMIT 1
    `).get(loc.product_id, loc.id, today);
    if (!source) throw new HttpError(409, `Sem palete disponível em armazenagem para abastecer ${loc.code} com ${loc.product_name || 'este produto'}.`);
    await checkDestination(loc, source, source.location_id);
    const fromLoc = await db.prepare('SELECT * FROM locations WHERE id = ?').get(source.location_id);
    const cls = classifyMove(fromLoc, loc);
    const note = `Abastecimento FEFO · ${cls === 'horizontal_vertical' ? 'horizontal + vertical' : cls}`;
    const movement = await movePallet({ pallet: source, fromLoc, toLoc: loc, type: 'abastecimento', user: ctx.user, note });
    return {
      ok: true,
      movement,
      pallet: decoratePallet(await getPalletRow(source.id)),
      location: decorateLocation(await getLocationRow(loc.id))
    };
  });

  /* ---------------- reports ---------------- */
  router.add('GET', '/api/reports/summary', 'dashboard.view', async () => {
    const thresholds = await getThresholds();
    const today = todayISO();
    const allPallets = (await db.prepare(`${PALLET_SELECT}`).all()).map(p => decoratePallet(p, thresholds, today));
    const expiry = { vencido: 0, critico: 0, atencao: 0, ok: 0, sem_validade: 0 };
    for (const p of allPallets) expiry[p.expiry_status] = (expiry[p.expiry_status] || 0) + 1;
    const stored = allPallets.filter(p => p.status === 'stored');
    const loose = allPallets.filter(p => p.status === 'loose');
    const locStats = await db.prepare(`
      SELECT COUNT(*) AS total,
        SUM(CASE WHEN l.status = 'blocked' THEN 1 ELSE 0 END) AS blocked,
        SUM(CASE WHEN EXISTS (SELECT 1 FROM pallets p WHERE p.location_id = l.id) THEN 1 ELSE 0 END) AS occupied,
        SUM(CASE WHEN l.pick_min > 0 THEN 1 ELSE 0 END) AS picking
      FROM locations l
    `).get();
    const productCount = (await db.prepare('SELECT COUNT(*) AS n FROM products WHERE active = 1').get()).n;
    const suggestions = await buildPickingSuggestions(thresholds, today);
    const recent = await db.prepare(`
      SELECT m.*, pr.name AS product_name, pr.sku AS product_sku
      FROM movements m
      LEFT JOIN pallets p ON p.id = m.pallet_id
      LEFT JOIN products pr ON pr.id = p.product_id
      ORDER BY m.created_at DESC, m.id DESC LIMIT 6
    `).all();
    return {
      thresholds,
      today,
      counts: {
        products: productCount,
        locations: Number(locStats.total || 0),
        locations_blocked: Number(locStats.blocked || 0),
        locations_occupied: Number(locStats.occupied || 0),
        locations_picking: Number(locStats.picking || 0),
        pallets_stored: stored.length,
        pallets_loose: loose.length,
        units_stored: stored.reduce((s, p) => s + Number(p.qty), 0),
        units_loose: loose.reduce((s, p) => s + Number(p.qty), 0),
        picking_alerts: suggestions.length,
        picking_without_source: suggestions.filter(s => !s.has_source).length
      },
      expiry,
      picking_suggestions: suggestions.slice(0, 5),
      recent_movements: recent
    };
  });

  router.add('GET', '/api/reports/expiry', 'reports.view', async (ctx) => {
    const thresholds = await getThresholds();
    const today = todayISO();
    const q = (ctx.query.get('q') || '').trim().toLowerCase();
    const status = ctx.query.get('status') || '';
    let rows = (await db.prepare(`${PALLET_SELECT}`).all()).map(p => decoratePallet(p, thresholds, today));
    if (q) {
      rows = rows.filter(p => [p.code, p.product_sku, p.product_name, p.batch, p.location_code || 'avulso'].some(v => String(v || '').toLowerCase().includes(q)));
    }
    if (status) rows = rows.filter(p => p.expiry_status === status);
    rows.sort((a, b) => {
      const ad = a.days_to_expiry == null ? Number.POSITIVE_INFINITY : a.days_to_expiry;
      const bd = b.days_to_expiry == null ? Number.POSITIVE_INFINITY : b.days_to_expiry;
      if (ad !== bd) return ad - bd;
      return a.code.localeCompare(b.code);
    });
    const totals = { vencido: 0, critico: 0, atencao: 0, ok: 0, sem_validade: 0 };
    for (const p of rows) totals[p.expiry_status] += 1;
    return { rows, totals, thresholds, generated_at: nowISO() };
  });

  router.add('GET', '/api/reports/stock', 'reports.view', async (ctx) => {
    const group = ['product', 'location', 'batch'].includes(ctx.query.get('group')) ? ctx.query.get('group') : 'product';
    const thresholds = await getThresholds();
    const today = todayISO();
    let rows = [];
    if (group === 'product') {
      rows = await db.prepare(`
        SELECT pr.id AS product_id, pr.sku, pr.name, pr.unit,
          COUNT(p.id) AS pallets,
          COALESCE(SUM(p.qty), 0) AS qty,
          SUM(CASE WHEN p.status = 'stored' THEN 1 ELSE 0 END) AS stored_pallets,
          SUM(CASE WHEN p.status = 'loose' THEN 1 ELSE 0 END) AS loose_pallets
        FROM products pr
        LEFT JOIN pallets p ON p.product_id = pr.id
        GROUP BY pr.id
        HAVING COUNT(p.id) > 0
        ORDER BY pr.name COLLATE NOCASE
      `).all();
    } else if (group === 'location') {
      rows = await db.prepare(`
        SELECT l.id AS location_id, l.code, l.type, l.aisle, l.bay, l.level, l.capacity, l.pick_min, l.pick_max, l.status,
          z.code AS zone_code, z.name AS zone_name,
          COUNT(p.id) AS pallets, COALESCE(SUM(p.qty), 0) AS qty
        FROM locations l
        JOIN zones z ON z.id = l.zone_id
        JOIN pallets p ON p.location_id = l.id
        GROUP BY l.id
        ORDER BY z.code, l.aisle, l.bay, l.level
      `).all();
    } else {
      rows = (await db.prepare(`
        SELECT pr.id AS product_id, pr.sku, pr.name, pr.unit, p.batch, p.expiry_date,
          COUNT(p.id) AS pallets, SUM(p.qty) AS qty
        FROM pallets p JOIN products pr ON pr.id = p.product_id
        GROUP BY p.product_id, p.batch, p.expiry_date
        ORDER BY (p.expiry_date IS NULL), p.expiry_date, pr.name COLLATE NOCASE
      `).all()).map(r => {
        const days = r.expiry_date ? daysUntil(r.expiry_date, today) : null;
        let st = 'sem_validade';
        if (days != null) st = days < 0 ? 'vencido' : days <= thresholds.expiry_critical_days ? 'critico' : days <= thresholds.expiry_warning_days ? 'atencao' : 'ok';
        return { ...r, days_to_expiry: days, expiry_status: st };
      });
    }
    return { group, rows, thresholds, generated_at: nowISO() };
  });

  /* ---------------- settings ---------------- */
  router.add('GET', '/api/settings', 'auth', async () => {
    return {
      settings: await getThresholds(),
      system: {
        app: 'URDUME WMS',
        version: '0.1.0',
        session_hours: helpers.SESSION_HOURS
      }
    };
  });

  router.add('PUT', '/api/settings', 'settings.manage', async (ctx) => {
    const crit = integer(ctx.body.expiry_critical_days, 'Dias para criticidade', { min: 0, max: 3650, required: true });
    const warn = integer(ctx.body.expiry_warning_days, 'Dias para atenção', { min: 0, max: 3650, required: true });
    if (warn < crit) throw new HttpError(400, 'A janela de atenção deve ser maior ou igual à janela crítica.');
    await setSetting('expiry_critical_days', crit);
    await setSetting('expiry_warning_days', warn);
    return { settings: await getThresholds() };
  });

  /* ---------------- labels ---------------- */
  router.add('GET', '/api/labels', 'auth', async () => {
    const rows = await db.prepare('SELECT * FROM label_templates ORDER BY is_default DESC, name COLLATE NOCASE').all();
    return { templates: rows.map(parseTemplate) };
  });

  router.add('POST', '/api/labels', 'labels.manage', async (ctx) => {
    const data = validateTemplate(ctx.body);
    const count = Number((await db.prepare('SELECT COUNT(*) AS n FROM label_templates').get()).n || 0);
    const makeDefault = data.is_default || count === 0;
    const stmts = [];
    if (makeDefault) stmts.push({ sql: 'UPDATE label_templates SET is_default = 0', params: [] });
    stmts.push({
      sql: 'INSERT INTO label_templates (name, width_mm, height_mm, elements, is_default, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *',
      params: [data.name, data.width_mm, data.height_mm, JSON.stringify(data.elements), makeDefault ? 1 : 0, nowISO()]
    });
    const results = await db.batch(stmts);
    const inserted = results[results.length - 1].rows[0];
    ctx.status = 201;
    return { template: parseTemplate(inserted) };
  });

  router.add('PUT', '/api/labels/:id', 'labels.manage', async (ctx) => {
    const id = idParam(ctx);
    const existing = await db.prepare('SELECT * FROM label_templates WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Modelo de etiqueta não encontrado.');
    const data = validateTemplate(ctx.body, existing);
    const stmts = [];
    if (data.is_default) stmts.push({ sql: 'UPDATE label_templates SET is_default = 0 WHERE id != ?', params: [id] });
    stmts.push({
      sql: 'UPDATE label_templates SET name = ?, width_mm = ?, height_mm = ?, elements = ?, is_default = ? WHERE id = ?',
      params: [data.name, data.width_mm, data.height_mm, JSON.stringify(data.elements), data.is_default ? 1 : (existing.is_default ? 1 : 0), id]
    });
    await db.batch(stmts);
    return { template: parseTemplate(await db.prepare('SELECT * FROM label_templates WHERE id = ?').get(id)) };
  });

  router.add('DELETE', '/api/labels/:id', 'labels.manage', async (ctx) => {
    const id = idParam(ctx);
    const existing = await db.prepare('SELECT * FROM label_templates WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Modelo de etiqueta não encontrado.');
    const count = Number((await db.prepare('SELECT COUNT(*) AS n FROM label_templates').get()).n || 0);
    if (count <= 1) throw new HttpError(400, 'Mantenha pelo menos um modelo de etiqueta.');
    const stmts = [{ sql: 'DELETE FROM label_templates WHERE id = ?', params: [id] }];
    if (existing.is_default) {
      const next = await db.prepare('SELECT id FROM label_templates WHERE id != ? ORDER BY id LIMIT 1').get(id);
      if (next) stmts.push({ sql: 'UPDATE label_templates SET is_default = 1 WHERE id = ?', params: [next.id] });
    }
    await db.batch(stmts);
    return { ok: true };
  });

  /* ---------------- health ---------------- */
  router.add('GET', '/api/health', 'public', async () => ({ ok: true, app: 'urdume-wms', time: nowISO() }));
}
