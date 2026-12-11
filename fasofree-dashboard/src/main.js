import "@fontsource-variable/source-sans-3";
import "@fontsource-variable/source-sans-3/wght-italic.css";
import "@fontsource-variable/inter-tight";
import "@fontsource-variable/newsreader";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "./styles.css";
import "./analytics.css";
import "./finance.css";
import "./workspace.css";
import "./applications.css";
import "./redesign.css";
import "./passe4.css";
import "./passe4-mobile.css";
import "./tasks.css";
import { mountFinanceTrends } from "./finance.js";
import { renderPilotage, showAnalytics } from "./pilotage.js";
import { navigationIcon } from "./navigation-icons.js";
import { mountApplications } from "./applications.js";
import { mountManualPayouts } from "./manual-payouts.js";
import { mountTours } from "./tours.js";
import { mountUsers } from "./users.js";
import { mountTasks } from "./tasks.js";

const app = document.querySelector("#app");
const tokenKey = "koliwa_dashboard_session";
const apiBase = (
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.DEV ? "/api/v1" : "https://api.fasofree.site/api/v1")
).replace(/\/+$/, "");
const labels = {
  ceo: "Direction",
  operations: "Opérations",
  support: "Support",
  finance: "Finance",
  marketing: "Produit & marketing",
  tech: "Technique",
  general: "Général",
  client: "Clients",
  business_admin: "Commerçants",
  courier: "Coursiers",
  driver: "Livreurs",
};
const nav = [
  ["/pilotage", "Pilotage", ["ceo"]],
  ["/decisions", "Décisions", ["ceo"]],
  ["/a-traiter", "À traiter", ["ceo", "operations"]],
  ["/candidatures", "Candidatures", ["ceo", "operations", "support"]],
  ["/societes", "Sociétés de livraison", ["ceo", "operations", "support"]],
  ["/livraisons", "Livraisons", ["ceo", "operations", "support"]],
  ["/tournees", "Tournées", ["ceo", "operations"]],
  ["/taches", "Tâches et calendrier"],
  ["/incidents", "Incidents", ["ceo", "operations", "support"]],
  ["/livreurs", "Livreurs et carte", ["ceo", "operations"]],
  ["/finance", "Finance", ["ceo", "finance"]],
  ["/diagnostic", "Diagnostic", ["ceo", "tech"]],
  ["/equipe", "Équipe"],
  ["/acces", "Accès de l’équipe", ["ceo"]],
  ["/utilisateurs", "Utilisateurs", ["ceo", "operations", "support"]],
  ["/diffusions", "Diffusions", ["ceo", "operations", "support", "marketing"]],
];
const status = {
  PENDING_PAYMENT: "Paiement en attente",
  PAID: "Payée",
  READY_FOR_PICKUP: "Prête",
  DRIVER_ASSIGNED: "Attribuée",
  PROCESSING: "Au ramassage",
  IN_DELIVERY: "En route",
  DELIVERED_PENDING_CONFIRMATION: "Code attendu",
  COMPLETED: "Terminée",
  DELIVERED: "Remise",
  CANCELLED: "Annulée",
  PAYMENT_FAILED: "Paiement échoué",
  FAILED: "Échouée",
  PENDING: "En attente",
  REFUNDED: "Remboursée",
  EXPIRED: "Expirée",
};
const alerts = {
  incident: "Incident",
  unassigned: "Sans livreur",
  handoff: "Remise à confirmer",
};
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
const number = (value) =>
  new Intl.NumberFormat("fr-FR").format(Number(value ?? 0));
const money = (value) => `${number(value)} FCFA`;
const formatter = new Intl.DateTimeFormat("fr-BF", {
  timeZone: "Africa/Ouagadougou",
  dateStyle: "short",
  timeStyle: "short",
});
const date = (value) =>
  value && Number.isFinite(new Date(value).getTime())
    ? formatter.format(new Date(value))
    : "—";
const age = (value) =>
  value
    ? `${Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000))} min`
    : "—";
const localDate = (value) =>
  value ? new Date(`${value}Z`).toISOString() : undefined;
const empty = (message) => `<p class="empty">${esc(message)}</p>`;
const brand = `<img class="brand-mark" src="/koliwa-icon.png" alt="" /><span>Koliwa</span><small>Équipe</small>`;
const btn = (text, attrs = "", style = "") =>
  `<button type="button" class="btn ${style}" ${attrs}>${esc(text)}</button>`;
const panel = (title, content, hint = "") =>
  `<section class="panel"><header class="panel-header"><h2>${esc(title)}</h2><span class="quiet">${esc(hint)}</span></header>${content}</section>`;
const heading = (title, description) => {
  const path = location.pathname;
  const icon = navigationIcon(nav.some(([to]) => to === path) ? path : "spaces");
  return `<div class="heading"><div><h1><span class="heading-icon" aria-hidden="true">${icon}</span>${esc(title)}</h1><p>${esc(description)}</p></div></div>`;
};

let profile;
let revision = 0;
let selectedOrder;
let inboxIds;
let pendingInboxPath = "/equipe";
let chatScope = "general";
let chatLast;
let audio;
let mapsPromise;
let invitation =
  location.pathname === "/invitation" ? location.hash.slice(1) : "";

async function request(path, options = {}) {
  const token = sessionStorage.getItem(tokenKey);
  const headers = { Accept: "application/json" };
  if (token && !options.public) headers.Authorization = `Bearer ${token}`;
  if (options.body) headers["Content-Type"] = "application/json";
  let response;
  try {
    response = await fetch(apiBase + path, {
      method: options.method || "GET",
      headers,
      cache: "no-store",
      redirect: "error",
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new Error(
      "Le serveur est inaccessible. Vérifiez la connexion puis réessayez.",
    );
  }
  const data = await response.json().catch(() => null);
  if (response.status === 401 && !options.public) signOut();
  if (!response.ok)
    throw new Error([data?.message ?? "La demande a échoué."].flat().join(" "));
  return data;
}
const dash = (path, options) => request("/dashboard" + path, options);

function notice(parent, message, error = false) {
  const target = parent.querySelector(".notice");
  if (!target) return;
  target.textContent = message;
  target.classList.toggle("error", error);
}
async function submit(form, work) {
  const button = form.querySelector("button[type=submit]");
  if (button) button.disabled = true;
  notice(form, "");
  try {
    await work(Object.fromEntries(new FormData(form)));
  } catch (error) {
    notice(form, error.message, true);
  } finally {
    if (button) button.disabled = false;
  }
}
function signOut() {
  revision++;
  profile = undefined;
  selectedOrder = undefined;
  inboxIds = undefined;
  chatScope = "general";
  sessionStorage.removeItem(tokenKey);
  history.replaceState(null, "", "/connexion");
  auth();
}
async function signIn(email, password) {
  const result = await request("/auth/login", {
    method: "POST",
    body: { email, password, space: "team" },
    public: true,
  });
  const token = result?.access_token || result?.token;
  if (!token) throw new Error("Connexion indisponible.");
  sessionStorage.setItem(tokenKey, token);
  try {
    profile = await dash("/me");
  } catch (error) {
    sessionStorage.removeItem(tokenKey);
    throw error;
  }
  navigate(profile.home, true);
}
function auth() {
  const activate = location.pathname === "/invitation";
  app.innerHTML = `<main class="auth"><section class="auth-left"><div class="brand">${brand}</div><h1>${activate ? "Rejoindre l’équipe" : "Poste de pilotage"}</h1><p>Livraisons, équipe et opérations à Ouagadougou.</p></section>
  <section class="auth-right"><h2>${activate ? "Activer mon compte" : "Connexion équipe"}</h2>
  <form id="auth-form">
  ${activate ? '<label>Nom et prénom<input name="fullName" autocomplete="name" minlength="2" maxlength="100" required></label>' : '<label>Adresse e-mail<input name="email" type="email" autocomplete="username" required></label>'}
  <label>${activate ? "Choisir mon mot de passe" : "Mot de passe"}<input name="password" type="password" autocomplete="${activate ? "new-password" : "current-password"}" ${activate ? 'minlength="12" maxlength="72" aria-describedby="password-help"' : ""} required></label>
  ${activate ? '<small id="password-help">12 caractères minimum.</small><label>Confirmer le mot de passe<input name="confirmation" type="password" autocomplete="new-password" minlength="12" maxlength="72" required></label>' : ""}
  <button class="btn" type="submit">${activate ? "Activer mon compte" : "Me connecter"}</button><p class="notice" role="status"></p></form>
  ${activate ? '<a href="/connexion">Retour à la connexion</a>' : '<a href="https://www.fasofree.site/auth?recover=1&amp;space=team">Mot de passe oublié ?</a>'}</section></main>`;
  const form = document.querySelector("#auth-form");
  if (activate && !/^[a-f0-9]{64}$/.test(invitation)) {
    notice(form, "Ouvrez le lien individuel qui vous a été envoyé.", true);
    form.querySelector("button").disabled = true;
    return;
  }
  form.onsubmit = (event) => {
    event.preventDefault();
    submit(form, async (fields) => {
      if (!activate) return signIn(fields.email, fields.password);
      if (fields.password !== fields.confirmation) {
        throw new Error("Les mots de passe ne correspondent pas.");
      }
      const result = await dash("/invitations/activate", {
        method: "POST",
        body: {
          fullName: fields.fullName,
          password: fields.password,
          token: invitation,
        },
        public: true,
      });
      invitation = "";
      history.replaceState(null, "", "/connexion");
      try {
        await signIn(result.email, fields.password);
      } catch {
        auth();
        notice(
          document.querySelector("#auth-form"),
          "Votre compte est activé. Vous pouvez vous connecter.",
        );
      }
    });
  };
}

function navigate(path, replace = false) {
  selectedOrder = undefined;
  document.querySelector("#open-messages")?.classList.remove("has-alert");
  history[replace ? "replaceState" : "pushState"](null, "", path);
  render();
}
const screen = () => document.querySelector("#screen");
const hasSeat = (...seats) => seats.includes(profile.seat);
const livePaths = new Set(["/pilotage", "/finance", "/diffusions", "/acces"]);
let pilotageView = "today";
let pilotageDays = 7;
let pilotageLead = "all";
let pilotageTask = "all";
let pilotageQuery = "";
let liveRefresh = null;
let liveOk = true;
const liveClock = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Africa/Ouagadougou",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
function paintLive() {
  const pill = document.querySelector("#live-pill");
  if (!pill) return;
  pill.dataset.state = liveOk ? "on" : "off";
  pill.textContent = liveOk
    ? `En direct · ${liveClock.format(new Date())}`
    : "Hors ligne";
  pill.setAttribute(
    "title",
    liveOk
      ? "Données du serveur, mises à jour automatiques"
      : "Le serveur ne répond pas",
  );
}
async function liveTick() {
  if (!profile || !liveRefresh || document.visibilityState !== "visible")
    return;
  if (document.querySelector("dialog[open]")) return;
  const active = document.activeElement;
  if (active && active.matches("input, textarea, select, [contenteditable='true']"))
    return;
  const top = window.scrollY;
  try {
    await liveRefresh();
    liveOk = true;
  } catch {
    liveOk = false;
  }
  if (location.pathname === "/connexion") return;
  paintLive();
  if (window.scrollY !== top) window.scrollTo(0, top);
}
setInterval(liveTick, 20000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void liveTick();
});
function render() {
  const run = ++revision;
  if (!profile) return auth();
  const path = location.pathname;
  const allowed = nav.filter(
    ([route, , seats]) => (!seats || seats.includes(profile.seat)) &&
      (!["/candidatures", "/societes"].includes(route) || profile.canReviewDriverApplications),
  );
  if (!allowed.some(([to]) => to === path)) return navigate(profile.home, true);
  const mobilePrimary = new Set([
    profile.home,
    "/a-traiter",
    "/livraisons",
    "/equipe",
  ]);
  const mobileLinks = allowed.filter(([to]) => mobilePrimary.has(to));
  const workspaceLink = ([to, label]) =>
    `<a href="${to}" data-nav data-label="${label}" title="${label}" ${to === path ? 'aria-current="page"' : ""}>
      ${navigationIcon(to)}<span>${label}</span></a>`;
  const soundLabel = () =>
    "Son " +
    (localStorage.getItem("koliwa_team_sound") === "on" ? "activé" : "coupé");
  const soundState = localStorage.getItem("koliwa_team_sound") === "on";
  const clock = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Africa/Ouagadougou",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
  const dayShort = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Africa/Ouagadougou",
    day: "numeric",
    month: "short",
  }).format(new Date());
  const hourNow = Number(clock.slice(0, 2)) + Number(clock.slice(3)) / 60;
  const dayFill = Math.max(4, Math.min(100, ((hourNow - 6) / 15) * 100));
  const avatarLetter = esc(profile.fullName?.trim().slice(0, 1) || "K");
  const firstName = esc(profile.fullName?.trim().split(/\s+/)[0] || "Koliwa");
  const mobileHome =
    path === profile.home
      ? `<header class="mf-mobile-head">
    <button type="button" class="mf-burger" data-open-spaces aria-label="Tous les espaces">${navigationIcon("spaces")}</button>
    <div class="mf-mobile-tools">
      <button type="button" class="mf-round" data-open-messages aria-label="Messages">${navigationIcon("/equipe")}</button>
      <span class="mf-mobile-avatar" aria-hidden="true">${avatarLetter}</span>
    </div></header>
    <div class="mf-greeting"><h2>Bonjour ${firstName}</h2><p>Voici l’activité de l’équipe aujourd’hui.</p></div>`
      : "";
  app.innerHTML = `<div class="frame"><aside class="rail"><a class="brand" data-nav href="${profile.home}" aria-label="Koliwa Équipe">${brand}</a>
    <a class="rail-action" data-nav href="/diffusions" data-label="Nouvelle diffusion" title="Nouvelle diffusion" aria-label="Nouvelle diffusion">${navigationIcon("/diffusions")}<span>Nouvelle diffusion</span></a>
    <nav aria-label="Espaces d’équipe">${allowed.map(workspaceLink).join("")}</nav>
    <div class="account"><span class="account-avatar" aria-hidden="true">${avatarLetter}</span>${btn("Déconnexion", 'data-action="logout" aria-label="Déconnexion" title="Déconnexion"', "secondary small")}</div></aside>
    <main class="main">${mobileHome}<header class="top"><a class="brand mobile-brand" data-nav href="${profile.home}">${brand}</a>
    <div class="top-schedule" role="group" aria-label="Journée en cours à Ouagadougou">
      <span class="schedule-title">Votre journée</span>
      <span class="schedule-date">${esc(dayShort)}</span>
      <form class="quick-search" id="quick-search" role="search"><button type="submit" aria-label="Chercher une course">${navigationIcon("search")}</button><input type="search" name="q" maxlength="60" aria-label="Référence de la course" placeholder="Rechercher une course"></form>
      <div class="schedule-track" aria-hidden="true"><i style="--fill:${dayFill.toFixed(1)}%"></i><span style="--at:22%"></span><span style="--at:58%"></span><b class="schedule-pin" style="--at:40%">En cours</b><span class="schedule-now" style="--at:${dayFill.toFixed(1)}%"></span></div>
      <span class="schedule-now-label">${esc(clock)}</span>
      <span class="schedule-avatars" aria-hidden="true"><i>${avatarLetter}</i><i>+</i></span>
    </div>
    <div class="top-actions">
    <span class="live-pill" id="live-pill" data-state="on" title="Données du serveur, mises à jour automatiques">En direct</span>
    <button class="icon-btn" type="button" id="open-messages" aria-label="Messages" title="Messages">${navigationIcon("/equipe")}<span class="messages-label sr-only">Messages</span></button>
    <a class="icon-btn icon-btn--wide" data-nav href="/incidents" aria-label="Incidents" title="Incidents">${navigationIcon("/incidents")}</a>
    <a class="icon-btn icon-btn--wide" data-nav href="/acces" aria-label="Réglages de l’équipe" title="Réglages de l’équipe">${navigationIcon("/acces")}</a>
    <button class="icon-btn icon-btn--wide" type="button" id="sound" data-sound-toggle aria-label="Son ${soundState ? "activé" : "coupé"}" title="Son ${soundState ? "activé" : "coupé"}" data-state="${soundState ? "on" : "off"}">${navigationIcon("sound")}</button>
    <span class="user-chip" title="${esc(profile.fullName)} · ${labels[profile.seat]}"><span class="account-avatar" aria-hidden="true">${avatarLetter}</span><span class="user-chip-text"><strong>${esc(profile.fullName)}</strong><small>${labels[profile.seat]}</small></span></span></div></header>
    <div id="screen" aria-live="polite"><p class="boot">Chargement de votre espace…</p></div>
    <dialog class="mobile-directory" id="espaces-mobiles" aria-labelledby="mobile-directory-title">
      <header><h2 id="mobile-directory-title">Espaces de travail</h2>
      <form method="dialog"><button class="close-spaces" aria-label="Fermer les espaces">${navigationIcon("close")}</button></form></header>
      <nav aria-label="Tous les espaces">${allowed.map(workspaceLink).join("")}</nav>
      <div class="mobile-settings"><button type="button" class="btn secondary small" data-sound-toggle aria-label="${soundLabel()}"><span class="sound-label">${soundLabel()}</span></button>
      ${btn("Déconnexion", 'data-action="logout"', "secondary small")}</div>
    </dialog></main></div>
    <nav class="mobile-navigation" aria-label="Navigation mobile">
      ${mobileLinks
        .map(
          ([to, label]) =>
            `<a href="${to}" data-nav data-label="${label}" title="${label}" aria-label="${label}" ${to === path ? 'aria-current="page"' : ""}>
      ${navigationIcon(to)}<span class="nav-label">${label}</span></a>`,
        )
        .join("")}
      <button type="button" id="go-to-spaces" aria-haspopup="dialog" aria-controls="espaces-mobiles" aria-label="Espaces" title="Espaces">${navigationIcon("spaces")}<span class="nav-label">Espaces</span></button>
    </nav>`;
  const directory = document.querySelector("#espaces-mobiles");
  document.querySelector("#go-to-spaces").onclick = () => directory.showModal();
  const quickSearch = document.querySelector("#quick-search");
  if (quickSearch)
    quickSearch.onsubmit = (event) => {
      event.preventDefault();
      const reference = quickSearch.elements.q.value.trim();
      navigate(
        reference
          ? "/livraisons?q=" + encodeURIComponent(reference)
          : "/livraisons",
      );
    };
  document.querySelector("#open-messages").onclick = () => {
    const path = pendingInboxPath;
    pendingInboxPath = "/equipe";
    navigate(path);
  };
  const soundControls = document.querySelectorAll("[data-sound-toggle]");
  const applySound = () => {
    const on = localStorage.getItem("koliwa_team_sound") === "on";
    soundControls.forEach((button) => {
      button.dataset.state = on ? "on" : "off";
      button.setAttribute("aria-label", `Son ${on ? "activé" : "coupé"}`);
      button.setAttribute("title", `Son ${on ? "activé" : "coupé"}`);
      const label = button.querySelector(".sound-label");
      if (label) label.textContent = `Son ${on ? "activé" : "coupé"}`;
    });
  };
  applySound();
  const toggleSound = async () => {
    const off = localStorage.getItem("koliwa_team_sound") === "on";
    localStorage.setItem("koliwa_team_sound", off ? "off" : "on");
    applySound();
    if (!off) await chime();
  };
  soundControls.forEach((button) => {
    button.onclick = toggleSound;
  });
  document.addEventListener("pointerdown", primeSound, { once: true });
  const pages = {
    "/pilotage": () => pilotage(run),
    "/finance": () => finance(run),
    "/a-traiter": () => deliveries("queue", run),
    "/candidatures": () => mountApplications(screen(), { request, esc, isCurrent: () => run === revision }),
    "/societes": () => mountApplications(screen(), { request, esc, isCurrent: () => run === revision, agencies: true, canAssign: hasSeat("ceo", "operations") }),
    "/livraisons": () => deliveries("all", run),
    "/tournees": () => mountTours(screen(), { request, esc, date, submit, isCurrent: () => run === revision }),
    "/taches": () => mountTasks(screen(), { request, esc, isCurrent: () => run === revision }),
    "/incidents": () => deliveries("incidents", run),
    "/diagnostic": () => deliveries("all", run, true),
    "/decisions": () => deliveries("escalated", run),
    "/livreurs": () => drivers(run),
    "/equipe": () => team(run),
    "/acces": () => team(run, true),
    "/utilisateurs": () => mountUsers(screen(), { request, esc, isCurrent: () => run === revision, canManage: hasSeat("ceo") }),
    "/diffusions": () => broadcasts(run),
  };
  const load = () => pages[path]();
  liveRefresh = livePaths.has(path) ? load : null;
  Promise.resolve(load())
    .then(() => {
      if (run !== revision) return;
      liveOk = true;
      paintLive();
    })
    .catch((error) => {
      if (run !== revision || !screen()) return;
      liveOk = false;
      paintLive();
      screen().innerHTML = `<p class="notice error" role="alert">${esc(error.message)}</p><p>${btn("Réessayer", 'id="retry"', "secondary")}</p>`;
      document.querySelector("#retry").onclick = render;
    });
}
document.addEventListener("click", (event) => {
  if (event.target.closest("[data-open-spaces]")) {
    event.preventDefault();
    document.querySelector("#espaces-mobiles")?.showModal();
    return;
  }
  if (event.target.closest("[data-open-messages]")) {
    event.preventDefault();
    document.querySelector("#open-messages")?.click();
    return;
  }
  const a = event.target.closest("a[data-nav]");
  if (
    a &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    event.button === 0
  ) {
    event.preventDefault();
    navigate(a.getAttribute("href"));
  }
  if (event.target.closest('[data-action="logout"]')) signOut();
});
window.addEventListener("popstate", render);

const dayTitle = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "full",
  timeZone: "Africa/Ouagadougou",
});
async function pilotage(run) {
  const [data, queue, rows] = await Promise.all([
    dash("/overview"),
    dash("/deliveries?view=queue").catch(() => null),
    dash("/deliveries?view=all").catch(() => null),
  ]);
  if (run !== revision) return;
  const root = screen();
  root.innerHTML = renderPilotage({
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
    today: dayTitle.format(new Date()),
  });
  const todayPanel = root.querySelector("#pilotage-today");
  const analyticsPanel = root.querySelector("#pilotage-analytics");
  const views = root.querySelectorAll("[data-pilotage-view]");
  const applyView = (name) => {
    const showReports = name === "analytics";
    todayPanel.hidden = showReports;
    analyticsPanel.hidden = !showReports;
    views.forEach((view) =>
      view.setAttribute(
        "aria-pressed",
        view.dataset.pilotageView === name,
      ),
    );
  };
  views.forEach((button) => {
    button.onclick = () => {
      pilotageView = button.dataset.pilotageView;
      applyView(pilotageView);
    };
  });
  const leadList = root.querySelector("[data-lead-list]");
  const leadSearch = root.querySelector("[data-lead-search]");
  const leadTabs = [...root.querySelectorAll("[data-lead]")];
  const taskList = root.querySelector("[data-task-list]");
  const taskTabs = [...root.querySelectorAll("[data-task]")];
  let leadFilter = pilotageLead;
  let taskFilter = pilotageTask;
  if (leadSearch) leadSearch.value = pilotageQuery;
  const applyLeads = () => {
    if (!leadList) return;
    const term = leadSearch?.value.trim().toLowerCase() || "";
    let shown = 0;
    leadList.querySelectorAll(".lead-card").forEach((card) => {
      const match =
        (leadFilter === "all" || card.dataset.alert === leadFilter) &&
        (!term || card.dataset.text.includes(term));
      card.hidden = !match;
      if (match) shown += 1;
    });
    const message = leadList.querySelector(".ws-empty");
    if (message) message.hidden = shown > 0;
  };
  const applyTasks = () => {
    if (!taskList) return;
    let shown = 0;
    taskList.querySelectorAll(".task-card").forEach((card) => {
      const match =
        taskFilter === "all" ||
        (taskFilter === "today" && card.dataset.day === "today") ||
        card.dataset.state === taskFilter;
      card.hidden = !match;
      if (match) shown += 1;
    });
    const message = taskList.querySelector(".ws-empty");
    if (message) message.hidden = shown > 0;
  };
  leadTabs.forEach((button) => {
    button.onclick = () => {
      leadFilter = button.dataset.lead;
      pilotageLead = leadFilter;
      leadTabs.forEach((item) =>
        item.setAttribute("aria-pressed", String(item === button)),
      );
      applyLeads();
    };
  });
  taskTabs.forEach((button) => {
    button.onclick = () => {
      taskFilter = button.dataset.task;
      pilotageTask = taskFilter;
      taskTabs.forEach((item) =>
        item.setAttribute("aria-pressed", String(item === button)),
      );
      applyTasks();
    };
  });
  if (leadSearch)
    leadSearch.oninput = () => {
      pilotageQuery = leadSearch.value;
      applyLeads();
    };
  leadTabs.forEach((item) =>
    item.setAttribute("aria-pressed", String(item.dataset.lead === leadFilter)),
  );
  taskTabs.forEach((item) =>
    item.setAttribute("aria-pressed", String(item.dataset.task === taskFilter)),
  );
  applyLeads();
  applyTasks();
  applyView(pilotageView);
  const controls = root.querySelectorAll("[data-period]");
  const setPeriod = (days) => {
    showAnalytics(root, data.activity, days, number, empty);
    controls.forEach((button) =>
      button.setAttribute(
        "aria-pressed",
        Number(button.dataset.period) === days,
      ),
    );
  };
  controls.forEach((button) => {
    button.onclick = () => {
      pilotageDays = Number(button.dataset.period);
      setPeriod(pilotageDays);
    };
  });
  setPeriod(pilotageDays);
}

async function finance(run) {
  const registers = await dash("/finance");
  if (run !== revision) return;
  const ledgerStatus = {
    pending: "En attente",
    success: "Confirmé",
    failed: "Échoué",
    refund_pending: "Remboursement en cours",
    refunded: "Remboursé",
    APPROVED: "Approuvé",
    EXECUTED: "Versé",
    REJECTED: "Refusé",
  };
  const registrationRows = (rows, label) =>
    rows.length
      ? rows
          .map(
            (row) =>
              `<div class="row"><div><p>${esc(label(row))}</p><small>${date(row.date)} · ${esc(ledgerStatus[row.status] || ledgerStatus[row.status?.toLowerCase()] || row.status)}</small></div><strong>${money(row.amount)}</strong></div>`,
          )
          .join("")
      : empty("Aucune opération enregistrée.");
  const root = screen();
  root.innerHTML = `<div class="finance-page">
    <header class="finance-heading"><h1>Finance</h1><p>Ouagadougou · Franc CFA</p></header>
    ${hasSeat("ceo") ? '<section class="finance-payouts" id="finance-payouts"><p role="status">Chargement des retraits…</p></section>' : ""}
    <div id="finance-trend"></div>
    <details class="finance-registers">
      <summary>Dernières opérations</summary>
      <div class="finance-ledgers">
        ${panel(
          "Paiements et remboursements",
          registrationRows(
            registers?.payments ?? [],
            (row) => row.orderReference || row.reference,
          ),
        )}
        ${panel(
          "Versements livreurs",
          registrationRows(
            registers?.payouts ?? [],
            (row) => row.name || "Compte livreur",
          ),
        )}
      </div>
    </details>
  </div>`;
  const trend = root.querySelector("#finance-trend");
  const payouts = root.querySelector("#finance-payouts");
  if (payouts) void mountManualPayouts(payouts, { request, esc, money, date, submit, isCurrent: () => run === revision });
  if (Array.isArray(registers?.series) && registers.series.length >= 7)
    mountFinanceTrends(trend, registers.series, { number, money });
  else
    trend.innerHTML = empty(
      "L’historique financier sera disponible après la mise à jour du serveur.",
    );
}
function orderList(rows) {
  if (!rows.length) return empty("Aucune livraison dans cette vue.");
  return rows
    .map(
      (
        row,
      ) => `<button class="row delivery-ticket" type="button" data-order="${esc(row.id)}" aria-pressed="${row.id === selectedOrder}">
    <span class="delivery-ticket-icon">${navigationIcon(row.alert ? "/incidents" : "/livraisons")}</span>
    <div class="delivery-ticket-route"><p>${esc(row.reference ?? row.id)}</p><small>${esc([row.pickup, row.destination].filter(Boolean).join(" → ") || date(row.createdAt))}</small></div>
    <div><span class="pill ${row.alert ? "hot" : ""}">${esc(alerts[row.alert] || status[row.status] || row.status)}</span>${row.alert ? `<small>${age(row.reportedAt || row.updatedAt)}</small>` : ""}</div></button>`,
    )
    .join("");
}
async function deliveries(view, run, diagnostic = false) {
  const title = diagnostic
    ? "Diagnostic"
    : {
        all: "Livraisons",
        queue: "À traiter",
        incidents: "Incidents",
        escalated: "Décisions",
      }[view];
  screen().innerHTML =
    (view === "queue" ? `<header class="queue-masthead"><div>
      <h1>${title}</h1><p>Livraisons qui demandent une intervention</p></div>
      <div class="queue-meter"><span>${navigationIcon("/a-traiter")}</span><div><small>Dans cette vue</small><strong id="queue-total">—</strong></div></div></header>` : heading(
      title,
      diagnostic
        ? "Suivre les étapes et les alertes techniques par référence."
        : {
            all: "Rechercher une course et consulter son déroulement.",
            queue: "Retrouver les dossiers et les courses qui demandent une intervention.",
            incidents: "Signalements reçus depuis Koliwa Pro.",
            escalated: "Dossiers transmis à la direction.",
          }[view],
    )) + (view === "queue" && profile.canReviewDriverApplications
      ? `<div class="queue-applications" id="queue-applications"><a href="/candidatures" data-nav>${navigationIcon("/candidatures")}<span>Candidatures livreurs</span>${navigationIcon("arrow-up-right")}</a></div>`
      : "") +
    `<div class="workspace deliveries-workspace"><div class="delivery-list">${panel("Livraisons", '<div class="panel-body"><label>Référence de livraison<input id="order-search" type="search" maxlength="60" placeholder="Rechercher une référence"></label></div><div id="order-list">Chargement…</div>')}</div>
    <div class="delivery-detail">${btn("← Retour aux courses", 'id="delivery-back"', "secondary small")}
    <div id="order-detail">${panel("Détail de la course", empty("Sélectionnez une livraison."))}</div></div></div>`;
  const field = document.querySelector("#order-search");
  const applications = document.querySelector("#queue-applications");
  if (applications) {
    void request("/users/applications/drivers/pending-count").then(({ count }) => {
      if (run !== revision || !Number.isInteger(count)) return;
      applications.querySelector("a > span").textContent = count === 1
        ? "1 candidature livreur à traiter"
        : count + " candidatures livreurs à traiter";
    }).catch(() => {});
  }
  const params = new URLSearchParams(location.search);
  let linkedOrder = params.get("order");
  field.value = (params.get("q") || "").slice(0, 60);
  const list = document.querySelector("#order-list");
  const queueTotal = document.querySelector("#queue-total");
  const workspace = document.querySelector(".deliveries-workspace");
  const back = document.querySelector("#delivery-back");
  back.onclick = () => {
    workspace.classList.remove("is-detail-open");
    list.querySelector('[aria-pressed="true"]')?.focus();
  };
  let query = 0;
  async function refresh() {
    const n = ++query;
    try {
      const rows = await dash(
        `/deliveries?view=${view}&q=${encodeURIComponent(field.value.trim())}`,
      );
      if (run !== revision || n !== query) return;
      if (queueTotal) queueTotal.textContent = rows.length === 100 ? "100+" : number(rows.length);
      list.innerHTML = orderList(rows);
      list.querySelectorAll("[data-order]").forEach(
        (button) =>
          (button.onclick = () => {
            selectedOrder = button.dataset.order;
            list
              .querySelectorAll("[data-order]")
              .forEach((row) =>
                row.setAttribute("aria-pressed", row === button),
              );
            orderDetail(selectedOrder, run, refresh);
            workspace.classList.add("is-detail-open");
            if (matchMedia("(max-width: 690px)").matches) {
              back.focus();
              back.scrollIntoView({ block: "start" });
            }
          }),
      );
      if (linkedOrder) {
        const linked = [...list.querySelectorAll("[data-order]")].find(
          (button) => button.dataset.order === linkedOrder,
        );
        linkedOrder = null;
        linked?.click();
      }
    } catch (error) {
      if (run === revision && n === query) {
        if (queueTotal) queueTotal.textContent = "—";
        list.innerHTML = empty(error.message);
      }
    }
  }
  let timer;
  field.oninput = () => {
    linkedOrder = null;
    clearTimeout(timer);
    timer = setTimeout(refresh, 260);
  };
  const interval = setInterval(() => {
    if (run !== revision) return clearInterval(interval);
    if (
      document.visibilityState === "visible" &&
      document.activeElement !== field
    )
      refresh();
  }, 15000);
  await refresh();
}
async function orderDetail(id, run, refreshList) {
  const holder = document.querySelector("#order-detail");
  holder.innerHTML = panel("Détail de la course", empty("Chargement…"));
  try {
    const canAssign = hasSeat("ceo", "operations");
    const canWork = hasSeat("ceo", "operations", "support");
    const row = await dash("/deliveries/" + id);
    if (run !== revision || id !== selectedOrder) return;
    const replacing = Boolean(
      row.driverId && row.status === "DRIVER_ASSIGNED" && !row.pickupArrivedAt,
    );
    const canOfferAssignment =
      canAssign &&
      (replacing ||
        (!row.driverId && ["PAID", "READY_FOR_PICKUP"].includes(row.status)));
    let near = [];
    let driverError;
    if (canOfferAssignment) {
      try {
        near = (await dash("/drivers?orderId=" + id)).filter(
          (driver) =>
            driver.id !== row.driverId &&
            driver.online &&
            driver.available &&
            driver.location,
        );
      } catch (error) {
        driverError = error.message;
      }
    }
    if (run !== revision || id !== selectedOrder) return;
    const timeline = [
      ["Course créée", row.createdAt],
      ...(row.waves ?? []).map((wave, index) => [
        `Vague ${index + 1} · ${wave.recipients} offre(s)`,
        wave.at,
      ]),
      ["Livreur attribué", row.assignedAt],
      ["Arrivée au ramassage", row.pickupArrivedAt],
      ["Arrivée à destination", row.dropoffArrivedAt],
      ["Remise signalée", row.driverValidatedAt],
      ["Réception confirmée", row.clientValidatedAt],
    ].filter(([, at]) => at);
    const addresses = [
      [row.pickup, "Ramassage"],
      [row.destination, "Destination"],
    ].filter(([point]) => point);
    holder.innerHTML = panel(
      row.reference || "Détail de la course",
      `<div class="panel-body">
      <div class="inline"><span class="pill">${esc(status[row.status] || row.status)}</span>
      ${row.escalatedAt ? '<span class="pill hot">Transmis à la direction</span>' : ""}
      ${row.radius ? `<span class="pill">Dernier périmètre · ${esc(row.radius)} km</span>` : ""}
      ${row.location ? `<span class="pill ${Date.now() - row.location.updatedAt > 60000 ? "hot" : "ok"}">GPS · ${age(row.location.updatedAt)}</span>` : ""}</div>
      ${row.reason ? `<div class="notice"><strong>${esc(row.reason)}</strong><p>${esc(row.details)}</p></div>` : ""}
      ${addresses.map(([point, label]) => `<div><h3>${label}</h3><p>${esc(point.address)}</p><small>${esc([point.contactName, point.contactPhone].filter(Boolean).join(" · "))}</small></div>`).join("")}
      <div class="map" id="mission-map"></div><p class="quiet" id="map-help"></p>
      <h3>Chronologie</h3><ul class="timeline">${timeline.map(([title, at]) => `<li><span>${esc(title)}</span><time>${date(at)}</time></li>`).join("")}</ul>
      <div class="inline">${
        canWork &&
        !row.resolvedAt &&
        (!row.ownerId || profile.seat === "ceo" || row.ownerId === profile.id)
          ? btn(
              row.ownerId ? "Résoudre le dossier" : "Prendre en charge",
              'id="case-action"',
            )
          : ""
      }
      ${
        canWork &&
        !hasSeat("ceo") &&
        row.ownerId === profile.id &&
        !row.resolvedAt &&
        !row.escalatedAt
          ? btn("Transmettre à la direction", 'id="case-escalate"', "secondary")
          : ""
      }
      ${canWork ? btn("Discussion interne", 'id="course-chat"', "secondary") : ""}</div>
      <p id="case-note" class="notice" role="status"></p>
      ${
        near.length
          ? `<form id="driver-assign"><label>Livreurs proches<select name="driverId" required><option value="">Sélectionner un livreur</option>
        ${near
          .map(
            (driver) =>
              `<option value="${esc(driver.id)}">${esc(driver.name)} · GPS ${age(driver.location.updatedAt)}</option>`,
          )
          .join("")}</select></label>
        <button class="btn" type="submit">${replacing ? "Réaffecter la course" : "Attribuer la course"}</button><p class="notice" role="status"></p></form>`
          : canOfferAssignment
            ? `<p class="quiet">${esc(driverError || "Aucun autre livreur disponible avec un GPS récent.")}</p>`
            : ""
      }
      </div>`,
    );
    const map = holder.querySelector("#mission-map");
    showMap(map, holder.querySelector("#map-help"), [
      ...addresses.map(([point, label]) => ({ ...point, label })),
      ...(row.location ? [{ ...row.location, label: "Coursier" }] : []),
      ...near
        .filter(
          (driver) => driver.location && driver.online && driver.available,
        )
        .map((driver) => ({ ...driver.location, label: driver.name })),
    ]);
    const discussion = holder.querySelector("#course-chat");
    if (discussion)
      discussion.onclick = () => {
        chatScope = "course:" + id;
        navigate("/equipe");
      };
    const action = holder.querySelector("#case-action");
    if (action)
      action.onclick = async () => {
        action.disabled = true;
        try {
          await dash(
            "/deliveries/" + id + (row.ownerId ? "/resolve" : "/claim"),
            { method: "POST" },
          );
          await refreshList();
          orderDetail(id, run, refreshList);
        } catch (error) {
          const note = holder.querySelector("#case-note");
          note.textContent = error.message;
          note.classList.add("error");
        } finally {
          action.disabled = false;
        }
      };
    const escalate = holder.querySelector("#case-escalate");
    if (escalate)
      escalate.onclick = async () => {
        escalate.disabled = true;
        try {
          await dash("/deliveries/" + id + "/escalate", { method: "POST" });
          await refreshList();
          orderDetail(id, run, refreshList);
        } catch (error) {
          const note = holder.querySelector("#case-note");
          note.textContent = error.message;
          note.classList.add("error");
        } finally {
          escalate.disabled = false;
        }
      };
    const assign = holder.querySelector("#driver-assign");
    if (assign)
      assign.onsubmit = (event) => {
        event.preventDefault();
        submit(assign, async (fields) => {
          await dash("/deliveries/" + id + "/assign", {
            method: "POST",
            body: {
              ...fields,
              replaceDriverId: replacing ? row.driverId : undefined,
            },
          });
          await refreshList();
          orderDetail(id, run, refreshList);
        });
      };
  } catch (error) {
    if (run === revision && id === selectedOrder)
      holder.innerHTML = panel("Détail de la course", empty(error.message));
  }
}
async function loadMaps() {
  const key = import.meta.env.VITE_GOOGLE_MAPS_API_KEY?.trim();
  if (!key)
    throw new Error(
      "La carte nécessite la configuration Google Maps du dashboard.",
    );
  if (!mapsPromise)
    mapsPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const timer = setTimeout(fail, 12000);
      function fail() {
        clearTimeout(timer);
        delete window.koliwaDashboardMaps;
        reject(new Error("La carte Google Maps est indisponible."));
      }
      window.gm_authFailure = fail;
      window.koliwaDashboardMaps = () => {
        clearTimeout(timer);
        delete window.koliwaDashboardMaps;
        resolve(window.google.maps);
      };
      script.src =
        "https://maps.googleapis.com/maps/api/js?" +
        new URLSearchParams({
          key,
          callback: "koliwaDashboardMaps",
          loading: "async",
          language: "fr",
          region: "BF",
          auth_referrer_policy: "origin",
        });
      script.async = true;
      script.referrerPolicy = "origin";
      script.onerror = fail;
      document.head.appendChild(script);
    });
  return mapsPromise;
}
let mapsApi;
let driverMap;
let driverMapNode;
let driverMarkers = [];
// Même règle que le dispatch backend : une position GPS de plus de 60 s
// n'est plus utilisable, donc le livreur n'est plus « en ligne ».
const DRIVER_SIGNAL_MS = 60 * 1000;
function driverOnline(driver) {
  const at = driver.location ? new Date(driver.location.updatedAt).getTime() : NaN;
  return (
    Boolean(driver.online) &&
    Number.isFinite(at) &&
    Date.now() - at <= DRIVER_SIGNAL_MS
  );
}
const driverPoints = (rows) =>
  rows
    .filter((row) => driverOnline(row) && row.location)
    .map((row) => ({
      ...row.location,
      label: `${row.name} · GPS ${age(row.location.updatedAt)}`,
    }));
async function showMap(node, help, rows) {
  const points = driverPoints(rows).filter(
    (point) =>
      Number.isFinite(point.latitude) && Number.isFinite(point.longitude),
  );
  if (!points.length) {
    help.textContent = "Aucune position disponible pour la carte.";
    return;
  }
  try {
    mapsApi ||= await loadMaps();
    if (!node.isConnected) return;
    if (driverMap && driverMapNode !== node) {
      driverMap = undefined;
      driverMarkers = [];
    }
    if (!driverMap) {
      // Une boîte non vide réserve l’espace nécessaire avant l’initialisation.
      node.textContent = " ";
      driverMap = new mapsApi.Map(node, {
        center: { lat: 12.368, lng: -1.526 },
        zoom: 12,
        mapTypeControl: false,
        streetViewControl: false,
      });
      driverMapNode = node;
    }
    for (const marker of driverMarkers) marker.setMap(null);
    const bounds = new mapsApi.LatLngBounds();
    driverMarkers = points.map((point) => {
      const position = { lat: point.latitude, lng: point.longitude };
      const marker = new mapsApi.Marker({
        map: driverMap,
        position,
        title: point.label,
      });
      bounds.extend(position);
      return marker;
    });
    if (points.length === 1) {
      driverMap.setCenter(bounds.getCenter());
      driverMap.setZoom(15);
    } else driverMap.fitBounds(bounds, 42);
    help.textContent = `${points.length} livreur(s) géolocalisé(s).`;
  } catch (error) {
    if (help.isConnected) help.textContent = error.message;
  }
}
function driverRows(rows) {
  if (!rows.length) return empty("Aucun livreur trouvé.");
  return rows
    .map((driver) => {
      const online = driverOnline(driver);
      const gps = driver.location
        ? `Dernier signal GPS · ${age(driver.location.updatedAt)}`
        : "Aucune position GPS reçue";
      const status = online
        ? driver.available
          ? "Disponible"
          : "En pause"
        : "Hors ligne";
      return `<div class="row"><div><p>${esc(driver.name)}</p><small>${gps}</small></div>
      <span class="pill ${online && driver.available ? "ok" : ""}">${status}</span></div>`;
    })
    .join("");
}
async function drivers(run) {
  const rows = await dash("/drivers");
  if (run !== revision) return;
  screen().innerHTML =
    heading(
      "Livreurs et carte",
      "Disponibilité et dernière position connue à Ouagadougou.",
    ) +
    `<div class="workspace">${panel(
      `Livreurs · ${rows.filter(driverOnline).length} en ligne`,
      `<div data-driver-rows>${driverRows(rows)}</div>`,
    )}
      ${panel("Carte des livreurs", '<div class="panel-body"><div class="map" id="drivers-map"></div><p class="quiet" id="drivers-map-help"></p></div>')}</div>`;
  const mapNode = document.querySelector("#drivers-map");
  const mapHelp = document.querySelector("#drivers-map-help");
  showMap(mapNode, mapHelp, rows);
  const tick = setInterval(async () => {
    if (run !== revision) return clearInterval(tick);
    if (document.visibilityState !== "visible") return;
    try {
      const fresh = await dash("/drivers");
      if (run !== revision) return clearInterval(tick);
      const holder = document.querySelector("[data-driver-rows]");
      if (!holder) return;
      holder.innerHTML = driverRows(fresh);
      if (mapNode.isConnected) showMap(mapNode, mapHelp, fresh);
    } catch {}
  }, 20000);
}

function teamOptions(selected = "") {
  return ["operations", "support", "finance", "marketing", "tech"]
    .map(
      (seat) =>
        `<option value="${seat}" ${selected === seat ? "selected" : ""}>${labels[seat]}</option>`,
    )
    .join("");
}
async function team(run, access = false) {
  const data = await dash("/team");
  if (run !== revision) return;
  const channels =
    profile.seat === "ceo"
      ? ["general", "operations", "support", "finance", "marketing", "tech"]
      : ["general", profile.seat];
  const scopes = [
    ["general", "Général"],
    ...channels
      .filter((channel) => channel !== "general")
      .map((channel) => [channel, labels[channel]]),
  ];
  if (chatScope.startsWith("course:"))
    scopes.push([chatScope, "Discussion de la course"]);
  for (const member of data.members.filter(
    (member) => member.active && member.id !== profile.id,
  ))
    scopes.push(["dm:" + member.id, member.name]);
  if (!scopes.some(([id]) => id === chatScope)) chatScope = "general";
  const scopeGroups = [
    ["Canaux", scopes.filter(([id]) => !id.startsWith("dm:"))],
    ["Messages privés", scopes.filter(([id]) => id.startsWith("dm:"))],
  ].filter(([, items]) => items.length);
  screen().innerHTML =
    heading(
      access ? "Accès de l’équipe" : "Équipe",
      access
        ? "Choisis le poste et transmets un lien individuel. Le membre crée son mot de passe à l’activation."
        : "Canaux internes et messages privés.",
    ) +
    `${
      !access
        ? `<div class="team-workspace">
    <label class="conversation-picker" for="conversation-select">Conversation
      <select id="conversation-select">${scopeGroups
        .map(
          ([name, items]) => `<optgroup label="${name}">
        ${items.map(([id, label]) => `<option value="${esc(id)}">${esc(label)}</option>`).join("")}</optgroup>`,
        )
        .join("")}</select>
    </label>
    <aside class="panel conversation-sidebar" aria-label="Conversations">
      ${scopeGroups
        .map(
          ([name, items]) => `<section><h2>${name}</h2>
        ${items.map(([scope, label]) => `<button type="button" data-scope="${esc(scope)}" aria-pressed="${scope === chatScope}">${esc(label)}</button>`).join("")}</section>`,
        )
        .join("")}
    </aside>
    <div id="chat" class="panel conversation-thread"></div></div>`
        : ""
    }
    ${
      access
        ? `<div class="workspace">${panel(
            "Inviter un membre",
            `<div class="panel-body"><form id="invite">
      <label>Adresse e-mail<input type="email" name="email" maxlength="150" required></label>
      <label>Poste<select name="team">${teamOptions()}</select></label>
      <label>Transmission<select name="delivery"><option value="email">Envoyer par e-mail</option><option value="link">Créer un lien à partager</option></select></label>
      <button type="submit" class="btn">Envoyer l’invitation</button><p class="notice" role="status"></p>
      <div id="invitation-link"></div></form></div>`,
          )}
    ${panel("Gérer les accès", '<div id="members"></div>')}
    </div><br>${panel(
      "Invitations récentes",
      data.invitations.length
        ? data.invitations
            .map(
              (item) =>
                `<div class="row"><div><p>${esc(item.email)}</p><small>${esc(labels[item.team])} · ${date(item.createdAt)}</small></div>
        <span class="pill">${item.usedAt ? "Clôturée" : new Date(item.expiresAt) < new Date() ? "Expirée" : "En attente"}</span></div>`,
            )
            .join("")
        : empty("Aucune invitation."),
    )}`
        : ""
    }`;
  const threadPicker = document.querySelector("#conversation-select");
  const scopeButtons = [...document.querySelectorAll("[data-scope]")];
  const switchChat = (scope) => {
    const conversation = scopes.find(([id]) => id === scope);
    if (!conversation) return;
    const [, title] = conversation;
    chatScope = scope;
    chatLast = undefined;
    threadPicker.value = scope;
    scopeButtons.forEach((button) =>
      button.setAttribute("aria-pressed", button.dataset.scope === scope),
    );
    const target = document.querySelector("#chat");
    target.innerHTML = `<header class="panel-header"><h2>${esc(title)}</h2></header><div class="panel-body">
      <div class="messages" id="messages">Chargement…</div>
      <form id="message-form"><label>Message<textarea name="body" rows="2" maxlength="2000" required></textarea></label>
      <button class="btn" type="submit">Envoyer</button><p class="notice" role="status"></p></form></div>`;
    const form = target.querySelector("form");
    form.onsubmit = (event) => {
      event.preventDefault();
      submit(form, async (fields) => {
        await dash("/messages", { method: "POST", body: { ...fields, scope } });
        form.reset();
        await refreshChat(run, scope);
      });
    };
    refreshChat(run, scope);
  };
  if (!access) {
    scopeButtons.forEach((button) => {
      button.onclick = () => switchChat(button.dataset.scope);
    });
    threadPicker.onchange = () => switchChat(threadPicker.value);
    switchChat(chatScope);
  }
  if (access) {
    const invitationForm = document.querySelector("#invite");
    const inviteButton = invitationForm.querySelector('button[type="submit"]');
    const deliveryMethod = invitationForm.elements.delivery;
    const updateInviteButton = () => {
      inviteButton.textContent =
        deliveryMethod.value === "link"
          ? "Créer le lien"
          : "Envoyer l’invitation";
    };
    deliveryMethod.onchange = updateInviteButton;
    invitationForm.onsubmit = (event) => {
      event.preventDefault();
      submit(invitationForm, async (fields) => {
        const result = await dash("/team/invite", {
          method: "POST",
          body: fields,
        });
        const link = document.querySelector("#invitation-link");
        link.replaceChildren();
        if (result.sent) {
          notice(invitationForm, "Invitation envoyée.");
          invitationForm.reset();
          updateInviteButton();
          return;
        }
        notice(
          invitationForm,
          fields.delivery === "link"
            ? "Lien créé. Il est valable 48 heures."
            : "E-mail indisponible. Transmettez ce lien à la personne invitée.",
        );
        const input = document.createElement("input");
        input.readOnly = true;
        input.setAttribute("aria-label", "Lien individuel à copier");
        input.value = result.link;
        input.onclick = () => input.select();
        const copy = document.createElement("button");
        copy.type = "button";
        copy.className = "btn secondary";
        copy.textContent = "Copier le lien";
        copy.onclick = async () => {
          try {
            await navigator.clipboard.writeText(input.value);
            copy.textContent = "Lien copié";
          } catch {
            input.focus();
            input.select();
          }
        };
        link.append(input, copy);
      });
    };
    const members = document.querySelector("#members");
    members.innerHTML = data.members
      .map(
        (member) => `<section class="panel-body"><h3>${esc(member.name)}</h3>
      <small>${esc(member.email || "")} · ${esc(labels[member.seat])}</small>
      ${
        member.manageable
          ? `<form data-member="${esc(member.id)}"><div class="form-grid">
        <label>Poste<select name="team">${teamOptions(member.seat)}</select></label>
        <label>Accès<select name="active"><option value="yes" ${member.active ? "selected" : ""}>Actif</option><option value="no" ${member.active ? "" : "selected"}>Suspendu</option></select></label>
        </div><button class="btn secondary" type="submit">Enregistrer</button><p class="notice" role="status"></p></form>`
          : ""
      }</section>`,
      )
      .join("");
    members.querySelectorAll("form").forEach(
      (form) =>
        (form.onsubmit = (event) => {
          event.preventDefault();
          submit(form, async ({ team, active }) => {
            await dash("/team/" + form.dataset.member, {
              method: "PATCH",
              body: { team, active: active === "yes" },
            });
            notice(form, "Accès mis à jour.");
          });
        }),
    );
  }
}
async function refreshChat(run, scope) {
  try {
    const rows = await dash("/messages?scope=" + encodeURIComponent(scope));
    const node = document.querySelector("#messages");
    if (revision !== run || scope !== chatScope || !node) return;
    const last = rows.at(-1)?.id || null;
    if (chatLast === last) return;
    chatLast = last;
    node.innerHTML = rows.length
      ? rows
          .map(
            (
              row,
            ) => `<div class="message ${row.authorId === profile.id ? "mine" : ""}">
      <small>${esc(row.author)} · ${date(row.createdAt)}</small><p>${esc(row.body)}</p></div>`,
          )
          .join("")
      : empty("Aucun message.");
    node.scrollTop = node.scrollHeight;
  } catch (error) {
    const node = document.querySelector("#messages");
    if (revision === run && scope === chatScope && node)
      node.textContent = error.message;
  }
}

async function broadcasts(run) {
  const rows = await dash("/broadcasts");
  if (run !== revision) return;
  screen().innerHTML =
    heading(
      "Diffusions",
      "Envoyer ou programmer un message dans la boîte de notifications de Koliwa ou de Koliwa Pro.",
    ) +
    `<div class="workspace">${panel(
      "Rédiger un message",
      `<div class="panel-body">
    <form id="broadcast"><div class="form-grid"><label>Application<select name="app">${hasSeat("operations") ? "" : '<option value="client">Koliwa</option>'}<option value="pro">Koliwa Pro</option></select></label>
    <label>Public<select name="audience">${hasSeat("support") ? "" : '<option value="all">Tous les utilisateurs</option><option value="group">Un groupe</option>'}<option value="person">Une personne</option></select></label></div>
    <div id="audience-target"></div>
    <label>Titre<input name="title" minlength="3" maxlength="160" required></label>
    <label>Message<textarea name="body" minlength="3" maxlength="1000" required></textarea></label>
    <div class="form-grid"><label>Page à ouvrir<select name="path"></select></label>
    <label>Programmer · heure de Ouagadougou<input type="datetime-local" name="scheduledAt"></label></div>
    <div class="inline">${btn("Vérifier les destinataires", 'id="preview"', "secondary")}<button class="btn" type="submit" disabled>Confirmer l’envoi</button></div>
    <p class="notice" role="status"></p></form></div>`,
    )}
    ${panel(
      "Historique",
      rows.length
        ? rows
            .map(
              (
                row,
              ) => `<div class="row"><div><p>${esc(row.title)}</p><small>${row.app === "pro" ? "Koliwa Pro" : "Koliwa"} · ${esc(row.author)} · ${date(row.sentAt || row.scheduledAt)}</small></div>
    <span class="pill">${row.cancelledAt ? "Annulée" : row.sentAt ? number(row.recipients) + " notification(s) déposée(s)" : new Date(row.scheduledAt) > new Date() ? "Programmée" : "En attente de publication"}</span></div>`,
            )
            .join("")
        : empty("Aucune diffusion."),
    )}</div>`;
  const form = document.querySelector("#broadcast");
  const target = form.querySelector("#audience-target");
  const send = form.querySelector("button[type=submit]");
  let preview;
  let requestId;
  function payload() {
    const fields = Object.fromEntries(new FormData(form));
    return {
      title: fields.title,
      body: fields.body,
      app: fields.app,
      audience: fields.audience,
      target: fields.target || undefined,
      path: fields.path || undefined,
      scheduledAt: localDate(fields.scheduledAt),
    };
  }
  function audience() {
    const pro = form.elements.app.value === "pro";
    form.elements.path.innerHTML =
      '<option value="">Aucune</option>' +
      (pro
        ? '<option value="/missions">Missions</option><option value="/compte">Compte</option><option value="/gains">Gains</option>'
        : '<option value="/order-history">Mes livraisons</option><option value="/profile">Profil</option>');
    const type = form.elements.audience.value;
    target.innerHTML =
      type === "all"
        ? ""
        : type === "group"
          ? `<label>Groupe<select name="target">${(pro ? ["courier", "driver"] : ["client", "business_admin"]).map((role) => `<option value="${role}">${labels[role]}</option>`).join("")}</select></label>`
          : '<label>Rechercher par nom ou e-mail exact<input id="find" type="search" maxlength="100"></label><div id="results"></div><input type="hidden" name="target">';
    const field = target.querySelector("#find");
    if (!field) return;
    let timer;
    field.oninput = () => {
      clearTimeout(timer);
      form.elements.target.value = "";
      target.querySelector("#results").replaceChildren();
      if (field.value.trim().length < 3) return;
      timer = setTimeout(async () => {
        const term = field.value;
        try {
          const matches = await dash(
            `/broadcasts/recipients?app=${form.elements.app.value}&q=${encodeURIComponent(term)}`,
          );
          if (!field.isConnected || field.value !== term) return;
          const results = target.querySelector("#results");
          results.innerHTML = matches.length
            ? matches
                .map(
                  (row) =>
                    `<button class="row" type="button" data-id="${esc(row.id)}"><span>${esc(row.name)} · ${esc(labels[row.role])}</span></button>`,
                )
                .join("")
            : empty("Aucun compte correspondant.");
          results.querySelectorAll("button").forEach(
            (button) =>
              (button.onclick = () => {
                form.elements.target.value = button.dataset.id;
                field.value = button.textContent.trim();
                results.replaceChildren();
                invalidate();
              }),
          );
        } catch (error) {
          if (field.isConnected) notice(form, error.message, true);
        }
      }, 270);
    };
  }
  function invalidate() {
    preview = null;
    requestId = undefined;
    send.disabled = true;
    notice(form, "");
  }
  form.oninput = invalidate;
  form.elements.app.onchange = audience;
  form.elements.audience.onchange = audience;
  audience();
  form.querySelector("#preview").onclick = async (event) => {
    if (!form.reportValidity()) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const body = payload();
      const result = await dash("/broadcasts/preview", {
        method: "POST",
        body,
      });
      if (JSON.stringify(body) !== JSON.stringify(payload())) return;
      preview = result.count ? JSON.stringify(body) : null;
      send.disabled = !preview;
      notice(
        form,
        result.count
          ? `${number(result.count)} destinataire(s) · ${body.scheduledAt ? date(body.scheduledAt) : "envoi immédiat"}`
          : "Aucun compte actif ne correspond à cette sélection.",
      );
    } catch (error) {
      notice(form, error.message, true);
    } finally {
      button.disabled = false;
    }
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    if (preview !== JSON.stringify(payload())) return invalidate();
    submit(form, async () => {
      requestId ||= crypto.randomUUID();
      await dash("/broadcasts", {
        method: "POST",
        body: { ...payload(), requestId },
      });
      preview = null;
      render();
    });
  };
}

async function chime() {
  try {
    audio ||= new AudioContext();
    await audio.resume();
    if (audio.state !== "running") return;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.frequency.value = 740;
    oscillator.type = "sine";
    gain.gain.setValueAtTime(0.065, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.12);
    oscillator.connect(gain);
    gain.connect(audio.destination);
    oscillator.start();
    oscillator.stop(audio.currentTime + 0.13);
  } catch {}
}
function primeSound() {
  if (localStorage.getItem("koliwa_team_sound") !== "on") return;
  try {
    audio ||= new AudioContext();
    if (audio.state === "suspended") void audio.resume().catch(() => undefined);
  } catch {}
}
let checkingInbox = false;
async function checkInbox() {
  if (!profile || checkingInbox || document.visibilityState !== "visible")
    return;
  const userId = profile.id;
  checkingInbox = true;
  try {
    const rows = await dash("/inbox");
    if (!profile || profile.id !== userId) return;
    const current = new Map(rows.map((row) => [row.scope, row.id]));
    const fresh = inboxIds
      ? rows.filter(
          (row) =>
            row.authorId !== userId && inboxIds.get(row.scope) !== row.id,
        )
      : [];
    if (fresh.length) {
      const incident = fresh.some((row) => row.scope.startsWith("incident:"));
      pendingInboxPath = incident ? "/incidents" : "/equipe";
      const button = document.querySelector("#open-messages");
      if (button) {
        const text = incident ? "Nouvel incident" : "Nouveau message";
        button.classList.add("has-alert");
        button.setAttribute("aria-label", text);
        button.setAttribute("title", text);
        const label = button.querySelector(".messages-label");
        if (label) label.textContent = text;
      }
      if (
        localStorage.getItem("koliwa_team_sound") === "on" &&
        audio?.state === "running"
      )
        await chime();
    }
    inboxIds = current;
    if (location.pathname === "/equipe") await refreshChat(revision, chatScope);
  } catch {
  } finally {
    checkingInbox = false;
  }
}
setInterval(checkInbox, 7000);
if (sessionStorage.getItem(tokenKey) && location.pathname !== "/invitation") {
  app.innerHTML = '<p class="boot">Vérification de votre session…</p>';
  dash("/me")
    .then((user) => {
      profile = user;
      render();
    })
    .catch((error) => {
      auth();
      notice(document.querySelector("#auth-form"), error.message, true);
    });
} else auth();
