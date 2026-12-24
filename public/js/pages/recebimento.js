import { get, post } from '../api.js';
import { can } from '../store.js';
import { printPalletLabels } from '../labels.js';
import {
  icon, esc, fmtQty, fmtDate, fmtDateTime, expiryBadge, addDaysISO, todayISO,
  renderPage, pageHead, emptyState, toast, setBusy
} from '../ui.js';

let lastReceived = null;
let keepLastPending = false;

function productInfoHtml(p) {
  if (!p) return '';
  const chips = [];
  if (p.controls_batch) chips.push('<span class="pill on">Exige lote</span>');
  if (p.controls_expiry) chips.push('<span class="pill on">Exige validade</span>');
  if (p.shelf_life_days > 0) chips.push(`<span class="pill">Vida útil: ${fmtQty(p.shelf_life_days)} dias</span>`);
  if (p.max_stack > 0) chips.push(`<span class="pill">Empilhamento: ${fmtQty(p.max_stack)}</span>`);
  if (p.weight_kg > 0) chips.push(`<span class="pill">${fmtQty(p.weight_kg)} kg</span>`);
  return `<div class="pill-row">${chips.join('') || '<span class="pill">Sem controles obrigatórios</span>'}</div>`;
}

export async function render(root) {
  if (!keepLastPending) lastReceived = null;
  keepLastPending = false;
  return renderPage(root, async (r, isCurrent) => {
    const [pres, looseRes] = await Promise.all([
      get('/products'),
      get('/pallets?status=loose')
    ]);
    if (!isCurrent()) return;
    const products = (pres.products || []).filter(p => p.active);
    const loose = looseRes.pallets || [];

    const actions = can('pallets.manage')
      ? `<a class="btn ghost sm" href="#/paletes">${icon('layers', 15)}Alocar avulsos (${loose.length})</a>`
      : '';

    const receivedAllocation = lastReceived && lastReceived.allocation;
    const wasAllocated = !!(receivedAllocation && receivedAllocation.allocated);
    const receivedHtml = lastReceived ? `
      <div class="success-panel" role="status">
        <div class="sp-icon">${icon('check', 20)}</div>
        <div class="sp-body">
          <strong>Palete ${esc(lastReceived.code)} ${wasAllocated ? `recebido e alocado em ${esc(receivedAllocation.location_code)}` : 'recebido como avulso'}</strong>
          <span class="muted">${esc(lastReceived.product_name)} · ${esc(lastReceived.product_sku)} · ${fmtQty(lastReceived.qty)} ${esc(lastReceived.product_unit || '')}${lastReceived.batch ? ' · lote ' + esc(lastReceived.batch) : ''}${lastReceived.expiry_date ? ' · val. ' + fmtDate(lastReceived.expiry_date) : ''}</span>
          ${wasAllocated
            ? `<span class="muted">${esc(receivedAllocation.zone_code || '')} · ${esc(receivedAllocation.zone_name || '')} · endereçamento automático</span>`
            : receivedAllocation ? `<span class="muted">${esc(receivedAllocation.reason || 'Sem posição compatível livre.')}</span>` : ''}
        </div>
        <div class="sp-actions">
          <button class="btn primary sm" type="button" id="printLast">${icon('print', 15)}Imprimir etiqueta</button>
          ${wasAllocated && can('map.view') ? `<a class="btn ghost sm" href="#/mapa">${icon('map', 15)}Ver mapa</a>` : ''}
          ${!wasAllocated && can('pallets.manage') ? `<a class="btn ghost sm" href="#/paletes">${icon('layers', 15)}Alocar</a>` : ''}
          <button class="icon-btn" type="button" id="dismissLast" aria-label="Fechar aviso">${icon('x', 18)}</button>
        </div>
      </div>` : '';

    const formHtml = products.length ? `
      <form id="recvForm" class="form" novalidate>
        <div class="form-error" role="alert" hidden></div>
        <label class="field"><span>Produto *</span>
          <select name="product_id" id="recvProduct" required>
            ${products.map(p => `<option value="${p.id}">${esc(p.sku)} · ${esc(p.name)}</option>`).join('')}
          </select>
        </label>
        <div id="recvProdInfo" class="prod-info"></div>
        <div class="field-grid two">
          <label class="field"><span>Quantidade *</span>
            <input name="qty" type="number" inputmode="decimal" min="0.001" step="any" required placeholder="Ex.: 12" autocomplete="off">
            <small>Na unidade do produto (${esc(products[0].unit)}).</small>
          </label>
          <label class="field"><span>Lote <span id="recvBatchReq" class="muted"></span></span>
            <input name="batch" maxlength="40" autocomplete="off" placeholder="Ex.: L-2026-07" class="mono upper">
          </label>
        </div>
        <div class="field-grid two">
          <label class="field"><span>Validade <span id="recvExpReq" class="muted"></span></span>
            <input name="expiry_date" type="date" autocomplete="off">
          </label>
          <label class="field"><span>Código do palete</span>
            <input name="code" maxlength="40" autocomplete="off" placeholder="Automático (PLT-00001)" class="mono upper">
            <small>Opcional. Use o código da etiqueta física, se houver.</small>
          </label>
        </div>
        <label class="field"><span>Observação</span>
          <input name="note" maxlength="200" autocomplete="off" placeholder="Opcional">
        </label>
        <div class="form-actions">
          <button class="btn primary" type="submit" id="recvSubmit">${icon('truck', 16)}Receber e alocar</button>
        </div>
      </form>` : emptyState('box', 'Nenhum produto ativo', 'Cadastre um produto ativo antes de receber paletes.',
        can('products.manage') ? `<a class="btn primary sm" href="#/produtos">${icon('plus', 15)}Cadastrar produto</a>` : '');

    const looseHtml = loose.length ? `
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Palete</th><th>Produto</th><th>Validade</th><th class="num">Qtd</th><th class="right">Etiqueta</th></tr></thead>
          <tbody>${loose.slice(0, 12).map(p => `<tr>
            <td><span class="mono strong">${esc(p.code)}</span><small class="muted block">${esc(fmtDateTime(p.received_at))}</small></td>
            <td>${esc(p.product_name)}<small class="muted block mono">${esc(p.product_sku)}${p.batch ? ' · ' + esc(p.batch) : ''}</small></td>
            <td>${p.expiry_date ? `${esc(fmtDate(p.expiry_date))} ${expiryBadge(p.expiry_status, p.days_to_expiry)}` : '<span class="muted">—</span>'}</td>
            <td class="num mono">${fmtQty(p.qty)}</td>
            <td class="right"><button class="icon-btn" type="button" data-print="${p.id}" aria-label="Imprimir etiqueta de ${esc(p.code)}" title="Imprimir etiqueta">${icon('print', 17)}</button></td>
          </tr>`).join('')}</tbody>
        </table>
      </div>
      <p class="table-note">${icon('layers', 13)} ${loose.length} palete(s) avulso(s) aguardando endereçamento.${loose.length > 12 ? ' Mostrando os 12 mais recentes.' : ''}</p>`
      : `<div class="card-empty">${icon('check', 16)} Nenhum palete avulso aguardando alocação.</div>`;

    r.innerHTML = `
      ${pageHead('Recebimento', 'Registre o palete na entrada. O endereço de armazenagem é definido automaticamente conforme posição, produto e normalização do palete.', actions)}
      ${receivedHtml}
      <div class="cols-2 rec-cols">
        <section class="card">
          <div class="card-head"><div><h2>Receber e alocar palete</h2><p class="muted">O palete vai para uma posição de armazenagem compatível; sem posição livre, fica avulso para alocação manual.</p></div></div>
          ${formHtml}
        </section>
        <section class="card">
          <div class="card-head">
            <div><h2>Avulsos aguardando endereço</h2><p class="muted">Últimos recebimentos ainda sem posição.</p></div>
            ${can('pallets.manage') ? `<a class="btn ghost sm" href="#/paletes">${icon('layers', 15)}Alocar em lote</a>` : ''}
          </div>
          ${looseHtml}
        </section>
      </div>`;

    /* ---- form wiring ---- */
    const sel = r.querySelector('#recvProduct');
    if (sel) {
      const form = r.querySelector('#recvForm');
      const f = form.elements;
      const errBox = form.querySelector('.form-error');
      const infoBox = r.querySelector('#recvProdInfo');
      const batchReq = r.querySelector('#recvBatchReq');
      const expReq = r.querySelector('#recvExpReq');
      const submit = r.querySelector('#recvSubmit');
      const currentProduct = () => products.find(p => p.id === Number(sel.value));

      const syncProduct = ({ suggestExpiry = false } = {}) => {
        const p = currentProduct();
        if (!p) return;
        infoBox.innerHTML = productInfoHtml(p);
        batchReq.textContent = p.controls_batch ? '· obrigatório' : '(opcional)';
        expReq.textContent = p.controls_expiry ? '· obrigatória' : '(opcional)';
        f.batch.required = !!p.controls_batch;
        f.expiry_date.required = !!p.controls_expiry;
        const qtyHint = f.qty.parentElement.querySelector('small');
        if (qtyHint) qtyHint.textContent = `Na unidade do produto (${p.unit}).`;
        if (suggestExpiry && p.controls_expiry && p.shelf_life_days > 0 && !f.expiry_date.value) {
          f.expiry_date.value = addDaysISO(todayISO(), p.shelf_life_days);
        }
        if (p.controls_expiry && !f.expiry_date.min) f.expiry_date.min = '';
      };
      sel.addEventListener('change', () => syncProduct({ suggestExpiry: true }));
      syncProduct({ suggestExpiry: true });

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        const p = currentProduct();
        if (!p) return;
        const payload = {
          product_id: p.id,
          qty: f.qty.value === '' ? '' : Number(f.qty.value),
          batch: f.batch.value.trim(),
          expiry_date: f.expiry_date.value || '',
          code: f.code.value.trim().toUpperCase(),
          note: f.note.value.trim(),
          auto_allocate: true
        };
        if (payload.qty === '' || !(payload.qty > 0)) {
          errBox.textContent = 'Informe uma quantidade maior que zero.';
          errBox.hidden = false;
          f.qty.focus();
          return;
        }
        if (p.controls_batch && !payload.batch) {
          errBox.textContent = 'Este produto exige lote.';
          errBox.hidden = false;
          f.batch.focus();
          return;
        }
        if (p.controls_expiry && !payload.expiry_date) {
          errBox.textContent = 'Este produto exige validade.';
          errBox.hidden = false;
          f.expiry_date.focus();
          return;
        }
        setBusy(submit, true, 'Recebendo…');
        try {
          const res = await post('/pallets', payload);
          lastReceived = { ...res.pallet, allocation: res.allocation };
          keepLastPending = true;
          if (res.allocation && res.allocation.allocated) {
            toast(`Palete ${res.pallet.code} recebido e alocado em ${res.allocation.location_code}.`);
          } else {
            toast(`Palete ${res.pallet.code} recebido como avulso — sem posição compatível livre.`, 'info');
          }
          render(root);
        } catch (err) {
          setBusy(submit, false);
          errBox.textContent = err.message;
          errBox.hidden = false;
        }
      });
    }

    /* ---- actions ---- */
    const ac = new AbortController();
    r.addEventListener('click', async (e) => {
      if (e.target.closest('#dismissLast')) {
        lastReceived = null;
        render(root);
        return;
      }
      if (e.target.closest('#printLast') && lastReceived) {
        try { await printPalletLabels([lastReceived], `Etiqueta ${lastReceived.code}`); }
        catch (err) { toast(err.message, 'error'); }
        return;
      }
      const pb = e.target.closest('[data-print]');
      if (pb) {
        const p = loose.find(x => x.id === Number(pb.dataset.print));
        if (!p) return;
        try { await printPalletLabels([p], `Etiqueta ${p.code}`); }
        catch (err) { toast(err.message, 'error'); }
      }
    }, { signal: ac.signal });

    return () => ac.abort();
  });
}
