const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
  box: '<path d="M21 8 12 3 3 8v8l9 5 9-5V8Z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/><path d="m3 17 9 5 9-5" opacity=".5"/>',
  move: '<path d="M5 9 2 12l3 3"/><path d="m9 5 3-3 3 3"/><path d="m15 19-3 3-3-3"/><path d="m19 9 3 3-3 3"/><path d="M2 12h20"/><path d="M12 2v20"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/>',
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z"/><path d="M9 4v14"/><path d="M15 6v14"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 15v3"/><path d="M12 9v9"/><path d="M17 5v13"/>',
  tag: '<path d="M20.6 13.4 12 22l-9-9V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.1-1.55 1.7 1.7 0 0 0-1.88.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.65 8.9a1.7 1.7 0 0 0-.34-1.88l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.88-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.2.6.75 1 1.38 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  check: '<path d="m20 6-11 11-5-5"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="m19 6-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  print: '<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  menu: '<path d="M3 6h18"/><path d="M3 12h18"/><path d="M3 18h18"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  arrowUpRight: '<path d="M7 17 17 7"/><path d="M7 7h10v10"/>',
  truck: '<path d="M10 17h4V5H2v12h3"/><path d="M20 17h2v-3.3L18.7 10H14v7h3"/><circle cx="7.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  filter: '<path d="M22 3H2l8 9.5V19l4 2v-8.5L22 3Z"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>'
};

export function icon(name, size = 18) {
  const path = ICONS[name] || ICONS.box;
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

export function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const QTY_FMT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
export function fmtQty(n) {
  const v = Number(n);
  return Number.isFinite(v) ? QTY_FMT.format(v) : '0';
}

export function fmtDate(value) {
  if (!value) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR');
}

export function fmtDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDaysISO(base, days) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(base || todayISO());
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + Number(days)));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export const EXPIRY_LABELS = {
  vencido: 'Vencido',
  critico: 'Crítico',
  atencao: 'Atenção',
  ok: 'OK',
  sem_validade: 'Sem validade'
};

export function expiryMeta(status, days) {
  let text = EXPIRY_LABELS[status] || status || '—';
  if (status === 'vencido' && days != null) text = `Vencido há ${Math.abs(days)}d`;
  else if (status === 'critico' && days != null) text = days === 0 ? 'Vence hoje' : `Crítico · ${days}d`;
  else if (status === 'atencao' && days != null) text = `Atenção · ${days}d`;
  else if (status === 'ok' && days != null) text = `${days}d`;
  return { status: status || 'sem_validade', text };
}

export function expiryBadge(status, days) {
  const meta = expiryMeta(status, days);
  return `<span class="badge exp-${esc(meta.status)}">${esc(meta.text)}</span>`;
}

export const MOVEMENT_LABELS = {
  alocacao: 'Alocação',
  horizontal: 'Horizontal',
  vertical: 'Vertical',
  horizontal_vertical: 'Horizontal + vertical',
  transferencia: 'Transferência',
  abastecimento: 'Abastecimento FEFO'
};

export function movementTypeBadge(type) {
  return `<span class="badge mv-${esc(type)}">${esc(MOVEMENT_LABELS[type] || type)}</span>`;
}

export const ZONE_TYPE_LABELS = {
  storage: 'Armazenagem / pulmão',
  picking: 'Picking',
  receiving: 'Recebimento',
  shipping: 'Expedição',
  quarantine: 'Avaria / quarentena'
};

export const LOCATION_TYPE_LABELS = {
  pallet: 'Porta-palete',
  picking: 'Face de picking',
  floor: 'Piso',
  staging: 'Staging / doca',
  dock: 'Doca'
};

export function zoneTypeLabel(id) { return ZONE_TYPE_LABELS[id] || id; }
export function locTypeLabel(id) { return LOCATION_TYPE_LABELS[id] || id; }

export function toast(message, type = 'ok') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `${icon(type === 'error' ? 'alert' : type === 'info' ? 'clock' : 'check', 18)}<span>${esc(message)}</span>`;
  root.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 220);
  }, type === 'error' ? 5200 : 3400);
}

let modalSeq = 0;
export function openModal({ title, subtitle = '', body = '', footer = '', size = 'md', onClose, dismissible = true }) {
  const root = document.getElementById('modal-root');
  const id = 'modal-' + (++modalSeq);
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `
    <div class="modal modal-${size}" role="dialog" aria-modal="true" aria-labelledby="${id}-title" tabindex="-1">
      <div class="modal-head">
        <div>
          <h2 id="${id}-title">${esc(title)}</h2>
          ${subtitle ? `<p class="modal-sub">${esc(subtitle)}</p>` : ''}
        </div>
        ${dismissible ? `<button class="icon-btn modal-close" type="button" aria-label="Fechar">${icon('x', 20)}</button>` : ''}
      </div>
      <div class="modal-body">${body}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
    </div>`;
  root.appendChild(wrap);
  const prevFocus = document.activeElement;
  const modalEl = wrap.querySelector('.modal');
  let closed = false;
  let result;
  function close(value) {
    if (closed) return;
    closed = true;
    result = value;
    document.removeEventListener('keydown', onKey);
    wrap.remove();
    if (prevFocus && typeof prevFocus.focus === 'function') {
      try { prevFocus.focus(); } catch { /* ignore */ }
    }
    if (typeof onClose === 'function') onClose(result);
  }
  function onKey(e) {
    if (e.key === 'Escape' && dismissible) { e.preventDefault(); close(); }
    if (e.key === 'Tab') {
      const focusables = wrap.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
      const list = Array.from(focusables).filter(el => !el.disabled && el.offsetParent !== null);
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }
  wrap.addEventListener('mousedown', e => { if (e.target === wrap && dismissible) close(); });
  wrap.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
  const closeBtn = wrap.querySelector('.modal-close');
  if (closeBtn) closeBtn.addEventListener('click', () => close());
  document.addEventListener('keydown', onKey);
  requestAnimationFrame(() => {
    const target = wrap.querySelector('[autofocus]') || wrap.querySelector('.modal-body input:not([type=hidden]), .modal-body select, .modal-body textarea') || modalEl;
    if (target) target.focus();
  });
  return {
    root: wrap,
    modal: modalEl,
    body: wrap.querySelector('.modal-body'),
    footer: wrap.querySelector('.modal-foot'),
    close,
    get result() { return result; }
  };
}

export function confirmDialog({ title, message, confirmText = 'Confirmar', cancelText = 'Cancelar', danger = false }) {
  return new Promise(resolve => {
    let answered = false;
    const m = openModal({
      title,
      size: 'sm',
      body: `<p class="confirm-msg">${esc(message)}</p>`,
      footer: `<button class="btn ghost" type="button" data-act="cancel">${esc(cancelText)}</button>
               <button class="btn ${danger ? 'danger' : 'primary'}" type="button" data-act="ok">${esc(confirmText)}</button>`,
      onClose: () => { if (!answered) resolve(false); }
    });
    m.footer.addEventListener('click', e => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      answered = true;
      const ok = btn.dataset.act === 'ok';
      m.close();
      resolve(ok);
    });
  });
}

export function emptyState(iconName, title, text = '', actionHtml = '') {
  return `<div class="empty">
    <div class="empty-ic">${icon(iconName, 26)}</div>
    <h3>${esc(title)}</h3>
    ${text ? `<p>${esc(text)}</p>` : ''}
    ${actionHtml ? `<div class="empty-action">${actionHtml}</div>` : ''}
  </div>`;
}

export function spinner(text = 'Carregando…') {
  return `<div class="loading"><span class="spinner" aria-hidden="true"></span><span>${esc(text)}</span></div>`;
}

export function errorState(message, retryLabel = 'Tentar novamente') {
  return `<div class="empty error-state">
    <div class="empty-ic">${icon('alert', 26)}</div>
    <h3>Algo deu errado</h3>
    <p>${esc(message || 'Não foi possível carregar os dados.')}</p>
    <div class="empty-action"><button class="btn ghost" type="button" data-retry>${esc(retryLabel)}</button></div>
  </div>`;
}

export function debounce(fn, ms = 250) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function pageHead(title, subtitle, actionsHtml = '') {
  return `<div class="page-head">
    <div>
      <h1>${esc(title)}</h1>
      ${subtitle ? `<p>${esc(subtitle)}</p>` : ''}
    </div>
    ${actionsHtml ? `<div class="page-actions">${actionsHtml}</div>` : ''}
  </div>`;
}

export function statusChip(active, activeText = 'Ativo', inactiveText = 'Inativo') {
  return active
    ? `<span class="badge st-on">${esc(activeText)}</span>`
    : `<span class="badge st-off">${esc(inactiveText)}</span>`;
}

/**
 * Renderiza uma página com estados de carregamento/erro e proteção contra
 * respostas atrasadas (troca de rota durante o carregamento).
 * O `loader` recebe (root, isCurrent) e pode retornar uma função de limpeza.
 */
export async function renderPage(root, loader) {
  if (root._pageCleanup) {
    try { root._pageCleanup(); } catch { /* ignore */ }
    root._pageCleanup = null;
  }
  const token = (root._pageToken = (root._pageToken || 0) + 1);
  const isCurrent = () => root._pageToken === token;
  root.innerHTML = spinner();
  try {
    const cleanup = await loader(root, isCurrent);
    if (!isCurrent()) {
      if (typeof cleanup === 'function') { try { cleanup(); } catch { /* ignore */ } }
      return;
    }
    if (typeof cleanup === 'function') root._pageCleanup = cleanup;
  } catch (err) {
    if (!isCurrent()) return;
    if (err && err.status === 401) return;
    root.innerHTML = errorState(err && err.message);
    const retry = root.querySelector('[data-retry]');
    if (retry) retry.addEventListener('click', () => renderPage(root, loader));
  }
}

export function setBusy(btn, busy, busyText) {
  if (!btn) return;
  if (busy) {
    btn.dataset.label = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner sm" aria-hidden="true"></span>${esc(busyText || 'Aguarde…')}`;
  } else {
    btn.disabled = false;
    if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
  }
}
