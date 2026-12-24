// Popula o banco do URDUME WMS com um armazém de demonstração.
// Uso: npm run demo            (usa Cloudflare D1 se configurado, senão data/wms.db ou WMS_DB)
// Idempotente: se já houver zonas cadastradas, não altera nada.
import { db, nowISO, todayISO, seedDatabase, hashPassword, SEED_ADMIN } from '../lib/db.js';
import { DEFAULT_ROLES } from '../lib/permissions.js';

const pad2 = n => String(n).padStart(2, '0');

function addDaysISO(base, days) {
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

async function insertZone(code, name, type, color, description) {
  const r = await db.prepare('INSERT INTO zones (code, name, type, color, description, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(code, name, type, color, description, nowISO());
  return Number(r.lastInsertRowid);
}

async function insertLocation(zoneId, code, opts = {}) {
  const r = await db.prepare(`
    INSERT INTO locations (code, zone_id, type, aisle, bay, level, capacity, status, product_id, pick_min, pick_max, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
  `).run(
    code, zoneId, opts.type || 'pallet', opts.aisle || '', opts.bay || 0, opts.level || 0,
    opts.capacity == null ? 1 : opts.capacity, opts.product_id || null,
    opts.pick_min || 0, opts.pick_max || 0, opts.notes || '', nowISO()
  );
  return Number(r.lastInsertRowid);
}

async function insertProduct(sku, name, unit, opts = {}) {
  const r = await db.prepare(`
    INSERT INTO products (sku, name, description, barcode, unit, controls_batch, controls_expiry, shelf_life_days, weight_kg, max_stack, active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    sku, name, opts.description || '', opts.barcode || '', unit,
    opts.controls_batch ? 1 : 0, opts.controls_expiry ? 1 : 0,
    opts.shelf_life_days || 0, opts.weight_kg || 0, opts.max_stack || 0, nowISO()
  );
  return Number(r.lastInsertRowid);
}

async function insertPallet(code, productId, { batch = '', expiry = null, qty = 0, locationId = null, status = 'loose', receivedAt = nowISO(), note = '' } = {}, adminId) {
  const r = await db.prepare(`
    INSERT INTO pallets (code, product_id, batch, expiry_date, qty, location_id, status, received_at, created_by, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(code, productId, batch, expiry, qty, locationId, status, receivedAt, adminId, note);
  return Number(r.lastInsertRowid);
}

async function insertMovement({ palletId, palletCode, fromId = null, toId = null, fromCode = '', toCode = '', type, qty, userId, userName, createdAt, note = '' }) {
  await db.prepare(`
    INSERT INTO movements (pallet_id, pallet_code, from_location_id, to_location_id, from_code, to_code, type, qty, user_id, user_name, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(palletId, palletCode, fromId, toId, fromCode, toCode, type, qty, userId, userName, note, createdAt);
}

async function seedDemo() {
  await seedDatabase();

  const existingZones = Number((await db.prepare('SELECT COUNT(*) AS n FROM zones').get()).n || 0);
  if (existingZones > 0) {
    console.log('Banco já contém zonas cadastradas — demonstração não foi aplicada.');
    return null;
  }

  const now = nowISO();
  const today = todayISO();
  const admin = await db.prepare('SELECT id, name FROM users ORDER BY id LIMIT 1').get();
  const adminId = admin ? admin.id : null;
  const adminName = admin ? admin.name : 'Administrador';

  /* ---------- usuários de demonstração por papel ---------- */
  const demoUsers = [
    ['Supervisor de turno', 'supervisor@urdume.dev', 'Supervisor', 'super123'],
    ['Operador de armazém', 'operador@urdume.dev', 'Operador', 'oper123'],
    ['Consulta / auditoria', 'consulta@urdume.dev', 'Consulta', 'consulta123']
  ];
  for (const [name, email, roleName, password] of demoUsers) {
    const role = await db.prepare('SELECT id FROM roles WHERE name = ?').get(roleName);
    if (!role) continue;
    const exists = await db.prepare('SELECT 1 FROM users WHERE email = ?').get(email);
    if (exists) continue;
    await db.prepare('INSERT INTO users (name, email, password_hash, role_id, active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
      .run(name, email, hashPassword(password), role.id, now);
  }

  /* ---------- produtos ---------- */
  const P = {
    cafe: await insertProduct('SKU-001', 'Café torrado 500g', 'UN', { controls_batch: 1, controls_expiry: 1, shelf_life_days: 180, weight_kg: 0.52, max_stack: 8, barcode: '7890000000015', description: 'Pacote de 500 g, torra média.' }),
    leite: await insertProduct('SKU-002', 'Leite integral 1L (caixa 12)', 'CX', { controls_batch: 1, controls_expiry: 1, shelf_life_days: 120, weight_kg: 12.6, max_stack: 6, barcode: '7890000000022', description: 'Caixa com 12 unidades de 1 litro.' }),
    acucar: await insertProduct('SKU-003', 'Açúcar mascavo 1kg', 'UN', { controls_batch: 1, controls_expiry: 1, shelf_life_days: 365, weight_kg: 1.02, max_stack: 10, barcode: '7890000000039' }),
    farinha: await insertProduct('SKU-004', 'Farinha de trigo 1kg', 'UN', { controls_batch: 1, controls_expiry: 1, shelf_life_days: 240, weight_kg: 1, max_stack: 10, barcode: '7890000000046' }),
    azeite: await insertProduct('SKU-005', 'Azeite extra virgem 500ml (caixa 6)', 'CX', { controls_batch: 1, controls_expiry: 1, shelf_life_days: 540, weight_kg: 7.2, max_stack: 5, barcode: '7890000000053' }),
    cesta: await insertProduct('SKU-006', 'Cesta de palha 40×30cm', 'UN', { controls_batch: 0, controls_expiry: 0, weight_kg: 1.8, max_stack: 12, barcode: '7890000000060', description: 'Embalagem reutilizável, sem controle de lote/validade.' })
  };

  /* ---------- zonas ---------- */
  const Z = {
    pul: await insertZone('PUL', 'Pulmão de armazenagem', 'storage', '#A3B86C', 'Porta-paletes de alta densidade para estoque.'),
    pic: await insertZone('PIC', 'Faces de picking', 'picking', '#4E67C8', 'Posições fixas abastecidas por FEFO.'),
    rec: await insertZone('REC', 'Recebimento', 'receiving', '#D96B43', 'Doca e staging de entrada.'),
    exp: await insertZone('EXP', 'Expedição', 'shipping', '#4CA87A', 'Staging de saída com capacidade para 2 paletes.')
  };

  /* ---------- posições ---------- */
  const L = {};
  for (let a = 1; a <= 4; a++) {
    for (let b = 1; b <= 3; b++) {
      for (let l = 1; l <= 3; l++) {
        const code = `PUL-R${pad2(a)}-${pad2(b)}-${pad2(l)}`;
        L[code] = await insertLocation(Z.pul, code, { type: 'pallet', aisle: `R${pad2(a)}`, bay: b, level: l, capacity: 1 });
      }
    }
  }
  L.picCafe = await insertLocation(Z.pic, 'PIC-R01-01-01', { type: 'picking', aisle: 'R01', bay: 1, level: 1, capacity: 0, product_id: P.cafe, pick_min: 24, pick_max: 36, notes: 'Face de café torrado.' });
  L.picLeite = await insertLocation(Z.pic, 'PIC-R01-02-01', { type: 'picking', aisle: 'R01', bay: 2, level: 1, capacity: 0, product_id: P.leite, pick_min: 16, pick_max: 24, notes: 'Face de leite integral.' });
  L.picAcucar = await insertLocation(Z.pic, 'PIC-R01-03-01', { type: 'picking', aisle: 'R01', bay: 3, level: 1, capacity: 0, product_id: P.acucar, pick_min: 10, pick_max: 20, notes: 'Face de açúcar mascavo.' });
  L.rec1 = await insertLocation(Z.rec, 'REC-R01-01-01', { type: 'staging', aisle: 'R01', bay: 1, level: 1, capacity: 0, notes: 'Staging de conferência.' });
  L.rec2 = await insertLocation(Z.rec, 'REC-R01-02-01', { type: 'staging', aisle: 'R01', bay: 2, level: 1, capacity: 0, notes: 'Doca 1.' });
  L.exp1 = await insertLocation(Z.exp, 'EXP-R01-01-01', { type: 'staging', aisle: 'R01', bay: 1, level: 1, capacity: 2, notes: 'Staging de saída A.' });
  L.exp2 = await insertLocation(Z.exp, 'EXP-R01-02-01', { type: 'staging', aisle: 'R01', bay: 2, level: 1, capacity: 2, notes: 'Staging de saída B.' });

  /* ---------- paletes + movimentações ---------- */
  let seq = 0;
  const baseTime = Date.now() - 5 * 60 * 60 * 1000;
  const palletTime = () => new Date(baseTime + seq * 4 * 60 * 1000).toISOString();

  async function store(productId, code, { batch, days, qty, locCode, note = '' }) {
    seq++;
    const receivedAt = palletTime();
    const id = await insertPallet(code, productId, {
      batch, expiry: days == null ? null : addDaysISO(today, days), qty,
      locationId: L[locCode], status: 'stored', receivedAt, note
    }, adminId);
    await insertMovement({
      palletId: id, palletCode: code, toId: L[locCode], toCode: locCode, type: 'alocacao',
      qty, userId: adminId, userName: adminName, createdAt: new Date(baseTime + seq * 4 * 60 * 1000 + 30000).toISOString(),
      note: 'Alocação inicial da demonstração.'
    });
  }

  // Pulmão — café (três validades para o FEFO; um lote vencido para o relatório)
  await store(P.cafe, 'PLT-00001', { batch: 'L-2026-A', days: 10, qty: 12, locCode: 'PUL-R01-01-01' });
  await store(P.cafe, 'PLT-00002', { batch: 'L-2026-B', days: 45, qty: 12, locCode: 'PUL-R01-01-02' });
  await store(P.cafe, 'PLT-00003', { batch: 'L-2026-C', days: 120, qty: 12, locCode: 'PUL-R01-01-03' });
  await store(P.cafe, 'PLT-00008', { batch: 'L-2025-OLD', days: -3, qty: 5, locCode: 'PUL-R02-01-01', note: 'Lote vencido aguardando avaria.' });

  // Pulmão — leite, açúcar, farinha, azeite, cestas
  await store(P.leite, 'PLT-00004', { batch: 'L-045', days: 20, qty: 8, locCode: 'PUL-R01-02-01' });
  await store(P.leite, 'PLT-00005', { batch: 'L-046', days: 50, qty: 8, locCode: 'PUL-R01-02-02' });
  await store(P.acucar, 'PLT-00006', { batch: 'L-77', days: 200, qty: 15, locCode: 'PUL-R01-02-03' });
  await store(P.acucar, 'PLT-00007', { batch: 'L-78', days: 150, qty: 15, locCode: 'PUL-R01-03-01' });
  await store(P.farinha, 'PLT-00009', { batch: 'L-12', days: 25, qty: 10, locCode: 'PUL-R02-01-02' });
  await store(P.farinha, 'PLT-00010', { batch: 'L-13', days: 90, qty: 10, locCode: 'PUL-R02-01-03' });
  await store(P.azeite, 'PLT-00011', { batch: 'L-5', days: 40, qty: 6, locCode: 'PUL-R02-02-01' });
  await store(P.azeite, 'PLT-00012', { batch: 'L-6', days: 300, qty: 6, locCode: 'PUL-R02-02-02' });
  await store(P.cesta, 'PLT-00013', { batch: '', days: null, qty: 20, locCode: 'PUL-R02-02-03' });
  await store(P.cesta, 'PLT-00014', { batch: '', days: null, qty: 20, locCode: 'PUL-R02-03-01' });

  // Faces de picking
  await store(P.cafe, 'PLT-00015', { batch: 'L-2026-F1', days: 5, qty: 12, locCode: 'PIC-R01-01-01', note: 'Saldo atual da face.' });
  await store(P.leite, 'PLT-00016', { batch: 'L-044', days: 15, qty: 4, locCode: 'PIC-R01-02-01', note: 'Saldo atual da face.' });
  await store(P.acucar, 'PLT-00017', { batch: 'L-75', days: 180, qty: 10, locCode: 'PIC-R01-03-01', note: 'Saldo atual da face.' });
  await store(P.acucar, 'PLT-00018', { batch: 'L-76', days: 90, qty: 5, locCode: 'PIC-R01-03-01', note: 'Saldo atual da face.' });

  // Paletes avulsos aguardando endereço
  const loose = [
    ['PLT-00019', P.cafe, 'L-2026-D', 70, 12],
    ['PLT-00020', P.leite, 'L-047', 80, 8],
    ['PLT-00021', P.farinha, 'L-14', 35, 10],
    ['PLT-00022', P.azeite, 'L-7', 25, 6],
    ['PLT-00023', P.cesta, '', null, 20]
  ];
  for (const [code, productId, batch, days, qty] of loose) {
    seq++;
    await insertPallet(code, productId, {
      batch, expiry: days == null ? null : addDaysISO(today, days), qty,
      locationId: null, status: 'loose', receivedAt: palletTime()
    }, adminId);
  }

  // Um abastecimento de picking já realizado, para o histórico
  const faceCafe = await db.prepare("SELECT id FROM pallets WHERE code = 'PLT-00017'").get();
  await insertMovement({
    palletId: faceCafe ? faceCafe.id : 17, palletCode: 'PLT-00017', toId: L.picAcucar, toCode: 'PIC-R01-03-01', type: 'abastecimento',
    qty: 10, userId: adminId, userName: adminName, createdAt: new Date(baseTime + (seq + 2) * 4 * 60 * 1000).toISOString(),
    note: 'Abastecimento FEFO de abertura.'
  });

  return { products: Object.keys(P).length, zones: Object.keys(Z).length, pallets: seq, loose: loose.length };
}

let summary = null;
try {
  summary = await seedDemo();
} catch (err) {
  console.error('Falha ao gerar demonstração:', err.message);
  process.exitCode = 1;
}

if (summary) {
  console.log('URDUME WMS — demonstração aplicada:');
  console.log(`  ${summary.products} produtos · ${summary.zones} zonas · ${summary.pallets} paletes (${summary.loose} avulsos)`);
  console.log('  Estrutura: PUL (36 porta-paletes), PIC (3 faces de picking), REC (2 docas), EXP (2 stagings)');
  console.log('  Acesso administrador: ' + SEED_ADMIN.email + ' / ' + (process.env.WMS_ADMIN_PASSWORD || 'urdume123'));
  console.log('  Outros acessos: supervisor@urdume.dev / super123 · operador@urdume.dev / oper123 · consulta@urdume.dev / consulta123');
  console.log('  Papéis disponíveis: ' + DEFAULT_ROLES.map(r => r.name).join(', '));
  console.log('  Inicie com: npm start');
}
