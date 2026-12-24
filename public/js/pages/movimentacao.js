import { get, post } from '../api.js';
import { can } from '../store.js';
import {
  icon, esc, fmtQty, fmtDate, fmtDateTime, expiryBadge, movementTypeBadge, MOVEMENT_LABELS,
  renderPage, pageHead, emptyState, toast, setBusy, debounce
} from '../ui.js';

export async function render(root) {
  return renderPage(root, async (r, isCurrent) => {
    const [palRes, locRes, movRes] = await Promise.all([
      get('/pallets?status=stored'),
      get('/locations?status=active'),
      get('/movements?limit=50')
    ]);
    if (!isCurrent()) return;
    const stored = palRes.pallets || [];
    const locations = locRes.locations || [];
    const movements = movRes.movements || [];
    const storedByCode = new Map(stored.map(p => [p.code, p]));
    const locByCode = new Map(locations.map(l => [l.code, l]));

    const palletOptions = stored.map(p =>
      `<option value="${esc(p.code)}">${esc(p.product_sku)} · ${esc(p.product_name)} · ${esc(p.location_code || '')}</option>`).join('');
    const locOptions = locations.map(l =>
      `<option value="${esc(l.code)}">${esc(l.zone_code)} · ${l.capacity > 0 ? `${Math.max(0, l.capacity - Number(l.pallets || 0))} livre(s)` : 'livre'}${l.product_id ? ' · fixa' : ''}</option>`).join('');

    const historyHtml = movements.length ? `
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Quando</th><th>Tipo</th><th>Palete</th><th>Produto</th><th>Trajeto</th><th>Usuário</th></tr></thead>
          <tbody>${movements.map(m => `<tr>
            <td class="mono nowrap">${esc(fmtDateTime(m.created_at))}</td>
            <td>${movementTypeBadge(m.type)}</td>
            <td class="mono">${esc(m.pallet_code || '—')}</td>
            <td>${esc(m.product_name || '—')}${m.product_sku ? `<small class="muted block mono">${esc(m.product_sku)}</small>` : ''}</td>
            <td class="mono">${esc(m.from_code || '—')} ${icon('arrowRight', 12)} ${esc(m.to_code || '—')}${m.note ? `<small class="muted block">${esc(m.note)}</small>` : ''}</td>
            <td>${esc(m.user_name || '—')}</td>
          </tr>`).join('')}</tbody>
        </table>
      </div>`
      : emptyState('move', 'Nenhuma movimentação registrada', 'As movimentações entre posições aparecem aqui.');

    r.innerHTML = `
      ${pageHead('Movimentação', 'Mova um palete armazenado para outra posição. O sistema classifica o movimento em horizontal, vertical ou combinado.')}
      <div class="cols-2 move-cols">
        <section class="card">
          <div class="card-head"><div><h2>Mover palete</h2><p class="muted">Digite ou escaneie o código do palete e o endereço de destino.</p></div></div>
          <form id="mvForm" class="form" novalidate>
            <div class="form-error" role="alert" hidden></div>
            <div class="field-grid two">
              <label class="field"><span>Palete *</span>
                <input id="mvPallet" class="mono upper" list="mvPalletList" placeholder="Ex.: PLT-00001" autocomplete="off" autofocus>
                <datalist id="mvPalletList">${palletOptions}</datalist>
                <small>${stored.length} palete(s) armazenado(s).</small>
              </label>
              <label class="field"><span>Endereço de destino *</span>
                <input id="mvDest" class="mono upper" list="mvLocList" placeholder="Ex.: PUL-R01-02-01" autocomplete="off">
                <datalist id="mvLocList">${locOptions}</datalist>
                <small>${locations.length} posição(ões) ativa(s).</small>
              </label>
            </div>
            <div id="mvPreview" class="mv-preview" aria-live="polite"></div>
            <label class="field"><span>Observação</span>
              <input id="mvNote" maxlength="200" placeholder="Opcional" autocomplete="off">
            </label>
            <div class="form-actions">
              <button class="btn primary" id="mvSubmit" type="submit" disabled>${icon('move', 16)}Mover palete</button>
            </div>
          </form>
        </section>
        <section class="card move-history">
          <div class="card-head">
            <div><h2>Histórico de movimentações</h2><p class="muted">Últimos 50 registros, incluindo alocações e abastecimentos.</p></div>
            ${can('dashboard.view') ? `<a class="btn ghost sm" href="#/dashboard">${icon('grid', 15)}Visão geral</a>` : ''}
          </div>
          ${historyHtml}
        </section>
      </div>`;

    const form = r.querySelector('#mvForm');
    const palletInput = r.querySelector('#mvPallet');
    const destInput = r.querySelector('#mvDest');
    const noteInput = r.querySelector('#mvNote');
    const preview = r.querySelector('#mvPreview');
    const submit = r.querySelector('#mvSubmit');
    const errBox = form.querySelector('.form-error');
    let remote = null; // palete buscado via API quando não está na lista local
    let lookupSeq = 0;

    function evaluate() {
      const pCode = palletInput.value.trim().toUpperCase();
      const dCode = destInput.value.trim().toUpperCase();
      const p = storedByCode.get(pCode) || (remote && remote.code === pCode && !remote.missing && remote.status ? remote : null);
      const missing = !p && !!remote && remote.missing && remote.code === pCode;
      const loc = dCode ? locByCode.get(dCode) : null;

      let palletMsg = '', palletTone = '';
      if (!pCode) palletMsg = 'Informe o código do palete.';
      else if (!p) palletMsg = missing ? (remote.error || 'Palete não encontrado.') : 'Verificando palete…';
      else if (p.status !== 'stored' || !p.location_id) { palletMsg = 'Este palete está avulso — aloque-o em Paletes avulsos antes de movimentar.'; palletTone = 'warn'; }

      let destMsg = '', destTone = '';
      if (pCode && p && p.status === 'stored') {
        if (!dCode) destMsg = 'Informe o endereço de destino.';
        else if (!loc) { destMsg = 'Endereço não encontrado entre as posições ativas.'; destTone = 'error'; }
        else if (loc.id === p.location_id) { destMsg = 'O palete já está nesta posição.'; destTone = 'error'; }
        else if (loc.capacity > 0 && Number(loc.pallets || 0) >= loc.capacity) { destMsg = `Posição cheia (${loc.pallets}/${loc.capacity} paletes).`; destTone = 'error'; }
        else if (loc.product_id && loc.product_id !== p.product_id) { destMsg = 'Posição fixa para outro produto.'; destTone = 'error'; }
      } else if (!pCode && dCode) {
        destMsg = 'Informe primeiro o palete.';
      }

      let type = null;
      if (p && loc && p.status === 'stored' && !destMsg) {
        const horizontal = (p.location_aisle || '') !== (loc.aisle || '') || Number(p.location_bay) !== Number(loc.bay);
        const vertical = Number(p.location_level) !== Number(loc.level);
        type = horizontal && vertical ? 'horizontal_vertical' : horizontal ? 'horizontal' : vertical ? 'vertical' : 'transferencia';
      }
      const ok = !!p && !!loc && p.status === 'stored' && !!type && !palletMsg && !destMsg;
      return { pCode, dCode, p, loc, palletMsg, palletTone, destMsg, destTone, type, ok };
    }

    function palletCard(p) {
      return `<div class="mv-card">
        <div class="mv-card-head">
          <span class="mono strong">${esc(p.code)}</span>
          ${p.expiry_date ? expiryBadge(p.expiry_status, p.days_to_expiry) : ''}
        </div>
        <div class="mv-card-body">
          <span>${esc(p.product_name || '—')}</span>
          <small class="muted mono">${esc(p.product_sku || '')}${p.batch ? ' · lote ' + esc(p.batch) : ''} · ${fmtQty(p.qty)} ${esc(p.product_unit || '')}</small>
          <small class="muted">${p.location_code ? `Em <strong class="mono">${esc(p.location_code)}</strong> · rua ${esc(p.location_aisle || '—')} · coluna ${p.location_bay} · nível ${p.location_level}` : 'Sem endereço'}</small>
        </div>
      </div>`;
    }

    function locCard(loc, p) {
      const horiz = p ? ((p.location_aisle || '') !== (loc.aisle || '') || Number(p.location_bay) !== Number(loc.bay)) : null;
      const vert = p ? Number(p.location_level) !== Number(loc.level) : null;
      const delta = p ? [
        horiz ? `horizontal${p.location_aisle !== loc.aisle ? ` (rua ${p.location_aisle || '—'} → ${loc.aisle || '—'})` : ` (coluna ${p.location_bay} → ${loc.bay})`}` : '',
        vert ? `vertical (nível ${p.location_level} → ${loc.level})` : ''
      ].filter(Boolean).join(' + ') : '';
      return `<div class="mv-card mv-dest">
        <div class="mv-card-head">
          <span class="mono strong">${esc(loc.code)}</span>
          <span class="badge">${esc(loc.type === 'picking' ? 'Face de picking' : loc.type === 'pallet' ? 'Porta-palete' : loc.type)}</span>
        </div>
        <div class="mv-card-body">
          <small class="muted">Zona ${esc(loc.zone_code)} · ${loc.capacity > 0 ? `${loc.pallets}/${loc.capacity} paletes` : `${loc.pallets} paletes · livre`}${loc.product_id ? ` · fixa ${esc(loc.product_sku || '')}` : ''}</small>
          ${horiz !== null ? `<small class="muted">${delta || 'Mesmo endereço (sem deslocamento)'}</small>` : ''}
        </div>
      </div>`;
    }

    function renderPreview() {
      const ev = evaluate();
      submit.disabled = !ev.ok;
      let html = '';
      if (!ev.pCode && !ev.dCode) {
        preview.innerHTML = `<div class="mv-hint">${icon('move', 16)}<span>Informe o palete e o destino para ver o trajeto e a classificação do movimento.</span></div>`;
        return;
      }
      html += `<div class="mv-flow">`;
      if (ev.p) html += palletCard(ev.p);
      else if (ev.pCode) html += `<div class="mv-card mv-warn"><div class="mv-card-body"><span>${esc(ev.palletMsg)}</span>${ev.palletTone === 'warn' && can('pallets.manage') ? `<a class="link" href="#/paletes">Ir para Paletes avulsos ${icon('arrowRight', 12)}</a>` : ''}</div></div>`;
      if (ev.p && ev.p.status === 'stored') {
        html += `<div class="mv-arrow" aria-hidden="true">${icon('arrowRight', 20)}</div>`;
        if (ev.loc) html += locCard(ev.loc, ev.p);
        else html += `<div class="mv-card ${ev.destTone === 'error' ? 'mv-warn' : ''}"><div class="mv-card-body"><span>${esc(ev.destMsg || 'Informe o endereço de destino.')}</span></div></div>`;
      }
      html += `</div>`;
      if (ev.p && ev.p.status === 'stored') {
        if (ev.type) {
          html += `<div class="mv-result ok">${icon('check', 16)}<span>Movimento classificado como <strong>${esc(MOVEMENT_LABELS[ev.type] || ev.type)}</strong>. Pronto para confirmar.</span><span class="spacer"></span>${movementTypeBadge(ev.type)}</div>`;
        } else if (ev.destMsg) {
          html += `<div class="mv-result ${ev.destTone === 'error' ? 'bad' : ''}">${icon('alert', 16)}<span>${esc(ev.destMsg)}</span></div>`;
        }
      } else if (ev.pCode && !ev.p && !ev.palletMsg.startsWith('Verificando')) {
        html += `<div class="mv-result bad">${icon('alert', 16)}<span>${esc(ev.palletMsg)}</span></div>`;
      } else if (ev.pCode && !ev.p) {
        html += `<div class="mv-result"><span class="spinner sm" aria-hidden="true"></span><span>${esc(ev.palletMsg)}</span></div>`;
      } else if (!ev.pCode && ev.dCode) {
        html += `<div class="mv-result">${icon('alert', 16)}<span>Informe primeiro o código do palete.</span></div>`;
      }
      preview.innerHTML = html;
    }

    async function resolveRemote() {
      const code = palletInput.value.trim().toUpperCase();
      if (!code || storedByCode.has(code)) { renderPreview(); return; }
      if (remote && remote.code === code) { renderPreview(); return; }
      const seq = ++lookupSeq;
      try {
        const res = await get('/pallets/lookup?code=' + encodeURIComponent(code));
        if (seq !== lookupSeq) return;
        remote = res.pallet;
      } catch (err) {
        if (seq !== lookupSeq) return;
        remote = { code, missing: true, error: err.status === 404 ? 'Palete não encontrado. Confira o código.' : err.message };
      }
      renderPreview();
    }

    const debouncedResolve = debounce(resolveRemote, 400);
    palletInput.addEventListener('input', () => {
      const code = palletInput.value.trim().toUpperCase();
      if (remote && remote.code !== code) remote = null;
      renderPreview();
      debouncedResolve();
    });
    palletInput.addEventListener('change', resolveRemote);
    destInput.addEventListener('input', renderPreview);
    destInput.addEventListener('change', renderPreview);

    renderPreview();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errBox.hidden = true;
      const ev = evaluate();
      if (!ev.ok) { renderPreview(); return; }
      setBusy(submit, true, 'Movendo…');
      try {
        const res = await post('/movements', {
          pallet_id: ev.p.id,
          to_location_id: ev.loc.id,
          note: noteInput.value.trim()
        });
        const label = MOVEMENT_LABELS[res.type] || res.type;
        toast(`${res.pallet.code} movido para ${res.pallet.location_code} · ${label}.`);
        render(root);
      } catch (err) {
        setBusy(submit, false);
        errBox.textContent = err.message;
        errBox.hidden = false;
        resolveRemote();
      }
    });

  });
}
