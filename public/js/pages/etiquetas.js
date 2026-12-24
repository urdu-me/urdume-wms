import { get, post, put, del } from '../api.js';
import { state } from '../store.js';
import {
  samplePallet, palletFromProduct, renderLabel, LABEL_FIELD_LABELS, openPrintPreview
} from '../labels.js';
import {
  icon, esc, fmtQty, renderPage, pageHead, openModal, confirmDialog, toast, debounce, setBusy
} from '../ui.js';

let templates = [];
let tpl = null;
let selectedId = null;
let dirty = false;
let preferredId = null;
let startDraft = false;
let previewKey = 'sample';
let previewProducts = [];
let previewPallets = [];
let zoomMode = 'fit';
let snapMM = 0.5;

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const round1 = v => Math.round(Number(v) * 10) / 10;
const round2 = v => Math.round(Number(v) * 100) / 100;
const PX_PER_MM = 96 / 25.4;

const FONT_OPTIONS = [
  ['sans', 'Sans-serif'],
  ['mono', 'Monoespaçada'],
  ['serif', 'Serifada']
];
const BARCODE_FIELD_OPTIONS = [
  ['pallet_code', 'Código do palete'],
  ['product_barcode', 'Código de barras do produto']
];
const NUM_LIMITS = {
  x: [0, 300], y: [0, 300], w: [1, 300], h: [1, 300],
  rotation: [-180, 180], opacity: [0, 1], font_size: [1, 50],
  line_height: [0.8, 3], letter_spacing: [-2, 5], padding: [0, 20],
  border_width: [0, 5], radius: [0, 50], text_size: [1, 8]
};

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function newDraft() {
  return { id: null, name: 'Novo modelo', width_mm: 100, height_mm: 50, is_default: false, elements: [] };
}

function fieldList() {
  if (Array.isArray(state.labelFields) && state.labelFields.length) return state.labelFields;
  return Object.entries(LABEL_FIELD_LABELS).map(([id, label]) => ({ id, label }));
}

function fieldLabel(id) {
  const f = fieldList().find(x => x.id === id);
  return f ? f.label : (LABEL_FIELD_LABELS[id] || id || 'Texto');
}

function elementSummary(el) {
  if (el.type === 'box') return 'Caixa / moldura';
  if (el.type === 'barcode') {
    const f = BARCODE_FIELD_OPTIONS.find(x => x[0] === (el.field || 'pallet_code'));
    return `Código de barras · ${f ? f[1] : 'Código do palete'}`;
  }
  const label = fieldLabel(el.field);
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

function elHeight(el) {
  if (el.type === 'text' && !(Number(el.h) > 0)) {
    const fs = Number(el.font_size || 3);
    const lh = el.line_height == null ? 1.18 : Number(el.line_height);
    return Math.max(2, round1(fs * lh));
  }
  return Number(el.h || 0);
}

function elementDims(el) {
  const h = el.type === 'text' && !(Number(el.h) > 0) ? 'auto' : Number(el.h || 0);
  return `x ${el.x} · y ${el.y} · ${el.w}×${h} mm`;
}

function sanitizeEl(el) {
  const base = {
    id: el.id, type: el.type,
    x: round1(el.x), y: round1(el.y), w: round1(el.w),
    rotation: round1(el.rotation || 0),
    opacity: round2(el.opacity == null ? 1 : clamp(Number(el.opacity), 0, 1))
  };
  if (el.type === 'text') {
    return {
      ...base,
      field: el.field, text: el.field === 'static' ? String(el.text || '') : '',
      prefix: el.field === 'static' ? '' : String(el.prefix || ''),
      font_size: round1(el.font_size), font_family: el.font_family || (el.mono ? 'mono' : 'sans'),
      bold: !!el.bold, italic: !!el.italic, underline: !!el.underline, uppercase: !!el.uppercase,
      align: el.align || 'left', valign: el.valign || 'top', mono: (el.font_family || (el.mono ? 'mono' : 'sans')) === 'mono',
      color: el.color || '#000000', background: el.background || '',
      line_height: round2(el.line_height == null ? 1.18 : el.line_height),
      letter_spacing: round1(el.letter_spacing || 0), padding: round1(el.padding || 0),
      h: Number(el.h) > 0 ? round1(el.h) : 0
    };
  }
  if (el.type === 'barcode') {
    return {
      ...base,
      field: el.field === 'product_barcode' ? 'product_barcode' : 'pallet_code',
      h: round1(el.h), color: el.color || '#000000', background: el.background || '',
      show_text: !!el.show_text, text_size: round1(el.text_size || 2.6)
    };
  }
  return {
    ...base,
    h: round1(el.h), border: el.border !== false,
    border_width: round1(el.border_width == null ? 0.35 : el.border_width),
    border_color: el.border_color || '#000000', border_style: el.border_style || 'solid',
    fill: el.fill || '', radius: round1(el.radius || 0)
  };
}

function previewData() {
  if (previewKey.startsWith('product:')) {
    const id = Number(previewKey.slice(8));
    const p = previewProducts.find(x => Number(x.id) === id);
    if (p) return palletFromProduct(p);
  }
  if (previewKey.startsWith('pallet:')) {
    const id = Number(previewKey.slice(7));
    const p = previewPallets.find(x => Number(x.id) === id);
    if (p) return p;
  }
  return samplePallet();
}

function previewOptionsHtml() {
  let html = `<option value="sample" ${previewKey === 'sample' ? 'selected' : ''}>Exemplo padrão</option>`;
  if (previewProducts.length) {
    html += `<optgroup label="Produtos cadastrados">` + previewProducts.map(p =>
      `<option value="product:${p.id}" ${previewKey === `product:${p.id}` ? 'selected' : ''}>${esc(p.sku)} · ${esc(p.name)}</option>`
    ).join('') + `</optgroup>`;
  }
  if (previewPallets.length) {
    html += `<optgroup label="Paletes em estoque">` + previewPallets.map(p =>
      `<option value="pallet:${p.id}" ${previewKey === `pallet:${p.id}` ? 'selected' : ''}>${esc(p.code)} · ${esc(p.product_sku || '')} ${esc(p.product_name || '')}</option>`
    ).join('') + `</optgroup>`;
  }
  return html;
}

export async function render(root) {
  return renderPage(root, async (r, isCurrent) => {
    const res = await get('/labels');
    if (!isCurrent()) return;
    const [prodRes, palRes] = await Promise.allSettled([get('/products'), get('/pallets')]);
    if (!isCurrent()) return;
    previewProducts = prodRes.status === 'fulfilled' && Array.isArray(prodRes.value.products)
      ? prodRes.value.products.slice(0, 120) : [];
    previewPallets = palRes.status === 'fulfilled' && Array.isArray(palRes.value.pallets)
      ? palRes.value.pallets.slice(0, 80) : [];
    if (previewKey.startsWith('product:') && !previewProducts.some(p => `product:${p.id}` === previewKey)) previewKey = 'sample';
    if (previewKey.startsWith('pallet:') && !previewPallets.some(p => `pallet:${p.id}` === previewKey)) previewKey = 'sample';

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
      ${pageHead('Etiquetas', 'Editor completo em milímetros: arraste, redimensione, alinhe e estilize os elementos com os dados do produto armazenado.', `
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
            <div class="card-head"><div><h2>Elementos <span class="muted" id="elCount"></span></h2><p class="muted">Arraste pelo ⋮⋮ para mudar a ordem de empilhamento. O topo fica na frente.</p></div></div>
            <div id="elList" class="el-list"></div>
          </section>
        </aside>

        <section class="card lbl-stage-card">
          <div class="lbl-stage-head">
            <label class="lbl-inline-field"><span>Dados</span>
              <select id="previewData" aria-label="Dados de pré-visualização">${previewOptionsHtml()}</select>
            </label>
            <span class="lbl-stage-meta">
              <label class="lbl-inline-field"><span>Grade</span>
                <select id="snapSel" aria-label="Encaixe na grade">
                  ${[[0, 'Livre'], [0.5, '0,5 mm'], [1, '1 mm'], [2, '2 mm'], [5, '5 mm']].map(([v, l]) =>
                    `<option value="${v}" ${Number(snapMM) === v ? 'selected' : ''}>${l}</option>`).join('')}
                </select>
              </label>
              <label class="lbl-inline-field"><span>Zoom</span>
                <select id="zoomSel" aria-label="Zoom da pré-visualização">
                  ${[['fit', 'Ajustar'], [0.75, '75%'], [1, '100%'], [1.5, '150%'], [2, '200%']].map(([v, l]) =>
                    `<option value="${v}" ${String(zoomMode) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}
                </select>
              </label>
              <button class="icon-btn" type="button" id="btnUndo" title="Desfazer (Ctrl+Z)" aria-label="Desfazer">↶</button>
              <button class="icon-btn" type="button" id="btnRedo" title="Refazer (Ctrl+Y)" aria-label="Refazer">↷</button>
              <span class="dirty-note" id="dirtyNote" hidden>${icon('edit', 13)}Alterações não salvas</span>
              <span class="mono muted" id="lblDims"></span>
            </span>
          </div>
          <div class="lbl-stage" id="lblStage"></div>
          <div class="lbl-stage-foot">
            <span class="muted small">Arraste para mover · use as alças para redimensionar · setas movem 0,5 mm (Shift = 5 mm) · Delete remove · Ctrl+D duplica · Ctrl+Z desfaz. Código de barras Code 39 (A–Z, 0–9, hífen, ponto, espaço).</span>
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
    const undoBtn = $('#btnUndo');
    const redoBtn = $('#btnRedo');
    const previewSel = $('#previewData');
    const snapSel = $('#snapSel');
    const zoomSel = $('#zoomSel');
    const ac = new AbortController();
    const on = { signal: ac.signal };

    /* ---------- histórico (undo/redo) ---------- */
    let history = [JSON.stringify(tpl)];
    let histIndex = 0;
    let histTimer = null;
    let draggingId = null;

    function paintHistory() {
      if (undoBtn) undoBtn.disabled = histIndex <= 0;
      if (redoBtn) redoBtn.disabled = histIndex >= history.length - 1;
    }
    function recordNow() {
      if (histTimer) { clearTimeout(histTimer); histTimer = null; }
      const snap = JSON.stringify(tpl);
      if (histIndex >= 0 && history[histIndex] === snap) { paintHistory(); return; }
      history = history.slice(0, histIndex + 1);
      history.push(snap);
      if (history.length > 80) history.shift();
      histIndex = history.length - 1;
      paintHistory();
    }
    function recordSoon() {
      if (histTimer) clearTimeout(histTimer);
      histTimer = setTimeout(() => { histTimer = null; recordNow(); }, 350);
    }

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
    function syncModelInputs() {
      if (nameInput) nameInput.value = tpl.name || '';
      if (wInput) wInput.value = tpl.width_mm;
      if (hInput) hInput.value = tpl.height_mm;
      if (defInput) defInput.checked = !!tpl.is_default;
    }
    function computeScale() {
      const availW = Math.max(200, stage.clientWidth - 32);
      const availH = Math.max(160, Math.min(window.innerHeight - 360, 480));
      const baseW = Number(tpl.width_mm) * PX_PER_MM;
      const baseH = Number(tpl.height_mm) * PX_PER_MM;
      const fit = Math.min(availW / baseW, availH / baseH);
      if (zoomMode === 'fit') return Math.max(0.4, Math.min(2.6, Math.floor(fit * 20) / 20));
      return clamp(Number(zoomMode) || 1, 0.3, 3);
    }

    function paintToolbar() {
      const opts = templates.map(t =>
        `<option value="${t.id}" ${tpl.id === t.id ? 'selected' : ''}>${esc(t.name)}${t.is_default ? ' · padrão' : ''}</option>`).join('');
      tplSelect.innerHTML = (tpl.id ? '' : `<option value="" selected>Novo modelo (não salvo)</option>`) + opts;
      delBtn.innerHTML = tpl.id ? `${icon('trash', 15)}Excluir` : `${icon('x', 15)}Descartar`;
      delBtn.classList.toggle('danger-text', true);
      paintHistory();
    }

    function paintMeta() {
      $('#lblDims').textContent = `${Number(tpl.width_mm)} × ${Number(tpl.height_mm)} mm`;
      $('#elCount').textContent = tpl.elements.length ? `(${tpl.elements.length})` : '(vazio)';
      if (dirtyNote) dirtyNote.hidden = !dirty;
      saveBtn.classList.toggle('is-dirty', dirty);
    }

    let currentScale = 1;
    function paintPreview() {
      currentScale = computeScale();
      const zoomW = `${Number(tpl.width_mm) * currentScale}mm`;
      const zoomH = `${Number(tpl.height_mm) * currentScale}mm`;
      const gridStyle = snapMM > 0
        ? `<div class="lbl-grid" style="background-size:${Number(snapMM) * currentScale}mm ${Number(snapMM) * currentScale}mm;"></div>`
        : '';
      stage.innerHTML = `<div class="lbl-zoom" style="width:${zoomW};height:${zoomH}">
        ${gridStyle}
        ${renderLabel(tpl, previewData(), { scale: currentScale, selectedId, interactive: true })}
      </div>`;
    }

    function paintElList() {
      if (!tpl.elements.length) {
        elList.innerHTML = `<p class="muted small empty-el">Nenhum elemento. Use os botões acima para adicionar texto, código de barras ou caixa.</p>`;
        return;
      }
      const items = [...tpl.elements].reverse();
      elList.innerHTML = items.map(el => `
        <div class="el-item ${selectedId === el.id ? 'on' : ''}" data-el-row="${esc(el.id)}">
          <span class="el-grip" draggable="true" data-drag-el="${esc(el.id)}" title="Arraste para mudar a ordem" aria-hidden="true">⋮⋮</span>
          <button type="button" class="el-pick" data-el-pick="${esc(el.id)}" aria-pressed="${selectedId === el.id}">
            <span class="el-ic">${icon(typeIcon(el), 15)}</span>
            <span class="el-txt"><strong>${esc(elementSummary(el))}</strong><small class="mono muted">${esc(elementDims(el))}</small></span>
          </button>
          <button type="button" class="icon-btn danger" data-del-el="${esc(el.id)}" aria-label="Remover ${esc(elementSummary(el))}" title="Remover">${icon('trash', 16)}</button>
        </div>`).join('');
    }

    function numField(prop, label, min, max, step, value, placeholder = '') {
      return `<label class="field"><span>${esc(label)}</span>
        <input type="number" inputmode="decimal" step="${step}" min="${min}" max="${max}" data-prop="${prop}" value="${esc(value)}" placeholder="${esc(placeholder)}">
      </label>`;
    }
    function checkField(prop, label, checked, hint = '') {
      return `<label class="check"><input type="checkbox" data-prop="${prop}" ${checked ? 'checked' : ''}><span>${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ''}</span></label>`;
    }
    function colorField(prop, label, value) {
      return `<label class="field"><span>${esc(label)}</span><input type="color" data-prop="${prop}" value="${esc(value || '#000000')}"></label>`;
    }
    function selectField(prop, label, value, options) {
      return `<label class="field"><span>${esc(label)}</span>
        <select data-prop="${prop}">${options.map(([v, l]) => `<option value="${esc(v)}" ${value === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      </label>`;
    }

    function actionBarHtml() {
      return `
        <div class="prop-actions">
          <div class="prop-action-group" role="group" aria-label="Alinhar elemento na etiqueta">
            <button type="button" class="prop-act" data-align-el="left" title="Alinhar à esquerda">Esq.</button>
            <button type="button" class="prop-act" data-align-el="hcenter" title="Centralizar horizontalmente">Centro</button>
            <button type="button" class="prop-act" data-align-el="right" title="Alinhar à direita">Dir.</button>
            <button type="button" class="prop-act" data-align-el="top" title="Alinhar ao topo">Topo</button>
            <button type="button" class="prop-act" data-align-el="vcenter" title="Centralizar verticalmente">Meio</button>
            <button type="button" class="prop-act" data-align-el="bottom" title="Alinhar à base">Base</button>
          </div>
          <div class="prop-action-group" role="group" aria-label="Ordem de empilhamento">
            <button type="button" class="prop-act" data-layer="front" title="Trazer para a frente">Frente</button>
            <button type="button" class="prop-act" data-layer="up" title="Avançar uma camada" aria-label="Avançar uma camada">↑</button>
            <button type="button" class="prop-act" data-layer="down" title="Recuar uma camada" aria-label="Recuar uma camada">↓</button>
            <button type="button" class="prop-act" data-layer="back" title="Enviar para o fundo">Fundo</button>
          </div>
          <div class="prop-action-group" role="group" aria-label="Elemento">
            <button type="button" class="prop-act" data-act="duplicate" title="Duplicar elemento (Ctrl+D)">Duplicar</button>
            <button type="button" class="prop-act danger-text" data-act="delete-el" title="Remover elemento (Delete)">Remover</button>
          </div>
        </div>`;
    }

    function paintProps() {
      const el = currentEl();
      if (!el) {
        propBody.innerHTML = `<p class="muted small">Selecione um elemento na lista ou toque nele na pré-visualização para ajustar posição, dados e estilo.</p>`;
        return;
      }
      const W = Number(tpl.width_mm);
      const H = Number(tpl.height_mm);
      let html = `<div class="prop-type">${icon(typeIcon(el), 15)} ${esc(elementSummary(el))}</div>
        ${actionBarHtml()}
        <div class="prop-section">Posição e tamanho</div>
        <div class="field-grid two tight">
          ${numField('x', 'X (mm)', 0, W, 0.5, el.x)}
          ${numField('y', 'Y (mm)', 0, H, 0.5, el.y)}
          ${numField('w', 'Largura (mm)', 1, W, 0.5, el.w)}
          ${el.type === 'text'
            ? numField('h', 'Altura (mm)', 0, H, 0.5, Number(el.h) > 0 ? el.h : 0, 'auto')
            : numField('h', 'Altura (mm)', 1, H, 0.5, el.h)}
        </div>
        <div class="field-grid two tight">
          ${numField('rotation', 'Rotação (°)', -180, 180, 1, el.rotation || 0)}
          ${numField('opacity', 'Opacidade', 0, 1, 0.05, el.opacity == null ? 1 : el.opacity)}
        </div>`;

      if (el.type === 'text') {
        html += `<div class="prop-section">Dados e tipografia</div>
          <label class="field"><span>Campo</span>
            <select data-prop="field">${fieldList().map(f => `<option value="${esc(f.id)}" ${el.field === f.id ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select>
          </label>`;
        if (el.field === 'static') {
          html += `<label class="field"><span>Texto fixo *</span><input data-prop="text" maxlength="200" value="${esc(el.text || '')}" autocomplete="off"></label>`;
        } else {
          html += `<label class="field"><span>Prefixo</span><input data-prop="prefix" maxlength="40" value="${esc(el.prefix || '')}" placeholder="Ex.: LOTE " autocomplete="off"><small>O valor vem automaticamente do produto/palete; o prefixo aparece antes.</small></label>`;
        }
        html += `<div class="field-grid two tight">
            ${selectField('font_family', 'Fonte', el.font_family || (el.mono ? 'mono' : 'sans'), FONT_OPTIONS)}
            ${numField('font_size', 'Tamanho (mm)', 1, 50, 0.2, el.font_size)}
            ${numField('line_height', 'Altura da linha', 0.8, 3, 0.05, el.line_height == null ? 1.18 : el.line_height)}
            ${numField('letter_spacing', 'Entre letras (mm)', -2, 5, 0.1, el.letter_spacing || 0)}
            ${numField('padding', 'Margem interna (mm)', 0, 20, 0.5, el.padding || 0)}
            ${selectField('align', 'Alinhamento', el.align || 'left', [['left', 'Esquerda'], ['center', 'Centro'], ['right', 'Direita']])}
            ${selectField('valign', 'Vertical', el.valign || 'top', [['top', 'Topo'], ['middle', 'Meio'], ['bottom', 'Base']])}
          </div>
          <div class="check-grid">
            ${checkField('bold', 'Negrito', el.bold)}
            ${checkField('italic', 'Itálico', el.italic)}
            ${checkField('underline', 'Sublinhado', el.underline)}
            ${checkField('uppercase', 'Maiúsculas', el.uppercase)}
          </div>
          <div class="field-grid two tight">
            ${colorField('color', 'Cor do texto', el.color || '#000000')}
            ${checkField('backgroundOn', 'Fundo', !!el.background)}
          </div>
          <label class="field"><span>Cor de fundo</span><input type="color" data-prop="background" value="${esc(el.background || '#FFFFFF')}" ${el.background ? '' : 'disabled'}></label>`;
      } else if (el.type === 'barcode') {
        html += `<div class="prop-section">Código de barras</div>
          ${selectField('field', 'Campo codificado', el.field || 'pallet_code', BARCODE_FIELD_OPTIONS)}
          <p class="hint">${icon('tag', 14)} Code 39 (A–Z, 0–9 e símbolos simples). Use o código do palete ou o código de barras cadastrado no produto.</p>
          <div class="field-grid two tight">
            ${numField('text_size', 'Texto legível (mm)', 1, 8, 0.2, el.text_size || 2.6)}
            ${colorField('color', 'Cor das barras', el.color || '#000000')}
          </div>
          ${checkField('show_text', 'Mostrar valor abaixo das barras', el.show_text)}
          <div class="field-grid two tight">
            ${checkField('backgroundOn', 'Fundo', !!el.background)}
            <label class="field"><span>Cor de fundo</span><input type="color" data-prop="background" value="${esc(el.background || '#FFFFFF')}" ${el.background ? '' : 'disabled'}></label>
          </div>`;
      } else {
        html += `<div class="prop-section">Caixa e moldura</div>
          <div class="check-grid">
            ${checkField('border', 'Borda', el.border !== false)}
            ${checkField('fillOn', 'Preenchimento', !!el.fill)}
          </div>
          <div class="field-grid two tight">
            ${numField('border_width', 'Espessura (mm)', 0, 5, 0.05, el.border_width == null ? 0.35 : el.border_width)}
            ${selectField('border_style', 'Estilo da borda', el.border_style || 'solid', [['solid', 'Sólida'], ['dashed', 'Tracejada'], ['dotted', 'Pontilhada']])}
            ${colorField('border_color', 'Cor da borda', el.border_color || '#000000')}
            ${numField('radius', 'Arredondamento (mm)', 0, 50, 0.5, el.radius || 0)}
          </div>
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
      paintHistory();
    }

    function selectElement(id) {
      if (selectedId === id) return;
      selectedId = id;
      paintElList();
      paintProps();
      paintPreview();
    }

    function syncPropInputs(el) {
      for (const prop of ['x', 'y', 'w', 'h', 'rotation', 'opacity']) {
        const input = propBody.querySelector(`[data-prop="${prop}"]`);
        if (input && document.activeElement !== input) {
          input.value = prop === 'h' && el.type === 'text' && !(Number(el.h) > 0) ? 0 : (el[prop] ?? 0);
        }
      }
    }
    function updateListMeta(el) {
      const small = elList.querySelector(`[data-el-pick="${CSS.escape(el.id)}"] small`);
      if (small) small.textContent = elementDims(el);
    }

    function addElement(type) {
      const W = Number(tpl.width_mm) || 100;
      const H = Number(tpl.height_mm) || 50;
      const id = `${type}-${Math.random().toString(36).slice(2, 7)}`;
      let el;
      if (type === 'barcode') {
        el = {
          id, type: 'barcode', field: 'pallet_code', x: 4, y: Math.max(0, H - 18),
          w: clamp(54, 10, W - 8), h: clamp(12, 6, H - 2),
          rotation: 0, opacity: 1, color: '#000000', background: '', show_text: false, text_size: 2.6
        };
      } else if (type === 'box') {
        el = {
          id, type: 'box', x: 1, y: 1, w: Math.max(4, W - 2), h: Math.max(4, H - 2),
          border: true, fill: '', border_width: 0.35, border_color: '#000000', border_style: 'solid',
          radius: 0, rotation: 0, opacity: 1
        };
      } else {
        el = {
          id, type: 'text', field: 'static', text: 'Novo texto', prefix: '', x: 4, y: 4,
          w: clamp(60, 10, W - 8), font_size: 3.2, font_family: 'sans', bold: false, italic: false,
          underline: false, uppercase: false, align: 'left', valign: 'top', mono: false,
          color: '#000000', background: '', line_height: 1.18, letter_spacing: 0, padding: 0,
          h: 0, rotation: 0, opacity: 1
        };
      }
      const atBottom = tpl.elements.some(e => e.type === 'box');
      if (atBottom) {
        const lastBoxIdx = tpl.elements.map(e => e.type).lastIndexOf('box');
        tpl.elements.splice(lastBoxIdx, 0, el);
      } else {
        tpl.elements.push(el);
      }
      selectedId = id;
      markDirty();
      recordNow();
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
      recordNow();
      paintMeta();
      paintElList();
      paintProps();
      paintPreview();
    }

    function duplicateElement() {
      const el = currentEl();
      if (!el) return;
      const W = Number(tpl.width_mm);
      const H = Number(tpl.height_mm);
      const copy = clone(el);
      copy.id = `${el.type}-${Math.random().toString(36).slice(2, 7)}`;
      const h = elHeight(el);
      copy.x = round1(clamp(Number(el.x) + 2, 0, Math.max(0, W - Number(el.w))));
      copy.y = round1(clamp(Number(el.y) + 2, 0, Math.max(0, H - h)));
      tpl.elements.push(copy);
      selectedId = copy.id;
      markDirty();
      recordNow();
      paintAll();
    }

    function alignElement(mode) {
      const el = currentEl();
      if (!el) return;
      const W = Number(tpl.width_mm);
      const H = Number(tpl.height_mm);
      const h = elHeight(el);
      if (mode === 'left') el.x = 0;
      else if (mode === 'hcenter') el.x = round1(Math.max(0, (W - Number(el.w)) / 2));
      else if (mode === 'right') el.x = round1(Math.max(0, W - Number(el.w)));
      else if (mode === 'top') el.y = 0;
      else if (mode === 'vcenter') el.y = round1(Math.max(0, (H - h) / 2));
      else if (mode === 'bottom') el.y = round1(Math.max(0, H - h));
      markDirty();
      recordNow();
      paintElList();
      paintProps();
      paintPreview();
    }

    function layerElement(mode) {
      const el = currentEl();
      if (!el) return;
      const idx = tpl.elements.indexOf(el);
      if (idx < 0) return;
      let target = idx;
      if (mode === 'front') target = tpl.elements.length - 1;
      else if (mode === 'back') target = 0;
      else if (mode === 'up') target = Math.min(tpl.elements.length - 1, idx + 1);
      else if (mode === 'down') target = Math.max(0, idx - 1);
      if (target === idx) return;
      tpl.elements.splice(idx, 1);
      tpl.elements.splice(target, 0, el);
      markDirty();
      recordNow();
      paintElList();
      paintPreview();
    }

    function reorderElement(dragId, targetId, aboveTarget) {
      if (!dragId || !targetId || dragId === targetId) return;
      const from = tpl.elements.findIndex(e => e.id === dragId);
      if (from < 0) return;
      const [el] = tpl.elements.splice(from, 1);
      const tIdx = tpl.elements.findIndex(e => e.id === targetId);
      if (tIdx < 0) { tpl.elements.splice(from, 0, el); return; }
      tpl.elements.splice(aboveTarget ? tIdx + 1 : tIdx, 0, el);
      markDirty();
      recordNow();
      paintElList();
      paintPreview();
    }

    function applyProp(prop, raw, isCheck) {
      const el = currentEl();
      if (!el) return;
      const W = Number(tpl.width_mm);
      const H = Number(tpl.height_mm);
      if (prop === 'fillOn' || prop === 'backgroundOn') {
        const key = prop === 'fillOn' ? 'fill' : 'background';
        el[key] = isCheck ? (el[key] || '#FFFFFF') : '';
        markDirty();
        recordSoon();
        paintProps();
        paintPreview();
        return;
      }
      if (NUM_LIMITS[prop]) {
        if ((raw === '' || raw == null) && prop === 'h' && el.type === 'text') {
          el.h = 0;
          markDirty();
          recordSoon();
          paintElList();
          paintPreview();
          return;
        }
        let v = Number(raw);
        if (raw === '' || !Number.isFinite(v)) return;
        let [min, max] = NUM_LIMITS[prop];
        if (prop === 'x' || prop === 'w') max = W;
        if (prop === 'y' || prop === 'h') max = H;
        if (prop === 'h' && el.type === 'text') {
          if (v <= 0) {
            el.h = 0;
            markDirty();
            recordSoon();
            paintElList();
            paintPreview();
            return;
          }
          min = 1;
        }
        v = clamp(v, min, max);
        if (prop === 'opacity' || prop === 'line_height') v = round2(v);
        else v = round1(v);
        el[prop] = v;
        markDirty();
        recordSoon();
        paintMeta();
        paintElList();
        paintPreview();
        return;
      }
      if (prop === 'field') {
        el.field = raw;
        if (el.type === 'text' && raw === 'static' && !String(el.text || '').trim()) el.text = 'Texto';
        markDirty();
        recordSoon();
        paintProps();
        paintElList();
        paintPreview();
        return;
      }
      if (prop === 'text') el.text = String(raw);
      else if (prop === 'prefix') el.prefix = String(raw);
      else if (prop === 'align') el.align = raw;
      else if (prop === 'valign') el.valign = raw;
      else if (prop === 'font_family') { el.font_family = raw; el.mono = raw === 'mono'; }
      else if (prop === 'color' || prop === 'background' || prop === 'fill' || prop === 'border_color') {
        const c = /^#[0-9a-fA-F]{6}$/.test(String(raw)) ? String(raw).toUpperCase() : '';
        if (c || prop === 'background' || prop === 'fill') el[prop] = c;
      } else if (prop === 'border_style') el.border_style = raw;
      else if (['bold', 'italic', 'underline', 'uppercase', 'mono', 'border', 'show_text'].includes(prop)) el[prop] = !!isCheck;
      else return;
      markDirty();
      recordSoon();
      paintMeta();
      if (prop === 'text' || prop === 'prefix' || prop === 'color') {
        if (prop !== 'color') paintElList();
        paintPreview();
      } else {
        paintProps();
        paintElList();
        paintPreview();
      }
    }

    /* ---------- drag e redimensionamento na pré-visualização ---------- */
    let drag = null;
    let resize = null;

    const snapValue = v => (snapMM > 0 ? Math.round(v / snapMM) * snapMM : v);

    function onPointerMove(ev) {
      if (drag) {
        const el = tpl.elements.find(x => x.id === drag.id);
        if (!el) { onPointerEnd(); return; }
        const dx = (ev.clientX - drag.startX) / (PX_PER_MM * drag.scale);
        const dy = (ev.clientY - drag.startY) / (PX_PER_MM * drag.scale);
        if (Math.abs(ev.clientX - drag.startX) + Math.abs(ev.clientY - drag.startY) > 3) drag.moved = true;
        let nx = drag.origX + dx;
        let ny = drag.origY + dy;
        if (snapMM > 0) { nx = snapValue(nx); ny = snapValue(ny); }
        const maxX = Math.max(0, Number(tpl.width_mm) - Number(el.w || 0));
        const maxY = Math.max(0, Number(tpl.height_mm) - elHeight(el));
        el.x = clamp(round1(nx), 0, maxX);
        el.y = clamp(round1(ny), 0, maxY);
        markDirty();
        paintMeta();
        paintPreview();
        syncPropInputs(el);
        updateListMeta(el);
        return;
      }
      if (resize) {
        const el = tpl.elements.find(x => x.id === resize.id);
        if (!el) { onPointerEnd(); return; }
        const dx = (ev.clientX - resize.startX) / (PX_PER_MM * resize.scale);
        const dy = (ev.clientY - resize.startY) / (PX_PER_MM * resize.scale);
        if (Math.abs(ev.clientX - resize.startX) + Math.abs(ev.clientY - resize.startY) > 3) resize.moved = true;
        const W = Number(tpl.width_mm);
        const H = Number(tpl.height_mm);
        const dir = resize.dir;
        const right = resize.origX + resize.origW;
        const bottom = resize.origY + resize.startH;
        let x = resize.origX;
        let y = resize.origY;
        let w = resize.origW;
        let h = resize.startH;
        if (dir.includes('e')) {
          let nw = resize.origW + dx;
          if (snapMM > 0) nw = snapValue(nw);
          w = clamp(round1(nw), 2, W - resize.origX);
        }
        if (dir.includes('w')) {
          let nx = resize.origX + dx;
          if (snapMM > 0) nx = snapValue(nx);
          nx = clamp(round1(nx), 0, right - 2);
          x = nx;
          w = round1(right - nx);
        }
        if (dir.includes('s') || dir.includes('n')) {
          let nh = (resize.hadH ? resize.origH : resize.startH) + (dir.includes('s') ? dy : -dy);
          if (snapMM > 0) nh = snapValue(nh);
          if (dir.includes('s')) {
            h = clamp(round1(nh), 2, H - resize.origY);
          } else {
            let ny = resize.origY + dy;
            if (snapMM > 0) ny = snapValue(ny);
            ny = clamp(round1(ny), 0, bottom - 2);
            y = ny;
            h = round1(bottom - ny);
          }
          resize.hTouched = true;
        }
        el.x = round1(x);
        el.y = round1(y);
        el.w = round1(w);
        if (el.type === 'text') {
          if (resize.hadH) el.h = round1(h);
          else if (resize.hTouched) el.h = round1(Math.max(2, h));
        } else {
          el.h = round1(h);
        }
        markDirty();
        paintMeta();
        paintPreview();
        syncPropInputs(el);
        updateListMeta(el);
      }
    }
    function onPointerEnd() {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      const moved = (drag && drag.moved) || (resize && resize.moved);
      drag = null;
      resize = null;
      if (moved) {
        recordNow();
        paintElList();
        paintProps();
        paintPreview();
      }
    }
    stage.addEventListener('pointerdown', (e) => {
      const node = e.target.closest('[data-el-id]');
      if (!node) return;
      const el = tpl.elements.find(x => x.id === node.dataset.elId);
      if (!el) return;
      e.preventDefault();
      selectElement(el.id);
      const handle = e.target.closest('[data-handle]');
      if (handle) {
        resize = {
          id: el.id, dir: handle.dataset.handle,
          startX: e.clientX, startY: e.clientY,
          origX: Number(el.x), origY: Number(el.y), origW: Number(el.w),
          hadH: el.type !== 'text' || Number(el.h) > 0,
          origH: Number(el.h || 0), startH: elHeight(el),
          scale: currentScale, moved: false, hTouched: false
        };
      } else {
        drag = {
          id: el.id, startX: e.clientX, startY: e.clientY,
          origX: Number(el.x), origY: Number(el.y),
          scale: currentScale, moved: false
        };
      }
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerEnd);
      window.addEventListener('pointercancel', onPointerEnd);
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
      else applyProp(t.dataset.prop, t.value, false);
    });
    propBody.addEventListener('click', (e) => {
      const align = e.target.closest('[data-align-el]');
      if (align) { alignElement(align.dataset.alignEl); return; }
      const layer = e.target.closest('[data-layer]');
      if (layer) { layerElement(layer.dataset.layer); return; }
      const act = e.target.closest('[data-act]');
      if (act) {
        if (act.dataset.act === 'duplicate') duplicateElement();
        else if (act.dataset.act === 'delete-el') { const el = currentEl(); if (el) removeElement(el.id); }
      }
    });

    /* ---------- reordenar elementos por drag ---------- */
    elList.addEventListener('dragstart', (e) => {
      const grip = e.target.closest('[data-drag-el]');
      if (!grip) return;
      draggingId = grip.dataset.dragEl;
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', draggingId); } catch { /* ignore */ }
      const row = grip.closest('[data-el-row]');
      if (row) row.classList.add('dragging');
    });
    elList.addEventListener('dragend', () => {
      draggingId = null;
      elList.querySelectorAll('.el-item').forEach(n => n.classList.remove('dragging', 'drop-before', 'drop-after'));
    });
    elList.addEventListener('dragover', (e) => {
      if (!draggingId) return;
      const row = e.target.closest('[data-el-row]');
      if (!row) return;
      e.preventDefault();
      const rect = row.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      elList.querySelectorAll('.el-item').forEach(n => {
        if (n !== row) n.classList.remove('drop-before', 'drop-after');
      });
      row.classList.toggle('drop-before', before);
      row.classList.toggle('drop-after', !before);
    });
    elList.addEventListener('drop', (e) => {
      if (!draggingId) return;
      const row = e.target.closest('[data-el-row]');
      if (!row) return;
      e.preventDefault();
      const rect = row.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      const dragId = draggingId;
      draggingId = null;
      elList.querySelectorAll('.el-item').forEach(n => n.classList.remove('dragging', 'drop-before', 'drop-after'));
      reorderElement(dragId, row.dataset.elRow, before);
    });

    /* ---------- modelo ---------- */
    nameInput.addEventListener('input', () => {
      tpl.name = nameInput.value;
      markDirty();
      recordSoon();
      paintMeta();
    });
    function clampElementsToLabel() {
      const W = Number(tpl.width_mm);
      const H = Number(tpl.height_mm);
      for (const el of tpl.elements) {
        el.w = round1(clamp(Number(el.w) || 1, 1, W));
        el.x = round1(clamp(Number(el.x) || 0, 0, Math.max(0, W - el.w)));
        if (el.type === 'text') {
          if (Number(el.h) > 0) el.h = round1(clamp(Number(el.h), 1, H));
        } else {
          el.h = round1(clamp(Number(el.h) || 1, 1, H));
        }
        el.y = round1(clamp(Number(el.y) || 0, 0, Math.max(0, H - elHeight(el))));
      }
    }
    const applyDim = (which, input, raw, commit) => {
      let v = Number(raw);
      if (!Number.isFinite(v)) return;
      const min = which === 'w' ? 20 : 15;
      const max = 300;
      if (!commit && (v < min || v > max)) return;
      v = clamp(round1(v), min, max);
      if (commit) input.value = v;
      if (which === 'w') tpl.width_mm = v; else tpl.height_mm = v;
      clampElementsToLabel();
      markDirty();
      recordSoon();
      paintMeta();
      paintElList();
      paintProps();
      paintPreview();
    };
    wInput.addEventListener('input', () => applyDim('w', wInput, wInput.value, false));
    wInput.addEventListener('change', () => applyDim('w', wInput, wInput.value, true));
    hInput.addEventListener('input', () => applyDim('h', hInput, hInput.value, false));
    hInput.addEventListener('change', () => applyDim('h', hInput, hInput.value, true));
    defInput.addEventListener('change', () => {
      tpl.is_default = defInput.checked;
      markDirty();
      recordSoon();
      paintMeta();
    });

    previewSel.addEventListener('change', () => {
      previewKey = previewSel.value;
      paintPreview();
    });
    snapSel.addEventListener('change', () => {
      snapMM = Number(snapSel.value) || 0;
      paintPreview();
    });
    zoomSel.addEventListener('change', () => {
      zoomMode = zoomSel.value === 'fit' ? 'fit' : Number(zoomSel.value);
      paintPreview();
    });

    /* ---------- undo / redo ---------- */
    function applyHistory(idx) {
      histIndex = idx;
      tpl = JSON.parse(history[histIndex]);
      if (selectedId && !tpl.elements.some(e => e.id === selectedId)) selectedId = null;
      dirty = histIndex > 0;
      syncModelInputs();
      paintAll();
    }
    function undo() {
      if (histTimer) { clearTimeout(histTimer); histTimer = null; recordNow(); }
      if (histIndex <= 0) return;
      applyHistory(histIndex - 1);
    }
    function redo() {
      if (histTimer) { clearTimeout(histTimer); histTimer = null; recordNow(); }
      if (histIndex >= history.length - 1) return;
      applyHistory(histIndex + 1);
    }

    /* ---------- atalhos de teclado ---------- */
    function onKeydown(e) {
      if (!rEl.isConnected) return;
      if (e.target.closest('input, select, textarea, [contenteditable="true"]')) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = String(e.key || '').toLowerCase();
      if (mod && key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && key === 'y') { e.preventDefault(); redo(); return; }
      if (mod && key === 'd') { e.preventDefault(); duplicateElement(); return; }
      if (!selectedId) return;
      if (e.key === 'Escape') { e.preventDefault(); selectElement(null); return; }
      const el = currentEl();
      if (!el) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        removeElement(el.id);
        return;
      }
      if (!e.key.startsWith('Arrow')) return;
      e.preventDefault();
      const step = e.shiftKey ? 5 : (snapMM > 0 ? snapMM : 1);
      const W = Number(tpl.width_mm);
      const H = Number(tpl.height_mm);
      if (e.key === 'ArrowLeft') el.x = round1(clamp(Number(el.x) - step, 0, Math.max(0, W - Number(el.w))));
      if (e.key === 'ArrowRight') el.x = round1(clamp(Number(el.x) + step, 0, Math.max(0, W - Number(el.w))));
      if (e.key === 'ArrowUp') el.y = round1(clamp(Number(el.y) - step, 0, Math.max(0, H - elHeight(el))));
      if (e.key === 'ArrowDown') el.y = round1(clamp(Number(el.y) + step, 0, Math.max(0, H - elHeight(el))));
      markDirty();
      recordSoon();
      paintPreview();
      syncPropInputs(el);
      updateListMeta(el);
    }
    window.addEventListener('keydown', onKeydown, on);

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
        openPrintPreview({ template: clone(tpl), pallets: [previewData()], title: `Teste · ${tpl.name}` });
      } catch (err) {
        toast(err.message, 'error');
      }
    }

    r.addEventListener('click', async (e) => {
      if (e.target.closest('#btnSaveTpl')) return doSave();
      if (e.target.closest('#btnDelTpl')) return doDelete();
      if (e.target.closest('#btnPrintTpl')) return doPrint();
      if (e.target.closest('#btnUndo')) { undo(); return; }
      if (e.target.closest('#btnRedo')) { redo(); return; }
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
      if (histTimer) clearTimeout(histTimer);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  });
}
