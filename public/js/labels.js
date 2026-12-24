import { esc, fmtQty, fmtDate } from './ui.js';
import { code39SVG } from './barcode.js';
import { get } from './api.js';

export const LABEL_FIELD_LABELS = {
  pallet_code: 'Código do palete',
  product_sku: 'SKU do produto',
  product_name: 'Nome do produto',
  product_barcode: 'Código de barras do produto',
  product_description: 'Descrição do produto',
  product_unit: 'Unidade do produto',
  product_weight: 'Peso do produto (kg)',
  batch: 'Lote',
  expiry: 'Validade',
  qty: 'Quantidade',
  location: 'Endereço atual',
  zone: 'Zona / área',
  received_at: 'Data de recebimento',
  static: 'Texto fixo'
};

export function palletFieldValue(pallet, field) {
  const p = pallet || {};
  const prod = p.product || {};
  switch (field) {
    case 'pallet_code': return p.code || '';
    case 'product_sku': return p.product_sku || p.sku || prod.sku || '';
    case 'product_name': return p.product_name || p.name || prod.name || '';
    case 'product_barcode': return p.product_barcode || p.barcode || prod.barcode || '—';
    case 'product_description': return p.product_description || p.description || prod.description || '—';
    case 'product_unit': return p.product_unit || p.unit || prod.unit || '—';
    case 'product_weight': {
      const w = Number(p.product_weight_kg ?? p.weight_kg ?? prod.weight_kg ?? 0);
      return w > 0 ? `${fmtQty(w)} kg` : '—';
    }
    case 'batch': return p.batch || '—';
    case 'expiry': return p.expiry_date ? fmtDate(p.expiry_date) : '—';
    case 'qty': return fmtQty(p.qty);
    case 'location': return p.location_code || 'AVULSO';
    case 'zone': return p.zone_code ? `${p.zone_code}${p.zone_name ? ' · ' + p.zone_name : ''}` : '—';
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
    product_barcode: '7890001000012',
    product_description: 'Café torrado em grãos, pacote 500g',
    product_unit: 'UN',
    product_weight_kg: 10.5,
    batch: 'L-2026-07',
    expiry_date: '2027-03-18',
    qty: 12,
    location_code: 'PUL-R01-02-01',
    zone_code: 'PUL',
    zone_name: 'Pulmão',
    received_at: new Date().toISOString()
  };
}

/**
 * Monta um payload de etiqueta a partir de um produto cadastrado,
 * mantendo os dados de palete do exemplo para pré-visualização.
 */
export function palletFromProduct(product) {
  const p = product || {};
  return {
    ...samplePallet(),
    product_id: p.id,
    product_sku: p.sku || '',
    product_name: p.name || '',
    product_barcode: p.barcode || '',
    product_description: p.description || '',
    product_unit: p.unit || '',
    product_weight_kg: Number(p.weight_kg) || 0
  };
}

const mm = n => `${Math.round(Number(n || 0) * 100) / 100}mm`;

function selectedHandles(opts) {
  if (!opts.interactive || !opts.selectedId) return '';
  return ['nw', 'ne', 'se', 'sw', 'e', 's']
    .map(h => `<span class="lbl-handle h-${h}" data-handle="${h}" aria-hidden="true"></span>`)
    .join('');
}

export function renderLabelElement(el, pallet, opts = {}) {
  const selected = opts.selectedId && opts.selectedId === el.id;
  const cls = 'lbl-el' + (selected ? ' selected' : '') + (opts.interactive ? ' interactive' : '');
  const data = opts.interactive ? ` data-el-id="${esc(el.id)}"` : '';
  const handles = selected ? selectedHandles(opts) : '';
  const stylePos = `left:${mm(el.x)};top:${mm(el.y)};width:${mm(el.w)};`;
  const rot = Number(el.rotation || 0);
  const op = el.opacity == null ? 1 : Number(el.opacity);
  const common = `${rot ? `transform:rotate(${rot}deg);transform-origin:center center;` : ''}${op !== 1 ? `opacity:${Math.max(0, Math.min(1, op))};` : ''}`;

  if (el.type === 'box') {
    const bw = el.border_width == null ? 0.35 : Number(el.border_width);
    const bstyle = el.border_style || 'solid';
    const bcol = el.border_color || '#000000';
    const borderCss = el.border === false ? 'none' : `${mm(bw)} ${bstyle} ${bcol}`;
    const radius = Number(el.radius || 0);
    return `<div class="${cls} lbl-box${data}" style="${stylePos}height:${mm(el.h)};border:${borderCss};${radius ? `border-radius:${mm(radius)};` : ''}background:${el.fill || 'transparent'};${common}">${handles}</div>`;
  }
  if (el.type === 'barcode') {
    const value = palletFieldValue(pallet, el.field || 'pallet_code');
    const showText = !!el.show_text;
    const color = el.color || '#000000';
    const bgCss = el.background ? `background:${el.background};` : '';
    const textHtml = showText
      ? `<span class="lbl-bc-text" style="font-size:${mm(el.text_size || 2.6)};line-height:1.1;text-align:center;font-family:var(--mono);color:${color};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(String(value).toUpperCase())}</span>`
      : '';
    const layout = showText ? 'flex-direction:column;gap:0.4mm;' : '';
    return `<div class="${cls} lbl-barcode${showText ? ' show-text' : ''}${data}" style="${stylePos}height:${mm(el.h || 12)};color:${color};${bgCss}${layout}${common}"><span class="lbl-bc-svg">${code39SVG(value)}</span>${textHtml}${handles}</div>`;
  }
  const raw = el.field === 'static' ? '' : palletFieldValue(pallet, el.field);
  let value = el.field === 'static' ? String(el.text || '') : `${el.prefix || ''}${raw}`;
  if (el.uppercase) value = value.toUpperCase();
  const family = el.font_family || (el.mono ? 'mono' : 'sans');
  const font = family === 'mono' ? 'var(--mono)' : family === 'serif' ? 'Georgia, "Times New Roman", serif' : 'var(--sans)';
  const align = el.align || 'left';
  const fs = Number(el.font_size || 3);
  const lhFactor = el.line_height == null ? 1.18 : Number(el.line_height);
  const lh = Math.round(fs * lhFactor * 100) / 100;
  const pad = Number(el.padding || 0);
  const h = Number(el.h || 0);
  const valign = el.valign || 'top';
  const justify = valign === 'middle' ? 'center' : valign === 'bottom' ? 'flex-end' : 'flex-start';
  const boxCss = h > 0 ? `height:${mm(h)};display:flex;flex-direction:column;justify-content:${justify};` : '';
  const deco = el.underline ? 'text-decoration:underline;' : '';
  const color = el.color || '#000000';
  const bgCss = el.background ? `background:${el.background};` : '';
  const spacing = Number(el.letter_spacing || 0);
  return `<div class="${cls} lbl-text${data}" style="${stylePos}${boxCss}font-family:${font};font-size:${mm(fs)};line-height:${mm(lh)};font-weight:${el.bold ? 700 : 400};font-style:${el.italic ? 'italic' : 'normal'};${deco}text-align:${align};letter-spacing:${mm(spacing)};padding:${mm(pad)};color:${color};${bgCss}white-space:pre-wrap;overflow:hidden;word-break:break-word;${common}"><span style="display:block;width:100%;">${esc(value)}</span>${handles}</div>`;
}

export function renderLabel(template, pallet, opts = {}) {
  const els = Array.isArray(template.elements) ? template.elements : [];
  const inner = els.map(el => renderLabelElement(el, pallet, opts)).join('');
  const scale = opts.scale || 1;
  const transform = scale !== 1 ? `transform:scale(${scale});transform-origin:top left;` : '';
  const handleSize = Math.round((9 / scale) * 100) / 100;
  const handleBorder = Math.round((Math.max(1, 1.25 / scale)) * 100) / 100;
  return `<div class="lbl" data-label-root style="width:${mm(template.width_mm)};height:${mm(template.height_mm)};--lbl-scale:${scale};--lbl-handle:${handleSize}px;--lbl-handle-bw:${handleBorder}px;${transform}">${inner}</div>`;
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
