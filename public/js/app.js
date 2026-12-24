import { get, post } from './api.js';
import { state, setSession, clearSession, can } from './store.js';
import { icon, esc, toast, setBusy } from './ui.js';

import * as dashboard from './pages/dashboard.js';
import * as recebimento from './pages/recebimento.js';
import * as paletes from './pages/paletes.js';
import * as movimentacao from './pages/movimentacao.js';
import * as picking from './pages/picking.js';
import * as estrutura from './pages/estrutura.js';
import * as produtos from './pages/produtos.js';
import * as mapa from './pages/mapa.js';
import * as relatorios from './pages/relatorios.js';
import * as etiquetas from './pages/etiquetas.js';
import * as usuarios from './pages/usuarios.js';
import * as configuracoes from './pages/configuracoes.js';

const PAGES = [
  { id: 'dashboard', title: 'Visão geral', icon: 'grid', perm: 'dashboard.view', mod: dashboard, group: '' },
  { id: 'recebimento', title: 'Recebimento', icon: 'truck', perm: 'receiving.manage', mod: recebimento, group: 'Operação' },
  { id: 'paletes', title: 'Paletes avulsos', icon: 'layers', perm: 'pallets.manage', mod: paletes, group: 'Operação' },
  { id: 'movimentacao', title: 'Movimentação', icon: 'move', perm: 'movements.manage', mod: movimentacao, group: 'Operação' },
  { id: 'picking', title: 'Picking (FEFO)', icon: 'refresh', perm: 'picking.manage', mod: picking, group: 'Operação' },
  { id: 'estrutura', title: 'Estrutura', icon: 'pin', perm: 'structure.view', mod: estrutura, group: 'Cadastros' },
  { id: 'produtos', title: 'Produtos', icon: 'box', perm: 'products.view', mod: produtos, group: 'Cadastros' },
  { id: 'mapa', title: 'Mapa do armazém', icon: 'map', perm: 'map.view', mod: mapa, group: 'Análise' },
  { id: 'relatorios', title: 'Relatórios', icon: 'chart', perm: 'reports.view', mod: relatorios, group: 'Análise' },
  { id: 'etiquetas', title: 'Etiquetas', icon: 'tag', perm: 'labels.manage', mod: etiquetas, group: 'Sistema' },
  { id: 'usuarios', title: 'Usuários & papéis', icon: 'users', perm: 'users.manage', mod: usuarios, group: 'Sistema' },
  { id: 'configuracoes', title: 'Configurações', icon: 'settings', perm: null, mod: configuracoes, group: 'Sistema' }
];

const app = document.getElementById('app');

function logoSvg(size = 34) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
    <rect x="1" y="1" width="30" height="30" rx="6" fill="#A3B86C"/>
    <path d="M8.5 7.5v10.5a7.5 7.5 0 0 0 15 0V7.5" fill="none" stroke="#141612" stroke-width="4"/>
    <circle cx="24" cy="8" r="2.7" fill="#D96B43"/>
  </svg>`;
}

function allowedPages() {
  return PAGES.filter(p => !p.perm || can(p.perm));
}

function parseRouteName() {
  const raw = location.hash.replace(/^#\/?/, '');
  return raw.split('?')[0].split('/')[0];
}

function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/* ============================================================
   LOGIN
   ============================================================ */
function showLogin(message = '') {
  document.body.dataset.view = 'login';
  document.title = 'Entrar · URDUME WMS';
  app.innerHTML = `
    <main class="login">
      <div class="login-wrap">
        <div class="login-brand">
          ${logoSvg(46)}
          <div class="login-brand-txt">
            <span class="wordmark">URDUME</span>
            <span class="brand-sub">WMS · gestão de armazém</span>
          </div>
        </div>
        <section class="login-card card">
          <h1>Entrar no armazém</h1>
          <p class="muted">Use seu e-mail e senha. A mesma conta funciona no coletor de dados e no desktop.</p>
          <form id="loginForm" class="form" novalidate>
            <div class="form-error" role="alert" ${message ? '' : 'hidden'}>${esc(message)}</div>
            <label class="field"><span>E-mail</span>
              <input name="email" type="email" required autocomplete="username" inputmode="email" autocapitalize="none" spellcheck="false" placeholder="voce@urdume.dev" autofocus>
            </label>
            <label class="field"><span>Senha</span>
              <input name="password" type="password" required autocomplete="current-password" placeholder="Sua senha">
            </label>
            <button class="btn primary wide" type="submit" id="loginBtn">${icon('logout', 17)}Entrar</button>
          </form>
          <p class="login-help muted">Esqueceu a senha? Peça a um administrador para redefini-la em Usuários &amp; papéis.</p>
        </section>
        <p class="login-tag mono">feito à mão · preço de gente</p>
      </div>
    </main>`;

  const form = app.querySelector('#loginForm');
  const errBox = form.querySelector('.form-error');
  const btn = form.querySelector('#loginBtn');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.hidden = true;
    const email = form.elements.email.value.trim().toLowerCase();
    const password = form.elements.password.value;
    if (!email || !password) {
      errBox.textContent = 'Informe e-mail e senha.';
      errBox.hidden = false;
      return;
    }
    setBusy(btn, true, 'Entrando…');
    try {
      const data = await post('/auth/login', { email, password });
      setSession(data);
      showShell();
      handleRoute();
    } catch (err) {
      setBusy(btn, false);
      errBox.textContent = err.message || 'Não foi possível entrar.';
      errBox.hidden = false;
      form.elements.password.select();
    }
  });
}

/* ============================================================
   SHELL
   ============================================================ */
function showShell() {
  document.body.dataset.view = 'app';
  app.innerHTML = `
    <div class="shell" id="shell">
      <aside class="sidebar" id="sidebar" aria-label="Menu lateral">
        <div class="side-brand">
          ${logoSvg(34)}
          <div class="brand-text"><strong>URDUME</strong><small>WMS · armazém</small></div>
          <button class="icon-btn side-close only-mobile" id="sideClose" type="button" aria-label="Fechar menu">${icon('x', 20)}</button>
        </div>
        <nav class="side-nav" id="sideNav" aria-label="Navegação principal"></nav>
        <div class="side-foot">
          <div class="side-user">
            <span class="avatar" aria-hidden="true" id="userInitials"></span>
            <div class="su-txt"><strong id="userName"></strong><small id="userRole"></small></div>
          </div>
          <button class="btn ghost sm wide" type="button" id="logoutBtn">${icon('logout', 15)}Sair</button>
        </div>
      </aside>
      <div class="scrim" id="scrim" hidden></div>
      <div class="main">
        <header class="topbar">
          <button class="icon-btn menu-btn only-mobile" id="menuBtn" type="button" aria-label="Abrir menu" aria-controls="sidebar" aria-expanded="false">${icon('menu', 22)}</button>
          <div class="top-title">
            <span class="top-kicker">URDUME WMS</span>
            <strong id="topTitle">…</strong>
          </div>
          <div class="top-right">
            <button class="icon-btn only-mobile" id="topLogout" type="button" aria-label="Sair" title="Sair">${icon('logout', 20)}</button>
          </div>
        </header>
        <main id="view" class="view" tabindex="-1"></main>
      </div>
    </div>`;

  updateShellUser();
  renderNav();

  const shell = document.getElementById('shell');
  const scrim = document.getElementById('scrim');
  const menuBtn = document.getElementById('menuBtn');
  const sidebar = document.getElementById('sidebar');

  function openDrawer() {
    shell.classList.add('drawer-open');
    scrim.hidden = false;
    menuBtn.setAttribute('aria-expanded', 'true');
    const first = sidebar.querySelector('.nav-link');
    if (first) first.focus();
  }
  function closeDrawer({ restoreFocus = false } = {}) {
    if (!shell.classList.contains('drawer-open')) return;
    shell.classList.remove('drawer-open');
    scrim.hidden = true;
    menuBtn.setAttribute('aria-expanded', 'false');
    if (restoreFocus) menuBtn.focus();
  }
  window.__wmsCloseDrawer = closeDrawer;

  menuBtn.addEventListener('click', () => {
    if (shell.classList.contains('drawer-open')) closeDrawer({ restoreFocus: true });
    else openDrawer();
  });
  scrim.addEventListener('click', () => closeDrawer({ restoreFocus: true }));
  document.getElementById('sideClose').addEventListener('click', () => closeDrawer({ restoreFocus: true }));
  document.getElementById('logoutBtn').addEventListener('click', doLogout);
  document.getElementById('topLogout').addEventListener('click', doLogout);
  sidebar.addEventListener('click', (e) => { if (e.target.closest('.nav-link')) closeDrawer(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && shell.classList.contains('drawer-open')) closeDrawer({ restoreFocus: true });
  });
}

function updateShellUser() {
  const u = state.user;
  if (!u) return;
  const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
  set('userInitials', initials(u.name));
  set('userName', u.name);
  set('userRole', u.role_name);
}

function renderNav() {
  const nav = document.getElementById('sideNav');
  if (!nav) return;
  const pages = allowedPages();
  let html = '';
  let lastGroup = '';
  for (const p of pages) {
    if (p.group && p.group !== lastGroup) {
      html += `<span class="nav-group">${esc(p.group)}</span>`;
      lastGroup = p.group;
    }
    html += `<a class="nav-link" href="#/${p.id}" data-nav="${p.id}">${icon(p.icon, 18)}<span>${esc(p.title)}</span></a>`;
  }
  nav.innerHTML = html || '<p class="muted small">Nenhuma página liberada para o seu papel.</p>';
  const current = parseRouteName();
  setActiveNav(current);
}

function setActiveNav(id) {
  document.querySelectorAll('#sideNav [data-nav]').forEach(a => {
    const on = a.dataset.nav === id;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function renderNoAccess() {
  const view = document.getElementById('view');
  if (!view) return;
  const titleEl = document.getElementById('topTitle');
  if (titleEl) titleEl.textContent = 'Sem acesso';
  view.innerHTML = `<div class="empty">
    <div class="empty-ic">${icon('lock', 26)}</div>
    <h3>Nenhuma página liberada</h3>
    <p>Seu papel (${esc(state.user.role_name)}) ainda não tem permissões para usar o sistema. Peça a um administrador para configurar seu papel em Usuários &amp; papéis.</p>
  </div>`;
}

/* ============================================================
   ROUTER
   ============================================================ */
async function handleRoute() {
  if (!state.user) return;
  const view = document.getElementById('view');
  if (!view) return;
  const pages = allowedPages();
  const name = parseRouteName();
  let page = pages.find(p => p.id === name);

  if (!page) {
    if (!pages.length) { renderNoAccess(); return; }
    const fallback = pages[0].id;
    if (name) toast('Página não encontrada ou sem permissão de acesso.', 'error');
    if (location.hash !== '#/' + fallback) {
      location.replace('#/' + fallback);
      return;
    }
    page = pages[0];
  }

  if (typeof window.__wmsCloseDrawer === 'function') window.__wmsCloseDrawer();

  if (view._pageCleanup) {
    try { view._pageCleanup(); } catch { /* ignore */ }
    view._pageCleanup = null;
  }
  view._pageToken = (view._pageToken || 0) + 1;
  view.innerHTML = '';
  setActiveNav(page.id);
  const titleEl = document.getElementById('topTitle');
  if (titleEl) titleEl.textContent = page.title;
  document.title = `${page.title} · URDUME WMS`;

  try {
    await page.mod.render(view);
  } catch (err) {
    if (err && err.status === 401) return;
    view.innerHTML = `<div class="empty error-state"><div class="empty-ic">${icon('alert', 26)}</div><h3>Algo deu errado</h3><p>${esc(err && err.message || 'Erro ao abrir a página.')}</p></div>`;
  }
}

/* ============================================================
   SESSÃO
   ============================================================ */
async function doLogout() {
  try { await post('/auth/logout'); } catch { /* sessão já pode ter expirado */ }
  clearSession();
  showLogin();
}

function onUnauthorized() {
  if (!state.user) return;
  clearSession();
  showLogin('Sua sessão expirou. Entre novamente.');
}

async function refreshSession() {
  if (!state.user) return;
  let data;
  try {
    data = await get('/auth/me');
  } catch (err) {
    if (err.status === 401) return;
    toast(err.message, 'error');
    return;
  }
  setSession(data);
  showShell();
  handleRoute();
}

/* ============================================================
   BOOT
   ============================================================ */
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const register = () => navigator.serviceWorker.register('/sw.js').catch(() => { /* offline/PWA opcional */ });
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

window.addEventListener('hashchange', () => { if (state.user) handleRoute(); });
window.addEventListener('wms:unauthorized', onUnauthorized);
window.addEventListener('wms:refresh-session', refreshSession);

async function boot() {
  registerSW();
  try {
    const data = await get('/auth/me');
    setSession(data);
    showShell();
    await handleRoute();
  } catch (err) {
    clearSession();
    const offline = err && (err.status === 0 || err.status === undefined);
    showLogin(offline ? 'Não foi possível conectar ao servidor. Verifique a rede e tente novamente.' : '');
  }
}

boot();
