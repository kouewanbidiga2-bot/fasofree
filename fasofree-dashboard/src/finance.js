const metrics = [
  ["collected", "Paiements confirmés"],
  ["refunded", "Montants remboursés"],
  ["deliveryFees", "Frais de livraison"],
  ["commission", "Commission Koliwa"],
  ["driverNet", "Gains livreurs"],
  ["paidOut", "Versements livreurs"],
];
const periods = [7, 14, 30];
const daysLabel = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "short",
  timeZone: "Africa/Ouagadougou",
});
const signedPercent = new Intl.NumberFormat("fr-FR", {
  style: "percent",
  maximumFractionDigits: 0,
  signDisplay: "exceptZero",
});
const formatDay = (day) => daysLabel.format(new Date(day + "T00:00:00Z"));
const range = (days) =>
  `${formatDay(days[0].day)} – ${formatDay(days.at(-1).day)}`;
const amount = (row, key) => Number(row[key]) || 0;
const total = (rows, key) =>
  rows.reduce((sum, row) => sum + amount(row, key), 0);

function renderChart(current, previous, key, number, money) {
  const maximum = Math.max(
    1,
    ...current.map((row) => amount(row, key)),
    ...previous.map((row) => amount(row, key)),
  );
  const magnitude = 10 ** Math.floor(Math.log10(maximum / 4));
  const unit = Math.max(1, Math.ceil(maximum / 4 / magnitude) * magnitude);
  const width = 640;
  const height = 180;
  const margin = 4;
  const points = (rows) =>
    rows
      .map((row, index) => {
        const x =
          margin +
          (index / Math.max(1, rows.length - 1)) * (width - margin * 2);
        const y =
          height -
          margin -
          (amount(row, key) / (unit * 4)) * (height - margin * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  const activeLine = points(current);
  const labels = [
    ...new Set([
      0,
      Math.floor((current.length - 1) / 3),
      Math.floor(((current.length - 1) * 2) / 3),
      current.length - 1,
    ]),
  ];
  return `<div class="finance-chart" aria-hidden="true">
      <div class="finance-y-axis">${[4, 3, 2, 1, 0].map((tick) => `<span>${number(tick * unit)}</span>`).join("")}</div>
      <div class="finance-plot">
        <div class="finance-gridlines">${Array.from({ length: 5 }, () => "<i></i>").join("")}</div>
        <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" focusable="false">
          <polygon class="series-area" points="${margin},${height - margin} ${activeLine} ${width - margin},${height - margin}"/>
          ${previous.length ? `<polyline class="series-line comparison-line" points="${points(previous)}"/>` : ""}
          <polyline class="series-line" points="${activeLine}"/>
        </svg>
      </div>
      <div class="finance-x-axis">${labels.map((i) => `<span>${formatDay(current[i].day)}</span>`).join("")}</div>
    </div>
    <div class="finance-chart-key" aria-hidden="true"><span>${range(current)}</span>
      ${previous.length ? `<span class="comparison-key">${range(previous)}</span>` : ""}</div>
    <details class="chart-data finance-chart-data"><summary>Données par jour</summary>
      <div class="board-table"><table class="data-table"><thead><tr>
        <th scope="col">Jour</th><th scope="col">${previous.length ? "Période choisie" : "Montant"}</th>
        ${previous.length ? '<th scope="col">Période précédente</th>' : ""}
      </tr></thead><tbody>
        ${current
          .map(
            (
              row,
              index,
            ) => `<tr><th scope="row">${formatDay(row.day)}</th><td>${money(amount(row, key))}</td>
          ${previous.length ? `<td>${money(amount(previous[index], key))}<small>${formatDay(previous[index].day)}</small></td>` : ""}
        </tr>`,
          )
          .join("")}
      </tbody></table></div>
    </details>`;
}

export function mountFinanceTrends(root, series, { number, money }) {
  let period = 7;
  let metric = metrics[0][0];
  const availablePeriods = periods.filter((days) => series.length >= days);

  root.innerHTML = `<section class="finance-trends" aria-label="Évolution financière">
    <header class="finance-toolbar">
      <div><h2>Évolution financière</h2><p id="finance-range"></p></div>
      <div class="analytics-period finance-period" role="group" aria-label="Période financière">
        ${availablePeriods.map((days) => `<button type="button" data-finance-period="${days}" aria-pressed="false">${days} jours</button>`).join("")}
      </div>
    </header>
    <div class="finance-metrics" role="group" aria-label="Indicateurs financiers">
      ${metrics
        .map(
          ([
            key,
            label,
          ]) => `<button type="button" data-finance-metric="${key}" aria-pressed="false">
        <span class="finance-metric-label">${label}</span>
        <strong></strong><small></small>
      </button>`,
        )
        .join("")}
    </div>
    <label class="finance-mobile-picker">Indicateur
      <select>${metrics.map(([key, label]) => `<option value="${key}">${label}</option>`).join("")}</select>
    </label>
    <section class="finance-chart-panel" aria-labelledby="finance-chart-title">
      <header class="finance-chart-head">
        <div><h3 id="finance-chart-title"></h3><p class="finance-chart-basis"></p></div>
        <label class="finance-compare"><input type="checkbox"> Comparer à la période précédente</label>
      </header>
      <div class="finance-chart-summary"><strong></strong><span></span></div>
      <div id="finance-plot-content"></div>
    </section>
  </section>`;
  const picker = root.querySelector("select");
  const comparison = root.querySelector(".finance-compare input");
  const buttons = [...root.querySelectorAll("[data-finance-metric]")];
  const periodButtons = [...root.querySelectorAll("[data-finance-period]")];
  const summary = root.querySelector(".finance-chart-summary");
  const plot = root.querySelector("#finance-plot-content");

  const update = () => {
    const current = series.slice(-period);
    const previous =
      series.length >= period * 2 ? series.slice(-period * 2, -period) : [];
    const figures = metrics.map(([key, label]) => {
      const value = total(current, key);
      const before = total(previous, key);
      return {
        key,
        label,
        value,
        trend:
          before > 0 ? signedPercent.format((value - before) / before) : "",
      };
    });
    for (const [index, button] of buttons.entries()) {
      const figure = figures[index];
      button.setAttribute("aria-pressed", figure.key === metric);
      button.querySelector("strong").textContent = money(figure.value);
      button.querySelector("small").textContent = figure.trend
        ? figure.trend + " sur la période précédente"
        : "";
    }
    periodButtons.forEach((button) =>
      button.setAttribute(
        "aria-pressed",
        Number(button.dataset.financePeriod) === period,
      ),
    );
    const selected = figures.find((figure) => figure.key === metric);
    picker.value = metric;
    comparison.disabled = !previous.length;
    if (comparison.disabled) comparison.checked = false;
    root.querySelector("#finance-range").textContent =
      range(current) + " · FCFA";
    root.querySelector("#finance-chart-title").textContent = selected.label;
    root.querySelector(".finance-chart-basis").textContent =
      metric === "paidOut"
        ? "Retraits exécutés, par date de versement"
        : "Par date de création des courses, selon leur état actuel";
    summary.querySelector("strong").textContent = money(selected.value);
    summary.querySelector("span").textContent = selected.trend
      ? selected.trend + " sur la période précédente"
      : "";
    const expanded = plot.querySelector("details")?.open;
    plot.innerHTML = renderChart(
      current,
      comparison.checked ? previous : [],
      metric,
      number,
      money,
    );
    plot.querySelector("details").open = Boolean(expanded);
  };
  buttons.forEach((button) => {
    button.onclick = () => {
      metric = button.dataset.financeMetric;
      update();
    };
  });
  periodButtons.forEach((button) => {
    button.onclick = () => {
      period = Number(button.dataset.financePeriod);
      update();
    };
  });
  picker.onchange = () => {
    metric = picker.value;
    update();
  };
  comparison.onchange = update;
  update();
}
