const roleLabels = {
  super_admin: 'Super admin',
  admin: 'Admin',
  support: 'Support',
  staff: 'Équipe',
  client: 'Client',
  business_admin: 'Commerçant',
  courier: 'Coursier',
  driver: 'Livreur',
};

export async function mountUsers(root, { request, esc, isCurrent, canManage = false }) {
  let rows = [];
  let filter = 'all';
  let query = '';
  let busy = false;

  root.innerHTML = `<div class="users-board">
    <header class="applications-heading"><h1>Utilisateurs inscrits</h1>
      <p>Nom, e-mail, rôle et statut de tous les comptes. ${canManage ? 'Vous pouvez suspendre ou réactiver un compte.' : 'Lecture seule.'}</p></header>
    <div class="applications-tabs" aria-label="Filtre par statut">
      <button type="button" data-filter="all">Tous</button>
      <button type="button" data-filter="active">Actifs</button>
      <button type="button" data-filter="inactive">Suspendus</button>
    </div>
    <div class="panel" style="margin-bottom:12px"><div class="panel-body">
      <label>Rechercher par nom ou e-mail<input id="user-search" type="search" maxlength="100" placeholder="Nom ou e-mail" /></label>
    </div></div>
    <div class="panel"><header class="panel-header"><h2>Comptes</h2><span class="quiet" data-count></span></header>
      <div class="panel-body" data-list><p class="empty">Chargement…</p></div>
    </div>
    <p class="notice" role="status" data-notice></p>
  </div>`;

  const list = root.querySelector('[data-list]');
  const count = root.querySelector('[data-count]');
  const noticeEl = root.querySelector('[data-notice]');
  const tabs = [...root.querySelectorAll('[data-filter]')];
  const searchInput = root.querySelector('#user-search');

  function notify(message, error = false) {
    if (!noticeEl) return;
    noticeEl.textContent = message;
    noticeEl.classList.toggle('error', error);
  }

  function roleLabel(role) {
    return roleLabels[role] || role || '—';
  }

  function filtered() {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (filter === 'active' && !row.isActive) return false;
      if (filter === 'inactive' && row.isActive) return false;
      if (q) {
        const hay = `${row.fullName || ''} ${row.email || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function render() {
    tabs.forEach((tab) =>
      tab.setAttribute('aria-pressed', String(tab.dataset.filter === filter)),
    );
    const visible = filtered();
    count.textContent = visible.length;
    if (!visible.length) {
      list.innerHTML = '<p class="empty">Aucun utilisateur.</p>';
      return;
    }
    list.innerHTML = visible
      .map((row) => {
        const active = row.isActive !== false;
        const actionBtn = canManage
          ? `<button type="button" class="btn ${active ? 'secondary' : ''} small" data-toggle="${esc(row.id)}" data-active="${active ? 'yes' : 'no'}">${active ? 'Suspendre' : 'Réactiver'}</button>`
          : '';
        return `<div class="row" style="align-items:center;gap:12px">
          <div style="flex:1;min-width:0">
            <p style="margin:0"><strong>${esc(row.fullName || '—')}</strong></p>
            <small>${esc(row.email || '—')} · ${esc(roleLabel(row.role))} · ${active ? 'Actif' : 'Suspendu'}</small>
          </div>
          ${actionBtn}
        </div>`;
      })
      .join('');

    list.querySelectorAll('[data-toggle]').forEach((btn) => {
      btn.onclick = async () => {
        if (busy) return;
        busy = true;
        btn.disabled = true;
        const id = btn.dataset.toggle;
        const currentlyActive = btn.dataset.active === 'yes';
        try {
          await request('/users/' + encodeURIComponent(id) + '/status', {
            method: 'PATCH',
            body: { isActive: !currentlyActive },
          });
          const target = rows.find((r) => r.id === id);
          if (target) target.isActive = !currentlyActive;
          render();
          notify(currentlyActive ? 'Compte suspendu.' : 'Compte réactivé.');
        } catch (error) {
          notify(error.message, true);
        } finally {
          busy = false;
          btn.disabled = false;
        }
      };
    });
  }

  try {
    rows = await request('/users?limit=1000');
    if (Array.isArray(rows)) rows = rows;
    else if (rows && Array.isArray(rows.items)) rows = rows.items;
    else rows = [];
    if (!isCurrent()) return;
    render();
  } catch (error) {
    if (!isCurrent()) return;
    list.innerHTML = `<p class="notice error" role="alert">${esc(error.message)}</p>`;
  }

  tabs.forEach((tab) => {
    tab.onclick = () => {
      filter = tab.dataset.filter;
      render();
    };
  });
  if (searchInput) {
    searchInput.oninput = () => {
      query = searchInput.value;
      render();
    };
  }
}
