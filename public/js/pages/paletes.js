import { get, post } from '../api.js';
import { printPalletLabels } from '../labels.js';
import {
  icon, esc, fmtQty, fmtDate, expiryBadge,
  renderPage, pageHead, emptyState, openModal, toast, setBusy, debounce
} from '../ui.js';

let pallets = [];
let locations = [];
let selected = new Set();
let dest = new Map();
let query = '';
let bulkDest = '';
let feedback = null; // { type: 'ok'|'error'|'info', text }

function compatible(loc, pallet) {
  if (loc.status !== 'active') return false;
  if (loc.capacity > 0 && Number(loc.pallets || 0) >= loc.capacity) return false;
  if (loc.product_id && loc.product_id !== pallet.product_id) return false;
  return true;
}

function freeLabel(loc) {
  if (!(loc.capacity > 0)) return 'livre';
  return `${Math.max(0, loc.capacity - Number(loc.pallets || 0))} livre(s)`;
}

function destOptionsFor(pallet, selectedId) {
  const groups = new Map();
  for (const loc of locations) {
    if (!compatible(loc, pallet)) continue;
    const key = loc.zone_code + ' · ' + loc.zone_name;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(loc);
  }
  const parts = [`<option value="">Selecionar destino…</option>`];
  for (const [label, list] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    list.sort((a, b) => a.code.localeCompare(b.code));
    parts.push(`<optgroup label="${esc(label)}">${list.map(loc =>
      `<option value="${loc.id}" ${Number(selectedId) === loc.id ? 'selected' : ''}>${esc(loc.code)} · ${esc(freeLabel(loc))}${loc.product_id ? ' · fixa' : ''}</option>`).join('')}</optgroup>`);
  }
  return parts.join('');
}

function bulkDestOptions() {
  const groups = new Map();
  for (const loc of locations) {
    if (loc.status !== 'active') continue;
    if (loc.capacity > 0 && Number(loc.pallets || 0) >= loc.capacity) continue;
    const key = loc.zone_code + ' · ' + loc.zone_name;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(loc);
  }
  const parts = [`<option value="">Destino para os selecionados…</option>`];
  for (const [label, list] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    list.sort((a, b) => a.code.localeCompare(b.code));
    parts.push(`<optgroup label="${esc(label)}">${list.map(loc =>
      `<option value="${loc.id}" ${Number(bulkDest) === loc.id ? 'selected' : ''}>${esc(loc.code)} · ${esc(freeLabel(loc))}${loc.product_id ? ' · fixa' : ''}</option>`).join('')}</optgroup>`);
  }
  return parts.join('');
}

function visiblePallets() {
  const q = query.trim().toLowerCase();
  if (!q) return pallets;
  return pallets.filter(p => [p.code, p.product_sku, p.product_name, p.batch].some(v => String(v || '').toLowerCase().includes(q)));
}

function openAllocatedModal(allocated) {
  const m = openModal({
    title: `${allocated.length} palete(s) alocados`,
    subtitle: 'Imprima as etiquetas em lote na sequência ou conclua e imprima depois.',
    size: 'lg',
    body: `<div class="table-wrap">
      <table class="table">
        <thead><tr><th>Palete</th><th>Produto</th><th>Endereço</th><th class="num">Qtd</th></tr></thead>
        <tbody>${allocated.map(p => `<tr>
          <td class="mono strong">${esc(p.code)}</td>
          <td>${esc(p.product_name)}<small class="muted block mono">${esc(p.product_sku)}${p.batch ? ' · ' + esc(p.batch) : ''}</small></td>
          <td><span class="mono strong">${esc(p.location_code || '—')}</span></td>
          <td class="num mono">${fmtQty(p.qty)}</td>
        </tr>`).join('')}</tbody>
      </table>
    </div>`,
    footer: `<button class="btn ghost" type="button" id="allocDone">Concluir</button>
             <button class="btn primary" type="button" id="allocPrint">${icon('print', 16)}Imprimir ${allocated.length} etiqueta(s)</button>`,
    onClose: () => { render(document.getElementById('view')); }
  });
  const printBtn = m.footer.querySelector('#allocPrint');
  const doneBtn = m.footer.querySelector('#allocDone');
  doneBtn.addEventListener('click', () => m.close());
  printBtn.addEventListener('click', async () => {
    setBusy(printBtn, true, 'Preparando…');
    try {
      await printPalletLabels(allocated, 'Etiquetas de alocação');
    } catch (err) {
      toast(err.message, 'error');
    }
    setBusy(printBtn, false);
  });
  return m;
}

export async function render(root) {
  return renderPage(root, async (r, isCurrent) => {
    const [pl, loc] = await Promise.all([
      get('/pallets?status=loose'),
      get('/locations?status=active')
    ]);
    if (!isCurrent()) return;
    pallets = pl.pallets || [];
    locations = loc.locations || [];
    selected = new Set();
    dest = new Map();
    bulkDest = '';
    feedback = null;

    const actions = `<button class="btn ghost sm" type="button" id="palRefresh">${icon('refresh', 15)}Atualizar</button>
      <a class="btn ghost sm" href="#/recebimento">${icon('truck', 15)}Receber</a>`;

    r.innerHTML = `
      ${pageHead('Paletes avulsos', 'Selecione os paletes, defina o destino de cada linha e aloque em lote. As etiquetas podem ser impressas na sequência.', actions)}
      <div id="palBody"></div>`;

    const body = r.querySelector('#palBody');

    const paint = () => {
      if (!pallets.length) {
        body.innerHTML = emptyState('check', 'Nenhum palete avulso', 'Todos os paletes recebidos já estão endereçados. Receba novos paletes para alocar.',
          `<a class="btn primary sm" href="#/recebimento">${icon('truck', 15)}Receber palete</a>`);
        return;
      }
      const list = visiblePallets();
      const selVisible = list.filter(p => selected.has(p.id));
      const allVisibleSelected = list.length > 0 && selVisible.length === list.length;
      const selCount = selected.size;
      const bulk = bulkDestOptions();

      body.innerHTML = `
        <div class="bulk-bar card">
          <label class="check inline"><input type="checkbox" id="selAll" ${allVisibleSelected ? 'checked' : ''}><span>Selecionar todos</span></label>
          <span class="bulk-count" id="selCount">${selCount ? `<strong>${selCount}</strong> selecionado(s)` : '<span class="muted">Nenhum selecionado</span>'}</span>
          <div class="bulk-actions">
            <label class="sr-only" for="bulkDest">Destino em lote</label>
            <select id="bulkDest" class="bulk-select">${bulk}</select>
            <button class="btn ghost sm" type="button" id="bulkApply">Aplicar destino</button>
            <button class="btn ghost sm" type="button" id="printSel" ${selCount ? '' : 'disabled'}>${icon('print', 15)}Imprimir selecionados</button>
          </div>
          <label class="search-box bulk-search"><span class="sr-only">Buscar palete</span>${icon('search', 16)}
            <input id="palSearch" type="search" placeholder="Buscar palete, produto ou lote" value="${esc(query)}" autocomplete="off">
          </label>
        </div>
        ${feedback ? `<div class="feedback feedback-${feedback.type}" role="${feedback.type === 'error' ? 'alert' : 'status'}">${icon(feedback.type === 'error' ? 'alert' : 'check', 16)}<span>${esc(feedback.text)}</span></div>` : ''}
        <div class="card table-card">
          <div class="table-wrap">
            <table class="table alloc-table">
              <thead><tr>
                <th class="col-check"><span class="sr-only">Selecionar</span></th>
                <th>Palete</th><th>Produto</th><th>Validade</th><th class="num">Qtd</th><th>Destino</th><th class="right">Etiqueta</th>
              </tr></thead>
              <tbody>${list.length ? list.map(p => {
                const checked = selected.has(p.id);
                const chosen = dest.get(p.id) || '';
                const hasCompat = locations.some(loc => compatible(loc, p));
                return `<tr class="${checked ? 'row-selected' : ''}">
                  <td class="col-check"><input type="checkbox" data-sel="${p.id}" ${checked ? 'checked' : ''} aria-label="Selecionar palete ${esc(p.code)}"></td>
                  <td><span class="mono strong">${esc(p.code)}</span><small class="muted block">${esc(fmtDate(p.received_at))}</small></td>
                  <td>${esc(p.product_name)}<small class="muted block mono">${esc(p.product_sku)}${p.batch ? ' · lote ' + esc(p.batch) : ''}</small></td>
                  <td>${p.expiry_date ? `${esc(fmtDate(p.expiry_date))} ${expiryBadge(p.expiry_status, p.days_to_expiry)}` : '<span class="muted">—</span>'}</td>
                  <td class="num mono">${fmtQty(p.qty)}</td>
                  <td>
                    ${hasCompat
                      ? `<select data-dest="${p.id}" class="dest-select" aria-label="Destino do palete ${esc(p.code)}">${destOptionsFor(p, chosen)}</select>`
                      : `<span class="badge exp-vencido">Sem posição compatível livre</span>`}
                  </td>
                  <td class="right"><button class="icon-btn" type="button" data-print="${p.id}" aria-label="Imprimir etiqueta de ${esc(p.code)}" title="Imprimir etiqueta">${icon('print', 17)}</button></td>
                </tr>`;
              }).join('') : `<tr><td colspan="7"><div class="card-empty">${icon('search', 16)} Nenhum palete corresponde à busca.</div></td></tr>`}</tbody>
            </table>
          </div>
        </div>
        <div class="action-bar">
          <span class="action-info" id="allocInfo">${selCount ? `${selCount} palete(s) selecionado(s) · ${selVisible.filter(p => dest.get(p.id)).length} com destino definido` : 'Selecione os paletes e defina o destino de cada linha.'}</span>
          <div class="action-btns">
            <button class="btn ghost sm" type="button" id="clearSel" ${selCount ? '' : 'disabled'}>Limpar seleção</button>
            <button class="btn primary" type="button" id="allocBtn" ${selCount ? '' : 'disabled'}>${icon('pin', 16)}Alocar selecionados</button>
          </div>
        </div>`;

      const search = body.querySelector('#palSearch');
      if (search) search.addEventListener('input', debounce(() => { query = search.value; paint(); const s = body.querySelector('#palSearch'); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }, 220));
      const bulkSel = body.querySelector('#bulkDest');
      if (bulkSel) bulkSel.addEventListener('change', () => { bulkDest = bulkSel.value; });
    };
    paint();

    /* ---------------- events ---------------- */
    const ac = new AbortController();

    const reloadData = async (msg) => {
      try {
        const [pl, loc] = await Promise.all([get('/pallets?status=loose'), get('/locations?status=active')]);
        pallets = pl.pallets || [];
        locations = loc.locations || [];
      } catch (err) { toast(err.message, 'error'); }
      selected = new Set();
      dest = new Map();
      bulkDest = '';
      feedback = msg ? { type: 'error', text: msg } : null;
      paint();
    };

    r.addEventListener('click', async (e) => {
      if (e.target.closest('#palRefresh')) return reloadData(null);

      const printSel = e.target.closest('#printSel');
      if (printSel) {
        const list = pallets.filter(p => selected.has(p.id));
        if (!list.length) return;
        try { await printPalletLabels(list, 'Etiquetas em lote'); }
        catch (err) { toast(err.message, 'error'); }
        return;
      }

      const printOne = e.target.closest('[data-print]');
      if (printOne) {
        const p = pallets.find(x => x.id === Number(printOne.dataset.print));
        if (!p) return;
        try { await printPalletLabels([p], `Etiqueta ${p.code}`); }
        catch (err) { toast(err.message, 'error'); }
        return;
      }

      if (e.target.closest('#bulkApply')) {
        if (!selected.size) { feedback = { type: 'info', text: 'Selecione ao menos um palete para aplicar o destino.' }; paint(); return; }
        const selVal = body.querySelector('#bulkDest')?.value || bulkDest;
        if (!selVal) { feedback = { type: 'info', text: 'Escolha um destino na lista antes de aplicar.' }; paint(); return; }
        const locId = Number(selVal);
        const loc = locations.find(l => l.id === locId);
        if (!loc) return;
        // capacidade agrupada: conta quantos selecionados cabem no destino
        let applied = 0, skippedProd = 0, skippedCap = 0;
        const selPallets = pallets.filter(p => selected.has(p.id));
        const free = loc.capacity > 0 ? Math.max(0, loc.capacity - Number(loc.pallets || 0)) : Infinity;
        const compatiblePallets = selPallets.filter(p => !loc.product_id || loc.product_id === p.product_id);
        skippedProd = selPallets.length - compatiblePallets.length;
        const capList = compatiblePallets.slice(0, free === Infinity ? compatiblePallets.length : free);
        skippedCap = compatiblePallets.length - capList.length;
        for (const p of capList) { dest.set(p.id, loc.id); applied++; }
        feedback = applied
          ? { type: skippedProd + skippedCap ? 'info' : 'ok', text: `Destino ${loc.code} aplicado a ${applied} palete(s).${skippedProd ? ` ${skippedProd} ignorado(s) por produto fixo diferente.` : ''}${skippedCap ? ` ${skippedCap} ignorado(s) por capacidade (${free} vaga(s)).` : ''}` }
          : { type: 'error', text: `Nenhum palete compatível com ${loc.code}${skippedCap ? ` — sem vagas suficientes (${free} livre(s))` : ''}.` };
        bulkDest = String(loc.id);
        paint();
        return;
      }

      if (e.target.closest('#clearSel')) {
        selected = new Set();
        feedback = null;
        paint();
        return;
      }

      const allocBtn = e.target.closest('#allocBtn');
      if (allocBtn) {
        const selPallets = pallets.filter(p => selected.has(p.id));
        if (!selPallets.length) return;
        const missing = selPallets.filter(p => !dest.get(p.id));
        if (missing.length) {
          feedback = { type: 'error', text: `Defina o destino de ${missing.length} palete(s) selecionado(s): ${missing.slice(0, 4).map(p => p.code).join(', ')}${missing.length > 4 ? '…' : ''}.` };
          paint();
          return;
        }
        const assignments = selPallets.map(p => ({ pallet_id: p.id, location_id: Number(dest.get(p.id)) }));
        const info = body.querySelector('#allocInfo');
        setBusy(allocBtn, true, 'Alocando…');
        if (info) info.textContent = `Alocando ${assignments.length} palete(s)…`;
        try {
          const res = await post('/pallets/allocate', { assignments });
          feedback = null;
          openAllocatedModal(res.allocated || []);
        } catch (err) {
          // Tudo-ou-nada: recarrega os dados para refletir a capacidade real
          await reloadData(err.message);
        }
        return;
      }
    }, { signal: ac.signal });

    r.addEventListener('change', (e) => {
      const t = e.target;
      if (t.id === 'selAll') {
        const list = visiblePallets();
        if (t.checked) list.forEach(p => selected.add(p.id));
        else list.forEach(p => selected.delete(p.id));
        feedback = null;
        paint();
        return;
      }
      if (t.matches && t.matches('[data-sel]')) {
        const id = Number(t.dataset.sel);
        if (t.checked) selected.add(id); else { selected.delete(id); dest.delete(id); }
        feedback = null;
        paint();
        return;
      }
      if (t.matches && t.matches('[data-dest]')) {
        const id = Number(t.dataset.dest);
        if (t.value) dest.set(id, Number(t.value)); else dest.delete(id);
        // atualiza só o resumo, sem redesenhar a tabela
        const selPallets = pallets.filter(x => selected.has(x.id));
        const info = body.querySelector('#allocInfo');
        if (info) {
          const withDest = selPallets.filter(x => dest.get(x.id)).length;
          info.textContent = selPallets.length
            ? `${selPallets.length} palete(s) selecionado(s) · ${withDest} com destino definido`
            : 'Selecione os paletes e defina o destino de cada linha.';
        }
        if (feedback && feedback.type === 'error') { feedback = null; const fb = body.querySelector('.feedback'); if (fb) fb.remove(); }
      }
    }, { signal: ac.signal });

    return () => ac.abort();
  });
}
