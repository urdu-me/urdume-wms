import { esc, fmtQty, fmtDate } from './ui.js';
import { code39SVG } from './barcode.js';
import { get } from './api.js';

export const LABEL_FIELD_LABELS = {
  pallet_code: 'Código do palete',
  product_sku: 'SKU do produto',
  product_name: 'Nome do produto',
  batch: 'Lote',
  expiry: 'Validade',
  qty: 'Quantidade',
  location: 'Endereço atual',
  received_at: 'Data de recebimento',
  static: 'Texto fixo'
};

export function palletFieldValue(pallet, field) {
  const p = pallet || {};
  switch (field) {
    case 'pallet_code': return p.code || '';
    case 'product_sku': return p.product_sku || p.sku || '';
    case 'product_name': return p.product_name || p.name || '';
    case 'batch': return p.batch || '—';
    case 'expiry': return p.expiry_date ? fmtDate(p.expiry_date) : '—';
    case 'qty': return fmtQty(p.qty);
    case 'location': return p.location_code || 'AVULSO';
    case 'received_at': return fmtDate(p.received_at);
    case 'static': return '';
    default: return '';
  }
}

export function samplePallet() {
  return {
    code: 'PLT-00042',
    product_sku: 'SKU-001',
    product_name: 'Café torrado 500g',
    batch: 'L-2026-07',
    expiry_date: '2027-03-18',
    qty: 12,
    location_code: 'PUL-R01-02-01',
    received_at: new Date().toISOString()
  };
}

const mm = n => `${Math.round(Number(n || 0) * 100) / 100}mm`;

export function renderLabelElement(el, pallet, opts = {}) {
  const selected = opts.selectedId && opts.selectedId === el.id;
  const cls = 'lbl-el' + (selected ? ' selected' : '') + (opts.interactive ? ' interactive' : '');
  const data = opts.interactive ? ` data-el-id="${esc(el.id)}"` : '';
  const stylePos = `left:${mm(el.x)};top:${mm(el.y)};width:${mm(el.w)};`;
  if (el.type === 'box') {
    return `<div class="${cls} lbl-box${data}" style="${stylePos}height:${mm(el.h)};border:${el.border === false ? 'none' : '0.35mm solid #000'};background:${el.fill || 'transparent'};"></div>`;
  }
  if (el.type === 'barcode') {
    const value = palletFieldValue(pallet, el.field || 'pallet_code');
    return `<div class="${cls} lbl-barcode${data}" style="${stylePos}height:${mm(el.h || 12)};">${code39SVG(value)}</div>`;
  }
  const raw = el.field === 'static' ? '' : palletFieldValue(pallet, el.field);
  const value = el.field === 'static' ? String(el.text || '') : `${el.prefix || ''}${raw}`;
  const font = el.mono ? 'var(--mono)' : 'var(--sans)';
  const align = el.align || 'left';
  const fs = Number(el.font_size || 3);
  const lh = Math.round(fs * 1.18 * 100) / 100;
  return `<div class="${cls} lbl-text${data}" style="${stylePos}font-family:${font};font-size:${mm(fs)};line-height:${mm(lh)};font-weight:${el.bold ? 700 : 400};text-align:${align};white-space:pre-wrap;overflow:hidden;word-break:break-word;">${esc(value)}</div>`;
}

export function renderLabel(template, pallet, opts = {}) {
  const els = Array.isArray(template.elements) ? template.elements : [];
  const inner = els.map(el => renderLabelElement(el, pallet, opts)).join('');
  const scale = opts.scale || 1;
  const transform = scale !== 1 ? `transform:scale(${scale});transform-origin:top left;` : '';
  return `<div class="lbl" data-label-root style="width:${mm(template.width_mm)};height:${mm(template.height_mm)};${transform}">${inner}</div>`;
}

/**
 * Abre a pré-visualização de impressão em lote (rolo térmico ou folha A4).
 */
export function openPrintPreview({ template, pallets, title = 'Impressão de etiquetas' }) {
  if (!template) throw new Error('Nenhum modelo de etiqueta disponível.');
  if (!Array.isArray(pallets) || !pallets.length) throw new Error('Selecione ao menos um palete.');
  const existing = document.querySelector('.print-overlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.className = 'print-overlay';
  overlay.innerHTML = `
    <div class="print-toolbar">
      <div class="print-title">
        <strong>${esc(title)}</strong>
        <span>${pallets.length} etiqueta(s) · ${esc(template.name)} · ${Number(template.width_mm)}×${Number(template.height_mm)} mm</span>
      </div>
      <div class="print-controls">
        <label class="seg-label">Saída
          <select id="printMode">
            <option value="roll">Rolo térmico · 1 por etiqueta</option>
            <option value="a4">Folha A4 · várias por página</option>
          </select>
        </label>
        <button class="btn primary" type="button" id="printGo">${'Imprimir'}</button>
        <button class="btn ghost" type="button" id="printClose">Fechar</button>
      </div>
    </div>
    <div class="print-scroll">
      <div class="print-sheet roll" id="printSheet"></div>
    </div>`;
  document.body.appendChild(overlay);
  const sheet = overlay.querySelector('#printSheet');
  const modeSel = overlay.querySelector('#printMode');

  function renderSheet() {
    sheet.className = 'print-sheet ' + modeSel.value;
    sheet.innerHTML = pallets.map(p => `<div class="lbl-page">${renderLabel(template, p)}</div>`).join('');
  }
  renderSheet();
  modeSel.addEventListener('change', renderSheet);
  overlay.querySelector('#printGo').addEventListener('click', () => window.print());
  overlay.querySelector('#printClose').addEventListener('click', () => overlay.remove());
  document.addEventListener('keydown', function onEsc(e) {
    if (!document.body.contains(overlay)) { document.removeEventListener('keydown', onEsc); return; }
    if (e.key === 'Escape') { overlay.remove(); document.removeEventListener('keydown', onEsc); }
  });
  return { close: () => overlay.remove() };
}

/**
 * Busca o modelo padrão vigente no servidor e abre a pré-visualização de
 * impressão para um palete ou uma lista (impressão em lote).
 */
export async function printPalletLabels(pallets, title = 'Impressão de etiquetas') {
  const list = (Array.isArray(pallets) ? pallets : [pallets]).filter(Boolean);
  if (!list.length) throw new Error('Selecione ao menos um palete.');
  const { templates } = await get('/labels');
  const tpl = (templates || []).find(t => t.is_default) || (templates || [])[0];
  if (!tpl) throw new Error('Nenhum modelo de etiqueta disponível.');
  return openPrintPreview({ template: tpl, pallets: list, title });
}
