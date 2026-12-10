
const statuses = {
  PENDING_APPROVAL: 'Pièces à vérifier', KYC_APPROVED: 'Décision à prendre',
  APPROVED: 'Acceptée', REJECTED: 'Refusée',
};
const documents = { IDENTITY_CARD: 'Pièce d’identité', DRIVER_LICENSE: 'Permis de conduire', VEHICLE_REGISTRATION: 'Carte grise',
  COMPANY_REGISTRATION: 'Justificatif d’immatriculation' };
const documentStatuses = { PENDING: 'À vérifier', APPROVED: 'Validée', REJECTED: 'Refusée' };
const vehicles = { MOTORCYCLE: 'Moto', BICYCLE: 'Vélo', CAR: 'Voiture' };
const pending = status => status === 'PENDING_APPROVAL' || status === 'KYC_APPROVED';
const date = new Intl.DateTimeFormat('fr-BF', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Ouagadougou' });
const format = value => value ? date.format(new Date(value)) : '';

export async function mountApplications(root, { request, esc, isCurrent, agencies = false, canAssign = false }) {
  const base = '/users/applications/' + (agencies ? 'agencies' : 'drivers');
  const pathOf = id => base + '/' + encodeURIComponent(id);
  let rows = await request(base);
  if (!isCurrent()) return;
  let filter = 'pending';
  let selected = null;
  let sequence = 0;
  let busy = false;

  root.innerHTML = `<div class="applications-board">
    <header class="applications-heading"><h1>${agencies ? 'Sociétés de livraison' : 'Candidatures livreurs'}</h1>
      <p>${agencies ? 'Vérifie les dossiers des sociétés avant leur première tournée.' : 'Vérifie les pièces et décide quels livreurs peuvent rejoindre Koliwa.'}</p></header>
    <div class="applications-tabs" aria-label="Statuts des candidatures">
      <button type="button" data-filter="pending">À traiter</button>
      <button type="button" data-filter="APPROVED">Acceptées</button>
      <button type="button" data-filter="REJECTED">Refusées</button>
    </div>
    <div class="applications-grid">
      <section class="applications-queue"><header><h2>Dossiers</h2><span data-count></span></header><div data-queue></div></section>
      <section class="applications-detail" aria-label="Fiche du candidat" data-detail>
        <p class="applications-empty">Choisis un dossier pour consulter les pièces.</p>
      </section>
    </div>
  </div>`;
  const queue = root.querySelector('[data-queue]');
  const detail = root.querySelector('[data-detail]');
  const tabs = [...root.querySelectorAll('[data-filter]')];

  function renderQueue() {
    tabs.forEach(tab => tab.setAttribute('aria-pressed', String(tab.dataset.filter === filter)));
    const visible = rows.filter(row => filter === 'pending' ? pending(row.status) : row.status === filter);
    root.querySelector('[data-count]').textContent = visible.length;
    queue.innerHTML = visible.length ? visible.map(row => `<button type="button" class="applications-item" data-id="${esc(row.id)}" aria-pressed="${row.id === selected}">
      <strong>${esc(row.fullName)}</strong><small>${esc(format(row.createdAt))}</small>
      <span class="applications-tag" data-state="${esc(row.status)}">${esc(statuses[row.status] || row.status)}</span>
    </button>`).join('') : '<p class="applications-empty">Aucun dossier dans cette file.</p>';
  }

  async function open(id) {
    selected = id;
    renderQueue();
    const version = ++sequence;
    detail.innerHTML = '<p class="applications-empty" role="status">Chargement du dossier…</p>';
    try {
      const row = await request(pathOf(id));
      if (!isCurrent() || version !== sequence) return;
      renderDetail(row);
    } catch (error) {
      if (!isCurrent() || version !== sequence) return;
      detail.innerHTML = `<p class="applications-empty applications-error" role="alert">${esc(error.message)}</p>`;
    }
  }

  function renderDetail(row) {
    const required = ['IDENTITY_CARD', agencies ? 'COMPANY_REGISTRATION' : 'DRIVER_LICENSE'];
    if (!agencies && String(row.vehicleType || '').toUpperCase() !== 'BICYCLE') required.push('VEHICLE_REGISTRATION');
    const ready = required.every(type => row.documents.some(doc => doc.type === type && doc.status === 'APPROVED'));
    const canReview = pending(row.status);
    const listed = [...new Set([...required, ...row.documents.map(doc => doc.type)])];
    detail.innerHTML = `<header class="applications-person"><div><h2>${esc(row.agencyName || row.fullName)}</h2>
      <p>${esc([agencies ? row.fullName : vehicles[row.vehicleType] || row.vehicleType, row.phone, row.email].filter(Boolean).join(' · '))}</p>
      ${row.agencyAddress ? '<p>Siège · ' + esc(row.agencyAddress) + '</p>' : ''}</div>
      <span class="applications-tag" data-state="${esc(row.status)}">${esc(statuses[row.status] || row.status)}</span></header>
      <p data-feedback aria-live="polite"></p>
      <section class="applications-section"><h3>Pièces du dossier</h3>
      ${listed.map(type => {
        const doc = row.documents.find(item => item.type === type);
        return `<article class="applications-document"><div><strong>${esc(documents[type] || type)}</strong>
          <p>${esc(doc ? documentStatuses[doc.status] || doc.status : 'Pièce manquante')}${doc?.rejectionReason ? ' · ' + esc(doc.rejectionReason) : ''}</p></div>
          ${doc ? `<button type="button" class="applications-button" data-document="${esc(doc.id)}">Consulter</button>
          ${canReview && doc.status === 'PENDING' ? `<button type="button" class="applications-button" data-approve-document="${esc(doc.id)}">Valider la pièce</button>
          <details><summary>Refuser la pièce</summary><form data-action="reject-document" data-document-id="${esc(doc.id)}">
          <label>Motif du refus<input name="reason" required maxlength="300" minlength="2"></label>
          <button type="submit" class="applications-button">Confirmer</button></form></details>` : ''}` : ''}
          <div data-link></div></article>`;
      }).join('')}</section>
      <section class="applications-section"><h3>Notes internes</h3>
        <form data-action="note"><label>Ajouter une note<textarea name="text" maxlength="1200" rows="2" required></textarea></label>
        <button type="submit" class="applications-button">Enregistrer la note</button></form>
        ${row.notes.length ? `<ul class="applications-notes">${row.notes.map(note => `<li><small>${esc(note.author)} · ${esc(format(note.createdAt))}</small><p>${esc(note.text)}</p></li>`).join('')}</ul>` : '<p>Aucune note interne.</p>'}
      </section>
      <section class="applications-section"><h3>Décision</h3>
        ${canReview ? `<button type="button" class="applications-button applications-primary" data-approve ${ready ? '' : 'disabled'}>Accepter le dossier</button>
        ${ready ? '' : '<p>Valide les pièces obligatoires pour accepter ce dossier.</p>'}
        <details><summary>Refuser le dossier</summary><form data-action="reject">
          <label>Motif communiqué au candidat<textarea name="reason" maxlength="1200" minlength="2" required rows="2"></textarea></label>
          <button type="submit" class="applications-button applications-danger">Confirmer le refus</button>
        </form></details>` : `<p>${esc(statuses[row.status] || row.status)}${row.reviewedAt ? ' · ' + esc(format(row.reviewedAt)) : ''}${row.reviewedBy ? ' · ' + esc(row.reviewedBy) : ''}</p>
        ${row.rejectionReason ? '<p>' + esc(row.rejectionReason) + '</p>' : ''}
        ${agencies && canAssign && row.status === 'APPROVED'
          ? '<a class="applications-button applications-primary" data-nav href="/tournees?provider=' +
            encodeURIComponent(row.id) + '">Affecter une tournée</a>' : ''}`}
      </section>`;
  }

  async function mutate(endpoint, body) {
    if (busy || !selected) return;
    busy = true;
    const id = selected;
    const version = sequence;
    const feedback = detail.querySelector('[data-feedback]');
    const controls = [...detail.querySelectorAll('button:not(:disabled)')];
    controls.forEach(control => { control.disabled = true; });
    feedback.textContent = 'Enregistrement…';
    try {
      await request(endpoint, { method: 'POST', body });
      rows = await request(base);
      if (isCurrent() && version === sequence) await open(id);
    } catch (error) {
      if (isCurrent() && version === sequence) {
        feedback.textContent = error.message;
        feedback.classList.add('applications-error');
      }
    } finally {
      busy = false;
      controls.forEach(control => { control.disabled = false; });
    }
  }

  tabs.forEach(tab => { tab.onclick = () => {
    filter = tab.dataset.filter;
    selected = null;
    sequence++;
    detail.innerHTML = '<p class="applications-empty">Choisis un dossier pour consulter les pièces.</p>';
    renderQueue();
  }; });
  queue.onclick = event => {
    const button = event.target.closest('[data-id]');
    if (button) void open(button.dataset.id);
  };
  detail.onclick = async event => {
    const button = event.target.closest('button[type=button]');
    if (!button) return;
    if (button.hasAttribute('data-approve')) {
      if (window.confirm(agencies ? 'Valider cette société et activer son compte ?' : 'Accepter ce dossier et activer le compte livreur ?')) {
        void mutate(pathOf(selected) + '/approve', {});
      }
    } else if (button.dataset.approveDocument) {
      void mutate('/kyc/admin/' + encodeURIComponent(button.dataset.approveDocument) + '/approve', {});
    } else if (button.dataset.document) {
      const target = button.closest('article').querySelector('[data-link]');
      try {
        const { url } = await request('/kyc/documents/' + encodeURIComponent(button.dataset.document) + '/url');
        if (!target.isConnected || !isCurrent()) return;
        const destination = new URL(url, window.location.origin);
        if (!['http:', 'https:'].includes(destination.protocol)) throw new Error('Lien de consultation invalide.');
        const link = document.createElement('a');
        link.href = destination.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Ouvrir la pièce dans un nouvel onglet';
        target.replaceChildren(link);
        setTimeout(() => link.remove(), 290000);
      } catch (error) {
        target.textContent = error.message;
      }
    }
  };
  detail.onsubmit = event => {
    const form = event.target;
    if (!form.dataset.action) return;
    event.preventDefault();
    const values = new FormData(form);
    if (form.dataset.action === 'note') void mutate(pathOf(selected) + '/notes', { text: values.get('text') });
    if (form.dataset.action === 'reject') void mutate(pathOf(selected) + '/reject', { reason: values.get('reason') });
    if (form.dataset.action === 'reject-document') {
      void mutate('/kyc/admin/' + encodeURIComponent(form.dataset.documentId) + '/reject', { reason: values.get('reason') });
    }
  };
  renderQueue();
  const live = setInterval(async () => {
    if (!isCurrent()) return clearInterval(live);
    if (selected || busy || document.visibilityState !== 'visible') return;
    const active = document.activeElement;
    if (active && active.matches('input, textarea, select')) return;
    try {
      rows = await request(base);
      if (!isCurrent() || selected) return;
      renderQueue();
    } catch {}
  }, 30000);
}
