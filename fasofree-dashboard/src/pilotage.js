import { navigationIcon } from "./navigation-icons.js";

const folderArt = () => `<svg viewBox="0 0 96 74" aria-hidden="true" focusable="false">
      <path class="folder-back" d="M6 20V12a6 6 0 0 1 6-6h21l6 8h45a6 6 0 0 1 6 6v42a6 6 0 0 1-6 6H12a6 6 0 0 1-6-6V20Z"/>
      <rect class="folder-sheet" x="30" y="16" width="42" height="30" rx="3"/>
      <path class="folder-front" d="M6 30h84v30a6 6 0 0 1-6 6H12a6 6 0 0 1-6-6V30Z"/>
    </svg>`;

const shortDay = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "short",
  timeZone: "Africa/Ouagadougou",
});
const dateLabel = (day) => shortDay.format(new Date(day + "T00:00:00Z"));
const numeric = (value) => Math.max(0, Number(value) || 0);
const formatPercent = new Intl.NumberFormat("fr-FR", {
  style: "percent",
  maximumFractionDigits: 0,
});

function trendChart(period, number, empty) {
  if (!period.length)
    return empty(
      "Les statistiques de période attendent la mise à jour du serveur.",
    );
  const max = Math.max(1, ...period.map((row) => numeric(row.created)));
  const unit = Math.ceil(max / 4);
  const ceiling = 4 * unit;
  const created = period.reduce((sum, row) => sum + numeric(row.created), 0);
  const completed = period.reduce(
    (sum, row) => sum + numeric(row.completed),
    0,
  );
  return `<dl class="trend-totals">
    <div><dt>Créées</dt><dd>${number(created)}</dd></div>
    <div><dt>Terminées à ce jour</dt><dd>${number(completed)}</dd></div>
  </dl>
    <div class="trend-plot" aria-hidden="true">
    <div class="trend-axis">${[4, 3, 2, 1, 0].map((tick) => `<span>${number(tick * unit)}</span>`).join("")}</div>
    <div class="trend-chart">
      ${period
        .map((row, index) => {
          const title = `${dateLabel(row.day)} · ${number(row.created)} créées · ${number(row.completed)} terminées`;
          const showLabel = period.length <= 7 || index % 2 === 1;
          return `<div class="trend-day" title="${title}">
          <i style="--created:${(numeric(row.created) / ceiling) * 100}%;--completed:${(numeric(row.completed) / ceiling) * 100}%"></i>
          <span>${showLabel ? dateLabel(row.day) : ""}</span>
        </div>`;
        })
        .join("")}
    </div></div>
    <details class="chart-data"><summary>Données du graphique</summary>
      <table class="data-table"><thead><tr><th scope="col">Jour</th><th scope="col">Créées</th><th scope="col">Terminées</th></tr></thead>
        <tbody>${period.map((row) => `<tr><th scope="row">${dateLabel(row.day)}</th><td>${number(row.created)}</td><td>${number(row.completed)}</td></tr>`).join("")}</tbody></table>
    </details>`;
}

function statusChart(period, number, empty) {
  if (!period.length) return empty("Répartition indisponible.");
  const totals = period.reduce(
    (sum, row) => ({
      created: sum.created + numeric(row.created),
      done: sum.done + numeric(row.completed),
      cancelled: sum.cancelled + numeric(row.cancelled),
      failed: sum.failed + numeric(row.failed),
    }),
    { created: 0, done: 0, cancelled: 0, failed: 0 },
  );
  if (!totals.created) return empty("Aucune course créée sur cette période.");
  const categories = [
    ["Terminées", totals.done, "#51634a"],
    [
      "En cours ou en attente",
      Math.max(
        0,
        totals.created - totals.done - totals.cancelled - totals.failed,
      ),
      "#c8df91",
    ],
    ["Annulées", totals.cancelled, "#dcaa87"],
    ["Paiements échoués", totals.failed, "#895954"],
  ];
  let end = 0;
  const slices = categories.flatMap(([, count, color]) => {
    if (!count) return [];
    const start = end;
    end += (count / totals.created) * 100;
    return [`${color} ${start}% ${end}%`];
  });
  return `<div class="status-chart"><div class="status-ring" style="--segments:${slices.join(",")}" aria-hidden="true">
    <div><strong>${number(totals.created)}</strong><small>courses</small></div></div>
    <dl>${categories
      .map(
        ([
          label,
          count,
          color,
        ]) => `<div><dt><i style="--swatch:${color}"></i>${label}</dt>
      <dd><strong>${number(count)}</strong><small>${formatPercent.format(count / totals.created)}</small></dd></div>`,
      )
      .join("")}</dl></div>`;
}

export function showAnalytics(root, activity, days, number, empty) {
  const period = Array.isArray(activity) ? activity.slice(-days) : [];
  root.querySelector("#analytics-range").textContent = period.length
    ? `Du ${dateLabel(period[0].day)} au ${dateLabel(period.at(-1).day)}`
    : "";
  root.querySelector("#trend-chart-body").innerHTML = trendChart(
    period,
    number,
    empty,
  );
  root.querySelector("#status-chart-body").innerHTML = statusChart(
    period,
    number,
    empty,
  );
}

export function renderPilotage({
  data,
  queue,
  rows,
  esc,
  date,
  number,
  money,
  empty,
  alerts,
  status,
  today,
}) {
  const priority = queue?.[0];
  const queueCount = queue?.length === 100 ? "100+" : number(queue?.length);
  const queueSummary = priority
    ? alerts[priority.alert] || "Une course attend une action"
    : queue
      ? "Aucun dossier en attente"
      : "File momentanément indisponible";
  const coverage = data.coverage || [];
  const coverageMax = Math.max(
    1,
    ...coverage.map((row) => numeric(row.courses)),
  );
  const recentRows = rows?.slice(0, 6) || [];
  const recentTable = recentRows.length
    ? `<div class="board-table"><table class="data-table">
    <thead><tr><th scope="col">Référence</th><th scope="col">Itinéraire</th><th scope="col">Statut</th><th scope="col">Créée le</th></tr></thead>
    <tbody>${recentRows
      .map((row) => {
        const reference = row.reference || row.id;
        const route = [row.pickup, row.destination].filter(Boolean).join(" → ");
        return `<tr><th scope="row"><span class="file-cell"><span class="file-icon">${navigationIcon("/livraisons")}</span><a class="work-reference" data-nav href="/livraisons?q=${encodeURIComponent(reference)}&amp;order=${encodeURIComponent(row.id)}">${esc(reference)}</a></span></th>
        <td>${route ? `<span class="data-route" title="${esc(route)}">${esc(route)}</span>` : "—"}</td>
        <td><span class="pill${row.alert ? " hot" : ""}">${esc(alerts[row.alert] || status[row.status] || row.status)}</span></td><td class="data-date">${date(row.createdAt)}</td></tr>`;
      })
      .join("")}</tbody></table></div>`
    : empty(rows ? "Aucune livraison." : "Liste des livraisons indisponible.");
  return `<div class="pilotage">
    <header class="drive-heading">
      <div>
        <h1><span class="title-badge">${navigationIcon("folder")}</span>Pilotage</h1>
        <p class="drive-sub">${esc(today)} · Ouagadougou</p>
      </div>
      <div class="view-switch" role="group" aria-label="Vue du pilotage">
        <button type="button" data-pilotage-view="today" aria-controls="pilotage-today" aria-pressed="true">Aujourd’hui</button>
        <button type="button" data-pilotage-view="analytics" aria-controls="pilotage-analytics" aria-pressed="false">Analyses</button>
      </div>
    </header>
    <div class="pilotage-today" id="pilotage-today">
      <section aria-labelledby="pilotage-access-title">
        <div class="section-label"><h2 id="pilotage-access-title">Accès rapides</h2>
          <a class="section-link" data-nav href="/livraisons">Tout voir ${navigationIcon("arrow-up-right")}</a></div>
        <div class="quick-grid">
          <a class="quick-card quick-card--primary" data-nav href="/a-traiter">
            <span class="quick-card-title">À traiter</span>
            <span class="quick-card-go">${navigationIcon("arrow-up-right")}</span>
            <span class="quick-card-figure">${folderArt()}</span>
            <span class="quick-card-caption"><span>${esc(queueSummary)}</span><strong>${queue ? queueCount : "—"}</strong></span>
          </a>
          <a class="quick-card" data-nav href="/livraisons">
            <span class="quick-card-title">Livraisons</span>
            <span class="quick-card-go">${navigationIcon("arrow-up-right")}</span>
            <span class="quick-card-figure">${folderArt()}</span>
            <span class="quick-card-caption"><span>Terminées aujourd’hui</span><strong>${number(data.done)}</strong></span>
          </a>
          <a class="quick-card" data-nav href="/finance">
            <span class="quick-card-title">Encaissements</span>
            <span class="quick-card-go">${navigationIcon("arrow-up-right")}</span>
            <span class="quick-card-figure">${folderArt()}</span>
            <span class="quick-card-caption"><span>Paiements du jour</span><strong>${money(data.collected)}</strong></span>
          </a>
          <a class="quick-card" data-nav href="/livreurs">
            <span class="quick-card-title">Livreurs</span>
            <span class="quick-card-go">${navigationIcon("arrow-up-right")}</span>
            <span class="quick-card-figure">${folderArt()}</span>
            <span class="quick-card-caption"><span>Disponibilité</span><strong>Carte</strong></span>
          </a>
        </div>
      </section>
      <section class="files-section" aria-labelledby="pilotage-files-title">
        <header class="files-head"><h2 id="pilotage-files-title">Toutes les livraisons</h2>
          <a data-nav href="/livraisons">Tout voir ${navigationIcon("arrow-up-right")}</a></header>
        ${recentTable}
      </section>
    </div>
    <section id="pilotage-analytics" class="analytics-section" aria-labelledby="analytics-title" hidden><header class="analytics-toolbar">
      <div><h2 id="analytics-title">Analyse des livraisons</h2><p id="analytics-range"></p></div>
      <div class="analytics-period" role="group" aria-label="Période">
        <button type="button" data-period="7" aria-pressed="true">7 jours</button>
        <button type="button" data-period="14" aria-pressed="false">14 jours</button>
      </div>
    </header>
      <div class="analytics-charts">
        <section class="analytics-panel trend-panel"><h3>Courses par jour</h3><p>Par date de création</p><div id="trend-chart-body"></div></section>
        <section class="analytics-panel status-panel"><h3>Répartition des statuts</h3><p>Statut actuel des courses créées sur la période</p><div id="status-chart-body"></div></section>
      </div>
      <details class="coverage-summary">
        <summary>Attribution des courses aujourd’hui</summary>
        <p class="assignment-time">Délai médian <strong>${data.medianSearchMinutes == null ? "—" : number(data.medianSearchMinutes) + " min"}</strong></p>
        ${coverage.length ? `<div class="coverage-progress"><p>Courses attribuées par rayon de recherche</p>${coverage.map((row) => `<div><span>${row.radius ? esc(row.radius) + " km" : "Sans vague"}</span><progress aria-label="Nombre de courses" value="${numeric(row.courses)}" max="${coverageMax}"></progress><strong>${number(row.courses)}</strong></div>`).join("")}</div>` : empty("Aucune course attribuée aujourd’hui.")}
      </details>
    </section>
  </div>`;
}
