import { get, post, put, del } from '../api.js';
import { can } from '../store.js';
import {
  icon, esc, fmtQty, renderPage, pageHead, emptyState, openModal, confirmDialog, toast, setBusy, debounce
} from '../ui.js';

let products = [];
let search = '';
let statusFilter = 'all';

function openProductModal(product) {
  const editing = !!product;
  const v = product || {
    sku: '', name: '', description: '', barcode: '', unit: 'UN',
    controls_batch: 0, controls_expiry: 0, shelf_life_days: 0, weight_kg: 0, max_stack: 0, active: 1
  };
  const formId = 'productForm';
  const m = openModal({
    title: editing ? `Editar produto ${product.sku}` : 'Novo produto',
    subtitle: 'Identificação, controles de lote/validade e dados logísticos.',
    size: 'lg',
    body: `<form id="${formId}" class="form" novalidate>
      <div class="form-error" role="alert" hidden></div>
      <div class="field-grid three">
        <label class="field"><span>SKU *</span>
          <input name="sku" value="${esc(v.sku)}" maxlength="40" required autofocus autocomplete="off" placeholder="Ex.: SKU-001" class="mono upper">
        </label>
        <label class="field span-2"><span>Nome do produto *</span>
          <input name="name" value="${esc(v.name)}" maxlength="120" required placeholder="Ex.: Café torrado 500g">
        </label>
      </div>
      <div class="field-grid three">
        <label class="field"><span>Unidade</span>
          <input name="unit" value="${esc(v.unit || 'UN')}" maxlength="10" class="mono upper" placeholder="UN, CX, KG…">
        </label>
        <label class="field span-2"><span>Código de barras (opcional)</span>
          <input name="barcode" value="${esc(v.barcode || '')}" maxlength="60" class="mono" autocomplete="off" placeholder="EAN, DUN…">
        </label>
      </div>
      <fieldset class="checks">
        <legend>Controles e parâmetros</legend>
        <label class="check"><input type="checkbox" name="controls_batch" ${v.controls_batch ? 'checked' : ''}><span>Controla lote<small>Recebimento exige lote</small></span></label>
        <label class="check"><input type="checkbox" name="controls_expiry" ${v.controls_expiry ? 'checked' : ''}><span>Controla validade<small>Recebimento exige validade</small></span></label>
        <label class="check"><input type="checkbox" name="active" ${v.active ? 'checked' : ''}><span>Produto ativo<small>Inativos não podem ser recebidos</small></span></label>
      </fieldset>
      <div class="field-grid four">
        <label class="field"><span>Vida útil (dias)</span><input name="shelf_life_days" type="number" inputmode="numeric" min="0" step="1" value="${esc(v.shelf_life_days || 0)}"><small>Sugere a validade no recebimento.</small></label>
        <label class="field"><span>Peso (kg)</span><input name="weight_kg" type="number" inputmode="decimal" min="0" step="0.001" value="${esc(v.weight_kg || 0)}"></label>
        <label class="field"><span>Empilhamento máx.</span><input name="max_stack" type="number" inputmode="numeric" min="0" step="1" value="${esc(v.max_stack || 0)}"><small>0 = não informado.</small></label>
      </div>
      <label class="field"><span>Descrição</span>
        <textarea name="description" rows="2" maxlength="400" placeholder="Opcional">${esc(v.description || '')}</textarea>
      </label>
    </form>`,
    footer: `<button class="btn ghost" type="button" data-close>Cancelar</button>
             <button class="btn primary" type="submit" form="${formId}">${editing ? 'Salvar alterações' : 'Criar produto'}</button>`
  });
  const form = m.root.querySelector('form');
  const errBox = form.querySelector('.form-error');
  const btn = m.footer.querySelector('button[type=submit]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.hidden = true;
    const f = form.elements;
    const num = val => (val === '' ? 0 : Number(val));
    const payload = {
      sku: f.sku.value.trim().toUpperCase(),
      name: f.name.value.trim(),
      description: f.description.value.trim(),
      barcode: f.barcode.value.trim(),
      unit: f.unit.value.trim().toUpperCase() || 'UN',
      controls_batch: f.controls_batch.checked,
      controls_expiry: f.controls_expiry.checked,
      shelf_life_days: num(f.shelf_life_days.value),
      weight_kg: num(f.weight_kg.value),
      max_stack: num(f.max_stack.value),
      active: f.active.checked
    };
    setBusy(btn, true, 'Salvando…');
    try {
      if (editing) await put('/products/' + product.id, payload);
      else await post('/products', payload);
      m.close(true);
      toast(editing ? 'Produto atualizado.' : 'Produto criado.');
      render(document.getElementById('view'));
    } catch (err) {
      setBusy(btn, false);
      errBox.textContent = err.message;
      errBox.hidden = false;
    }
  });
}

async function removeProduct(product) {
  const ok = await confirmDialog({
    title: 'Excluir produto',
    message: `Excluir ${product.sku} — ${product.name}? Produtos com paletes no estoque ou vinculados a posições não podem ser excluídos; nesse caso, desative-o.`,
    confirmText: 'Excluir produto', danger: true
  });
  if (!ok) return;
  try {
    await del('/products/' + product.id);
    toast('Produto excluído.');
    render(document.getElementById('view'));
  } catch (err) { toast(err.message, 'error'); }
}

export async function render(root) {
  return renderPage(root, async (r, isCurrent) => {
    const res = await get('/products');
    if (!isCurrent()) return;
    products = res.products || [];
    const manage = can('products.manage');

    const actions = manage
      ? `<button class="btn primary sm" type="button" id="btnNewProduct">${icon('plus', 15)}Novo produto</button>`
      : '';

    r.innerHTML = `
      ${pageHead('Produtos', 'Catálogo de produtos, controles de lote/validade e estoque por SKU.', actions)}
      <div class="filter-bar card">
        <label class="search-box"><span class="sr-only">Buscar produto</span>${icon('search', 16)}
          <input id="prodSearch" type="search" placeholder="Buscar por SKU, nome ou código de barras" value="${esc(search)}" autocomplete="off">
        </label>
        <div class="seg" role="group" aria-label="Filtrar por situação">
          <button type="button" class="seg-btn ${statusFilter === 'all' ? 'on' : ''}" data-status="all">Todos</button>
          <button type="button" class="seg-btn ${statusFilter === 'active' ? 'on' : ''}" data-status="active">Ativos</button>
          <button type="button" class="seg-btn ${statusFilter === 'inactive' ? 'on' : ''}" data-status="inactive">Inativos</button>
        </div>
      </div>
      <div id="prodWrap"></div>`;

    const wrap = r.querySelector('#prodWrap');

    const paint = () => {
      const q = search.trim().toLowerCase();
      const list = products.filter(p => {
        if (statusFilter === 'active' && !p.active) return false;
        if (statusFilter === 'inactive' && p.active) return false;
        if (!q) return true;
        return [p.sku, p.name, p.barcode, p.description].some(v => String(v || '').toLowerCase().includes(q));
      });
      if (!products.length) {
        wrap.innerHTML = emptyState('box', 'Nenhum produto cadastrado', 'Cadastre os produtos para receber paletes, montar picking e gerar etiquetas.',
          manage ? `<button class="btn primary sm" type="button" data-act="new">${icon('plus', 15)}Novo produto</button>` : '');
        return;
      }
      if (!list.length) {
        wrap.innerHTML = emptyState('search', 'Nenhum produto encontrado', 'Ajuste a busca ou o filtro de situação.');
        return;
      }
      wrap.innerHTML = `<div class="card table-card"><div class="table-wrap"><table class="table">
        <thead><tr>
          <th>Produto</th><th>Unidade</th><th>Controles</th><th>Vida útil</th><th>Estoque</th><th>Situação</th>${manage ? '<th class="right">Ações</th>' : ''}
        </tr></thead>
        <tbody>${list.map(p => `<tr class="${p.active ? '' : 'row-dim'}">
          <td>
            <span class="mono strong">${esc(p.sku)}</span>
            <small class="block">${esc(p.name)}</small>
            ${p.barcode ? `<small class="muted block mono">${esc(p.barcode)}</small>` : ''}
          </td>
          <td class="mono">${esc(p.unit)}</td>
          <td>
            <span class="pill ${p.controls_batch ? 'on' : ''}">Lote</span>
            <span class="pill ${p.controls_expiry ? 'on' : ''}">Validade</span>
          </td>
          <td>${p.shelf_life_days > 0 ? `${fmtQty(p.shelf_life_days)} dias` : '<span class="muted">—</span>'}${p.weight_kg > 0 ? `<small class="muted block">${fmtQty(p.weight_kg)} kg</small>` : ''}</td>
          <td>
            ${Number(p.pallets) > 0
              ? `<span class="mono">${fmtQty(p.total_qty)} ${esc(p.unit)}</span><small class="muted block">${fmtQty(p.stored_pallets)} armazenado(s) · ${fmtQty(p.loose_pallets)} avulso(s)</small>`
              : '<span class="muted">Sem paletes</span>'}
          </td>
          <td>${p.active ? '<span class="badge st-on">Ativo</span>' : '<span class="badge st-off">Inativo</span>'}</td>
          ${manage ? `<td class="right nowrap">
            <button class="icon-btn" type="button" data-act="edit" data-id="${p.id}" aria-label="Editar ${esc(p.sku)}" title="Editar">${icon('edit', 17)}</button>
            <button class="icon-btn danger" type="button" data-act="del" data-id="${p.id}" aria-label="Excluir ${esc(p.sku)}" title="Excluir">${icon('trash', 17)}</button>
          </td>` : ''}
        </tr>`).join('')}</tbody>
      </table></div></div>
      <p class="table-note">${icon('box', 13)} ${list.length} de ${products.length} produto(s).</p>`;
    };
    paint();

    const ac = new AbortController();
    r.addEventListener('click', (e) => {
      if (e.target.closest('#btnNewProduct')) return openProductModal(null);
      const st = e.target.closest('[data-status]');
      if (st) {
        statusFilter = st.dataset.status;
        r.querySelectorAll('[data-status]').forEach(b => b.classList.toggle('on', b.dataset.status === statusFilter));
        paint();
        return;
      }
      const act = e.target.closest('[data-act]');
      if (!act) return;
      if (act.dataset.act === 'new') return openProductModal(null);
      const p = products.find(x => x.id === Number(act.dataset.id));
      if (!p) return;
      if (act.dataset.act === 'edit') return openProductModal(p);
      if (act.dataset.act === 'del') removeProduct(p);
    }, { signal: ac.signal });

    const s = r.querySelector('#prodSearch');
    s.addEventListener('input', debounce(() => { search = s.value; paint(); }, 180));

    return () => ac.abort();
  });
}
