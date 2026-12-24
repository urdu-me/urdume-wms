import { get, qs } from '../api.js';
import { state, can } from '../store.js';
import {
  icon, esc, fmtQty, fmtDate, expiryBadge,
  renderPage, pageHead, emptyState, spinner, toast, debounce
} from '../ui.js';

let tab = 'expiry';
const expFilter = { q: '', status: '' };
let stockGroup = 'product';
const stockCache = new Map();

function downloadCsv(filename, headers, rows) {
  const cell = v => {
    const s = v == null ? '' : String(v);
    return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const csv = [headers, ...rows].map(r => r.map(cell).join(';')).join('\r\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 600);
}

function todayStamp() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function filterExpiryRows(rows) {
  const q = expFilter.q.trim().toLowerCase();
  return rows.filter(r => {
    if (expFilter.status && r.expiry_status !== expFilter.status) return false;
    if (!q) return true;
    return [r.code, r.product_sku, r.product_name, r.batch, r.location_code || 'avulso', r.zone_code || '']
      .some(v => String(v || '').toLowerCase().includes(q));
  });
}

export async function render(root) {
  stockCache.clear();
  return renderPage(root, async (r, isCurrent) => {
    const thresholds = state.settings || { expiry_critical_days: 30, expiry_warning_days: 60 };
    let expiry = null;
    if (tab === 'expiry') {
      expiry = await get('/reports/expiry');
      if (!isCurrent()) return;
    } else {
      try { stockCache.set(stockGroup, await get('/reports/stock' + qs({ group: stockGroup }))); } catch (err) { toast(err.message, 'error'); }
      if (!isCurrent()) return;
    }

    const actions = can('settings.manage')
      ? `<a class="btn ghost sm" href="#/configuracoes">${icon('settings', 15)}Ajustar criticidade</a>`
      : '';

    r.innerHTML = `
      ${pageHead('Relatórios', `Criticidade configurada: vencido < 0 dias · crítico ≤ ${thresholds.expiry_critical_days} dias · atenção ≤ ${thresholds.expiry_warning_days} dias.`, actions)}
      <div class="tabs" role="tablist" aria-label="Relatórios">
        <button class="tab ${tab === 'expiry' ? 'on' : ''}" type="button" role="tab" aria-selected="${tab === 'expiry'}" data-tab="expiry">${icon('clock', 15)}Validade do estoque</button>
        <button class="tab ${tab === 'stock' ? 'on' : ''}" type="button" role="tab" aria-selected="${tab === 'stock'}" data-tab="stock">${icon('chart', 15)}Quantidades em estoque</button>
      </div>
      <div id="repBody"></div>`;

    const body = r.querySelector('#repBody');

    /* ---------------- validade ---------------- */
    const paintExpiry = () => {
      const all = expiry.rows || [];
      const totals = expiry.totals || {};
      const rows = filterExpiryRows(all);
      const chips = [
        ['', 'Todos', all.length],
        ['vencido', 'Vencidos', totals.vencido || 0],
        ['critico', 'Críticos', totals.critico || 0],
        ['atencao', 'Atenção', totals.atencao || 0],
        ['ok', 'OK', totals.ok || 0],
        ['sem_validade', 'Sem validade', totals.sem_validade || 0]
      ].map(([k, label, n]) => `<button type="button" class="exp-chip-btn ${expFilter.status === k ? 'on' : ''} exp-${k || 'all'}" data-exp-status="${k}" aria-pressed="${expFilter.status === k}">
        <span>${esc(label)}</span><strong>${fmtQty(n)}</strong></button>`).join('');

      body.innerHTML = `
        <div class="exp-chips exp-chips-click">${chips}</div>
        <div class="filter-bar card">
          <label class="search-box"><span class="sr-only">Buscar na validade</span>${icon('search', 16)}
            <input id="expSearch" type="search" placeholder="Buscar palete, produto, lote ou endereço" value="${esc(expFilter.q)}" autocomplete="off">
          </label>
          <span class="spacer"></span>
          <button class="btn ghost sm" type="button" id="expCsv">${icon('download', 15)}Exportar CSV (${rows.length})</button>
        </div>
        <div id="expTable"></div>`;

      const table = body.querySelector('#expTable');
      if (!rows.length) {
        table.innerHTML = emptyState('clock', all.length ? 'Nenhum palete para este filtro' : 'Nenhum palete em estoque', all.length ? 'Ajuste a busca ou o status de validade.' : 'Receba paletes para acompanhar validade e criticidade.');
      } else {
        table.innerHTML = `<div class="card table-card"><div class="table-wrap"><table class="table">
          <thead><tr><th>Palete</th><th>Produto</th><th>Lote</th><th>Validade</th><th>Status</th><th>Endereço</th><th class="num">Qtd</th></tr></thead>
          <tbody>${rows.map(p => `<tr class="${p.expiry_status === 'vencido' ? 'row-danger' : ''}">
            <td class="mono strong">${esc(p.code)}</td>
            <td>${esc(p.product_name)}<small class="muted block mono">${esc(p.product_sku)}</small></td>
            <td class="mono">${esc(p.batch || '—')}</td>
            <td class="mono nowrap">${p.expiry_date ? esc(fmtDate(p.expiry_date)) : '<span class="muted">—</span>'}</td>
            <td>${expiryBadge(p.expiry_status, p.days_to_expiry)}</td>
            <td>${p.location_code ? `<span class="mono">${esc(p.location_code)}</span><small class="muted block">${esc(p.zone_code || '')}</small>` : '<span class="badge mv-alocacao">Avulso</span>'}</td>
            <td class="num mono">${fmtQty(p.qty)} ${esc(p.product_unit || '')}</td>
          </tr>`).join('')}</tbody>
        </table></div></div>
        <p class="table-note">${icon('clock', 13)} ${rows.length} de ${all.length} palete(s) · gerado em ${new Date(expiry.generated_at).toLocaleString('pt-BR')}. Ordenado pela menor validade.</p>`;
      }

      const search = body.querySelector('#expSearch');
      search.addEventListener('input', debounce(() => {
        expFilter.q = search.value;
        const pos = search.selectionStart;
        paintExpiry();
        const s2 = body.querySelector('#expSearch');
        if (s2) { s2.focus(); try { s2.setSelectionRange(pos, pos); } catch { /* ignore */ } }
      }, 200));

      body.querySelector('#expCsv').addEventListener('click', () => {
        const current = filterExpiryRows(expiry.rows || []);
        downloadCsv(`urdume-wms-validade-${todayStamp()}.csv`,
          ['Palete', 'SKU', 'Produto', 'Lote', 'Validade', 'Dias para vencer', 'Status', 'Endereço', 'Zona', 'Quantidade', 'Unidade'],
          current.map(p => [
            p.code, p.product_sku, p.product_name, p.batch || '', p.expiry_date || '',
            p.days_to_expiry == null ? '' : p.days_to_expiry, p.expiry_status,
            p.location_code || 'AVULSO', p.zone_code || '', p.qty, p.product_unit || ''
          ]));
        toast(`${current.length} linha(s) exportadas em CSV.`);
      });
    };

    const paintExpiryTableOnly = () => {
      const all = expiry.rows || [];
      const rows = filterExpiryRows(all);
      const table = body.querySelector('#expTable');
      if (!table) return;
      const csvBtn = body.querySelector('#expCsv');
      if (csvBtn) csvBtn.innerHTML = `${icon('download', 15)}Exportar CSV (${rows.length})`;
      if (!rows.length) {
        table.innerHTML = emptyState('clock', 'Nenhum palete para este filtro', 'Ajuste a busca ou o status de validade.');
        return;
      }
      table.innerHTML = `<div class="card table-card"><div class="table-wrap"><table class="table">
        <thead><tr><th>Palete</th><th>Produto</th><th>Lote</th><th>Validade</th><th>Status</th><th>Endereço</th><th class="num">Qtd</th></tr></thead>
        <tbody>${rows.map(p => `<tr class="${p.expiry_status === 'vencido' ? 'row-danger' : ''}">
          <td class="mono strong">${esc(p.code)}</td>
          <td>${esc(p.product_name)}<small class="muted block mono">${esc(p.product_sku)}</small></td>
          <td class="mono">${esc(p.batch || '—')}</td>
          <td class="mono nowrap">${p.expiry_date ? esc(fmtDate(p.expiry_date)) : '<span class="muted">—</span>'}</td>
          <td>${expiryBadge(p.expiry_status, p.days_to_expiry)}</td>
          <td>${p.location_code ? `<span class="mono">${esc(p.location_code)}</span><small class="muted block">${esc(p.zone_code || '')}</small>` : '<span class="badge mv-alocacao">Avulso</span>'}</td>
          <td class="num mono">${fmtQty(p.qty)} ${esc(p.product_unit || '')}</td>
        </tr>`).join('')}</tbody>
      </table></div></div>
      <p class="table-note">${icon('clock', 13)} ${rows.length} de ${all.length} palete(s). Ordenado pela menor validade.</p>`;
    };

    /* ---------------- estoque ---------------- */
    const stockTableHtml = (group, data) => {
      const rows = data.rows || [];
      if (!rows.length) return emptyState('chart', 'Sem estoque para agrupar', 'Nenhum palete cadastrado no momento.');
      if (group === 'product') {
        return `<div class="card table-card"><div class="table-wrap"><table class="table">
          <thead><tr><th>SKU</th><th>Produto</th><th>Unidade</th><th class="num">Paletes</th><th class="num">Armazenados / avulsos</th><th class="num">Quantidade</th></tr></thead>
          <tbody>${rows.map(x => `<tr>
            <td class="mono strong">${esc(x.sku)}</td><td>${esc(x.name)}</td><td class="mono">${esc(x.unit)}</td>
            <td class="num mono">${fmtQty(x.pallets)}</td>
            <td class="num mono">${fmtQty(x.stored_pallets)} / ${fmtQty(x.loose_pallets)}</td>
            <td class="num mono strong">${fmtQty(x.qty)}</td>
          </tr>`).join('')}</tbody>
        </table></div></div>`;
      }
      if (group === 'location') {
        return `<div class="card table-card"><div class="table-wrap"><table class="table">
          <thead><tr><th>Posição</th><th>Zona</th><th>Tipo</th><th>Picking</th><th class="num">Paletes</th><th class="num">Capacidade</th><th class="num">Quantidade</th></tr></thead>
          <tbody>${rows.map(x => `<tr>
            <td><span class="mono strong">${esc(x.code)}</span><small class="muted block">rua ${esc(x.aisle || '—')} · col ${x.bay} · nível ${x.level}</small></td>
            <td><span class="mono">${esc(x.zone_code)}</span> <small class="muted">${esc(x.zone_name || '')}</small></td>
            <td>${esc(x.type)}</td>
            <td>${x.pick_min > 0 ? `<span class="mono">mín ${fmtQty(x.pick_min)}</span>` : '<span class="muted">—</span>'}</td>
            <td class="num mono">${fmtQty(x.pallets)}</td>
            <td class="num mono">${x.capacity > 0 ? fmtQty(x.capacity) : 'livre'}</td>
            <td class="num mono strong">${fmtQty(x.qty)}</td>
          </tr>`).join('')}</tbody>
        </table></div></div>`;
      }
      return `<div class="card table-card"><div class="table-wrap"><table class="table">
        <thead><tr><th>SKU</th><th>Produto</th><th>Lote</th><th>Validade</th><th>Status</th><th class="num">Paletes</th><th class="num">Quantidade</th></tr></thead>
        <tbody>${rows.map(x => `<tr>
          <td class="mono strong">${esc(x.sku)}</td><td>${esc(x.name)}</td><td class="mono">${esc(x.batch || '—')}</td>
          <td class="mono">${x.expiry_date ? esc(fmtDate(x.expiry_date)) : '<span class="muted">—</span>'}</td>
          <td>${expiryBadge(x.expiry_status, x.days_to_expiry)}</td>
          <td class="num mono">${fmtQty(x.pallets)}</td>
          <td class="num mono strong">${fmtQty(x.qty)} ${esc(x.unit || '')}</td>
        </tr>`).join('')}</tbody>
      </table></div></div>`;
    };

    const stockHeaders = group => {
      if (group === 'product') return ['SKU', 'Produto', 'Unidade', 'Paletes', 'Armazenados', 'Avulsos', 'Quantidade'];
      if (group === 'location') return ['Posição', 'Zona', 'Tipo', 'Picking mínimo', 'Paletes', 'Capacidade', 'Quantidade'];
      return ['SKU', 'Produto', 'Lote', 'Validade', 'Dias para vencer', 'Status', 'Paletes', 'Quantidade', 'Unidade'];
    };
    const stockRow = (group, x) => {
      if (group === 'product') return [x.sku, x.name, x.unit, x.pallets, x.stored_pallets, x.loose_pallets, x.qty];
      if (group === 'location') return [x.code, x.zone_code, x.type, x.pick_min, x.pallets, x.capacity, x.qty];
      return [x.sku, x.name, x.batch || '', x.expiry_date || '', x.days_to_expiry == null ? '' : x.days_to_expiry, x.expiry_status, x.pallets, x.qty, x.unit || ''];
    };

    const paintStock = async () => {
      body.innerHTML = `
        <div class="filter-bar card">
          <div class="seg" role="group" aria-label="Agrupar estoque por">
            ${[['product', 'Por produto'], ['location', 'Por posição'], ['batch', 'Por lote / validade']].map(([k, label]) =>
              `<button type="button" class="seg-btn ${stockGroup === k ? 'on' : ''}" data-stock-group="${k}">${esc(label)}</button>`).join('')}
          </div>
          <span class="spacer"></span>
          <button class="btn ghost sm" type="button" id="stockCsv" disabled>${icon('download', 15)}Exportar CSV</button>
        </div>
        <div id="stockWrap">${spinner('Carregando estoque…')}</div>`;
      const wrap = body.querySelector('#stockWrap');
      const csvBtn = body.querySelector('#stockCsv');
      let data;
      try {
        if (stockCache.has(stockGroup)) data = stockCache.get(stockGroup);
        else {
          data = await get('/reports/stock' + qs({ group: stockGroup }));
          stockCache.set(stockGroup, data);
        }
      } catch (err) {
        wrap.innerHTML = `<p class="form-error">${esc(err.message)}</p>`;
        return;
      }
      wrap.innerHTML = stockTableHtml(stockGroup, data) + `<p class="table-note">${icon('chart', 13)} ${data.rows.length} linha(s) · gerado em ${new Date(data.generated_at).toLocaleString('pt-BR')}.</p>`;
      csvBtn.disabled = false;
      csvBtn.onclick = () => {
        const dt = stockCache.get(stockGroup);
        if (!dt) return;
        downloadCsv(`urdume-wms-estoque-${stockGroup}-${todayStamp()}.csv`, stockHeaders(stockGroup), dt.rows.map(x => stockRow(stockGroup, x)));
        toast(`${dt.rows.length} linha(s) exportadas em CSV.`);
      };
    };

    if (tab === 'expiry') paintExpiry();
    else await paintStock();
    if (!isCurrent()) return;

    /* ---------------- events ---------------- */
    const ac = new AbortController();
    r.addEventListener('click', (e) => {
      const tabBtn = e.target.closest('[data-tab]');
      if (tabBtn) {
        tab = tabBtn.dataset.tab;
        render(root);
        return;
      }
      const chip = e.target.closest('[data-exp-status]');
      if (chip) {
        const k = chip.dataset.expStatus;
        expFilter.status = expFilter.status === k ? '' : k;
        body.querySelectorAll('[data-exp-status]').forEach(b => {
          const on = b.dataset.expStatus === expFilter.status;
          b.classList.toggle('on', on);
          b.setAttribute('aria-pressed', String(on));
        });
        paintExpiryTableOnly();
        return;
      }
      const sg = e.target.closest('[data-stock-group]');
      if (sg) {
        if (stockGroup === sg.dataset.stockGroup) return;
        stockGroup = sg.dataset.stockGroup;
        paintStock();
      }
    }, { signal: ac.signal });

    return () => ac.abort();
  });
}
