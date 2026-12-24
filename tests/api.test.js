import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADMIN = { email: 'admin@urdume.dev', password: 'urdume123' };

function addDays(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForServer(base) {
  for (let i = 0; i < 400; i++) {
    try {
      const r = await fetch(base + '/api/health');
      if (r.ok) return;
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('servidor não subiu');
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try { child.kill(); } catch { /* ignore */ }
  }
}

function client(base) {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async req(method, methodPath, body) {
      const headers = {};
      if (cookie) headers.Cookie = cookie;
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(base + methodPath, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      const raw = setCookies[0] || res.headers.get('set-cookie');
      if (raw) {
        if (/Max-Age=0/i.test(raw)) cookie = '';
        else cookie = raw.split(';')[0];
      }
      let data = null;
      const text = await res.text();
      if (text) { try { data = JSON.parse(text); } catch { data = text; } }
      return { status: res.status, data };
    }
  };
}

test('URDUME WMS — fluxo operacional completo', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wms-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let logs = '';
  const child = spawn(
    process.execPath,
    ['node_modules/next/dist/bin/next', 'dev', '-p', String(port), '-H', '127.0.0.1'],
    {
      cwd: ROOT,
      env: { ...process.env, WMS_STORAGE: 'sqlite', WMS_NO_DOTENV: '1', WMS_DB: dbPath, WMS_PORT: String(port), WMS_HOST: '127.0.0.1', NEXT_TELEMETRY_DISABLED: '1' },
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );
  child.stdout.on('data', d => { logs += d; });
  child.stderr.on('data', d => { logs += d; });
  t.after(async () => {
    killTree(child);
    await new Promise(r => setTimeout(r, 300));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  try {
    await waitForServer(base);
  } catch (err) {
    throw new Error(err.message + '\n' + logs);
  }

  const admin = client(base);
  const anon = client(base);

  await t.test('autenticação e sessão', async () => {
    const health = await anon.req('GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.app, 'urdume-wms');

    assert.equal((await anon.req('GET', '/api/users')).status, 401);
    assert.equal((await anon.req('GET', '/api/auth/me')).status, 401);
    assert.equal((await admin.req('POST', '/api/auth/login', { email: ADMIN.email, password: 'errada' })).status, 401);

    const login = await admin.req('POST', '/api/auth/login', ADMIN);
    assert.equal(login.status, 200);
    assert.equal(login.data.user.email, ADMIN.email);
    assert.deepEqual(login.data.user.permissions, ['*']);
    assert.equal(login.data.settings.expiry_critical_days, 30);
    assert.equal(login.data.settings.expiry_warning_days, 60);
    assert.ok(login.data.catalog.length >= 10);

    const me = await admin.req('GET', '/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.data.user.role_name, 'Administrador');
  });

  let zoneStorage, zonePicking, product, pickingLoc, product2Id;
  const pallets = {};
  const locs = {};

  await t.test('estrutura: zonas, geração em lote e parametrização', async () => {
    zoneStorage = (await admin.req('POST', '/api/zones', { code: 'PUL', name: 'Pulmão', type: 'storage', color: '#A3B86C' })).data.zone;
    assert.ok(zoneStorage.id);
    zonePicking = (await admin.req('POST', '/api/zones', { code: 'PIC', name: 'Picking', type: 'picking', color: '#D99B38' })).data.zone;
    assert.equal((await admin.req('POST', '/api/zones', { code: 'PUL', name: 'Duplicada' })).status, 409);

    const gen = await admin.req('POST', '/api/locations/generate', {
      zone_id: zoneStorage.id,
      aisle_prefix: 'R',
      aisle_start: 1,
      aisle_end: 1,
      bays: 2,
      levels: 2,
      capacity: 1,
      type: 'pallet'
    });
    assert.equal(gen.status, 201);
    assert.equal(gen.data.created, 4);
    assert.equal(gen.data.first_code, 'PUL-R01-01-01');
    assert.equal((await admin.req('POST', '/api/locations/generate', {
      zone_id: zoneStorage.id, aisle_prefix: 'R', aisle_start: 1, aisle_end: 1, bays: 2, levels: 2
    })).status, 409);

    const list = await admin.req('GET', `/api/locations?zone_id=${zoneStorage.id}`);
    assert.equal(list.data.locations.length, 4);
    for (const l of list.data.locations) locs[l.code] = l;

    const blocked = await admin.req('POST', '/api/locations', {
      code: 'PUL-R99-01-01', zone_id: zoneStorage.id, type: 'pallet', aisle: 'R99', bay: 1, level: 1, capacity: 1, status: 'blocked'
    });
    assert.equal(blocked.status, 201);
    locs[blocked.data.location.code] = blocked.data.location;

    // picking exige produto fixo
    assert.equal((await admin.req('POST', '/api/locations', {
      zone_id: zonePicking.id, code: 'PIC-BAD', type: 'picking', pick_min: 4
    })).status, 400);
  });

  await t.test('produtos e parametrização', async () => {
    const res = await admin.req('POST', '/api/products', {
      sku: 'SKU-001', name: 'Café torrado 500g', unit: 'UN',
      controls_batch: true, controls_expiry: true, shelf_life_days: 180, weight_kg: 0.5, max_stack: 4
    });
    assert.equal(res.status, 201);
    product = res.data.product;
    assert.equal((await admin.req('POST', '/api/products', { sku: 'SKU-001', name: 'Duplicado' })).status, 409);

    pickingLoc = (await admin.req('POST', '/api/locations', {
      code: 'PIC-01', zone_id: zonePicking.id, type: 'picking', aisle: 'R01', bay: 1, level: 1,
      capacity: 1, product_id: product.id, pick_min: 4, pick_max: 12
    })).data.location;
    assert.ok(pickingLoc.id);
    assert.equal(pickingLoc.product_sku, 'SKU-001');

    // posição de picking fixa para outro produto deve recusar palete errado depois
    const list = await admin.req('GET', '/api/products');
    assert.equal(list.data.products.length, 1);
  });

  await t.test('recebimento de paletes avulsos', async () => {
    const mk = async (batch, days, qty, customCode) => {
      const res = await admin.req('POST', '/api/pallets', {
        product_id: product.id, batch, expiry_date: addDays(days), qty, code: customCode
      });
      assert.equal(res.status, 201, JSON.stringify(res.data));
      return res.data.pallet;
    };
    pallets.a = await mk('L-40', 40, 10);
    pallets.b = await mk('L-05', 5, 6);
    pallets.c = await mk('L-VENC', -2, 7);
    pallets.d = await mk('L-02', 2, 5);
    pallets.e = await mk('L-30', 30, 3);
    assert.equal(pallets.a.code, 'PLT-00001');
    assert.equal(pallets.e.code, 'PLT-00005');

    assert.equal((await admin.req('POST', '/api/pallets', { product_id: product.id, qty: 2, expiry_date: addDays(10) })).status, 400, 'lote obrigatório');
    assert.equal((await admin.req('POST', '/api/pallets', { product_id: product.id, batch: 'X', qty: 2 })).status, 400, 'validade obrigatória');
    assert.equal((await admin.req('POST', '/api/pallets', { product_id: product.id, batch: 'X', qty: 0, expiry_date: addDays(10) })).status, 400, 'qtd positiva');

    const loose = await admin.req('GET', '/api/pallets?status=loose');
    assert.equal(loose.data.pallets.length, 5);
    assert.ok(loose.data.pallets.every(p => p.status === 'loose' && p.location_id === null));
  });

  await t.test('alocação em lote, capacidade e etiquetas (dados)', async () => {
    const assignments = [
      { pallet_id: pallets.a.id, location_id: locs['PUL-R01-01-01'].id },
      { pallet_id: pallets.b.id, location_id: locs['PUL-R01-02-01'].id },
      { pallet_id: pallets.c.id, location_id: locs['PUL-R01-01-02'].id },
      { pallet_id: pallets.d.id, location_id: locs['PUL-R01-02-02'].id }
    ];
    const alloc = await admin.req('POST', '/api/pallets/allocate', { assignments });
    assert.equal(alloc.status, 200, JSON.stringify(alloc.data));
    assert.equal(alloc.data.count, 4);
    assert.equal(alloc.data.allocated.length, 4);
    assert.ok(alloc.data.allocated.every(p => p.status === 'stored' && p.location_code));
    assert.ok(alloc.data.allocated.every(p => p.product_name && p.product_sku));

    // realocar palete já endereçado falha
    assert.equal((await admin.req('POST', '/api/pallets/allocate', {
      assignments: [{ pallet_id: pallets.a.id, location_id: locs['PUL-R99-01-01'].id }]
    })).status, 409);

    // posição cheia
    const full = await admin.req('POST', '/api/pallets/allocate', {
      assignments: [{ pallet_id: pallets.e.id, location_id: locs['PUL-R01-01-01'].id }]
    });
    assert.equal(full.status, 409);

    // posição bloqueada
    const blk = await admin.req('POST', '/api/pallets/allocate', {
      assignments: [{ pallet_id: pallets.e.id, location_id: locs['PUL-R99-01-01'].id }]
    });
    assert.equal(blk.status, 409);

    // posição fixa de outro produto
    const product2 = (await admin.req('POST', '/api/products', {
      sku: 'SKU-002', name: 'Chá verde 250g', controls_batch: true, controls_expiry: true
    })).data.product;
    const f = await admin.req('POST', '/api/pallets', {
      product_id: product2.id, batch: 'L-50', expiry_date: addDays(50), qty: 2
    });
    assert.equal(f.status, 201);
    pallets.f = f.data.pallet;
    product2Id = product2.id;
    const wrongFixed = await admin.req('POST', '/api/pallets/allocate', {
      assignments: [{ pallet_id: pallets.f.id, location_id: pickingLoc.id }]
    });
    assert.equal(wrongFixed.status, 409);
  });

  await t.test('movimentação horizontal e vertical', async () => {
    const locExtra1 = (await admin.req('POST', '/api/locations', {
      code: 'PUL-R01-03-01', zone_id: zoneStorage.id, type: 'pallet', aisle: 'R01', bay: 3, level: 1, capacity: 1
    })).data.location;
    const locExtra2 = (await admin.req('POST', '/api/locations', {
      code: 'PUL-R01-03-02', zone_id: zoneStorage.id, type: 'pallet', aisle: 'R01', bay: 3, level: 2, capacity: 1
    })).data.location;

    // horizontal: bay 1 -> bay 3, mesmo nível
    const h = await admin.req('POST', '/api/movements', { pallet_id: pallets.a.id, to_location_id: locExtra1.id, note: 'teste horizontal' });
    assert.equal(h.status, 200, JSON.stringify(h.data));
    assert.equal(h.data.type, 'horizontal');
    assert.equal(h.data.pallet.location_code, 'PUL-R01-03-01');

    // vertical: nível 1 -> nível 2, mesma bay
    const v = await admin.req('POST', '/api/movements', { pallet_code: pallets.a.code, to_location_code: locExtra2.code });
    assert.equal(v.status, 200, JSON.stringify(v.data));
    assert.equal(v.data.type, 'vertical');
    assert.equal(v.data.pallet.location_code, locExtra2.code);

    // palete avulso não movimenta
    assert.equal((await admin.req('POST', '/api/movements', { pallet_id: pallets.e.id, to_location_id: locExtra1.id })).status, 400);
    // bloqueada
    assert.equal((await admin.req('POST', '/api/movements', { pallet_id: pallets.a.id, to_location_id: locs['PUL-R99-01-01'].id })).status, 400);
    // mesma posição
    assert.equal((await admin.req('POST', '/api/movements', { pallet_id: pallets.a.id, to_location_id: locExtra2.id })).status, 400);

    const hist = await admin.req('GET', '/api/movements?limit=20');
    assert.equal(hist.status, 200);
    const types = hist.data.movements.map(m => m.type);
    assert.ok(types.includes('horizontal'));
    assert.ok(types.includes('vertical'));
    assert.ok(types.includes('alocacao'));
    assert.ok(hist.data.movements.every(m => m.user_name === 'Administrador'));
  });

  await t.test('abastecimento de picking por menor validade (FEFO)', async () => {
    // picking PIC-01 está vazio, abaixo do mínimo 4
    const sug = await admin.req('GET', '/api/picking/suggestions');
    assert.equal(sug.status, 200);
    const s = sug.data.suggestions.find(x => x.location_id === pickingLoc.id);
    assert.ok(s, 'deve haver sugestão para PIC-01');
    assert.equal(s.current_qty, 0);
    assert.equal(s.pick_min, 4);
    assert.equal(s.pick_max, 12);
    assert.ok(s.source, 'deve haver origem');
    // origens válidas estocadas: d (+2), b (+5), a (+40); c vencido (-2) excluído; e (+30) está avulso
    assert.equal(s.source.code, pallets.d.code, 'FEFO deve escolher a menor validade ainda válida');
    assert.equal(s.source.expiry_status, 'critico');
    assert.equal(s.alternatives, 2);
    assert.ok(!sug.data.suggestions.some(x => x.source && x.source.id === pallets.c.id));

    // palete vencido não pode abastecer
    const venc = await admin.req('POST', '/api/picking/execute', { location_id: pickingLoc.id, pallet_id: pallets.c.id });
    assert.equal(venc.status, 400);

    // palete avulso (fora de posição) é recusado
    const wrong = await admin.req('POST', '/api/picking/execute', { location_id: pickingLoc.id, pallet_id: pallets.f.id });
    assert.equal(wrong.status, 400);

    const exec = await admin.req('POST', '/api/picking/execute', { location_id: pickingLoc.id, pallet_id: pallets.d.id });
    assert.equal(exec.status, 200, JSON.stringify(exec.data));
    assert.equal(exec.data.movement.type, 'abastecimento');
    assert.equal(exec.data.pallet.location_code, 'PIC-01');

    const after = await admin.req('GET', '/api/picking/suggestions');
    assert.equal(after.data.suggestions.find(x => x.location_id === pickingLoc.id), undefined, 'picking abastecido acima do mínimo');

    // picking cheio: segundo palete é recusado
    const full = await admin.req('POST', '/api/picking/execute', { location_id: pickingLoc.id, pallet_id: pallets.b.id });
    assert.equal(full.status, 409);

    const locDetail = await admin.req('GET', `/api/locations/${pickingLoc.id}`);
    assert.equal(locDetail.data.pallets.length, 1);
    assert.equal(locDetail.data.pallets[0].code, pallets.d.code);
  });

  await t.test('relatórios, criticidade ajustável e estoque', async () => {
    const upd = await admin.req('PUT', '/api/settings', { expiry_critical_days: 10, expiry_warning_days: 20 });
    assert.equal(upd.status, 200);
    assert.equal(upd.data.settings.expiry_critical_days, 10);
    assert.equal((await admin.req('PUT', '/api/settings', { expiry_critical_days: 30, expiry_warning_days: 10 })).status, 400);

    const expiry = await admin.req('GET', '/api/reports/expiry');
    assert.equal(expiry.status, 200);
    assert.equal(expiry.data.thresholds.expiry_critical_days, 10);
    const statusByCode = Object.fromEntries(expiry.data.rows.map(r => [r.code, r.expiry_status]));
    assert.equal(statusByCode[pallets.c.code], 'vencido');
    assert.equal(statusByCode[pallets.d.code], 'critico');
    assert.equal(statusByCode[pallets.a.code], 'ok');
    // e (+30) agora é ok com atenção em 20
    assert.equal(statusByCode[pallets.e.code], 'ok');
    // filtered
    const onlyCritical = await admin.req('GET', '/api/reports/expiry?status=critico');
    assert.ok(onlyCritical.data.rows.length >= 2);
    assert.ok(onlyCritical.data.rows.every(r => r.expiry_status === 'critico'));

    const stockProduct = await admin.req('GET', '/api/reports/stock?group=product');
    assert.equal(stockProduct.status, 200);
    const row = stockProduct.data.rows.find(r => r.sku === 'SKU-001');
    assert.ok(row);
    assert.equal(row.pallets, 5);
    assert.equal(row.qty, 31);
    assert.equal(row.loose_pallets, 1);
    assert.equal(row.stored_pallets, 4);

    const stockLoc = await admin.req('GET', '/api/reports/stock?group=location');
    assert.ok(stockLoc.data.rows.some(r => r.code === 'PIC-01'));
    const stockBatch = await admin.req('GET', '/api/reports/stock?group=batch');
    assert.ok(stockBatch.data.rows.some(r => r.batch === 'L-02'));

    const summary = await admin.req('GET', '/api/reports/summary');
    assert.equal(summary.status, 200);
    assert.equal(summary.data.counts.products, 2);
    assert.equal(summary.data.counts.pallets_stored, 4);
    assert.equal(summary.data.counts.pallets_loose, 2);
    assert.equal(summary.data.expiry.vencido, 1);
    assert.equal(summary.data.expiry.critico, 2);
    assert.equal(summary.data.counts.picking_alerts, 0);
    assert.equal(summary.data.counts.locations_picking, 1);
  });

  await t.test('abastecimento FEFO por produto e ajuste de valores do picking', async () => {
    const created = await admin.req('POST', '/api/locations', {
      code: 'PIC-02', zone_id: zonePicking.id, type: 'picking', aisle: 'R01', bay: 2, level: 1,
      capacity: 1, status: 'active', product_id: product.id, pick_min: 4, pick_max: 12
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const pick2 = created.data.location;

    // FEFO: a origem deve ser o palete b (+5), ainda em armazenagem.
    const rep1 = await admin.req('POST', '/api/picking/replenish', { product_id: product.id });
    assert.equal(rep1.status, 200, JSON.stringify(rep1.data));
    assert.equal(rep1.data.pallet.code, pallets.b.code);
    assert.equal(rep1.data.pallet.location_code, 'PIC-02');
    assert.equal(rep1.data.movement.type, 'abastecimento');
    assert.match(rep1.data.movement.note, /FEFO/);
    assert.equal(rep1.data.location.id, pick2.id);

    // posições de picking do produto agora estão abastecidas (no mínimo ou acima)
    const repAgain = await admin.req('POST', '/api/picking/replenish', { product_id: product.id });
    assert.equal(repAgain.status, 409);

    // ajuste dos valores de picking: aumenta o mínimo e libera capacidade para outro palete
    const adjusted = await admin.req('PUT', `/api/locations/${pick2.id}`, {
      code: 'PIC-02', zone_id: zonePicking.id, type: 'picking', aisle: 'R01', bay: 2, level: 1,
      capacity: 2, status: 'active', product_id: product.id, pick_min: 20, pick_max: 30, notes: ''
    });
    assert.equal(adjusted.status, 200, JSON.stringify(adjusted.data));
    assert.equal(adjusted.data.location.pick_min, 20);
    assert.equal(adjusted.data.location.pick_max, 30);

    // novo abastecimento automático escolhe a próxima menor validade válida (a, +40)
    const rep2 = await admin.req('POST', '/api/picking/replenish', { product_id: product.id });
    assert.equal(rep2.status, 200, JSON.stringify(rep2.data));
    assert.equal(rep2.data.pallet.code, pallets.a.code);
    assert.equal(rep2.data.location.qty, 16);

    // abastecimento explícito pelo mapa em posição cheia é recusado
    const full = await admin.req('POST', '/api/picking/replenish', { location_id: pick2.id });
    assert.equal(full.status, 409);
    const detail = await admin.req('GET', `/api/locations/${pick2.id}`);
    assert.equal(detail.data.pallets.length, 2);
  });

  await t.test('recebimento com endereçamento automático (posição, produto e normalização)', async () => {
    const z = await admin.req('POST', '/api/zones', { code: 'AUT', name: 'Armazenagem automática', type: 'storage', color: '#A3B86C' });
    assert.equal(z.status, 201);
    const zone = z.data.zone;
    const p = await admin.req('POST', '/api/products', {
      sku: 'AUT-001', name: 'Produto automático', unit: 'UN',
      controls_batch: true, controls_expiry: true, shelf_life_days: 30, weight_kg: 15, max_stack: 1
    });
    assert.equal(p.status, 201, JSON.stringify(p.data));
    const prod = p.data.product;

    const mkLoc = async (code, bay, level, capacity) => {
      const r = await admin.req('POST', '/api/locations', {
        code, zone_id: zone.id, type: 'pallet', aisle: 'R01', bay, level, capacity, status: 'active', product_id: prod.id
      });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data.location;
    };
    await mkLoc('AUT-R01-01-01', 1, 1, 3);
    await mkLoc('AUT-R01-02-01', 2, 1, 1);
    await mkLoc('AUT-R01-01-02', 1, 2, 1);

    const mkPallet = async (extra = {}) => admin.req('POST', '/api/pallets', {
      product_id: prod.id, qty: 10, batch: 'L1', expiry_date: addDays(30), auto_allocate: true, ...extra
    });

    // max_stack=1 limita a posição de capacidade 3 a um palete; nível 1 e coluna 1 têm prioridade.
    const r1 = await mkPallet();
    assert.equal(r1.status, 201, JSON.stringify(r1.data));
    assert.equal(r1.data.allocation.allocated, true);
    assert.equal(r1.data.allocation.location_code, 'AUT-R01-01-01');
    assert.equal(r1.data.pallet.status, 'stored');
    assert.equal(r1.data.pallet.location_code, 'AUT-R01-01-01');

    const r2 = await mkPallet();
    assert.equal(r2.data.allocation.location_code, 'AUT-R01-02-01');

    const r3 = await mkPallet();
    assert.equal(r3.data.allocation.location_code, 'AUT-R01-01-02');

    // As posições fixas do produto já estão ocupadas; o próximo palete não pode ocupá-las
    // (max_stack=1) e só pode ir para posição genérica livre ou ficar avulso.
    const r4 = await mkPallet();
    assert.equal(r4.status, 201);
    const fixedCodes = ['AUT-R01-01-01', 'AUT-R01-02-01', 'AUT-R01-01-02'];
    if (r4.data.allocation && r4.data.allocation.allocated) {
      assert.ok(!fixedCodes.includes(r4.data.allocation.location_code), 'posição fixa não pode exceder max_stack');
    } else {
      assert.equal(r4.data.pallet.status, 'loose');
    }

    const movs = await admin.req('GET', `/api/movements?pallet_id=${r1.data.pallet.id}`);
    assert.equal(movs.status, 200);
    assert.ok(movs.data.movements.some(m => m.type === 'alocacao' && m.to_code === 'AUT-R01-01-01'));

    // Produto com controle de lote não mistura lotes diferentes no mesmo endereço.
    const p2 = (await admin.req('POST', '/api/products', {
      sku: 'AUT-002', name: 'Produto lote', unit: 'UN', controls_batch: true, max_stack: 2
    })).data.product;
    const locD = await admin.req('POST', '/api/locations', {
      code: 'AUT-R02-01-01', zone_id: zone.id, type: 'pallet', aisle: 'R02', bay: 1, level: 1, capacity: 2, status: 'active', product_id: p2.id
    });
    assert.equal(locD.status, 201);
    const l1 = await admin.req('POST', '/api/pallets', { product_id: p2.id, qty: 5, batch: 'B1', auto_allocate: true });
    assert.equal(l1.data.allocation.location_code, 'AUT-R02-01-01');
    const l2 = await admin.req('POST', '/api/pallets', { product_id: p2.id, qty: 5, batch: 'B2', auto_allocate: true });
    assert.equal(l2.status, 201);
    if (l2.data.allocation && l2.data.allocation.allocated) {
      assert.notEqual(l2.data.allocation.location_code, 'AUT-R02-01-01', 'lote diferente não compartilha o endereço');
    } else {
      assert.equal(l2.data.pallet.status, 'loose');
    }
    const locDDetail = await admin.req('GET', `/api/locations/${locD.data.location.id}`);
    assert.equal(locDDetail.data.pallets.length, 1);
  });

  await t.test('editor de etiquetas — API de modelos', async () => {
    const list = await admin.req('GET', '/api/labels');
    assert.equal(list.status, 200);
    assert.equal(list.data.templates.length, 1);
    assert.equal(list.data.templates[0].is_default, true);

    const created = await admin.req('POST', '/api/labels', {
      name: 'Etiqueta teste', width_mm: 80, height_mm: 40,
      elements: [
        { type: 'text', field: 'product_name', x: 2, y: 2, w: 70, font_size: 4, bold: true },
        { type: 'barcode', field: 'pallet_code', x: 2, y: 10, w: 60, h: 12 },
        { type: 'box', x: 1, y: 1, w: 78, h: 38 }
      ]
    });
    assert.equal(created.status, 201);
    const tpl = created.data.template;
    assert.equal(tpl.elements.length, 3);

    const upd = await admin.req('PUT', `/api/labels/${tpl.id}`, { ...tpl, name: 'Etiqueta teste 2', is_default: false });
    assert.equal(upd.status, 200);
    assert.equal(upd.data.template.name, 'Etiqueta teste 2');

    // Editor completo: valida propriedades tipográficas, moldura e código de barras do produto.
    const rich = await admin.req('POST', '/api/labels', {
      name: 'Etiqueta completa', width_mm: 100, height_mm: 60,
      elements: [
        {
          type: 'text', field: 'product_barcode', prefix: 'EAN ', x: 2, y: 2, w: 80,
          font_family: 'serif', italic: true, underline: true, uppercase: true, color: '#112233',
          background: '#ffeeaa', line_height: 1.3, letter_spacing: 0.2, padding: 1, h: 8,
          valign: 'middle', rotation: 0, opacity: 0.9
        },
        { type: 'text', field: 'product_description', x: 2, y: 12, w: 90, font_size: 3 },
        { type: 'barcode', field: 'product_barcode', x: 2, y: 20, w: 60, h: 14, show_text: true, color: '#001122', text_size: 2.8 },
        { type: 'box', x: 1, y: 1, w: 98, h: 58, border_width: 0.5, border_style: 'dashed', border_color: '#334455', radius: 2, fill: '#fafafa' }
      ]
    });
    assert.equal(rich.status, 201, JSON.stringify(rich.data));
    const richTpl = rich.data.template;
    assert.equal(richTpl.elements[0].font_family, 'serif');
    assert.equal(richTpl.elements[0].italic, true);
    assert.equal(richTpl.elements[0].h, 8);
    assert.equal(richTpl.elements[0].background, '#FFEEAA');
    assert.equal(richTpl.elements[2].field, 'product_barcode');
    assert.equal(richTpl.elements[2].show_text, true);
    assert.equal(richTpl.elements[3].border_style, 'dashed');
    assert.equal(richTpl.elements[3].border_width, 0.5);
    assert.equal((await admin.req('DELETE', `/api/labels/${richTpl.id}`)).status, 200);

    const lblProduct = await admin.req('POST', '/api/products', {
      sku: 'LBL-001', name: 'Produto etiqueta', barcode: '7891234567890',
      description: 'Descrição do produto', unit: 'CX', weight_kg: 12.5
    });
    assert.equal(lblProduct.status, 201);
    const lblPallet = await admin.req('POST', '/api/pallets', { product_id: lblProduct.data.product.id, qty: 3, batch: 'LBL' });
    assert.equal(lblPallet.status, 201);
    assert.equal(lblPallet.data.pallet.product_barcode, '7891234567890');
    assert.equal(lblPallet.data.pallet.product_description, 'Descrição do produto');
    assert.equal(lblPallet.data.pallet.product_unit, 'CX');
    assert.equal(lblPallet.data.pallet.product_weight_kg, 12.5);

    assert.equal((await admin.req('POST', '/api/labels', {
      name: 'Inválida', elements: [{ type: 'text', field: 'hack', x: 0, y: 0 }]
    })).status, 400);
    assert.equal((await admin.req('POST', '/api/labels', {
      name: 'Barcode inválido', elements: [{ type: 'barcode', field: 'product_sku', x: 0, y: 0 }]
    })).status, 400);

    assert.equal((await admin.req('DELETE', `/api/labels/${tpl.id}`)).status, 200);
    const left = await admin.req('GET', '/api/labels');
    assert.equal(left.data.templates.length, 1);
    assert.equal((await admin.req('DELETE', `/api/labels/${left.data.templates[0].id}`)).status, 400);
  });

  await t.test('usuários, papéis e permissões', async () => {
    const roles = await admin.req('GET', '/api/roles');
    assert.equal(roles.status, 200);
    const operador = roles.data.roles.find(r => r.name === 'Operador');
    const adminRole = roles.data.roles.find(r => r.name === 'Administrador');
    assert.ok(operador && adminRole && adminRole.is_system);

    const created = await admin.req('POST', '/api/users', {
      name: 'Operador Teste', email: 'operador@urdume.dev', password: 'senha123', role_id: operador.id
    });
    assert.equal(created.status, 201);
    assert.equal((await admin.req('POST', '/api/users', { name: 'Dup', email: 'operador@urdume.dev', password: 'senha123', role_id: operador.id })).status, 409);

    const op = client(base);
    const login = await op.req('POST', '/api/auth/login', { email: 'operador@urdume.dev', password: 'senha123' });
    assert.equal(login.status, 200);
    assert.ok(!login.data.user.permissions.includes('users.manage'));

    assert.equal((await op.req('GET', '/api/users')).status, 403);
    assert.equal((await op.req('GET', '/api/roles')).status, 403);
    assert.equal((await op.req('POST', '/api/products', { sku: 'X', name: 'X' })).status, 403);
    assert.equal((await op.req('PUT', '/api/settings', { expiry_critical_days: 5, expiry_warning_days: 10 })).status, 403);
    assert.equal((await op.req('POST', '/api/labels', { name: 'X', elements: [] })).status, 403);
    assert.equal((await op.req('GET', '/api/products')).status, 200);
    assert.equal((await op.req('GET', '/api/reports/summary')).status, 200);
    // operador pode receber e movimentar
    const received = await op.req('POST', '/api/pallets', {
      product_id: product.id, batch: 'OP-1', expiry_date: addDays(120), qty: 4
    });
    assert.equal(received.status, 201);

    // papel customizado
    assert.equal((await admin.req('POST', '/api/roles', { name: 'Vazio', permissions: [] })).status, 400);
    const roleRes = await admin.req('POST', '/api/roles', {
      name: 'Conferente', description: 'Só consulta', permissions: ['dashboard.view', 'map.view']
    });
    assert.equal(roleRes.status, 201);
    const role = roleRes.data.role;
    assert.deepEqual(role.permissions.sort(), ['dashboard.view', 'map.view']);

    const u2 = await admin.req('POST', '/api/users', {
      name: 'Conferente Teste', email: 'conferente@urdume.dev', password: 'senha123', role_id: role.id
    });
    assert.equal(u2.status, 201);
    const cf = client(base);
    assert.equal((await cf.req('POST', '/api/auth/login', { email: 'conferente@urdume.dev', password: 'senha123' })).status, 200);
    assert.equal((await cf.req('GET', '/api/reports/summary')).status, 200);
    assert.equal((await cf.req('GET', '/api/reports/expiry')).status, 403);
    assert.equal((await cf.req('POST', '/api/zones', { code: 'Z', name: 'Z' })).status, 403);

    // atualizar papel reflete na sessão existente
    assert.equal((await admin.req('PUT', `/api/roles/${role.id}`, { permissions: ['dashboard.view', 'map.view', 'reports.view'] })).status, 200);
    assert.equal((await cf.req('GET', '/api/reports/expiry')).status, 200);

    // papel em uso não pode ser excluído; admin de sistema não pode ser excluído
    assert.equal((await admin.req('DELETE', `/api/roles/${role.id}`)).status, 409);
    assert.equal((await admin.req('DELETE', `/api/roles/${adminRole.id}`)).status, 400);

    // proteções de autoexclusão / último admin
    const me = await admin.req('GET', '/api/auth/me');
    assert.equal((await admin.req('DELETE', `/api/users/${me.data.user.id}`)).status, 400);
    assert.equal((await admin.req('PUT', `/api/users/${me.data.user.id}`, { active: false })).status, 400);
    assert.equal((await admin.req('PUT', `/api/users/${me.data.user.id}`, { role_id: operador.id })).status, 400, 'último admin não pode perder o papel');

    // troca de senha
    assert.equal((await op.req('POST', '/api/auth/password', { current_password: 'errada', new_password: 'nova123' })).status, 400);
    assert.equal((await op.req('POST', '/api/auth/password', { current_password: 'senha123', new_password: 'nova123' })).status, 200);
    const op2 = client(base);
    assert.equal((await op2.req('POST', '/api/auth/login', { email: 'operador@urdume.dev', password: 'nova123' })).status, 200);

    // logout invalida a sessão
    assert.equal((await op.req('POST', '/api/auth/logout')).status, 200);
    assert.equal((await op.req('GET', '/api/auth/me')).status, 401);
  });

  await t.test('relatórios respeitam permissões e dados persistem', async () => {
    // dados seguem disponíveis para o admin
    const pal = await admin.req('GET', '/api/pallets?status=stored');
    assert.ok(pal.data.pallets.length >= 4);
    const locDel = await admin.req('DELETE', `/api/locations/${pickingLoc.id}`);
    assert.equal(locDel.status, 409, 'posição com palete não pode ser excluída');
    const prodDel = await admin.req('DELETE', `/api/products/${product.id}`);
    assert.equal(prodDel.status, 409, 'produto com estoque não pode ser excluído');
  });
});
