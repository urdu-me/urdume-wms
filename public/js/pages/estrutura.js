import { get, post, put, del, qs } from '../api.js';
import { state, can } from '../store.js';
import {
  icon, esc, fmtQty, fmtDate, expiryBadge, zoneTypeLabel, locTypeLabel,
  renderPage, pageHead, emptyState, spinner, openModal, confirmDialog, toast, setBusy, debounce
} from '../ui.js';

let tab = 'positions';
const filters = { zone: '', type: '', status: '', q: '' };
let zones = [];
let locations = [];
let products = [];

const pad = (v, n) => String(v).padStart(n, '0');

function makeCode(pattern, zoneCode, prefix, a, bay, level) {
  const aisle = prefix + pad(a, 2);
  return String(pattern || '{zone}-{aisle}-{bay:2}-{level:2}')
    .replace(/\{(\w+)(?::(\d+))?\}/g, (_, key, w) => {
      const map = { zone: zoneCode, aisle, bay, level };
      const val = map[key] != null ? map[key] : '';
      return w ? pad(val, Number(w)) : String(val);
    })
    .toUpperCase()
    .replace(/\s+/g, '');
}

function zoneSelectHtml(selectedId = '', { allowEmpty = false, emptyLabel = 'Todas as zonas' } = {}) {
  return `${allowEmpty ? `<option value="">${esc(emptyLabel)}</option>` : ''}
    ${zones.map(z => `<option value="${z.id}" ${Number(selectedId) === z.id ? 'selected' : ''}>${esc(z.code)} · ${esc(z.name)}</option>`).join('')}`;
}

function typeOptions(list, selected) {
  return list.map(t => `<option value="${esc(t.id)}" ${t.id === selected ? 'selected' : ''}>${esc(t.label)}</option>`).join('');
}

/* ---------------- zone form ---------------- */
function openZoneModal(zone) {
  const editing = !!zone;
  const formId = 'zoneForm';
  const m = openModal({
    title: editing ? 'Editar zona' : 'Nova zona',
    subtitle: editing ? zone.code : 'Agrupa posições por função (armazenagem, picking, doca…).',
    body: `<form id="${formId}" class="form" novalidate>
      <div class="form-error" role="alert" hidden></div>
      <div class="field-grid">
        <label class="field"><span>Código *</span>
          <input name="code" value="${esc(zone ? zone.code : '')}" maxlength="12" required autofocus autocomplete="off" placeholder="Ex.: PUL" class="mono upper">
          <small>Letras, números, hífen ou sublinhado. Aparece no padrão de endereços.</small>
        </label>
        <label class="field"><span>Nome *</span>
          <input name="name" value="${esc(zone ? zone.name : '')}" maxlength="80" required placeholder="Ex.: Pulmão de armazenagem">
        </label>
      </div>
      <div class="field-grid">
        <label class="field"><span>Tipo</span>
          <select name="type">${typeOptions(state.zoneTypes, zone ? zone.type : 'storage')}</select>
        </label>
        <label class="field field-color"><span>Cor no mapa</span>
          <input type="color" name="color" value="${esc(zone ? zone.color : '#A3B86C')}" aria-label="Cor da zona no mapa">
        </label>
      </div>
      <label class="field"><span>Descrição</span>
        <textarea name="description" rows="2" maxlength="300" placeholder="Opcional">${esc(zone ? zone.description : '')}</textarea>
      </label>
    </form>`,
    footer: `<button class="btn ghost" type="button" data-close>Cancelar</button>
             <button class="btn primary" type="submit" form="${formId}">${editing ? 'Salvar alterações' : 'Criar zona'}</button>`
  });
  const form = m.root.querySelector('form');
  const errBox = form.querySelector('.form-error');
  const btn = m.footer.querySelector('button[type=submit]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.hidden = true;
    const f = form.elements;
    const payload = {
      code: f.code.value.trim().toUpperCase(),
      name: f.name.value.trim(),
      type: f.type.value,
      color: f.color.value,
      description: f.description.value.trim()
    };
    setBusy(btn, true, 'Salvando…');
    try {
      if (editing) await put('/zones/' + zone.id, payload);
      else await post('/zones', payload);
      m.close(true);
      toast(editing ? 'Zona atualizada.' : 'Zona criada.');
      render(document.getElementById('view'));
    } catch (err) {
      setBusy(btn, false);
      errBox.textContent = err.message;
      errBox.hidden = false;
    }
  });
}

/* ---------------- location form ---------------- */
function openLocationModal(loc, preset = {}) {
  const editing = !!loc;
  const v = loc || {
    code: '', zone_id: preset.zone_id || (zones[0] && zones[0].id) || '', type: 'pallet', aisle: '', bay: 0, level: 0,
    capacity: 1, status: 'active', product_id: null, pick_min: 0, pick_max: 0, notes: ''
  };
  const formId = 'locForm';
  const productOpts = `<option value="">Nenhum (posição livre)</option>` + products.map(p =>
    `<option value="${p.id}" ${Number(v.product_id) === p.id ? 'selected' : ''}>${esc(p.sku)} · ${esc(p.name)}${p.active ? '' : ' (inativo)'}</option>`).join('');

  const m = openModal({
    title: editing ? `Editar posição ${loc.code}` : 'Nova posição',
    subtitle: 'Endereço, capacidade e parâmetros de picking.',
    size: 'lg',
    body: `<form id="${formId}" class="form" novalidate>
      <div class="form-error" role="alert" hidden></div>
      <div class="field-grid three">
        <label class="field"><span>Código *</span>
          <input name="code" value="${esc(v.code)}" maxlength="40" required autofocus autocomplete="off" placeholder="Ex.: PUL-R01-01-01" class="mono upper">
        </label>
        <label class="field"><span>Zona *</span>
          <select name="zone_id" required>${zoneSelectHtml(v.zone_id)}</select>
        </label>
        <label class="field"><span>Tipo</span>
          <select name="type">${typeOptions(state.locationTypes, v.type)}</select>
        </label>
      </div>
      <div class="field-grid four">
        <label class="field"><span>Rua</span><input name="aisle" value="${esc(v.aisle || '')}" maxlength="16" placeholder="R01" class="mono upper"></label>
        <label class="field"><span>Coluna</span><input name="bay" type="number" inputmode="numeric" min="0" step="1" value="${esc(v.bay)}"></label>
        <label class="field"><span>Nível</span><input name="level" type="number" inputmode="numeric" min="0" step="1" value="${esc(v.level)}"></label>
        <label class="field"><span>Capacidade (paletes)</span>
          <input name="capacity" type="number" inputmode="numeric" min="0" step="1" value="${esc(v.capacity)}">
          <small>0 = sem limite de paletes.</small>
        </label>
      </div>
      <div class="field-grid three">
        <label class="field"><span>Status</span>
          <select name="status">${typeOptions(state.locationStatus, v.status)}</select>
        </label>
        <label class="field"><span>Produto fixo</span>
          <select name="product_id">${productOpts}</select>
          <small>Posições de picking exigem produto fixo.</small>
        </label>
        <div class="field-grid two tight">
          <label class="field"><span>Mínimo de picking</span><input name="pick_min" type="number" inputmode="decimal" min="0" step="any" value="${esc(v.pick_min ?? 0)}"></label>
          <label class="field"><span>Máximo de picking</span><input name="pick_max" type="number" inputmode="decimal" min="0" step="any" value="${esc(v.pick_max ?? 0)}"></label>
        </div>
      </div>
      <label class="field"><span>Observações</span>
        <textarea name="notes" rows="2" maxlength="300" placeholder="Opcional">${esc(v.notes || '')}</textarea>
      </label>
      <p class="hint">${icon('alert', 14)} Mínimo de picking só é aceito em posições do tipo <strong>Face de picking</strong> e exige um produto fixo. Máximo 0 usa o próprio mínimo como alvo.</p>
    </form>`,
    footer: `<button class="btn ghost" type="button" data-close>Cancelar</button>
             <button class="btn primary" type="submit" form="${formId}">${editing ? 'Salvar alterações' : 'Criar posição'}</button>`
  });
  const form = m.root.querySelector('form');
  const errBox = form.querySelector('.form-error');
  const btn = m.footer.querySelector('button[type=submit]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.hidden = true;
    const f = form.elements;
    const payload = {
      code: f.code.value.trim().toUpperCase(),
      zone_id: Number(f.zone_id.value),
      type: f.type.value,
      aisle: f.aisle.value.trim().toUpperCase(),
      bay: f.bay.value === '' ? 0 : Number(f.bay.value),
      level: f.level.value === '' ? 0 : Number(f.level.value),
      capacity: f.capacity.value === '' ? 0 : Number(f.capacity.value),
      status: f.status.value,
      product_id: f.product_id.value === '' ? null : Number(f.product_id.value),
      pick_min: f.pick_min.value === '' ? 0 : Number(f.pick_min.value),
      pick_max: f.pick_max.value === '' ? 0 : Number(f.pick_max.value),
      notes: f.notes.value.trim()
    };
    setBusy(btn, true, 'Salvando…');
    try {
      if (editing) await put('/locations/' + loc.id, payload);
      else await post('/locations', payload);
      m.close(true);
      toast(editing ? 'Posição atualizada.' : 'Posição criada.');
      render(document.getElementById('view'));
    } catch (err) {
      setBusy(btn, false);
      errBox.textContent = err.message;
      errBox.hidden = false;
    }
  });
}

/* ---------------- generate locations ---------------- */
function openGenerateModal() {
  if (!zones.length) {
    toast('Crie uma zona antes de gerar posições.', 'error');
    return;
  }
  const formId = 'genForm';
  const productOpts = `<option value="">Nenhum (posição livre)</option>` + products.map(p =>
    `<option value="${p.id}">${esc(p.sku)} · ${esc(p.name)}${p.active ? '' : ' (inativo)'}</option>`).join('');
  const m = openModal({
    title: 'Gerar posições em lote',
    subtitle: 'Cria ruas × colunas × níveis de uma vez, com código padronizado.',
    size: 'lg',
    body: `<form id="${formId}" class="form" novalidate>
      <div class="form-error" role="alert" hidden></div>
      <div class="field-grid three">
        <label class="field"><span>Zona *</span><select name="zone_id" required>${zoneSelectHtml(filters.zone)}</select></label>
        <label class="field"><span>Prefixo da rua</span><input name="aisle_prefix" value="R" maxlength="3" class="mono upper" placeholder="R"></label>
        <label class="field"><span>Tipo de posição</span><select name="type">${typeOptions(state.locationTypes, 'pallet')}</select></label>
      </div>
      <div class="field-grid four">
        <label class="field"><span>Rua inicial *</span><input name="aisle_start" type="number" inputmode="numeric" min="0" step="1" value="1" required></label>
        <label class="field"><span>Rua final *</span><input name="aisle_end" type="number" inputmode="numeric" min="0" step="1" value="1" required></label>
        <label class="field"><span>Colunas por rua *</span><input name="bays" type="number" inputmode="numeric" min="1" step="1" value="1" required></label>
        <label class="field"><span>Níveis por rua *</span><input name="levels" type="number" inputmode="numeric" min="1" step="1" value="1" required></label>
      </div>
      <div class="field-grid four">
        <label class="field"><span>Coluna inicial</span><input name="bay_start" type="number" inputmode="numeric" min="0" step="1" value="1"></label>
        <label class="field"><span>Nível inicial</span><input name="level_start" type="number" inputmode="numeric" min="0" step="1" value="1"></label>
        <label class="field"><span>Capacidade</span><input name="capacity" type="number" inputmode="numeric" min="0" step="1" value="1"><small>0 = sem limite.</small></label>
        <label class="field"><span>Status</span><select name="status">${typeOptions(state.locationStatus, 'active')}</select></label>
      </div>
      <div class="field-grid three">
        <label class="field span-2"><span>Padrão do código</span>
          <input name="code_pattern" value="{zone}-{aisle}-{bay:2}-{level:2}" maxlength="80" required class="mono">
          <small>Variáveis: {zone} {aisle} {bay} {level}; use <code>:2</code> para zerar à esquerda.</small>
        </label>
        <label class="field"><span>Produto fixo</span><select name="product_id">${productOpts}</select></label>
      </div>
      <div class="field-grid two tight">
        <label class="field"><span>Mínimo de picking</span><input name="pick_min" type="number" inputmode="decimal" min="0" step="any" value="0"><small>Só para tipo "Face de picking" com produto fixo; 0 = posição comum.</small></label>
        <label class="field"><span>Máximo de picking</span><input name="pick_max" type="number" inputmode="decimal" min="0" step="any" value="0"></label>
      </div>
      <div class="gen-preview" id="genPreview" aria-live="polite"></div>
    </form>`,
    footer: `<button class="btn ghost" type="button" data-close>Cancelar</button>
             <button class="btn primary" type="submit" form="${formId}">Gerar posições</button>`
  });
  const form = m.root.querySelector('form');
  const f = form.elements;
  const previewBox = form.querySelector('#genPreview');
  const errBox = form.querySelector('.form-error');
  const btn = m.footer.querySelector('button[type=submit]');

  function preview() {
    const zone = zones.find(z => z.id === Number(f.zone_id.value));
    if (!zone) { previewBox.textContent = 'Selecione uma zona.'; previewBox.className = 'gen-preview error'; return; }
    const a0 = Number(f.aisle_start.value), a1 = Number(f.aisle_end.value);
    const bays = Number(f.bays.value), levels = Number(f.levels.value);
    const b0 = f.bay_start.value === '' ? 1 : Number(f.bay_start.value);
    const l0 = f.level_start.value === '' ? 1 : Number(f.level_start.value);
    const prefix = f.aisle_prefix.value.trim().toUpperCase();
    const pattern = f.code_pattern.value.trim();
    if (![a0, a1, bays, levels, b0, l0].every(Number.isInteger) || a1 < a0 || bays < 1 || levels < 1 || a0 < 0 || b0 < 0 || l0 < 0) {
      previewBox.textContent = 'Confira os intervalos: rua final ≥ inicial, colunas e níveis ≥ 1.';
      previewBox.className = 'gen-preview error';
      return;
    }
    if (prefix && !/^[A-Z0-9]+$/.test(prefix)) {
      previewBox.textContent = 'Prefixo da rua deve ser alfanumérico (até 3 caracteres).';
      previewBox.className = 'gen-preview error';
      return;
    }
    if (!pattern) { previewBox.textContent = 'Informe o padrão do código.'; previewBox.className = 'gen-preview error'; return; }
    const total = (a1 - a0 + 1) * bays * levels;
    if (total > 5000) {
      previewBox.textContent = `${fmtQty(total)} posições excedem o limite de 5.000 por geração.`;
      previewBox.className = 'gen-preview error';
      return;
    }
    const first = makeCode(pattern, zone.code, prefix, a0, b0, l0);
    const last = makeCode(pattern, zone.code, prefix, a1, b0 + bays - 1, l0 + levels - 1);
    previewBox.className = 'gen-preview';
    previewBox.innerHTML = `<strong>${fmtQty(total)} posição(ões)</strong> · de <code>${esc(first)}</code> a <code>${esc(last)}</code> · zona ${esc(zone.code)}${total > 0 ? '' : ''}`;
  }
  form.addEventListener('input', preview);
  preview();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.hidden = true;
    const payload = {
      zone_id: Number(f.zone_id.value),
      aisle_prefix: f.aisle_prefix.value.trim().toUpperCase(),
      aisle_start: Number(f.aisle_start.value),
      aisle_end: Number(f.aisle_end.value),
      bays: Number(f.bays.value),
      levels: Number(f.levels.value),
      bay_start: f.bay_start.value === '' ? 1 : Number(f.bay_start.value),
      level_start: f.level_start.value === '' ? 1 : Number(f.level_start.value),
      capacity: f.capacity.value === '' ? 0 : Number(f.capacity.value),
      status: f.status.value,
      type: f.type.value,
      code_pattern: f.code_pattern.value.trim(),
      product_id: f.product_id.value === '' ? null : Number(f.product_id.value),
      pick_min: f.pick_min.value === '' ? 0 : Number(f.pick_min.value),
      pick_max: f.pick_max.value === '' ? 0 : Number(f.pick_max.value)
    };
    setBusy(btn, true, 'Gerando…');
    try {
      const res = await post('/locations/generate', payload);
      m.close(true);
      toast(`${res.created} posição(ões) criadas: ${res.first_code} → ${res.last_code}.`);
      render(document.getElementById('view'));
    } catch (err) {
      setBusy(btn, false);
      errBox.textContent = err.message;
      errBox.hidden = false;
    }
  });
}

/* ---------------- location pallets ---------------- */
async function openPalletsModal(loc) {
  const m = openModal({
    title: `Posição ${loc.code}`,
    subtitle: `${locTypeLabel(loc.type)} · ${loc.zone_code} ${loc.zone_name} · rua ${loc.aisle || '—'} · coluna ${loc.bay} · nível ${loc.level}`,
    size: 'lg',
    body: spinner('Carregando paletes…')
  });
  try {
    const d = await get('/locations/' + loc.id);
    const pallets = d.pallets || [];
    const info = `<div class="info-grid">
      <div><span>Capacidade</span><strong>${d.location.capacity > 0 ? `${d.location.pallets}/${d.location.capacity} paletes` : `${d.location.pallets} paletes · sem limite`}</strong></div>
      <div><span>Quantidade</span><strong>${fmtQty(d.location.qty)} ${esc(d.location.product_unit || '')}</strong></div>
      <div><span>Picking</span><strong>${d.location.pick_min > 0 ? `mín ${fmtQty(d.location.pick_min)} · máx ${fmtQty(d.location.pick_max || 0)}` : '—'}</strong></div>
      <div><span>Produto fixo</span><strong>${d.location.product_sku ? `${esc(d.location.product_sku)} · ${esc(d.location.product_name)}` : '—'}</strong></div>
    </div>`;
    m.body.innerHTML = info + (pallets.length ? `
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Palete</th><th>Produto</th><th>Lote</th><th>Validade</th><th>Status</th><th class="num">Qtd</th></tr></thead>
          <tbody>${pallets.map(p => `<tr>
            <td class="mono">${esc(p.code)}</td>
            <td>${esc(p.product_name)}<small class="muted block">${esc(p.product_sku)}</small></td>
            <td class="mono">${esc(p.batch || '—')}</td>
            <td>${p.expiry_date ? `${esc(fmtDate(p.expiry_date))} ${expiryBadge(p.expiry_status, p.days_to_expiry)}` : '<span class="muted">—</span>'}</td>
            <td>${statusChipFor(p.status)}</td>
            <td class="num mono">${fmtQty(p.qty)}</td>
          </tr>`).join('')}</tbody>
        </table>
      </div>` : `<p class="modal-empty">${icon('box', 16)} Posição vazia.</p>`);
    m.body.dataset.loaded = '1';
  } catch (err) {
    m.body.innerHTML = `<p class="form-error">${esc(err.message)}</p>`;
  }
}

function statusChipFor(status) {
  return status === 'loose'
    ? `<span class="badge mv-alocacao">Avulso</span>`
    : `<span class="badge st-on">Armazenado</span>`;
}

/* ---------------- delete actions ---------------- */
async function removeZone(zone) {
  const ok = await confirmDialog({
    title: 'Excluir zona',
    message: `Excluir a zona ${zone.code} — ${zone.name}? Só é possível se ela não tiver posições.`,
    confirmText: 'Excluir zona', danger: true
  });
  if (!ok) return;
  try {
    await del('/zones/' + zone.id);
    toast('Zona excluída.');
    if (filters.zone && Number(filters.zone) === zone.id) filters.zone = '';
    render(document.getElementById('view'));
  } catch (err) { toast(err.message, 'error'); }
}

async function removeLocation(loc) {
  const ok = await confirmDialog({
    title: 'Excluir posição',
    message: `Excluir a posição ${loc.code}? Posições com paletes não podem ser excluídas.`,
    confirmText: 'Excluir posição', danger: true
  });
  if (!ok) return;
  try {
    await del('/locations/' + loc.id);
    toast('Posição excluída.');
    render(document.getElementById('view'));
  } catch (err) { toast(err.message, 'error'); }
}

/* ---------------- render ---------------- */
export async function render(root) {
  return renderPage(root, async (r, isCurrent) => {
    const [z, l, p] = await Promise.all([
      get('/zones'),
      get('/locations' + qs({ zone_id: filters.zone, type: filters.type, status: filters.status, q: filters.q.trim() })),
      get('/products')
    ]);
    if (!isCurrent()) return;
    zones = z.zones || [];
    locations = l.locations || [];
    products = p.products || [];
    const manage = can('structure.manage');

    const actions = manage
      ? `<button class="btn ghost sm" type="button" id="btnNewZone">${icon('plus', 15)}Nova zona</button>
         <button class="btn ghost sm" type="button" id="btnNewLoc">${icon('plus', 15)}Nova posição</button>
         <button class="btn primary sm" type="button" id="btnGen">${icon('layers', 15)}Gerar em lote</button>`
      : '';

    r.innerHTML = `
      ${pageHead('Estrutura', 'Zonas, posições, capacidade e parâmetros de picking.', actions)}
      <div class="tabs" role="tablist" aria-label="Seções da estrutura">
        <button class="tab ${tab === 'positions' ? 'on' : ''}" type="button" role="tab" aria-selected="${tab === 'positions'}" data-tab="positions">Posições <span class="tab-n" id="tabPosCount">${locations.length}</span></button>
        <button class="tab ${tab === 'zones' ? 'on' : ''}" type="button" role="tab" aria-selected="${tab === 'zones'}" data-tab="zones">Zonas <span class="tab-n">${zones.length}</span></button>
      </div>
      <div id="estruturaPanel"></div>`;

    const panel = r.querySelector('#estruturaPanel');

    const paintPositions = () => {
      panel.innerHTML = `
        <div class="filter-bar card">
          <label class="search-box"><span class="sr-only">Buscar posição</span>${icon('search', 16)}
            <input id="locSearch" type="search" placeholder="Buscar por código, rua, zona ou produto" value="${esc(filters.q)}" autocomplete="off">
          </label>
          <label class="field inline"><span>Zona</span><select id="locZone">${zoneSelectHtml(filters.zone, { allowEmpty: true })}</select></label>
          <label class="field inline"><span>Tipo</span><select id="locType"><option value="">Todos</option>${typeOptions(state.locationTypes, filters.type)}</select></label>
          <label class="field inline"><span>Status</span><select id="locStatus"><option value="">Todos</option>${typeOptions(state.locationStatus, filters.status)}</select></label>
        </div>
        <div id="locTableWrap"></div>`;

      const search = panel.querySelector('#locSearch');
      const onFilter = async () => {
        filters.zone = panel.querySelector('#locZone').value;
        filters.type = panel.querySelector('#locType').value;
        filters.status = panel.querySelector('#locStatus').value;
        try {
          locations = (await get('/locations' + qs({ zone_id: filters.zone, type: filters.type, status: filters.status, q: filters.q.trim() }))).locations || [];
          const c = r.querySelector('#tabPosCount');
          if (c) c.textContent = locations.length;
          paintRows();
        } catch (err) { toast(err.message, 'error'); }
      };
      panel.querySelector('#locZone').addEventListener('change', onFilter);
      panel.querySelector('#locType').addEventListener('change', onFilter);
      panel.querySelector('#locStatus').addEventListener('change', onFilter);
      search.addEventListener('input', debounce(() => { filters.q = search.value; onFilter(); }, 280));
    };

    const paintRows = () => {
      const wrap = panel.querySelector('#locTableWrap');
      if (!wrap) return;
      if (!locations.length) {
        wrap.innerHTML = emptyState('layers', 'Nenhuma posição encontrada',
          filters.zone || filters.type || filters.status || filters.q ? 'Ajuste os filtros ou limpe a busca.' : 'Crie posições manualmente ou gere ruas em lote.',
          manage ? `<button class="btn primary sm" type="button" data-act="gen">${icon('layers', 15)}Gerar em lote</button>` : '');
        return;
      }
      wrap.innerHTML = `<div class="card table-card"><div class="table-wrap"><table class="table">
        <thead><tr>
          <th>Posição</th><th>Zona</th><th>Tipo</th><th>Rua / Col / Nível</th><th>Ocupação</th><th>Picking</th><th>Status</th>${manage ? '<th class="right">Ações</th>' : ''}
        </tr></thead>
        <tbody>${locations.map(l => {
          const used = Number(l.pallets || 0);
          const cap = Number(l.capacity || 0);
          const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : (used > 0 ? 100 : 0);
          const full = cap > 0 && used >= cap;
          return `<tr>
            <td>
              <span class="mono strong">${esc(l.code)}</span>
              ${l.product_id ? `<small class="muted block">${icon('box', 11)} ${esc(l.product_sku)} · ${esc(l.product_name)}</small>` : ''}
            </td>
            <td><span class="zone-dot" style="background:${esc(l.zone_color || '#A3B86C')}"></span><span class="mono">${esc(l.zone_code)}</span></td>
            <td>${esc(locTypeLabel(l.type))}</td>
            <td class="mono">${esc(l.aisle || '—')} <span class="muted">·</span> ${l.bay} <span class="muted">·</span> ${l.level}</td>
            <td>
              <div class="occ ${full ? 'full' : ''}">
                <span class="mono">${fmtQty(used)}${cap > 0 ? ' / ' + fmtQty(cap) : ' <small class="muted">livre</small>'}</span>
                ${cap > 0 ? `<span class="bar" aria-hidden="true"><i style="width:${pct}%"></i></span>` : ''}
              </div>
            </td>
            <td>${l.pick_min > 0 ? `<span class="mono">mín ${fmtQty(l.pick_min)}</span><small class="muted block">máx ${fmtQty(l.pick_max || 0)}</small>` : '<span class="muted">—</span>'}</td>
            <td>${l.status === 'active' ? '<span class="badge st-on">Ativa</span>' : '<span class="badge st-blocked">Bloqueada</span>'}</td>
            ${manage ? `<td class="right nowrap">
              <button class="icon-btn" type="button" data-act="pallets" data-id="${l.id}" aria-label="Ver paletes de ${esc(l.code)}" title="Ver paletes">${icon('eye', 17)}</button>
              <button class="icon-btn" type="button" data-act="editLoc" data-id="${l.id}" aria-label="Editar ${esc(l.code)}" title="Editar">${icon('edit', 17)}</button>
              <button class="icon-btn danger" type="button" data-act="delLoc" data-id="${l.id}" aria-label="Excluir ${esc(l.code)}" title="Excluir">${icon('trash', 17)}</button>
            </td>` : ''}
          </tr>`;
        }).join('')}</tbody>
      </table></div></div>
      <p class="table-note">${icon('pin', 13)} ${locations.length} posição(ões) listada(s). Toque no olho para ver os paletes da posição.</p>`;
    };

    const paintZones = () => {
      const manageZ = can('structure.manage');
      panel.innerHTML = zones.length ? `<div class="zone-grid">${zones.map(z => `
        <div class="card zone-card" style="--zc:${esc(z.color || '#A3B86C')}">
          <div class="zone-stripe" aria-hidden="true"></div>
          <div class="zone-body">
            <div class="zone-top">
              <span class="mono zone-code" style="border-color:${esc(z.color || '#A3B86C')}">${esc(z.code)}</span>
              <span class="badge zone-type">${esc(zoneTypeLabel(z.type))}</span>
            </div>
            <h3>${esc(z.name)}</h3>
            ${z.description ? `<p class="muted">${esc(z.description)}</p>` : ''}
            <div class="zone-metrics">
              <span><strong>${fmtQty(z.locations)}</strong> posições</span>
              <span><strong>${fmtQty(z.occupied)}</strong> ocupadas</span>
            </div>
            ${manageZ ? `<div class="zone-actions">
              <button class="btn ghost sm" type="button" data-act="editZone" data-id="${z.id}">${icon('edit', 14)}Editar</button>
              <button class="btn ghost sm danger-text" type="button" data-act="delZone" data-id="${z.id}">${icon('trash', 14)}Excluir</button>
            </div>` : ''}
          </div>
        </div>`).join('')}</div>`
        : emptyState('layers', 'Nenhuma zona cadastrada', 'Comece criando uma zona (ex.: PUL para pulmão, PIC para picking).',
          manage ? `<button class="btn primary sm" type="button" data-act="newZone">${icon('plus', 15)}Nova zona</button>` : '');
    };

    const paint = () => {
      if (tab === 'zones') paintZones();
      else { paintPositions(); paintRows(); }
    };
    paint();

    /* listeners */
    const ac = new AbortController();
    const opts = { signal: ac.signal };
    const view = r;

    view.addEventListener('click', async (e) => {
      const tabBtn = e.target.closest('[data-tab]');
      if (tabBtn) { tab = tabBtn.dataset.tab; paintTabs(); paint(); return; }
      if (e.target.closest('#btnNewZone')) return openZoneModal(null);
      if (e.target.closest('#btnNewLoc')) return openLocationModal(null);
      if (e.target.closest('#btnGen')) return openGenerateModal();
      const act = e.target.closest('[data-act]');
      if (!act) return;
      const id = Number(act.dataset.id || 0);
      const name = act.dataset.act;
      if (name === 'gen') return openGenerateModal();
      if (name === 'newZone') return openZoneModal(null);
      if (name === 'editZone') { const z = zones.find(x => x.id === id); if (z) openZoneModal(z); return; }
      if (name === 'delZone') { const z = zones.find(x => x.id === id); if (z) await removeZone(z); return; }
      if (name === 'editLoc') {
        const l = locations.find(x => x.id === id);
        if (l) { try { openLocationModal(l); } catch (err) { toast(err.message, 'error'); } }
        return;
      }
      if (name === 'delLoc') { const l = locations.find(x => x.id === id); if (l) await removeLocation(l); return; }
      if (name === 'pallets') {
        const l = locations.find(x => x.id === id);
        if (l) await openPalletsModal(l);
        return;
      }
    }, opts);

    const paintTabs = () => {
      view.querySelectorAll('[data-tab]').forEach(b => {
        const on = b.dataset.tab === tab;
        b.classList.toggle('on', on);
        b.setAttribute('aria-selected', String(on));
      });
    };

    return () => ac.abort();
  });
}
