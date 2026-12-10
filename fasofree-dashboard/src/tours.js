export async function mountTours(
  root,
  { request, esc, date, submit, isCurrent },
) {
  const [tours, providers] = await Promise.all([
    request("/scheduled-tours"),
    request("/scheduled-tours/providers"),
  ]);
  if (!isCurrent()) return;
  const requestedProvider = new URLSearchParams(location.search).get('provider');
  const preferredProvider = providers.find(user => user.id === requestedProvider && user.role === 'agency');
  const status = {
    requested: "À affecter",
    assigned: "Affectée",
    completed: "Terminée",
  };
  const notices = {
    sent: "SMS envoyé",
    failed: "Échec SMS",
    disabled: "SMS désactivé",
    pending: "SMS en attente",
    sending: "SMS en cours",
  };
  const options = providers
    .map(
      (user) =>
        `<option value="${esc(user.id)}" ${user.id === preferredProvider?.id ? 'selected' : ''}>${esc(user.fullName)} · ${user.role === "agency" ? "Société" : "Livreur"}</option>`,
    )
    .join("");
  root.innerHTML = `<section class="panel"><h1>Tournées programmées</h1>
    <p>Affecte les demandes multi-lots à une société ou à un livreur.</p>
    ${preferredProvider ? '<p>Société présélectionnée · ' + esc(preferredProvider.fullName) + '</p>' : ''}
    <button type="button" id="refresh-tours">Actualiser</button>
    ${tours.length === 0 ? "<p>Aucune demande programmée.</p>" : ""}
    ${tours
      .map(
        (
          tour,
        ) => `<details class="panel"><summary><strong>${esc(tour.title)}</strong> · ${status[tour.status]} · ${date(tour.departureAt)}</summary>
      <p>Départ · ${esc(tour.pickup.address)} · ${tour.pickup.lat.toFixed(5)}, ${tour.pickup.lng.toFixed(5)}</p>
      <p>${tour.lots.length} lot(s) · ${tour.stops.length} arrêt(s) · ${tour.lots.reduce((sum, lot) => sum + lot.quantity, 0)} colis</p>
      ${tour.stops
        .map((stop) => {
          const receipt = tour.notices.find((item) => item.stopId === stop.id);
          const link =
            "https://www.google.com/maps/search/?api=1&query=" +
            encodeURIComponent(stop.lat + "," + stop.lng);
          const load = tour.lots
            .flatMap((lot) =>
              lot.allocations
                .filter((item) => item.stopId === stop.id)
                .map(
                  (item) => esc(lot.name) + " (" + item.quantity + " colis)",
                ),
            )
            .join(" · ");
          return `<div class="row"><div><strong>${esc(stop.name)}</strong><p>${esc(stop.address)} · ${load}</p>
          <small>${receipt?.etaAt ? "Remise estimée · " + date(receipt.etaAt) : ""}
            ${receipt ? " · " + notices[receipt.sms] : ""}${receipt?.positionConfirmedAt ? " · GPS confirmé" : ""}</small></div>
          <a href="${link}" target="_blank" rel="noreferrer">Carte</a></div>`;
        })
        .join("")}
      ${
        tour.status === "requested"
          ? `<form data-tour="${esc(tour.id)}">
        <label>Prestataire<select required name="providerId"><option value="">Choisir un prestataire</option>${options}</select></label>
        <button type="submit">Affecter</button><p class="notice" role="status"></p>
      </form>`
          : ""
      }
      </details>`,
      )
      .join("")}
    </section>`;
  async function refresh() {
    try {
      await mountTours(root, { request, esc, date, submit, isCurrent });
    } catch (error) {
      if (isCurrent()) {
        const note = document.createElement("p");
        note.setAttribute("role", "alert");
        note.textContent = error.message;
        root.prepend(note);
      }
    }
  }
  root.querySelector("#refresh-tours").onclick = refresh;
  if (root.dataset.toursLive !== "1") {
    root.dataset.toursLive = "1";
    const live = setInterval(() => {
      if (!isCurrent()) return clearInterval(live);
      if (document.visibilityState !== "visible") return;
      const active = document.activeElement;
      if (active && active.matches("input, textarea, select")) return;
      if (root.querySelector("details[open]")) return;
      void refresh();
    }, 30000);
  }
  root.querySelectorAll("[data-tour]").forEach((form) => {
    form.onsubmit = (event) => {
      event.preventDefault();
      void submit(form, async ({ providerId }) => {
        await request(
          "/scheduled-tours/" +
            encodeURIComponent(form.dataset.tour) +
            "/assign",
          { method: "POST", body: { providerId } },
        );
        await refresh();
      });
    };
  });
}
