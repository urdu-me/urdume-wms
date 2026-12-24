import { get, post } from '../api.js';
import { can } from '../store.js';
import {
  icon, esc, fmtQty, fmtDate, expiryBadge,
  renderPage, pageHead, emptyState, toast, setBusy
} from '../ui.js';

function suggestionCard(s, thresholds) {
  const target = Number(s.target_qty || s.pick_min);
  const pct = target > 0 ? Math.min(100, Math.round((Number(s.current_qty) / target) * 100)) : 0;
  const src = s.source;
  return `<article class="pick-card ${src ? '' : 'pick-nosrc'}">
    <div class="pick-main">
      <div class="pick-loc">
        <span class="pick-kicker">${esc(s.zone_code)} · ${esc(s.zone_name || '')}</span>
        <strong class="mono pick-code">${esc(s.location_code)}</strong>
        <span class="muted">${esc(s.product_name || '—')}${s.product_sku ? '' : ' · <em>sem produto fixo</em>'}</span>
        ${s.product_sku ? `<span class="pill mono">${esc(s.product_sku)}</span>` : ''}
      </div>
      <div class="pick-levels">
        <div class="pick-lvl">
          <span class="muted">Na face</span>
          <strong class="mono">${fmtQty(s.current_qty)}</strong>
          <small class="muted">${esc(s.product_unit || '')}</small>
        </div>
        <div class="pick-lvl">
          <span class="muted">Mínimo</span>
          <strong class="mono">${fmtQty(s.pick_min)}</strong>
        </div>
        <div class="pick-lvl">
          <span class="muted">Alvo</span>
          <strong class="mono">${fmtQty(target)}</strong>
          ${s.pick_max > 0 ? `<small class="muted">máx ${fmtQty(s.pick_max)}</small>` : ''}
        </div>
        <div class="pick-lvl">
          <span class="muted">Falta</span>
          <strong class="mono pick-deficit">${fmtQty(Math.max(0, s.pick_min - s.current_qty))}</strong>
        </div>
      </div>
      <div class="pick-bar" aria-hidden="true"><i style="width:${pct}%"></i></div>
    </div>
    <div class="pick-src">
      ${src ? `
        <div class="pick-src-head">
          <span class="pick-kicker">Origem sugerida · FEFO</span>
          ${expiryBadge(src.expiry_status, src.days_to_expiry)}
        </div>
        <div class="pick-src-body">
          <strong class="mono">${esc(src.code)}</strong>
          <span class="muted">${esc(src.location_code || 'avulso')}${src.zone_code ? ' · ' + esc(src.zone_code) : ''}</span>
          <span class="muted small">${esc(src.batch ? 'Lote ' + src.batch + ' · ' : '')}${src.expiry_date ? 'Val. ' + fmtDate(src.expiry_date) : 'Sem validade'} · ${fmtQty(src.qty)} ${esc(src.product_unit || '')}</span>
          ${s.alternatives > 0 ? `<span class="muted small">+${s.alternatives} outra(s) origem(ns) válida(s)</span>` : '<span class="muted small">Única origem válida disponível</span>'}
        </div>
        <button class="btn primary" type="button" data-exec="${s.location_id}" data-pallet="${src.id}">
          ${icon('refresh', 16)}Abastecer com ${esc(src.code)}
        </button>` : `
        <div class="pick-src-head"><span class="pick-kicker">Origem sugerida · FEFO</span></div>
        <div class="pick-src-body">
          <span class="badge exp-vencido">Sem origem disponível</span>
          <span class="muted small">Não há palete armazenado deste produto com validade em dia em posição que não seja de picking.</span>
        </div>
        ${can('movements.manage') ? `<a class="btn ghost sm" href="#/recebimento">${icon('truck', 15)}Receber produto</a>` : ''}`}
    </div>
  </article>`;
}

export async function render(root) {
  return renderPage(root, async (r, isCurrent) => {
    const [data, pdata, ldata] = await Promise.all([
      get('/picking/suggestions'),
      get('/products'),
      get('/locations?status=active')
    ]);
    if (!isCurrent()) return;
    const suggestions = data.suggestions || [];
    const t = data.thresholds || {};
    const products = pdata.products || [];
    const locations = ldata.locations || [];
    const today = new Date().toLocaleDateString('pt-BR');

    const pickMap = new Map();
    for (const l of locations) {
      if (Number(l.pick_min) > 0 && l.status === 'active' && l.product_id) {
        const key = Number(l.product_id);
        if (!pickMap.has(key)) pickMap.set(key, []);
        pickMap.get(key).push(l);
      }
    }
    const pickableProducts = products.filter(p => pickMap.has(Number(p.id)));

    const actions = `<button class="btn ghost sm" type="button" id="pickRefresh">${icon('refresh', 15)}Atualizar</button>`;

    r.innerHTML = `
      ${pageHead('Picking (FEFO)', 'Abasteça as faces de picking priorizando a menor validade. Paletes vencidos nunca são sugeridos.', actions)}
      <div class="info-banner">
        ${icon('clock', 16)}
        <span>Regra FEFO ativa: a origem é o palete armazenado de menor validade ainda válida, fora de posições de picking. Criticidade atual: crítico ≤ <strong>${t.expiry_critical_days}</strong> dias · atenção ≤ <strong>${t.expiry_warning_days}</strong> dias. ${suggestions.length ? `<strong>${suggestions.length}</strong> posição(ões) abaixo do mínimo.` : 'Tudo abastecido.'}</span>
      </div>
      <section class="card pick-direct">
        <div class="card-head">
          <div>
            <h2>Abastecer por produto</h2>
            <p class="muted">Selecione o produto e o sistema abastece a posição de picking abaixo do mínimo com o palete de menor validade do estoque (FEFO).</p>
          </div>
        </div>
        <form id="pickDirectForm" class="form" novalidate>
          <div class="form-error" role="alert" hidden></div>
          <div class="field-grid two">
            <label class="field"><span>Produto *</span>
              <select id="pickProduct" name="product_id" ${pickableProducts.length ? '' : 'disabled'}>
                <option value="">${pickableProducts.length ? 'Selecione um produto' : 'Nenhum produto com picking ativo'}</option>
                ${pickableProducts.map(p => {
                  const locs = pickMap.get(Number(p.id)) || [];
                  const below = locs.filter(l => Number(l.qty) < Number(l.pick_min)).length;
                  return `<option value="${p.id}">${esc(p.sku)} · ${esc(p.name)}${below ? ` · ${below} abaixo do mínimo` : ''}</option>`;
                }).join('')}
              </select>
              <small>${pickableProducts.length
                ? `${pickableProducts.length} produto(s) com posição de picking ativa.`
                : 'Cadastre uma posição de picking com produto fixo e mínimo em Estrutura.'}</small>
            </label>
            <div class="field"><span>Posições de picking do produto</span>
              <div id="pickLocInfo" class="muted small">Selecione um produto para ver as posições de picking.</div>
            </div>
          </div>
          <div class="form-actions">
            <button class="btn primary" id="pickDirectBtn" type="submit" ${pickableProducts.length ? '' : 'disabled'}>${icon('refresh', 16)}Abastecer (FEFO)</button>
          </div>
        </form>
      </section>
      <div id="pickList">${suggestions.length
        ? suggestions.map(s => suggestionCard(s, t)).join('')
        : emptyState('check', 'Picking abastecido', `Nenhuma posição de picking está abaixo do mínimo configurado em ${today}.`)}</div>`;

    const list = r.querySelector('#pickList');
    const form = r.querySelector('#pickDirectForm');
    const productSel = r.querySelector('#pickProduct');
    const locInfo = r.querySelector('#pickLocInfo');
    const directBtn = r.querySelector('#pickDirectBtn');

    function updateLocInfo() {
      const id = Number(productSel.value);
      const locs = pickMap.get(id) || [];
      if (!id || !locs.length) {
        locInfo.textContent = id ? 'Produto sem posição de picking ativa.' : 'Selecione um produto para ver as posições de picking.';
        return;
      }
      locInfo.innerHTML = locs.map(l => {
        const cur = Number(l.qty || 0);
        const min = Number(l.pick_min || 0);
        const max = Number(l.pick_max || 0);
        const state = cur < min ? '<span class="badge exp-vencido">abaixo do mínimo</span>'
          : (max > 0 && cur >= max ? '<span class="badge st-on">no máximo</span>' : '<span class="badge exp-ok">abastecida</span>');
        return `<div class="pick-loc-line"><strong class="mono">${esc(l.code)}</strong> · ${fmtQty(cur)} atual · mín ${fmtQty(min)}${max > 0 ? ` · máx ${fmtQty(max)}` : ''} ${state}</div>`;
      }).join('');
    }
    productSel.addEventListener('change', updateLocInfo);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = form.querySelector('.form-error');
      errBox.hidden = true;
      const productId = Number(productSel.value);
      if (!productId) {
        errBox.textContent = 'Selecione um produto.';
        errBox.hidden = false;
        return;
      }
      setBusy(directBtn, true, 'Abastecendo…');
      try {
        const res = await post('/picking/replenish', { product_id: productId });
        toast(`Abastecimento FEFO: ${res.pallet.code} → ${res.pallet.location_code}.`);
        render(root);
      } catch (err) {
        toast(err.message, 'error');
        setBusy(directBtn, false);
        errBox.textContent = err.message;
        errBox.hidden = false;
      }
    });

    r.querySelector('#pickRefresh').addEventListener('click', () => render(root));

    list.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-exec]');
      if (!btn) return;
      const locationId = Number(btn.dataset.exec);
      const palletId = Number(btn.dataset.pallet);
      setBusy(btn, true, 'Abastecendo…');
      try {
        const res = await post('/picking/execute', { location_id: locationId, pallet_id: palletId });
        toast(`Abastecimento FEFO: ${res.pallet.code} → ${res.pallet.location_code}.`);
        render(root);
      } catch (err) {
        toast(err.message, 'error');
        setBusy(btn, false);
        if (err.status === 409 || err.status === 404) render(root);
      }
    });
  });
}
