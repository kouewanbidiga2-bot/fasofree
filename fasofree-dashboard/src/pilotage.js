import { navigationIcon } from "./navigation-icons.js";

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
const dayKey = new Intl.DateTimeFormat("fr-FR", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "Africa/Ouagadougou",
});
const keyOf = (value) =>
  value && Number.isFinite(new Date(value).getTime())
    ? dayKey.format(new Date(value))
    : "";
const todayKey = keyOf(new Date());
const tones = [
  "#e6dcff",
  "#d8f3ec",
  "#ddd9ff",
  "#cdeee6",
  "#e9e2ff",
  "#d3f0ea",
];
const toneFor = (seed) => {
  let sum = 0;
  const text = String(seed ?? "");
  for (let index = 0; index < text.length; index += 1)
    sum = (sum * 31 + text.charCodeAt(index)) % 997;
  return tones[sum % tones.length];
};
const initials = (value) =>
  String(value ?? "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.slice(0, 1).toUpperCase())
    .join("") || "K";
const place = (point) =>
  typeof point === "string" ? point : (point?.address ?? "");
const route = (row) =>
  [place(row.pickup), place(row.destination)].filter(Boolean).join(" → ");

/* ---------- analyses (7 / 14 jours) ---------- */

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
    ["Terminées", totals.done, "#37d67a"],
    [
      "En cours ou en attente",
      Math.max(
        0,
        totals.created - totals.done - totals.cancelled - totals.failed,
      ),
      "#5b5b6d",
    ],
    ["Annulées", totals.cancelled, "#f59e0b"],
    ["Paiements échoués", totals.failed, "#dc2626"],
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
        ([label, count, color]) =>
          `<div><dt><i style="--swatch:${color}"></i>${label}</dt>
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

/* ---------- tableau de bord (maquette Metric Flow) ---------- */

const weekdayNames = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const weekdayIndex = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
const hourSlots = [
  [8, 10, "8h"],
  [10, 12, "10h"],
  [12, 14, "12h"],
  [14, 16, "14h"],
  [16, 18, "16h"],
  [18, 20, "18h"],
  [20, 23, "20h"],
];
const heatClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Ouagadougou",
  weekday: "short",
  hour: "2-digit",
  hour12: false,
});

const heatSince = () => Date.now() - 7 * 86400000;
const heatRows = (rows) =>
  (rows || []).filter((row) => {
    const when = new Date(row.createdAt).getTime();
    return Number.isFinite(when) && when >= heatSince();
  });

function heatmap(rows) {
  const cells = Array.from({ length: hourSlots.length }, () =>
    new Array(weekdayNames.length).fill(0),
  );
  const recent = heatRows(rows);
  for (const row of recent) {
    const when = new Date(row.createdAt);
    if (!Number.isFinite(when.getTime())) continue;
    const parts = heatClock.formatToParts(when);
    const weekday = parts.find((part) => part.type === "weekday")?.value;
    const hour = Number(parts.find((part) => part.type === "hour")?.value);
    const column = weekdayIndex[weekday];
    const line = hourSlots.findIndex(([from, to]) => hour >= from && hour < to);
    if (column === undefined || line < 0) continue;
    cells[line][column] += 1;
  }
  const peak = Math.max(1, ...cells.flat());
  let peakCount = 0;
  let peakLabel = "";
  cells.forEach((line, index) => {
    line.forEach((count, column) => {
      if (count > peakCount) {
        peakCount = count;
        peakLabel = `${weekdayNames[column]} ${hourSlots[index][2]}`;
      }
    });
  });
  const body = hourSlots
    .map(([, , label], line) => {
      const slots = cells[line]
        .map((count, column) => {
          const level = count / peak;
                      const style = count
            ? `background:rgba(124,77,255,${(0.18 + level * 0.72).toFixed(2)})`
            : "background:rgba(255,255,255,0.3);box-shadow:inset 0 0 0 1px rgba(255,255,255,0.6)";
          const caption = `${weekdayNames[column]} ${label} · ${count} course${count === 1 ? "" : "s"}`;
          return `<i style="${style}" title="${caption}"></i>`;
        })
        .join("");
      return `<span class="mf-heat-hour">${label}</span>${slots}`;
    })
    .join("");
  return `<div class="mf-heat-grid" role="img" aria-label="Courses par jour et par tranche horaire, 7 derniers jours">
    <span></span>${weekdayNames.map((day) => `<span class="mf-heat-day">${day}</span>`).join("")}
    ${body}
  </div>${peakCount ? `<p class="mf-heat-peak">Pic de charge : ${peakLabel} · ${peakCount} course(s)</p>` : '<p class="mf-empty">Aucune course créée sur les 7 derniers jours.</p>'}`;
}

function smoothPath(points) {
  if (points.length < 2) return "";
  let path = `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const before = points[index - 1] || points[index];
    const current = points[index];
    const next = points[index + 1];
    const after = points[index + 2] || next;
    const c1x = current[0] + (next[0] - before[0]) / 6;
    const c1y = current[1] + (next[1] - before[1]) / 6;
    const c2x = next[0] - (after[0] - current[0]) / 6;
    const c2y = next[1] - (after[1] - current[1]) / 6;
    path += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${next[0].toFixed(1)} ${next[1].toFixed(1)}`;
  }
  return path;
}

function performanceChart(period, number) {
  if (!period.length)
    return `<p class="mf-empty">Les séries arrivent avec la prochaine mise à jour du serveur.</p>`;
  const width = 640;
  const height = 236;
  const left = 38;
  const right = 16;
  const top = 18;
  const bottom = 30;
  const created = period.map((row) => numeric(row.created));
  const done = period.map((row) => numeric(row.completed));
  const peak = Math.max(0, ...created, ...done);
  const unit = Math.max(1, Math.ceil(peak / 4));
  const ceiling = unit * 4;
  const step = (width - left - right) / Math.max(1, period.length - 1);
  const px = (index) => left + index * step;
  const py = (value) =>
    height - bottom - (value / ceiling) * (height - top - bottom);
  const createdPoints = created.map((value, index) => [px(index), py(value)]);
  const donePoints = done.map((value, index) => [px(index), py(value)]);
  const createdPath = smoothPath(createdPoints);
  const donePath = smoothPath(donePoints);
  const area = `${createdPath} L ${px(created.length - 1).toFixed(1)} ${height - bottom} L ${left} ${height - bottom} Z`;
  const grid = [0, 1, 2, 3, 4]
    .map((tick) => {
      const y = py(tick * unit);
      return `<line class="mf-gridline" x1="${left}" y1="${y.toFixed(1)}" x2="${width - right}" y2="${y.toFixed(1)}"></line>
        <text class="mf-axis" x="${left - 10}" y="${(y + 3).toFixed(1)}" text-anchor="end">${number(tick * unit)}</text>`;
    })
    .join("");
  const labels = period
    .map(
      (row, index) =>
        `<text class="mf-axis" x="${px(index).toFixed(1)}" y="${height - 8}" text-anchor="middle">${dateLabel(row.day)}</text>`,
    )
    .join("");
  const dots = period
    .map((row, index) => {
      const caption = `${dateLabel(row.day)} · ${number(row.created)} créées · ${number(row.completed)} terminées`;
      return `<circle class="mf-dot" cx="${px(index).toFixed(1)}" cy="${py(created[index]).toFixed(1)}" r="3"><title>${caption}</title></circle>`;
    })
    .join("");
  const totalCreated = created.reduce((sum, value) => sum + value, 0);
  const totalDone = done.reduce((sum, value) => sum + value, 0);
  const idle = totalCreated || totalDone
    ? ""
    : `<text class="mf-axis mf-chart-idle" x="${((left + width - right) / 2).toFixed(1)}" y="${((top + height - bottom) / 2).toFixed(1)}" text-anchor="middle">Aucune course sur ces 7 jours</text>`;
  return `<svg class="mf-line" viewBox="0 0 ${width} ${height}" role="img" aria-label="Courses créées et terminées sur ${period.length} jours">
    <defs><linearGradient id="mfArea" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#7c4dff" stop-opacity="0.34"></stop>
      <stop offset="100%" stop-color="#7c4dff" stop-opacity="0"></stop>
    </linearGradient></defs>
    ${grid}
    <path class="mf-area" d="${area}"></path>
    <path class="mf-line-created" d="${createdPath}"></path>
    <path class="mf-line-done" d="${donePath}"></path>
    ${dots}${labels}${idle}
  </svg>
  <dl class="mf-chart-foot">
    <div><dt>Créées sur 7 jours</dt><dd>${number(totalCreated)}</dd></div>
    <div><dt>Terminées</dt><dd>${number(totalDone)}</dd></div>
  </dl>`;
}

function leadTile(row, { esc, age, alerts, status }) {
  const reference = row.reference || row.id;
  const label = alerts[row.alert] || status[row.status] || row.status || "Dossier";
  const where = place(row.pickup) || "À qualifier";
  const detail = place(row.destination) || "";
  return `<a class="lead-card mf-lead" data-nav href="/livraisons?q=${encodeURIComponent(reference)}&amp;order=${encodeURIComponent(row.id)}"
    data-alert="${esc(row.alert || "")}"
    data-text="${esc(`${reference} ${where} ${detail} ${label}`.toLowerCase())}">
    <span class="mf-lead-avatar" style="--tone:${toneFor(reference)}" aria-hidden="true">${esc(initials(where))}</span>
    <span class="mf-lead-body"><strong>${esc(reference)}</strong><small>${esc(where)}</small></span>
    <span class="mf-lead-meta"><b>${esc(age(row.reportedAt || row.createdAt))}</b><small>${esc(label)}</small></span>
  </a>`;
}

function deliveryTable(rows, { esc, date, alerts, status, empty }) {
  if (!rows?.length)
    return empty(rows ? "Aucune livraison." : "Liste des livraisons indisponible.");
  return `<div class="mf-table-wrap"><table class="data-table">
    <thead><tr><th scope="col">Référence</th><th scope="col">Itinéraire</th><th scope="col">Statut</th><th scope="col">Créée le</th></tr></thead>
    <tbody>${rows
      .map((row) => {
        const reference = row.reference || row.id;
        const path = route(row);
        return `<tr><th scope="row"><span class="file-cell"><span class="file-icon">${navigationIcon("/livraisons")}</span><a class="work-reference" data-nav href="/livraisons?q=${encodeURIComponent(reference)}&amp;order=${encodeURIComponent(row.id)}">${esc(reference)}</a></span></th>
        <td>${path ? `<span class="data-route" title="${esc(path)}">${esc(path)}</span>` : "—"}</td>
        <td><span class="pill${row.alert ? " hot" : ""}">${esc(alerts[row.alert] || status[row.status] || row.status)}</span></td>
        <td class="data-date">${date(row.createdAt)}</td></tr>`;
      })
      .join("")}</tbody></table></div>`;
}

function mobileRow(row, { esc, age, status }) {
  const reference = row.reference || row.id;
  return `<a class="mf-m-row" data-nav href="/livraisons?q=${encodeURIComponent(reference)}&amp;order=${encodeURIComponent(row.id)}">
    <span class="mf-m-icon">${navigationIcon("/livraisons")}</span>
    <span class="mf-m-copy"><strong>${esc(place(row.destination) || reference)}</strong><small>${esc(route(row) || reference)}</small></span>
    <span class="mf-m-amount"><strong>${esc(status[row.status] || row.status || "Dossier")}</strong><small>${esc(age(row.createdAt))}</small></span>
  </a>`;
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
}) {
  const queueCount = queue?.length === 100 ? "100+" : number(queue?.length);
  const activity = Array.isArray(data.activity) ? data.activity : [];
  const todayRow = activity.at(-1);
  const yesterdayRow = activity.at(-2);
  const createdToday = todayRow ? numeric(todayRow.created) : 0;
  const doneToday = todayRow ? numeric(todayRow.completed) : numeric(data.done);
  const cancelledToday = todayRow
    ? numeric(todayRow.cancelled)
    : numeric(data.cancelled);
  const change = (key) => {
    const previous = yesterdayRow ? numeric(yesterdayRow[key]) : 0;
    const current = todayRow ? numeric(todayRow[key]) : 0;
    if (!previous) return null;
    return Math.round(((current - previous) / previous) * 100);
  };
  const leads = (queue || []).slice(0, 6);
  const recent = (rows || []).slice(0, 6);
  const period = activity.slice(-7);
  const shortToday = shortDay.format(new Date());

  const kpi = (label, value, delta, options = {}) => {
    const tone =
      delta == null
        ? "is-flat"
        : delta >= 0
          ? options.down
            ? "is-bad"
            : "is-good"
          : options.down
            ? "is-good"
            : "is-bad";
    const arrow = delta == null ? "—" : delta >= 0 ? "↗" : "↘";
    const badge =
      delta == null
        ? `<span class="mf-delta ${tone}">—</span>`
        : `<span class="mf-delta ${tone}">${arrow} ${Math.abs(delta)} %</span>`;
    return `<article class="mf-kpi"><header><span>${esc(label)}</span>${badge}</header>
      <strong>${value}</strong><footer>${esc(options.note || `Aujourd’hui · ${shortToday}`)}</footer></article>`;
  };

  const leadTiles = leads.length
    ? leads
        .map((row) =>
          leadTile(row, {
            esc,
            age: (value) =>
              `${Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000))} min`,
            alerts,
            status,
          }),
        )
        .join("")
    : `<p class="ws-empty">${queue ? "Aucun dossier en attente. Tout est à jour." : "File momentanément indisponible."}</p>`;

  const mobileRows = recent.length
    ? recent
        .map((row) =>
          mobileRow(row, {
            esc,
            age: (value) =>
              `${Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000))} min`,
            status,
          }),
        )
        .join("")
    : `<p class="ws-empty">Aucune livraison récente.</p>`;

  return `<div class="pilotage mf">
    <div class="mf-head">
      <div class="view-switch" role="group" aria-label="Vue du pilotage">
        <button type="button" data-pilotage-view="today" aria-controls="pilotage-today" aria-pressed="true">Aujourd’hui</button>
        <button type="button" data-pilotage-view="analytics" aria-controls="pilotage-analytics" aria-pressed="false">Analyses</button>
      </div>
      <a class="ws-new" data-nav href="/diffusions">${navigationIcon("/diffusions")}<span>Nouvelle diffusion</span></a>
    </div>
    <div class="pilotage-today" id="pilotage-today">
      <section class="mf-kpis" aria-label="Indicateurs du jour">
        ${kpi("Total encaissé", money(data.collected), change("collected"), {
          note: `Cumul · ${shortToday}`,
        })}
        ${kpi("Courses du jour", number(createdToday), change("created"))}
        ${kpi("Terminées", number(doneToday), change("completed"))}
        ${kpi("Annulées", number(cancelledToday), change("cancelled"), {
          down: true,
        })}
      </section>

      <div class="mf-row">
        <section class="mf-card" aria-labelledby="mf-heat-title">
          <header class="mf-card-head">
            <h2 id="mf-heat-title"><span class="card-icon" aria-hidden="true">${navigationIcon("/pilotage")}</span>Courses par heure</h2>
            <span class="mf-legend"><span class="mf-heat-count">${number(heatRows(rows).length)} course(s) · 7 jours</span><span><i style="background:rgba(124,77,255,.22)"></i>Calme</span><span><i style="background:#7c4dff"></i>Chargé</span></span>
          </header>
          ${heatmap(rows)}
        </section>
        <section class="mf-card" aria-labelledby="mf-line-title">
          <header class="mf-card-head">
            <h2 id="mf-line-title"><span class="card-icon" aria-hidden="true">${navigationIcon("/livraisons")}</span>Performance des livraisons</h2>
            <span class="mf-legend"><span><i style="background:#7c4dff"></i>Créées</span><span><i style="background:#7c8cff"></i>Terminées</span></span>
          </header>
          ${performanceChart(period, number)}
          <details class="chart-data"><summary>Données du graphique</summary>
            <table class="data-table"><thead><tr><th scope="col">Jour</th><th scope="col">Créées</th><th scope="col">Terminées</th></tr></thead>
              <tbody>${period.map((row) => `<tr><th scope="row">${dateLabel(row.day)}</th><td>${number(row.created)}</td><td>${number(row.completed)}</td></tr>`).join("")}</tbody></table>
          </details>
        </section>
      </div>

      <div class="mf-row">
        <section class="mf-card" aria-labelledby="mf-leads-title">
          <header class="mf-card-head">
            <h2 id="mf-leads-title"><span class="card-icon" aria-hidden="true">${navigationIcon("/a-traiter")}</span>À traiter <span class="ws-count">${queue ? `${queueCount} dossier${queueCount === 1 ? "" : "s"}` : "indisponible"}</span></h2>
            <a class="mf-card-link" data-nav href="/a-traiter">Tout voir</a>
          </header>
          <div class="ws-tools">
            <div class="ws-tabs" role="group" aria-label="Filtrer les dossiers" data-lead-tabs>
              <button type="button" data-lead="all" aria-pressed="true">Tout</button>
              <button type="button" data-lead="incident" aria-pressed="false">Incidents</button>
              <button type="button" data-lead="unassigned" aria-pressed="false">Sans livreur</button>
              <button type="button" data-lead="handoff" aria-pressed="false">Remise</button>
            </div>
            <div class="ws-filter">${navigationIcon("search")}<input type="search" maxlength="60" aria-label="Filtrer les dossiers" placeholder="Filtrer" data-lead-search></div>
          </div>
          <div class="ws-cards mf-tiles" data-lead-list>${leadTiles}</div>
        </section>
        <section class="mf-card" aria-labelledby="mf-table-title">
          <header class="mf-card-head">
            <h2 id="mf-table-title"><span class="card-icon" aria-hidden="true">${navigationIcon("/livraisons")}</span>Dernières livraisons</h2>
            <a class="mf-card-link" data-nav href="/livraisons">Tout voir</a>
          </header>
          <div class="mf-deliveries-desktop">${deliveryTable(recent, { esc, date, alerts, status, empty })}</div>
          <div class="mf-deliveries-mobile">${mobileRows}</div>
        </section>
      </div>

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
        ${
          data.coverage?.length
            ? `<div class="coverage-progress"><p>Courses attribuées par rayon de recherche</p>${data.coverage
                .map(
                  (row) =>
                    `<div><span>${row.radius ? esc(row.radius) + " km" : "Sans vague"}</span><progress aria-label="Nombre de courses" value="${numeric(row.courses)}" max="${Math.max(1, ...data.coverage.map((item) => numeric(item.courses)))}"></progress><strong>${number(row.courses)}</strong></div>`,
                )
                .join("")}</div>`
            : empty("Aucune course attribuée aujourd’hui.")
        }
      </details>
    </section>
  </div>`;
}
