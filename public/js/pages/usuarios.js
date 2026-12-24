import { get, post, put, del } from '../api.js';
import { state } from '../store.js';
import {
  icon, esc, fmtDate, fmtDateTime,
  renderPage, pageHead, emptyState, openModal, confirmDialog, toast, setBusy
} from '../ui.js';

let tab = 'users';
let users = [];
let roles = [];

function roleName(id) {
  const r = roles.find(x => x.id === Number(id));
  return r ? r.name : '—';
}

/* ---------------- user modal ---------------- */
function openUserModal(user) {
  const editing = !!user;
  const self = editing && user.id === state.user.id;
  const formId = 'userForm';
  const roleOpts = roles.map(r => `<option value="${r.id}" ${user && user.role_id === r.id ? 'selected' : ''}>${esc(r.name)}${r.is_system ? ' · acesso total' : ''}</option>`).join('');
  const m = openModal({
    title: editing ? `Editar usuário ${user.name}` : 'Novo usuário',
    subtitle: 'O papel define as permissões; o acesso vale para o coletor e o desktop.',
    body: `<form id="${formId}" class="form" novalidate>
      <div class="form-error" role="alert" hidden></div>
      <div class="field-grid two">
        <label class="field"><span>Nome *</span>
          <input name="name" value="${esc(user ? user.name : '')}" maxlength="100" required autofocus autocomplete="off" placeholder="Nome do operador">
        </label>
        <label class="field"><span>E-mail *</span>
          <input name="email" type="email" value="${esc(user ? user.email : '')}" maxlength="160" required autocomplete="off" placeholder="operador@urdume.dev" class="mono">
        </label>
      </div>
      <div class="field-grid two">
        <label class="field"><span>Papel *</span>
          <select name="role_id" required>${roleOpts}</select>
        </label>
        <label class="field"><span>${editing ? 'Nova senha' : 'Senha *'}</span>
          <input name="password" type="password" minlength="6" maxlength="200" ${editing ? '' : 'required'} autocomplete="new-password" placeholder="${editing ? 'Deixe em branco para manter' : 'Mínimo de 6 caracteres'}">
          <small>${editing ? 'Preencha apenas se quiser redefinir a senha.' : 'Mínimo de 6 caracteres.'}</small>
        </label>
      </div>
      <label class="check"><input type="checkbox" name="active" ${!user || user.active ? 'checked' : ''} ${self ? 'disabled' : ''}><span>Usuário ativo<small>${self ? 'Você não pode desativar a própria conta.' : 'Inativos não conseguem entrar no sistema.'}</small></span></label>
    </form>`,
    footer: `<button class="btn ghost" type="button" data-close>Cancelar</button>
             <button class="btn primary" type="submit" form="${formId}">${editing ? 'Salvar alterações' : 'Criar usuário'}</button>`
  });
  const form = m.root.querySelector('form');
  const errBox = form.querySelector('.form-error');
  const btn = m.footer.querySelector('button[type=submit]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.hidden = true;
    const f = form.elements;
    const payload = {
      name: f.name.value.trim(),
      email: f.email.value.trim().toLowerCase(),
      role_id: Number(f.role_id.value),
      active: self ? true : f.active.checked
    };
    if (!editing || f.password.value) payload.password = f.password.value;
    setBusy(btn, true, 'Salvando…');
    try {
      if (editing) await put('/users/' + user.id, payload);
      else await post('/users', payload);
      m.close(true);
      toast(editing ? 'Usuário atualizado.' : 'Usuário criado.');
      if (self) window.dispatchEvent(new CustomEvent('wms:refresh-session'));
      else render(document.getElementById('view'));
    } catch (err) {
      setBusy(btn, false);
      errBox.textContent = err.message;
      errBox.hidden = false;
    }
  });
}

async function removeUser(user) {
  const ok = await confirmDialog({
    title: 'Excluir usuário',
    message: `Excluir ${user.name} (${user.email})? O acesso é revogado imediatamente; o histórico de movimentações é mantido.`,
    confirmText: 'Excluir usuário', danger: true
  });
  if (!ok) return;
  try {
    await del('/users/' + user.id);
    toast('Usuário excluído.');
    render(document.getElementById('view'));
  } catch (err) { toast(err.message, 'error'); }
}

/* ---------------- role modal ---------------- */
function openRoleModal(role) {
  const editing = !!role;
  const isSystem = editing && role.is_system;
  const current = new Set(isSystem ? state.catalog.map(p => p.key) : (role ? role.permissions : ['dashboard.view']));
  const groups = new Map();
  for (const p of state.catalog) {
    const g = p.group || 'Geral';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(p);
  }
  const permHtml = [...groups.entries()].map(([group, items]) => `
    <fieldset class="perm-group">
      <legend>${esc(group)}</legend>
      ${items.map(p => `<label class="check perm-check">
        <input type="checkbox" name="perm" value="${esc(p.key)}" ${current.has(p.key) ? 'checked' : ''} ${isSystem ? 'disabled' : ''}>
        <span>${esc(p.label)}<small class="mono">${esc(p.key)}</small></span>
      </label>`).join('')}
    </fieldset>`).join('');
  const formId = 'roleForm';
  const m = openModal({
    title: editing ? `Editar papel ${role.name}` : 'Novo papel',
    subtitle: 'Combine permissões para montar o perfil de acesso.',
    size: 'lg',
    body: `<form id="${formId}" class="form" novalidate>
      <div class="form-error" role="alert" hidden></div>
      <div class="field-grid two">
        <label class="field"><span>Nome do papel *</span>
          <input name="name" value="${esc(role ? role.name : '')}" maxlength="60" required autofocus autocomplete="off" placeholder="Ex.: Conferente" ${isSystem ? 'readonly' : ''}>
        </label>
        <label class="field"><span>Descrição</span>
          <input name="description" value="${esc(role ? role.description : '')}" maxlength="240" autocomplete="off" placeholder="O que este papel pode fazer" ${isSystem ? 'readonly' : ''}>
        </label>
      </div>
      ${isSystem ? `<p class="hint">${icon('lock', 14)} O papel Administrador é protegido pelo sistema e possui acesso total (todas as permissões atuais e futuras).</p>` : `
      <div class="perm-head">
        <span class="field-title">Permissões *</span>
        <div class="perm-tools">
          <button class="btn ghost sm" type="button" data-perm-all>Marcar todas</button>
          <button class="btn ghost sm" type="button" data-perm-none>Limpar</button>
        </div>
      </div>
      <div class="perm-grid">${permHtml}</div>`}
    </form>`,
    footer: `<button class="btn ghost" type="button" data-close>Cancelar</button>
             <button class="btn primary" type="submit" form="${formId}">${editing ? 'Salvar alterações' : 'Criar papel'}</button>`
  });
  const form = m.root.querySelector('form');
  const errBox = form.querySelector('.form-error');
  const btn = m.footer.querySelector('button[type=submit]');
  form.addEventListener('click', (e) => {
    if (e.target.closest('[data-perm-all]')) form.querySelectorAll('input[name=perm]').forEach(c => { c.checked = true; });
    if (e.target.closest('[data-perm-none]')) form.querySelectorAll('input[name=perm]').forEach(c => { c.checked = false; });
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.hidden = true;
    const f = form.elements;
    const payload = {
      name: f.name.value.trim(),
      description: f.description.value.trim(),
      permissions: [...form.querySelectorAll('input[name=perm]:checked')].map(c => c.value)
    };
    if (!payload.name) {
      errBox.textContent = 'Informe o nome do papel.';
      errBox.hidden = false;
      return;
    }
    if (!isSystem && !payload.permissions.length) {
      errBox.textContent = 'Selecione pelo menos uma permissão para o papel.';
      errBox.hidden = false;
      return;
    }
    setBusy(btn, true, 'Salvando…');
    try {
      if (editing) await put('/roles/' + role.id, payload);
      else await post('/roles', payload);
      m.close(true);
      toast(editing ? 'Papel atualizado.' : 'Papel criado.');
      window.dispatchEvent(new CustomEvent('wms:refresh-session'));
    } catch (err) {
      setBusy(btn, false);
      errBox.textContent = err.message;
      errBox.hidden = false;
    }
  });
}

async function removeRole(role) {
  const ok = await confirmDialog({
    title: 'Excluir papel',
    message: `Excluir o papel “${role.name}”? Só é possível se nenhum usuário estiver usando este papel.`,
    confirmText: 'Excluir papel', danger: true
  });
  if (!ok) return;
  try {
    await del('/roles/' + role.id);
    toast('Papel excluído.');
    window.dispatchEvent(new CustomEvent('wms:refresh-session'));
  } catch (err) { toast(err.message, 'error'); }
}

/* ---------------- render ---------------- */
export async function render(root) {
  return renderPage(root, async (r, isCurrent) => {
    const [ures, rres] = await Promise.all([get('/users'), get('/roles')]);
    if (!isCurrent()) return;
    users = ures.users || [];
    roles = rres.roles || [];

    const actions = `<button class="btn primary sm" type="button" id="btnNewUser">${icon('plus', 15)}Novo usuário</button>
      <button class="btn ghost sm" type="button" id="btnNewRole">${icon('plus', 15)}Novo papel</button>`;

    r.innerHTML = `
      ${pageHead('Usuários & papéis', 'Quem acessa o sistema e o que cada perfil pode fazer. Permissões valem para o coletor e o desktop.', actions)}
      <div class="tabs" role="tablist" aria-label="Usuários e papéis">
        <button class="tab ${tab === 'users' ? 'on' : ''}" type="button" role="tab" aria-selected="${tab === 'users'}" data-tab="users">Usuários <span class="tab-n">${users.length}</span></button>
        <button class="tab ${tab === 'roles' ? 'on' : ''}" type="button" role="tab" aria-selected="${tab === 'roles'}" data-tab="roles">Papéis <span class="tab-n">${roles.length}</span></button>
      </div>
      <div id="usersPanel"></div>`;

    const panel = r.querySelector('#usersPanel');

    const paintUsers = () => {
      panel.innerHTML = users.length ? `<div class="card table-card"><div class="table-wrap"><table class="table">
        <thead><tr><th>Nome</th><th>E-mail</th><th>Papel</th><th>Situação</th><th>Criado em</th><th class="right">Ações</th></tr></thead>
        <tbody>${users.map(u => {
          const self = u.id === state.user.id;
          return `<tr class="${u.active ? '' : 'row-dim'}">
            <td><strong>${esc(u.name)}</strong>${self ? ' <span class="badge mv-abastecimento">você</span>' : ''}</td>
            <td class="mono small">${esc(u.email)}</td>
            <td><span class="pill on">${esc(u.role_name)}</span>${u.permissions.includes('*') ? '<small class="muted block">acesso total</small>' : ''}</td>
            <td>${u.active ? '<span class="badge st-on">Ativo</span>' : '<span class="badge st-off">Inativo</span>'}</td>
            <td class="mono small">${esc(fmtDate(u.created_at))}</td>
            <td class="right nowrap">
              <button class="icon-btn" type="button" data-act="editUser" data-id="${u.id}" aria-label="Editar usuário ${esc(u.name)}" title="Editar">${icon('edit', 17)}</button>
              ${self ? '' : `<button class="icon-btn danger" type="button" data-act="delUser" data-id="${u.id}" aria-label="Excluir usuário ${esc(u.name)}" title="Excluir">${icon('trash', 17)}</button>`}
            </td>
          </tr>`;
        }).join('')}</tbody>
      </table></div></div>
      <p class="table-note">${icon('users', 13)} ${users.length} usuário(s). ${users.filter(u => u.permissions.includes('*') && u.active).length} administrador(es) ativo(s).</p>`
        : emptyState('users', 'Nenhum usuário', 'Crie o primeiro usuário para liberar o acesso.');
    };

    const paintRoles = () => {
      panel.innerHTML = `<div class="role-grid">${roles.map(role => {
        const sys = role.is_system;
        const n = sys ? state.catalog.length : role.permissions.length;
        const used = Number(role.user_count || 0);
        return `<article class="card role-card ${sys ? 'role-sys' : ''}">
          <div class="role-head">
            <h3>${esc(role.name)}</h3>
            ${sys ? `<span class="badge zone-type">${icon('lock', 11)} Sistema</span>` : `<span class="badge st-on">Personalizado</span>`}
          </div>
          <p class="muted role-desc">${esc(role.description || 'Sem descrição.')}</p>
          <div class="role-metrics">
            <span><strong>${sys ? 'Acesso total' : `${n} permissão(ões)`}</strong>${sys ? `${state.catalog.length} permissões do catálogo` : ''}</span>
            <span><strong>${used}</strong> usuário(s)</span>
          </div>
          ${sys ? '' : `<div class="role-perms">${role.permissions.slice(0, 6).map(p => {
            const cat = state.catalog.find(c => c.key === p);
            return `<span class="pill">${esc(cat ? cat.label : p)}</span>`;
          }).join('')}${role.permissions.length > 6 ? `<span class="pill">+${role.permissions.length - 6}</span>` : ''}</div>`}
          <div class="role-actions">
            <button class="btn ghost sm" type="button" data-act="editRole" data-id="${role.id}">${icon('edit', 14)}${sys ? 'Ver permissões' : 'Editar'}</button>
            ${sys ? '' : `<button class="btn ghost sm danger-text" type="button" data-act="delRole" data-id="${role.id}">${icon('trash', 14)}Excluir</button>`}
          </div>
        </article>`;
      }).join('')}</div>
      <p class="table-note">${icon('key', 13)} ${state.catalog.length} permissões no catálogo. O papel Administrador é protegido e não pode ser excluído; papéis em uso também não.</p>`;
    };

    const paint = () => { if (tab === 'roles') paintRoles(); else paintUsers(); };
    paint();

    const ac = new AbortController();
    r.addEventListener('click', async (e) => {
      if (e.target.closest('#btnNewUser')) return openUserModal(null);
      if (e.target.closest('#btnNewRole')) return openRoleModal(null);
      const tb = e.target.closest('[data-tab]');
      if (tb) {
        tab = tb.dataset.tab;
        r.querySelectorAll('[data-tab]').forEach(b => {
          const on = b.dataset.tab === tab;
          b.classList.toggle('on', on);
          b.setAttribute('aria-selected', String(on));
        });
        paint();
        return;
      }
      const act = e.target.closest('[data-act]');
      if (!act) return;
      const id = Number(act.dataset.id);
      if (act.dataset.act === 'editUser') { const u = users.find(x => x.id === id); if (u) openUserModal(u); return; }
      if (act.dataset.act === 'delUser') { const u = users.find(x => x.id === id); if (u) await removeUser(u); return; }
      if (act.dataset.act === 'editRole') { const role = roles.find(x => x.id === id); if (role) openRoleModal(role); return; }
      if (act.dataset.act === 'delRole') { const role = roles.find(x => x.id === id); if (role) await removeRole(role); return; }
    }, { signal: ac.signal });

    return () => ac.abort();
  });
}
