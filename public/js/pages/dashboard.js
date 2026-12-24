import { get } from '../api.js';
import { can } from '../store.js';
import {
  icon, esc, fmtQty, fmtDate, fmtDateTime, expiryBadge, movementTypeBadge,
  renderPage, pageHead, emptyState
} from '../ui.js';

function statCard(label, value, sub, tone = '', action = '') {
  return `<div class="stat ${tone ? 'stat-' + tone : ''}">
    <span class="stat-label">${esc(label)}</span>
    <strong class="stat-value">${esc(value)}</strong>
    <span class="stat-sub">${sub || ''}</span>
    ${action}
  </div>`;
}

export async function render(root) {
  return renderPage(root, async (r, isCurrent) => {
    const d = await get('/reports/summary');
    if (!isCurrent()) return;
    const c = d.counts;
    const t = d.thresholds;
    const exp = d.expiry;
    const sug = d.picking_suggestions || [];
    const recent = d.recent_movements || [];

    const actions = `<button class="btn ghost sm" type="button" id="dashRefresh">${icon('refresh', 15)}Atualizar</button>`;

    const expiryChips = [
      ['vencido', 'Vencidos', exp.vencido],
      ['critico', 'Críticos', exp.critico],
      ['atencao', 'Atenção', exp.atencao],
      ['ok', 'OK', exp.ok],
      ['sem_validade', 'Sem validade', exp.sem_validade]
    ].map(([k, label, n]) => `<div class="exp-chip exp-${k}"><span>${esc(label)}</span><strong>${fmtQty(n)}</strong></div>`).join('');

    const sugHtml = sug.length ? `<div class="sug-list">${sug.map(s => `
      <div class="sug-item">
        <div class="sug-loc">
          <span class="mono sug-code">${esc(s.location_code)}</span>
          <span class="muted">${esc(s.product_name || '—')}${s.product_sku ? ' · ' + esc(s.product_sku) : ''}</span>
        </div>
        <div class="sug-qty">
          <span class="muted">Picking</span>
          <strong>${fmtQty(s.current_qty)}</strong>
          <span class="muted">/ mín ${fmtQty(s.pick_min)}</span>
        </div>
        <div class="sug-src">
          ${s.source
            ? `<span class="mono">${esc(s.source.code)}</span> ${expiryBadge(s.source.expiry_status, s.source.days_to_expiry)}
               <span class="muted">em ${esc(s.source.location_code || 'avulso')}</span>`
            : `<span class="badge exp-vencido">Sem origem válida</span>`}
        </div>
      </div>`).join('')}</div>
      ${can('picking.manage') ? `<div class="card-foot"><a class="btn primary sm" href="#/picking">${icon('refresh', 15)}Abrir picking</a></div>` : ''}`
      : emptyState('check', 'Picking abastecido', 'Nenhuma posição de picking está abaixo do mínimo configurado.');

    const movHtml = recent.length ? `
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Quando</th><th>Palete / produto</th><th>Tipo</th><th>Trajeto</th></tr></thead>
          <tbody>${recent.map(m => `<tr>
            <td class="mono nowrap">${fmtDate(m.created_at).slice(0, 5)}<small class="muted block">${fmtDateTime(m.created_at).split(', ')[1] || ''}</small></td>
            <td><span class="mono">${esc(m.pallet_code || '—')}</span>${m.product_name ? `<small class="muted block">${esc(m.product_name)}</small>` : ''}</td>
            <td>${movementTypeBadge(m.type)}</td>
            <td class="mono">${m.from_code ? `<small class="muted block">${esc(m.from_code)}</small>` : ''}<span class="nowrap">${icon('arrowRight', 11)}${esc(m.to_code || '—')}</span></td>
          </tr>`).join('')}</tbody>
        </table>
      </div>`
      : emptyState('move', 'Nenhuma movimentação ainda', 'As alocações, transferências e abastecimentos aparecem aqui.');

    r.innerHTML = `
      ${pageHead('Visão geral', `Armazém em ${fmtDate(d.today)} · criticidade: crítico ≤ ${t.expiry_critical_days} dias · atenção ≤ ${t.expiry_warning_days} dias`, actions)}

      <div class="stat-grid">
        ${statCard('Produtos ativos', fmtQty(c.products), 'cadastrados no catálogo')}
        ${statCard('Posições', fmtQty(c.locations), `${fmtQty(c.locations_occupied)} ocupadas · ${fmtQty(c.locations_blocked)} bloqueadas`)}
        ${statCard('Paletes armazenados', fmtQty(c.pallets_stored), `${fmtQty(c.units_stored)} un. no estoque endereçado`, 'ok')}
        ${statCard('Avulsos a alocar', fmtQty(c.pallets_loose), `${fmtQty(c.units_loose)} un. aguardando endereço`, c.pallets_loose ? 'warn' : '')}
        ${statCard('Alertas de picking', fmtQty(c.picking_alerts), `${fmtQty(c.picking_without_source)} sem origem disponível`, c.picking_alerts ? 'warn' : '', can('picking.manage') ? `<a class="stat-link" href="#/picking">Abrir picking ${icon('arrowRight', 13)}</a>` : '')}
        ${statCard('Vencidos', fmtQty(exp.vencido), `críticos ${fmtQty(exp.critico)} · atenção ${fmtQty(exp.atencao)}`, exp.vencido ? 'danger' : '')}
      </div>

      <section class="card">
        <div class="card-head">
          <div><h2>Validade do estoque</h2><p class="muted">Classificação calculada com os parâmetros atuais do sistema.</p></div>
          ${can('reports.view') ? `<a class="btn ghost sm" href="#/relatorios">${icon('chart', 15)}Relatórios</a>` : ''}
        </div>
        <div class="exp-chips">${expiryChips}</div>
      </section>

      <div class="dash-cols">
        <section class="card">
          <div class="card-head">
            <div><h2>Sugestões de abastecimento (FEFO)</h2><p class="muted">Origens pela menor validade, excluindo paletes vencidos.</p></div>
          </div>
          ${sugHtml}
        </section>

        <section class="card">
          <div class="card-head">
            <div><h2>Últimas movimentações</h2><p class="muted">Alocações, transferências e abastecimentos recentes.</p></div>
            ${can('movements.manage') ? `<a class="btn ghost sm" href="#/movimentacao">${icon('move', 15)}Movimentar</a>` : ''}
          </div>
          ${movHtml}
        </section>
      </div>`;

    r.querySelector('#dashRefresh').addEventListener('click', () => render(r));
  });
}
