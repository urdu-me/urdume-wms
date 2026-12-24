import { get, post, put, del } from '../api.js';
import { state } from '../store.js';
import { samplePallet, renderLabel, LABEL_FIELD_LABELS, openPrintPreview } from '../labels.js';
import {
  icon, esc, renderPage, pageHead, openModal, confirmDialog, toast, debounce, setBusy
} from '../ui.js';

let templates = [];
let tpl = null;
let selectedId = null;
let dirty = false;
let preferredId = null;
let startDraft = false;

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const round1 = v => Math.round(Number(v) * 10) / 10;
const PX_PER_MM = 96 / 25.4;

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function newDraft() {
  return { id: null, name: 'Novo modelo', width_mm: 100, height_mm: 50, is_default: false, elements: [] };
}

function elementSummary(el) {
  if (el.type === 'box') return 'Caixa / moldura';
  if (el.type === 'barcode') return 'Código de barras · Code 39';
  const label = LABEL_FIELD_LABELS[el.field] || el.field || 'Texto';
  if (el.field === 'static') {
    const t = String(el.text || '');
    return `Texto fixo · “${t.slice(0, 20)}${t.length > 20 ? '…' : ''}”`;
  }
  return `Texto · ${label}${el.prefix ? ` (${el.prefix})` : ''}`;
}

function typeIcon(el) {
  if (el.type === 'barcode') return 'tag';
  if (el.type === 'box') return 'grid';
  return 'edit';
}

function sanitizeEl(el) {
  if (el.type === 'text') {
    return {
      id: el.id, type: 'text', field: el.field, x: Number(el.x), y: Number(el.y), w: Number(el.w),
      text: el.field === 'static' ? String(el.text || '') : '', prefix: el.field === 'static' ? '' : String(el.prefix || ''),
      font_size: Number(el.font_size), bold: !!el.bold, align: el.align || 'left', mono: !!el.mono
    };
  }
  if (el.type === 'barcode') {
    return { id: el.id, type: 'barcode', field: 'pallet_code', x: Number(el.x), y: Number(el.y), w: Number(el.w), h: Number(el.h) };
  }
  return { id: el.id, type: 'box', x: Number(el.x), y: Number(el.y), w: Number(el.w), h: Number(el.h), border: el.border !== false, fill: el.fill || '' };
}

export async function render(root) {
  return renderPage(root, async (r, isCurrent) => {
    const res = await get('/labels');
    if (!isCurrent()) return;
    templates = res.templates || [];
    if (!templates.length) {
      r.innerHTML = pageHead('Etiquetas', 'Modelos de etiqueta em milímetros.') + `<div class="card"><p class="modal-empty">Nenhum modelo de etiqueta cadastrado.</p></div>`;
      return;
    }
    if (startDraft) {
      tpl = newDraft();
      startDraft = false;
    } else {
      const pick = templates.find(t => t.id === preferredId) || templates.find(t => t.is_default) || templates[0];
      tpl = clone(pick);
    }
    preferredId = null;
    selectedId = null;
    dirty = false;

    const rEl = r;
    const $ = sel => rEl.querySelector(sel);

    r.innerHTML = `
      ${pageHead('Etiquetas', 'Editor de modelos em milímetros. Posicione textos, código de barras Code 39 e caixas; arraste os elementos na pré-visualização.', `
        <button class="btn ghost sm" type="button" id="btnNewTpl">${icon('plus', 15)}Novo modelo</button>
        <button class="btn ghost sm" type="button" id="btnPrintTpl">${icon('print', 15)}Imprimir teste</button>
        <button class="btn ghost sm danger-text" type="button" id="btnDelTpl">${icon('trash', 15)}Excluir</button>
        <button class="btn primary sm" type="button" id="btnSaveTpl">${icon('check', 15)}Salvar modelo</button>`)}
      <div class="lbl-editor">
        <aside class="lbl-side">
          <section class="card">
            <div class="card-head"><div><h2>Modelo</h2><p class="muted">Tamanho físico da etiqueta e identificação.</p></div></div>
            <div class="form">
              <div class="form-error" id="tplErr" role="alert" hidden></div>
              <label class="field"><span>Modelo</span>
                <select id="tplSelect" aria-label="Selecionar modelo de etiqueta"></select>
              </label>
              <label class="field"><span>Nome *</span>
                <input id="tplName" maxlength="80" value="${esc(tpl.name)}" autocomplete="off">
              </label>
              <div class="field-grid two tight">
                <label class="field"><span>Largura (mm)</span>
                  <input id="tplW" type="number" inputmode="decimal" min="20" max="300" step="1" value="${esc(tpl.width_mm)}">
                </label>
                <label class="field"><span>Altura (mm)</span>
                  <input id="tplH" type="number" inputmode="decimal" min="15" max="300" step="1" value="${esc(tpl.height_mm)}">
                </label>
              </div>
              <label class="check"><input id="tplDefault" type="checkbox" ${tpl.is_default ? 'checked' : ''}><span>Modelo padrão<small>Usado na alocação em lote e na impressão padrão</small></span></label>
              <div class="lbl-add">
                <button class="btn ghost sm" type="button" data-add="text">${icon('plus', 14)}Texto</button>
                <button class="btn ghost sm" type="button" data-add="barcode">${icon('tag', 14)}Código de barras</button>
                <button class="btn ghost sm" type="button" data-add="box">${icon('grid', 14)}Caixa</button>
              </div>
            </div>
          </section>
          <section class="card">
            <div class="card-head"><div><h2>Elementos <span class="muted" id="elCount"></span></h2><p class="muted">Toque para selecionar; a lista segue a ordem de empilhamento.</p></div></div>
            <div id="elList" class="el-list"></div>
          </section>
        </aside>

        <section class="card lbl-stage-card">
          <div class="lbl-stage-head">
            <span class="muted">Pré-visualização com dados de exemplo · arraste os elementos</span>
            <span class="lbl-stage-meta">
              <span class="dirty-note" id="dirtyNote" hidden>${icon('edit', 13)}Alterações não salvas</span>
              <span class="mono muted" id="lblDims"></span>
            </span>
          </div>
          <div class="lbl-stage" id="lblStage"></div>
          <div class="lbl-stage-foot">
            <span class="muted small">Código de barras: Code 39 (A–Z, 0–9, hífen, ponto, espaço). Impressão em rolo térmico ou folha A4.</span>
          </div>
        </section>

        <aside class="lbl-side">
          <section class="card">
            <div class="card-head"><div><h2>Propriedades</h2><p class="muted">Medidas em mm, relativas ao canto superior esquerdo.</p></div></div>
            <div id="propBody"></div>
          </section>
        </aside>
      </div>`;

    const stage = $('#lblStage');
    const propBody = $('#propBody');
    const elList = $('#elList');
    const saveBtn = $('#btnSaveTpl');
    const delBtn = $('#btnDelTpl');
    const printBtn = $('#btnPrintTpl');
    const tplSelect = $('#tplSelect');
    const nameInput = $('#tplName');
    const wInput = $('#tplW');
    const hInput = $('#tplH');
    const defInput = $('#tplDefault');
    const errBox = $('#tplErr');
    const dirtyNote = $('#dirtyNote');

    const currentEl = () => tpl.elements.find(e => e.id === selectedId) || null;

    function showErr(msg) {
      if (!errBox) return;
      errBox.textContent = msg || '';
      errBox.hidden = !msg;
    }
    function markDirty() {
      dirty = true;
      if (dirtyNote) dirtyNote.hidden = false;
    }
    function fitScale() {
      const availW = Math.max(200, stage.clientWidth - 32);
      const availH = Math.max(160, Math.min(window.innerHeight - 300, 460));
      const baseW = Number(tpl.width_mm) * PX_PER_MM;
      const baseH = Number(tpl.height_mm) * PX_PER_MM;
      const s = Math.min(availW / baseW, availH / baseH);
      return Math.max(0.4, Math.min(2.6, Math.floor(s * 20) / 20));
    }

    let currentScale = 1;

    function paintToolbar() {
      const opts = templates.map(t =>
        `<option value="${t.id}" ${tpl.id === t.id ? 'selected' : ''}>${esc(t.name)}${t.is_default ? ' · padrão' : ''}</option>`).join('');
      tplSelect.innerHTML = (tpl.id ? '' : `<option value="" selected>Novo modelo (não salvo)</option>`) + opts;
      delBtn.innerHTML = tpl.id ? `${icon('trash', 15)}Excluir` : `${icon('x', 15)}Descartar`;
      delBtn.classList.toggle('danger-text', true);
    }

    function paintMeta() {
      $('#lblDims').textContent = `${Number(tpl.width_mm)} × ${Number(tpl.height_mm)} mm`;
      $('#elCount').textContent = tpl.elements.length ? `(${tpl.elements.length})` : '(vazio)';
      if (dirtyNote) dirtyNote.hidden = !dirty;
      saveBtn.classList.toggle('is-dirty', dirty);
    }

    function paintPreview() {
      currentScale = fitScale();
      const zoomW = `${Number(tpl.width_mm) * currentScale}mm`;
      const zoomH = `${Number(tpl.height_mm) * currentScale}mm`;
      stage.innerHTML = `<div class="lbl-zoom" style="width:${zoomW};height:${zoomH}">
        ${renderLabel(tpl, samplePallet(), { scale: currentScale, selectedId, interactive: true })}
      </div>`;
    }

    function paintElList() {
      if (!tpl.elements.length) {
        elList.innerHTML = `<p class="muted small empty-el">Nenhum elemento. Use os botões acima para adicionar texto, código de barras ou caixa.</p>`;
        return;
      }
      const items = [...tpl.elements].reverse();
      elList.innerHTML = items.map(el => `
        <div class="el-item ${selectedId === el.id ? 'on' : ''}">
          <button type="button" class="el-pick" data-el-pick="${esc(el.id)}" aria-pressed="${selectedId === el.id}">
            <span class="el-ic">${icon(typeIcon(el), 15)}</span>
            <span class="el-txt"><strong>${esc(elementSummary(el))}</strong><small class="mono muted">x ${Number(el.x)} · y ${Number(el.y)} · ${Number(el.w)}×${el.h != null ? Number(el.h) : 'auto'} mm</small></span>
          </button>
          <button type="button" class="icon-btn danger" data-del-el="${esc(el.id)}" aria-label="Remover ${esc(elementSummary(el))}" title="Remover">${icon('trash', 16)}</button>
        </div>`).join('');
    }

    function numField(prop, label, min, max, step, value) {
      return `<label class="field"><span>${esc(label)}</span>
        <input type="number" inputmode="decimal" step="${step}" min="${min}" max="${max}" data-prop="${prop}" value="${esc(value)}">
      </label>`;
    }

    function paintProps() {
      const el = currentEl();
      if (!el) {
        propBody.innerHTML = `<p class="muted small">Selecione um elemento na lista ou toque nele na pré-visualização para ajustar posição, campo e estilo.</p>`;
        return;
      }
      let html = `<div class="prop-type">${icon(typeIcon(el), 15)} ${esc(elementSummary(el))}</div>
        <div class="field-grid two tight">
          ${numField('x', 'X (mm)', 0, tpl.width_mm, 0.5, el.x)}
          ${numField('y', 'Y (mm)', 0, tpl.height_mm, 0.5, el.y)}
          ${numField('w', 'Largura (mm)', 1, tpl.width_mm, 0.5, el.w)}
          ${el.type !== 'text' ? numField('h', 'Altura (mm)', 1, tpl.height_mm, 0.5, el.h) : ''}
        </div>`;
      if (el.type === 'text') {
        html += `<label class="field"><span>Campo</span>
          <select data-prop="field">${state.labelFields.map(f => `<option value="${esc(f.id)}" ${el.field === f.id ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select>
        </label>`;
        if (el.field === 'static') {
          html += `<label class="field"><span>Texto fixo *</span><input data-prop="text" maxlength="200" value="${esc(el.text || '')}" autocomplete="off"></label>`;
        } else {
          html += `<label class="field"><span>Prefixo</span><input data-prop="prefix" maxlength="40" value="${esc(el.prefix || '')}" placeholder="Ex.: LOTE " autocomplete="off"><small>Aparece antes do valor do campo.</small></label>`;
        }
        html += `<div class="field-grid two tight">
            ${numField('font_size', 'Fonte (mm)', 1, 50, 0.2, el.font_size)}
            <label class="field"><span>Alinhamento</span>
              <select data-prop="align">${[['left', 'Esquerda'], ['center', 'Centro'], ['right', 'Direita']].map(([v, l]) => `<option value="${v}" ${(el.align || 'left') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
            </label>
          </div>
          <label class="check"><input type="checkbox" data-prop="bold" ${el.bold ? 'checked' : ''}><span>Negrito</span></label>
          <label class="check"><input type="checkbox" data-prop="mono" ${el.mono ? 'checked' : ''}><span>Fonte monoespaçada</span></label>`;
      } else if (el.type === 'barcode') {
        html += `<p class="hint">${icon('tag', 14)} Code 39 gerado a partir do <strong>código do palete</strong> (campo fixo).</p>
          <label class="field"><span>Campo</span><select data-prop="field"><option value="pallet_code" selected>Código do palete</option></select></label>`;
      } else {
        html += `<label class="check"><input type="checkbox" data-prop="border" ${el.border !== false ? 'checked' : ''}><span>Borda</span></label>
          <label class="check"><input type="checkbox" data-prop="fillOn" ${el.fill ? 'checked' : ''}><span>Preenchimento</span></label>
          <label class="field"><span>Cor de preenchimento</span><input type="color" data-prop="fill" value="${esc(el.fill || '#FFFFFF')}" ${el.fill ? '' : 'disabled'}></label>`;
      }
      propBody.innerHTML = html;
    }

    function paintAll() {
      paintToolbar();
      paintMeta();
      paintPreview();
      paintElList();
      paintProps();
    }

    function selectElement(id) {
      if (selectedId === id) return;
      selectedId = id;
      paintElList();
      paintProps();
      paintPreview();
    }

    function syncPropInputs(el) {
      for (const prop of ['x', 'y', 'w', 'h']) {
        const input = propBody.querySelector(`[data-prop="${prop}"]`);
        if (input && document.activeElement !== input) input.value = el[prop] ?? 0;
      }
    }

    function addElement(type) {
      const W = Number(tpl.width_mm) || 100;
      const H = Number(tpl.height_mm) || 50;
      const id = `${type}-${Math.random().toString(36).slice(2, 7)}`;
      let el;
      if (type === 'barcode') {
        el = { id, type: 'barcode', field: 'pallet_code', x: 4, y: Math.max(0, H - 18), w: clamp(54, 10, W - 8), h: clamp(12, 6, H - 2) };
      } else if (type === 'box') {
        el = { id, type: 'box', x: 1, y: 1, w: Math.max(4, W - 2), h: Math.max(4, H - 2), border: true, fill: '' };
      } else {
        el = { id, type: 'text', field: 'static', text: 'Novo texto', prefix: '', x: 4, y: 4, w: clamp(60, 10, W - 8), font_size: 3.2, bold: false, align: 'left', mono: false };
      }
      const atBottom = tpl.elements.some(e => e.type === 'box');
      if (atBottom) {
        // insere logo acima da última caixa para não ficar escondido atrás de molduras
        const lastBoxIdx = tpl.elements.map(e => e.type).lastIndexOf('box');
        tpl.elements.splice(lastBoxIdx, 0, el);
      } else {
        tpl.elements.push(el);
      }
      selectedId = id;
      markDirty();
      paintMeta();
      paintElList();
      paintProps();
      paintPreview();
    }

    function removeElement(id) {
      const idx = tpl.elements.findIndex(e => e.id === id);
      if (idx < 0) return;
      tpl.elements.splice(idx, 1);
      if (selectedId === id) selectedId = null;
      markDirty();
      paintMeta();
      paintElList();
      paintProps();
      paintPreview();
    }

    function applyProp(prop, raw, isCheck) {
      const el = currentEl();
      if (!el) return;
      if (prop === 'fillOn') {
        el.fill = isCheck ? (el.fill || '#FFFFFF') : '';
        markDirty();
        paintProps();
        paintPreview();
        return;
      }
      if (['x', 'y', 'w', 'h', 'font_size'].includes(prop)) {
        let v = Number(raw);
        if (raw === '' || !Number.isFinite(v)) return;
        const W = Number(tpl.width_mm), H = Number(tpl.height_mm);
        if (prop === 'x') v = clamp(v, 0, W);
        if (prop === 'y') v = clamp(v, 0, H);
        if (prop === 'w') v = clamp(v, 1, W);
        if (prop === 'h') v = clamp(v, 1, H);
        if (prop === 'font_size') v = clamp(v, 1, 50);
        el[prop] = round1(v);
        markDirty();
        paintMeta();
        paintElList();
        paintPreview();
        return;
      }
      if (prop === 'field') {
        el.field = raw;
        if (raw === 'static' && !String(el.text || '').trim()) el.text = 'Texto';
        markDirty();
        paintProps();
        paintElList();
        paintPreview();
        return;
      }
      if (prop === 'text') el.text = String(raw);
      else if (prop === 'prefix') el.prefix = String(raw);
      else if (prop === 'align') el.align = raw;
      else if (prop === 'bold') el.bold = !!isCheck;
      else if (prop === 'mono') el.mono = !!isCheck;
      else if (prop === 'border') el.border = !!isCheck;
      else if (prop === 'fill') el.fill = /^#[0-9a-fA-F]{6}$/.test(String(raw)) ? String(raw).toUpperCase() : '';
      else return;
      markDirty();
      paintMeta();
      if (prop === 'text' || prop === 'prefix') paintElList();
      paintPreview();
    }

    /* ---------- drag na pré-visualização ---------- */
    let drag = null;
    function onDragMove(ev) {
      if (!drag) return;
      const el = tpl.elements.find(x => x.id === drag.id);
      if (!el) { onDragEnd(); return; }
      const dx = (ev.clientX - drag.startX) / (PX_PER_MM * drag.scale);
      const dy = (ev.clientY - drag.startY) / (PX_PER_MM * drag.scale);
      if (Math.abs(ev.clientX - drag.startX) + Math.abs(ev.clientY - drag.startY) > 3) drag.moved = true;
      const maxX = Math.max(0, Number(tpl.width_mm) - Number(el.w || 0));
      const estH = el.type === 'text' ? Math.max(2, Number(el.font_size || 3) * 1.25) : Number(el.h || 0);
      const maxY = Math.max(0, Number(tpl.height_mm) - estH);
      el.x = clamp(round1(drag.origX + dx), 0, maxX);
      el.y = clamp(round1(drag.origY + dy), 0, maxY);
      markDirty();
      paintMeta();
      paintPreview();
      syncPropInputs(el);
      const listSmall = elList.querySelector(`[data-el-pick="${CSS.escape(el.id)}"] small`);
      if (listSmall) listSmall.textContent = `x ${el.x} · y ${el.y} · ${el.w}×${el.h != null ? el.h : 'auto'} mm`;
    }
    function onDragEnd() {
      window.removeEventListener('pointermove', onDragMove);
      window.removeEventListener('pointerup', onDragEnd);
      window.removeEventListener('pointercancel', onDragEnd);
      if (!drag) return;
      const wasMoved = drag.moved;
      drag = null;
      if (wasMoved) {
        paintElList();
        paintProps();
      }
    }
    stage.addEventListener('pointerdown', (e) => {
      const node = e.target.closest('[data-el-id]');
      if (!node) return;
      const el = tpl.elements.find(x => x.id === node.dataset.elId);
      if (!el) return;
      e.preventDefault();
      selectElement(el.id);
      drag = { id: el.id, startX: e.clientX, startY: e.clientY, origX: el.x, origY: el.y, scale: currentScale, moved: false };
      window.addEventListener('pointermove', onDragMove);
      window.addEventListener('pointerup', onDragEnd);
      window.addEventListener('pointercancel', onDragEnd);
    });

    /* ---------- propriedades ---------- */
    propBody.addEventListener('input', (e) => {
      const t = e.target.closest('[data-prop]');
      if (!t) return;
      if (t.type === 'checkbox' || t.tagName === 'SELECT') return;
      applyProp(t.dataset.prop, t.value, false);
    });
    propBody.addEventListener('change', (e) => {
      const t = e.target.closest('[data-prop]');
      if (!t) return;
      if (t.type === 'checkbox') applyProp(t.dataset.prop, t.checked, true);
      else if (t.tagName === 'SELECT') applyProp(t.dataset.prop, t.value, false);
      else applyProp(t.dataset.prop, t.value, false);
    });

    /* ---------- modelo ---------- */
    nameInput.addEventListener('input', () => {
      tpl.name = nameInput.value;
      markDirty();
      paintMeta();
    });
    const applyDim = (which, input, raw, commit) => {
      let v = Number(raw);
      if (!Number.isFinite(v)) return;
      const min = which === 'w' ? 20 : 15;
      const max = 300;
      if (!commit && (v < min || v > max)) { return; }
      v = clamp(round1(v), min, max);
      if (commit) input.value = v;
      if (which === 'w') tpl.width_mm = v; else tpl.height_mm = v;
      markDirty();
      paintMeta();
      paintPreview();
    };
    wInput.addEventListener('input', () => applyDim('w', wInput, wInput.value, false));
    wInput.addEventListener('change', () => applyDim('w', wInput, wInput.value, true));
    hInput.addEventListener('input', () => applyDim('h', hInput, hInput.value, false));
    hInput.addEventListener('change', () => applyDim('h', hInput, hInput.value, true));
    defInput.addEventListener('change', () => {
      tpl.is_default = defInput.checked;
      markDirty();
      paintMeta();
    });

    /* ---------- ações ---------- */
    async function confirmDiscard() {
      if (!dirty) return true;
      return confirmDialog({
        title: 'Descartar alterações?',
        message: 'As alterações não salvas neste modelo serão perdidas.',
        confirmText: 'Descartar', cancelText: 'Continuar editando', danger: true
      });
    }

    async function doSave() {
      showErr('');
      if (!String(tpl.name || '').trim()) {
        showErr('Informe um nome para o modelo.');
        nameInput.focus();
        return;
      }
      const payload = {
        name: String(tpl.name).trim(),
        width_mm: Number(tpl.width_mm),
        height_mm: Number(tpl.height_mm),
        is_default: !!tpl.is_default,
        elements: tpl.elements.map(sanitizeEl)
      };
      setBusy(saveBtn, true, 'Salvando…');
      try {
        const saved = tpl.id
          ? (await put('/labels/' + tpl.id, payload)).template
          : (await post('/labels', payload)).template;
        dirty = false;
        preferredId = saved.id;
        toast(tpl.id ? 'Modelo atualizado.' : 'Modelo criado.');
        render(root);
      } catch (err) {
        setBusy(saveBtn, false);
        showErr(err.message);
        toast(err.message, 'error');
      }
    }

    async function doDelete() {
      if (!tpl.id) {
        if (!(await confirmDiscard())) return;
        startDraft = false;
        preferredId = null;
        dirty = false;
        render(root);
        return;
      }
      const ok = await confirmDialog({
        title: 'Excluir modelo de etiqueta',
        message: `Excluir “${tpl.name}”? Se ele for o modelo padrão, outro será marcado automaticamente. É necessário manter pelo menos um modelo.`,
        confirmText: 'Excluir modelo', danger: true
      });
      if (!ok) return;
      try {
        await del('/labels/' + tpl.id);
        preferredId = null;
        dirty = false;
        toast('Modelo excluído.');
        render(root);
      } catch (err) {
        toast(err.message, 'error');
      }
    }

    async function doPrint() {
      if (!tpl.elements.length) {
        toast('Adicione ao menos um elemento antes de testar a impressão.', 'info');
        return;
      }
      try {
        openPrintPreview({ template: clone(tpl), pallets: [samplePallet()], title: `Teste · ${tpl.name}` });
      } catch (err) {
        toast(err.message, 'error');
      }
    }

    const ac = new AbortController();
    const on = { signal: ac.signal };

    r.addEventListener('click', async (e) => {
      if (e.target.closest('#btnSaveTpl')) return doSave();
      if (e.target.closest('#btnDelTpl')) return doDelete();
      if (e.target.closest('#btnPrintTpl')) return doPrint();
      if (e.target.closest('#btnNewTpl')) {
        if (!(await confirmDiscard())) return;
        startDraft = true;
        dirty = false;
        render(root);
        return;
      }
      const add = e.target.closest('[data-add]');
      if (add) { addElement(add.dataset.add); return; }
      const pick = e.target.closest('[data-el-pick]');
      if (pick) { selectElement(pick.dataset.elPick); return; }
      const rem = e.target.closest('[data-del-el]');
      if (rem) { removeElement(rem.dataset.delEl); return; }
    }, on);

    tplSelect.addEventListener('change', async () => {
      const val = tplSelect.value;
      if ((tpl.id == null && val === '') || (tpl.id != null && Number(val) === tpl.id)) return;
      if (!(await confirmDiscard())) {
        tplSelect.value = tpl.id == null ? '' : String(tpl.id);
        return;
      }
      preferredId = val === '' ? null : Number(val);
      if (val === '') startDraft = true;
      dirty = false;
      render(root);
    });

    const onResize = debounce(() => { if (rEl.isConnected && rEl.querySelector('#lblStage')) paintPreview(); }, 120);
    window.addEventListener('resize', onResize, on);

    const onBeforeUnload = (e) => {
      if (dirty) { e.preventDefault(); e.returnValue = ''; }
    };
    window.addEventListener('beforeunload', onBeforeUnload, on);

    paintAll();

    return () => {
      ac.abort();
      window.removeEventListener('pointermove', onDragMove);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  });
}
