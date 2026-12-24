import { get, qs } from '../api.js';
import {
  icon, esc, fmtQty, fmtDate, expiryBadge, zoneTypeLabel, locTypeLabel,
  renderPage, pageHead, emptyState, openModal, spinner, toast
} from '../ui.js';

let zoneFilter = '';

function shortCode(code) {
  // remove o prefixo da zona para caber na célula quando possível
  return String(code || '');
}

function cellHtml(loc, zoneColor) {
  const used = Number(loc.pallets || 0);
  const cap = Number(loc.capacity || 0);
  const blocked = loc.status !== 'active';
  const cls = ['map-cell', used > 0 ? 'is-occupied' : 'is-free', blocked ? 'is-blocked' : '', loc.pick_min > 0 ? 'is-picking' : ''].join(' ');
  const aria = `${loc.code}, ${used} de ${cap > 0 ? cap : 'ilimitado'} paletes${loc.pick_min > 0 ? ', posição de picking' : ''}${blocked ? ', bloqueada' : ''}`;
  return `<button type="button" class="${cls}" data-loc="${loc.id}" style="--zc:${esc(zoneColor || loc.zone_color || '#A3B86C')}" title="${esc(loc.code)}${loc.product_sku ? ' · ' + esc(loc.product_sku) : ''}" aria-label="${esc(aria)}">
    <span class="mc-code mono">${esc(shortCode(loc.code))}</span>
    <span class="mc-meta">
      <span class="mc-count mono">${used}/${cap > 0 ? cap : '∞'}</span>
      ${loc.pick_min > 0 ? '<span class="mc-tag">PICK</span>' : ''}
      ${blocked ? '<span class="mc-tag mc-tag-block">BLOQ</span>' : ''}
    </span>
  </button>`;
}

function aisleBlock(aisle, list, zoneColor) {
  const grid = list.filter(l => l.bay > 0 && l.level > 0);
  const loose = list.filter(l => !(l.bay > 0 && l.level > 0));
  let html = `<div class="map-aisle">
    <div class="map-aisle-head"><span class="mono">RUA ${esc(aisle)}</span><span class="muted">${list.length} posição(ões)</span></div>`;
  if (grid.length) {
    const bays = [...new Set(grid.map(l => l.bay))].sort((a, b) => a - b);
    const levels = [...new Set(grid.map(l => l.level))].sort((a, b) => b - a);
    const byBayLevel = new Map(grid.map(l => [l.bay + ':' + l.level, l]));
    html += `<div class="map-scroll"><div class="map-grid" style="grid-template-columns:repeat(${bays.length}, minmax(72px, 1fr));">`;
    for (const lvl of levels) {
      for (const bay of bays) {
        const loc = byBayLevel.get(bay + ':' + lvl);
        html += loc ? cellHtml(loc, zoneColor) : `<div class="map-slot" aria-hidden="true"></div>`;
      }
    }
    html += `</div></div>
    <div class="map-axis"><span class="muted">Níveis ${levels[0]} (topo) → ${levels[levels.length - 1]} (piso)</span><span class="muted">Colunas ${bays[0]} → ${bays[bays.length - 1]}</span></div>`;
  }
  if (loose.length) {
    html += `<div class="map-chips">${loose.map(l => cellHtml(l, zoneColor)).join('')}</div>`;
  }
  html += `</div>`;
  return html;
}

async function openLocationDetail(locId) {
  const m = openModal({
    title: 'Detalhe da posição',
    subtitle: '',
    size: 'lg',
    body: spinner('Carregando posição…')
  });
  try {
    const d = await get('/locations/' + locId);
    const l = d.location;
    const pallets = d.pallets || [];
    const heading = m.root.querySelector('#modal-title, .modal-head h2');
    if (heading) heading.textContent = `Posição ${l.code}`;
    const sub = m.root.querySelector('.modal-sub');
    if (sub) sub.textContent = `${locTypeLabel(l.type)} · ${l.zone_code} ${l.zone_name} · rua ${l.aisle || '—'} · coluna ${l.bay} · nível ${l.level}`;
    m.body.innerHTML = `
      <div class="info-grid">
        <div><span>Status</span><strong>${l.status === 'active' ? 'Ativa' : 'Bloqueada'}</strong></div>
        <div><span>Capacidade</span><strong>${l.capacity > 0 ? `${fmtQty(l.pallets)}/${fmtQty(l.capacity)} paletes` : `${fmtQty(l.pallets)} paletes · sem limite`}</strong></div>
        <div><span>Quantidade</span><strong>${fmtQty(l.qty)} ${esc(l.product_unit || '')}</strong></div>
        <div><span>Produto fixo</span><strong>${l.product_sku ? `${esc(l.product_sku)} · ${esc(l.product_name)}` : '—'}</strong></div>
        <div><span>Picking</span><strong>${l.pick_min > 0 ? `mín ${fmtQty(l.pick_min)} · máx ${fmtQty(l.pick_max || 0)}` : '—'}</strong></div>
      </div>
      ${l.notes ? `<p class="hint">${icon('edit', 14)} ${esc(l.notes)}</p>` : ''}
      ${pallets.length ? `
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Palete</th><th>Produto</th><th>Lote</th><th>Validade</th><th class="num">Qtd</th></tr></thead>
            <tbody>${pallets.map(p => `<tr>
              <td class="mono strong">${esc(p.code)}</td>
              <td>${esc(p.product_name)}<small class="muted block mono">${esc(p.product_sku)}</small></td>
              <td class="mono">${esc(p.batch || '—')}</td>
              <td>${p.expiry_date ? `${esc(fmtDate(p.expiry_date))} ${expiryBadge(p.expiry_status, p.days_to_expiry)}` : '<span class="muted">—</span>'}</td>
              <td class="num mono">${fmtQty(p.qty)}</td>
            </tr>`).join('')}</tbody>
          </table>
        </div>` : `<p class="modal-empty">${icon('box', 16)} Posição vazia.</p>`}`;
  } catch (err) {
    m.body.innerHTML = `<p class="form-error">${esc(err.message)}</p>`;
  }
}

export async function render(root) {
  return renderPage(root, async (r, isCurrent) => {
    const [zres, lres] = await Promise.all([get('/zones'), get('/locations')]);
    if (!isCurrent()) return;
    const zones = zres.zones || [];
    const locations = lres.locations || [];

    const total = locations.length;
    const occupied = locations.filter(l => Number(l.pallets || 0) > 0).length;
    const blocked = locations.filter(l => l.status !== 'active').length;
    const picking = locations.filter(l => l.pick_min > 0).length;

    const shownZones = zones.filter(z => !zoneFilter || z.id === Number(zoneFilter));

    const zoneSections = shownZones.map(z => {
      const locs = locations.filter(l => l.zone_id === z.id);
      if (!locs.length) {
        return `<section class="card map-zone" style="--zc:${esc(z.color || '#A3B86C')}">
          <div class="map-zone-head">
            <div class="map-zone-title"><span class="zone-dot" style="background:${esc(z.color || '#A3B86C')}"></span><h2 class="mono">${esc(z.code)}</h2><span>${esc(z.name)}</span></div>
            <span class="badge zone-type">${esc(zoneTypeLabel(z.type))}</span>
          </div>
          <p class="modal-empty">${icon('layers', 16)} Zona sem posições cadastradas.</p>
        </section>`;
      }
      const occ = locs.filter(l => Number(l.pallets || 0) > 0).length;
      const byAisle = new Map();
      for (const l of locs) {
        const a = String(l.aisle || '').trim() || '—';
        if (!byAisle.has(a)) byAisle.set(a, []);
        byAisle.get(a).push(l);
      }
      const aisles = [...byAisle.entries()]
        .sort((a, b) => a[0].localeCompare(b[0], 'pt-BR', { numeric: true }));
      return `<section class="card map-zone" style="--zc:${esc(z.color || '#A3B86C')}">
        <div class="map-zone-head">
          <div class="map-zone-title">
            <span class="zone-dot" style="background:${esc(z.color || '#A3B86C')}"></span>
            <h2 class="mono">${esc(z.code)}</h2>
            <span>${esc(z.name)}</span>
            <span class="badge zone-type">${esc(zoneTypeLabel(z.type))}</span>
          </div>
          <span class="muted mono">${occ}/${locs.length} ocupadas</span>
        </div>
        ${aisles.map(([a, list]) => aisleBlock(a, list, z.color)).join('')}
      </section>`;
    }).join('');

    r.innerHTML = `
      ${pageHead('Mapa do armazém', 'Visão visual das zonas, ruas, colunas e níveis. Toque em uma posição para ver os paletes.', `<button class="btn ghost sm" type="button" id="mapRefresh">${icon('refresh', 15)}Atualizar</button>`)}
      <div class="map-toolbar card">
        <label class="field inline"><span>Zona</span>
          <select id="mapZone">
            <option value="">Todas as zonas</option>
            ${zones.map(z => `<option value="${z.id}" ${Number(zoneFilter) === z.id ? 'selected' : ''}>${esc(z.code)} · ${esc(z.name)}</option>`).join('')}
          </select>
        </label>
        <div class="map-stats">
          <span><strong class="mono">${occupied}</strong>/${total} ocupadas</span>
          <span><strong class="mono">${total - occupied}</strong> livres</span>
          <span><strong class="mono">${picking}</strong> picking</span>
          <span><strong class="mono">${blocked}</strong> bloqueadas</span>
        </div>
        <div class="map-legend" aria-label="Legenda">
          <span><i class="lg-dot lg-occ"></i>Ocupada</span>
          <span><i class="lg-dot lg-free"></i>Livre</span>
          <span><i class="lg-dot lg-pick"></i>Picking</span>
          <span><i class="lg-dot lg-block"></i>Bloqueada</span>
        </div>
      </div>
      ${zones.length ? (shownZones.length ? zoneSections : emptyState('map', 'Nenhuma zona', 'Cadastre zonas e posições para montar o mapa.')) : emptyState('map', 'Mapa vazio', 'Cadastre zonas e posições para montar o mapa do armazém.',
        `<a class="btn primary sm" href="#/estrutura">${icon('layers', 15)}Abrir estrutura</a>`)}`;

    const ac = new AbortController();
    r.addEventListener('click', (e) => {
      if (e.target.closest('#mapRefresh')) return render(root);
      const cell = e.target.closest('[data-loc]');
      if (cell) openLocationDetail(Number(cell.dataset.loc));
    }, { signal: ac.signal });

    const sel = r.querySelector('#mapZone');
    sel.addEventListener('change', () => {
      zoneFilter = sel.value;
      render(root);
    });

    return () => ac.abort();
  });
}
