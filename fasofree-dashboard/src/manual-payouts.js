const base = '/wallets/admin/payouts';
const providers = { ORANGE_MONEY: 'Orange Money', MOOV_MONEY: 'Moov Money', WAVE: 'Wave' };
const roles = { DRIVER: 'Livreur', COURIER: 'Coursier', MERCHANT: 'Commerçant', SUPER_ADMIN: 'Administration' };

export async function mountManualPayouts(root, { request, esc, money, date, submit, isCurrent }) {
  let refreshId = 0;
  function card(row) {
    const automatic = row.automaticTransfer;
    const pending = row.status === 'PENDING';
    const reference = row.manualTransferReference;
    const status = automatic ? 'À rapprocher avec le prestataire'
      : reference ? 'Référence enregistrée · à rapprocher' : pending ? 'À autoriser' : 'Versement manuel à confirmer';
    return `<article class="finance-payout" data-payout="${esc(row.id)}">
      <header><div><h3>${esc(row.beneficiaryName || roles[row.userRole] || 'Bénéficiaire')}</h3>
        <small>${esc(date(row.createdAt))} · ${esc(row.transactionReference || row.id)}</small></div>
        <span class="pill">${esc(status)}</span></header>
      <dl><div><dt>Montant réservé</dt><dd>${money(row.reservedAmount ?? row.netAmount)}</dd></div>
        <div><dt>À verser</dt><dd>${money(row.netAmount)}</dd></div>
        <div><dt>Destination enregistrée</dt><dd>${esc(providers[row.provider] || row.provider || 'Opérateur à vérifier')}${row.phoneNumber ? ' · ' + esc(row.phoneNumber) : ''}</dd></div></dl>
      ${automatic ? '<p>Vérifie le résultat auprès du prestataire avant toute intervention.</p>' : pending
        ? `<form data-action="approve-requested"><button type="submit">Autoriser le versement manuel</button><p class="notice" role="status"></p></form>`
        : `<form data-action="paid">
            <label>Référence du versement opérateur<input required name="providerReference" maxlength="128"
              value="${esc(reference || '')}" ${reference ? 'readonly' : ''}></label>
            <button type="submit">Confirmer le versement effectué</button><p class="notice" role="status"></p>
          </form>`}
      ${!automatic && !reference ? `<details><summary>Refuser le retrait</summary>
        <form data-action="reject"><label>Motif du refus<input name="reason" required maxlength="300"></label>
          <button type="submit">Confirmer le refus</button><p class="notice" role="status"></p></form></details>` : ''}
    </article>`;
  }

  async function refresh(message = '') {
    const version = ++refreshId;
    try {
      const rows = await request(base + '/pending');
      if (!isCurrent() || version !== refreshId) return;
      root.innerHTML = `<header class="finance-payout-heading"><div><h2>Retraits manuels</h2>
        <p>Autorise un retrait, puis enregistre la référence après le versement externe.</p></div>
        <button type="button" data-refresh>Actualiser</button></header>
        <p role="status">${esc(message)}</p>
        ${rows.length ? rows.map(card).join('') : '<p>Aucun retrait à traiter.</p>'}`;
    } catch (error) {
      if (isCurrent() && version === refreshId) {
        root.innerHTML = `<h2>Retraits manuels</h2><p role="alert">${esc(error.message)}</p><button type="button" data-refresh>Réessayer</button>`;
      }
    }
  }

  root.onclick = event => {
    if (event.target.closest('[data-refresh]')) void refresh();
  };
  root.onsubmit = event => {
    const form = event.target;
    const action = form.dataset.action;
    if (!action) return;
    event.preventDefault();
    if (action === 'paid' && !window.confirm('Le versement a-t-il bien été effectué auprès de l’opérateur ?')) return;
    if (action === 'reject' && !window.confirm('Confirmer le refus et libérer la réservation ?')) return;
    const id = form.closest('[data-payout]').dataset.payout;
    void submit(form, async data => {
      const row = await request(base + '/' + encodeURIComponent(id) + '/' + action, { method: 'POST', body: data });
      const expected = { 'approve-requested': 'APPROVED', paid: 'EXECUTED', reject: 'REJECTED' }[action];
      if (row?.status !== expected) {
        await refresh('Le statut du retrait a changé. Vérifie la file actualisée.');
        return;
      }
      await refresh({ 'approve-requested': 'Retrait autorisé. Le versement reste à effectuer.',
        paid: 'Versement enregistré.', reject: 'Retrait refusé.' }[action]);
    });
  };
  await refresh();
}
