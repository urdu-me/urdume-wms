import { get, post, put } from '../api.js';
import { state, can } from '../store.js';
import {
  icon, esc, renderPage, pageHead, toast, setBusy
} from '../ui.js';

export async function render(root) {
  return renderPage(root, async (r, isCurrent) => {
    const data = await get('/settings');
    if (!isCurrent()) return;
    const s = data.settings;
    const sys = data.system || {};
    state.settings = s;
    const canManage = can('settings.manage');
    const u = state.user;

    r.innerHTML = `
      ${pageHead('Configurações', 'Parâmetros de criticidade de validade, sua conta e informações do sistema.')}
      <div class="cols-2 settings-cols">
        <section class="card">
          <div class="card-head"><div><h2>Criticidade de validade</h2><p class="muted">Define como o sistema classifica os paletes nos relatórios, no mapa e nas sugestões.</p></div></div>
          ${canManage ? `
          <form id="thresholdForm" class="form" novalidate>
            <div class="form-error" role="alert" hidden></div>
            <div class="field-grid two">
              <label class="field"><span>Crítico até (dias)</span>
                <input name="expiry_critical_days" type="number" inputmode="numeric" min="0" max="3650" step="1" required value="${esc(s.expiry_critical_days)}">
                <small>De 0 até este valor (inclusive), o palete aparece como <span class="badge exp-critico">Crítico</span>.</small>
              </label>
              <label class="field"><span>Atenção até (dias)</span>
                <input name="expiry_warning_days" type="number" inputmode="numeric" min="0" max="3650" step="1" required value="${esc(s.expiry_warning_days)}">
                <small>Acima do crítico até este valor, aparece como <span class="badge exp-atencao">Atenção</span>. Acima disso: <span class="badge exp-ok">OK</span>.</small>
              </label>
            </div>
            <div class="threshold-preview" id="thrPreview"></div>
            <div class="form-actions">
              <button class="btn primary" type="submit" id="thrSave">${icon('check', 16)}Salvar parâmetros</button>
            </div>
          </form>` : `
          <div class="info-grid">
            <div><span>Crítico até</span><strong>${esc(s.expiry_critical_days)} dias</strong></div>
            <div><span>Atenção até</span><strong>${esc(s.expiry_warning_days)} dias</strong></div>
          </div>
          <p class="hint">${icon('lock', 14)} Você não tem permissão para alterar os parâmetros do sistema. Fale com um administrador.</p>`}
        </section>

        <section class="card">
          <div class="card-head"><div><h2>Minha conta</h2><p class="muted">${esc(u.name)} · ${esc(u.email)} · papel ${esc(u.role_name)}</p></div></div>
          <form id="pwdForm" class="form" novalidate>
            <div class="form-error" role="alert" hidden></div>
            <label class="field"><span>Senha atual *</span>
              <input name="current_password" type="password" required autocomplete="current-password">
            </label>
            <div class="field-grid two">
              <label class="field"><span>Nova senha *</span>
                <input name="new_password" type="password" minlength="6" maxlength="200" required autocomplete="new-password" placeholder="Mínimo de 6 caracteres">
              </label>
              <label class="field"><span>Confirmar nova senha *</span>
                <input name="confirm_password" type="password" minlength="6" maxlength="200" required autocomplete="new-password" placeholder="Repita a nova senha">
              </label>
            </div>
            <div class="form-actions">
              <button class="btn primary" type="submit" id="pwdSave">${icon('key', 16)}Alterar senha</button>
            </div>
          </form>
        </section>
      </div>

      <section class="card sys-card">
        <div class="card-head"><div><h2>Sobre o sistema</h2><p class="muted">URDUME WMS · aplicativo web instalável (PWA) para coletor de dados e desktop.</p></div></div>
        <div class="info-grid four">
          <div><span>Aplicação</span><strong>${esc(sys.app || 'URDUME WMS')}</strong></div>
          <div><span>Versão</span><strong class="mono">${esc(sys.version || '0.1.0')}</strong></div>
          <div><span>Sessão</span><strong>${esc(sys.session_hours || 12)} horas</strong></div>
          <div><span>Armazenamento</span><strong>Node 24 · SQLite local</strong></div>
        </div>
        <p class="hint">${icon('download', 14)} Para instalar no coletor ou no desktop, abra o endereço do servidor no navegador e use “Instalar aplicativo” / “Adicionar à tela inicial”. As telas funcionam offline após a primeira visita; o envio de dados exige conexão com o servidor.</p>
      </section>`;

    /* ---------------- thresholds ---------------- */
    const thrForm = r.querySelector('#thresholdForm');
    if (thrForm) {
      const f = thrForm.elements;
      const errBox = thrForm.querySelector('.form-error');
      const save = r.querySelector('#thrSave');
      const preview = r.querySelector('#thrPreview');
      const syncPreview = () => {
        const c = Math.max(0, Number(f.expiry_critical_days.value) || 0);
        const w = Math.max(0, Number(f.expiry_warning_days.value) || 0);
        if (w < c) {
          preview.innerHTML = `${icon('alert', 15)} A janela de atenção (${w} dias) deve ser maior ou igual à crítica (${c} dias).`;
          preview.className = 'threshold-preview bad';
          return;
        }
        preview.innerHTML = `${icon('clock', 15)} <span><span class="badge exp-vencido">Vencido</span> antes de hoje · <span class="badge exp-critico">Crítico</span> de 0 a ${c} dias · <span class="badge exp-atencao">Atenção</span> de ${c + 1} a ${w} dias · <span class="badge exp-ok">OK</span> acima de ${w} dias.</span>`;
        preview.className = 'threshold-preview';
      };
      thrForm.addEventListener('input', syncPreview);
      syncPreview();
      thrForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        const payload = {
          expiry_critical_days: f.expiry_critical_days.value === '' ? '' : Number(f.expiry_critical_days.value),
          expiry_warning_days: f.expiry_warning_days.value === '' ? '' : Number(f.expiry_warning_days.value)
        };
        if (payload.expiry_warning_days < payload.expiry_critical_days) {
          errBox.textContent = 'A janela de atenção deve ser maior ou igual à janela crítica.';
          errBox.hidden = false;
          return;
        }
        setBusy(save, true, 'Salvando…');
        try {
          const res = await put('/settings', payload);
          state.settings = res.settings;
          toast('Parâmetros de criticidade atualizados.');
          render(root);
        } catch (err) {
          setBusy(save, false);
          errBox.textContent = err.message;
          errBox.hidden = false;
        }
      });
    }

    /* ---------------- password ---------------- */
    const pwdForm = r.querySelector('#pwdForm');
    const pf = pwdForm.elements;
    const pErr = pwdForm.querySelector('.form-error');
    const pSave = r.querySelector('#pwdSave');
    pwdForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      pErr.hidden = true;
      const current = pf.current_password.value;
      const next = pf.new_password.value;
      const confirm = pf.confirm_password.value;
      if (!current || !next) {
        pErr.textContent = 'Preencha a senha atual e a nova senha.';
        pErr.hidden = false;
        return;
      }
      if (next.length < 6) {
        pErr.textContent = 'A nova senha deve ter pelo menos 6 caracteres.';
        pErr.hidden = false;
        return;
      }
      if (next !== confirm) {
        pErr.textContent = 'A confirmação não confere com a nova senha.';
        pErr.hidden = false;
        return;
      }
      setBusy(pSave, true, 'Alterando…');
      try {
        await post('/auth/password', { current_password: current, new_password: next });
        pwdForm.reset();
        setBusy(pSave, false);
        toast('Senha alterada com sucesso.');
      } catch (err) {
        setBusy(pSave, false);
        pErr.textContent = err.message;
        pErr.hidden = false;
      }
    });
  });
}
