// Calendrier et tâches datées de l'équipe Koliwa.
// Ouagadougou est en UTC+0 toute l'année : les calculs en UTC correspondent
// exactement à l'heure affichée dans le dashboard.

const priorities = { low: 'Basse', normal: 'Normale', high: 'Haute' };
const dayKeyFormat = new Intl.DateTimeFormat('fr-CA', {
  timeZone: 'Africa/Ouagadougou',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const timeFormat = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Africa/Ouagadougou',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const monthFormat = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Africa/Ouagadougou',
  month: 'long',
  year: 'numeric',
});
const longDayFormat = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Africa/Ouagadougou',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});
const weekdays = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];

const keyOf = (value) => dayKeyFormat.format(new Date(value));
const dayAt = (key, hours = 12) => {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, hours));
};
const todayKey = () => keyOf(new Date());

/** 42 cases (6 semaines) à partir du lundi de la semaine du 1er. */
function gridDays(year, month) {
  const first = new Date(Date.UTC(year, month, 1, 12));
  const start = new Date(first);
  start.setUTCDate(1 - ((first.getUTCDay() + 6) % 7));
  const days = [];
  for (let index = 0; index < 42; index += 1) {
    const day = new Date(start);
    day.setUTCDate(start.getUTCDate() + index);
    days.push(day);
  }
  // Retire la dernière ligne quand elle est entièrement hors du mois.
  const outside = days
    .slice(35)
    .every((day) => day.getUTCMonth() !== month);
  return outside ? days.slice(0, 35) : days;
}

export async function mountTasks(root, { request, esc, isCurrent }) {
  const api = (path, options) => request('/dashboard' + path, options);
  const [startYear, startMonth] = todayKey().split('-').map(Number);
  let cursor = { year: startYear, month: startMonth - 1 };
  let selected = todayKey();
  let tasks = [];
  let members = [];
  let busy = false;

  root.innerHTML = `<div class="tasks-board">
    <header class="applications-heading"><h1>Tâches et calendrier</h1>
      <p>Planifie les tâches de l’équipe. Un rappel part 30 minutes avant l’échéance.</p></header>
    <div class="tasks-layout">
      <section class="panel">
        <header class="panel-header"><h2 data-month>—</h2>
          <div class="cal-nav" role="group" aria-label="Changer de mois">
            <button type="button" class="btn secondary small" data-cal="prev" aria-label="Mois précédent">‹</button>
            <button type="button" class="btn secondary small" data-cal="today">Aujourd’hui</button>
            <button type="button" class="btn secondary small" data-cal="next" aria-label="Mois suivant">›</button>
          </div>
        </header>
        <div class="panel-body">
          <div class="cal-weekdays" aria-hidden="true">${weekdays.map((day) => `<span>${day}</span>`).join('')}</div>
          <div class="cal-grid" data-grid></div>
          <p class="quiet" data-cal-note></p>
        </div>
      </section>
      <section class="panel">
        <header class="panel-header"><h2 data-day-title>—</h2><span class="quiet" data-day-count></span></header>
        <div class="panel-body">
          <div class="task-list" data-day-list></div>
          <form class="task-form" data-form>
            <h3>Nouvelle tâche</h3>
            <label>Titre<input name="title" maxlength="160" required placeholder="Ex. Valider les pénalités du mois"></label>
            <div class="task-row">
              <label>Date<input name="date" type="date" required data-date></label>
              <label>Heure<input name="time" type="time" value="09:00" required></label>
            </div>
            <div class="task-row">
              <label>Priorité<select name="priority">
                <option value="normal">Normale</option>
                <option value="high">Haute</option>
                <option value="low">Basse</option>
              </select></label>
              <label>Assigner à<select name="assigneeId" data-assignees><option value="">Toute l’équipe</option></select></label>
            </div>
            <label>Note<textarea name="notes" rows="2" maxlength="2000"></textarea></label>
            <button class="btn" type="submit">Ajouter la tâche</button>
            <p class="notice" role="status"></p>
          </form>
        </div>
      </section>
    </div>
  </div>`;

  const monthTitle = root.querySelector('[data-month]');
  const grid = root.querySelector('[data-grid]');
  const note = root.querySelector('[data-cal-note]');
  const dayTitle = root.querySelector('[data-day-title]');
  const dayCount = root.querySelector('[data-day-count]');
  const dayList = root.querySelector('[data-day-list]');
  const form = root.querySelector('[data-form]');
  const dateInput = root.querySelector('[data-date]');
  const assignees = root.querySelector('[data-assignees]');
  const notice = form.querySelector('.notice');

  const notify = (message, error = false) => {
    if (!notice) return;
    notice.textContent = message;
    notice.classList.toggle('error', error);
  };
  const dayTasks = () =>
    tasks
      .filter((task) => keyOf(task.dueAt) === selected)
      .sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));

  function paintGrid() {
    monthTitle.textContent = monthFormat.format(
      new Date(Date.UTC(cursor.year, cursor.month, 1, 12)),
    );
    const keys = gridDays(cursor.year, cursor.month);
    const byDay = new Map();
    for (const task of tasks) {
      const key = keyOf(task.dueAt);
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key).push(task);
    }
    const now = todayKey();
    grid.innerHTML = keys
      .map((day) => {
        const key = keyOf(day);
        const items = (byDay.get(key) || []).sort(
          (a, b) => new Date(a.dueAt) - new Date(b.dueAt),
        );
        const chips = items
          .slice(0, 3)
          .map(
            (task) =>
              `<span class="cal-chip${task.status === 'done' ? ' is-done' : ''}${task.priority === 'high' && task.status !== 'done' ? ' is-high' : ''}">${esc(task.title)}</span>`,
          )
          .join('');
        const more =
          items.length > 3
            ? `<span class="cal-more">+${items.length - 3}</span>`
            : '';
        const classes = [
          'cal-day',
          day.getUTCMonth() === cursor.month ? '' : 'is-out',
          key === selected ? 'is-selected' : '',
          key === now ? 'is-today' : '',
        ]
          .filter(Boolean)
          .join(' ');
        return `<button type="button" class="${classes}" data-day="${key}" aria-pressed="${key === selected}">
          <span class="cal-number">${day.getUTCDate()}</span>${chips}${more}</button>`;
      })
      .join('');
    grid.querySelectorAll('[data-day]').forEach((button) => {
      button.onclick = () => {
        selected = button.dataset.day;
        if (cursor.year !== Number(selected.slice(0, 4)) || cursor.month !== Number(selected.slice(5, 7)) - 1) {
          cursor = {
            year: Number(selected.slice(0, 4)),
            month: Number(selected.slice(5, 7)) - 1,
          };
        }
        paintGrid();
        paintDay();
      };
    });
  }

  function paintDay() {
    const date = dayAt(selected, 12);
    dayTitle.textContent = longDayFormat.format(date);
    dateInput.value = selected;
    const items = dayTasks();
    const open = items.filter((task) => task.status === 'todo').length;
    dayCount.textContent = items.length
      ? `${open} à faire · ${items.length - open} terminée(s)`
      : 'Aucune tâche';
    if (!items.length) {
      dayList.innerHTML = '<p class="empty">Aucune tâche ce jour-là.</p>';
      return;
    }
    dayList.innerHTML = items
      .map((task) => {
        const done = task.status === 'done';
        const info = [
          timeFormat.format(new Date(task.dueAt)),
          priorities[task.priority] || 'Normale',
          task.assigneeName || 'Toute l’équipe',
        ].join(' · ');
        return `<div class="task-row-item${done ? ' is-done' : ''}">
          <div>
            <p><strong>${esc(task.title)}</strong></p>
            <small>${esc(info)}</small>
            ${task.late ? '<span class="pill hot">En retard</span>' : ''}
            ${task.notes ? `<p class="quiet">${esc(task.notes)}</p>` : ''}
          </div>
          <button type="button" class="btn ${done ? 'secondary' : ''} small" data-toggle="${esc(task.id)}" data-status="${done ? 'done' : 'todo'}">${done ? 'Rouvrir' : 'Terminer'}</button>
        </div>`;
      })
      .join('');
    dayList.querySelectorAll('[data-toggle]').forEach((button) => {
      button.onclick = async () => {
        if (busy) return;
        busy = true;
        button.disabled = true;
        try {
          await api('/tasks/' + encodeURIComponent(button.dataset.toggle), {
            method: 'PATCH',
            body: { status: button.dataset.status === 'done' ? 'todo' : 'done' },
          });
          await load();
        } catch (error) {
          notify(error.message, true);
          button.disabled = false;
        } finally {
          busy = false;
        }
      };
    });
  }

  async function load() {
    const keys = gridDays(cursor.year, cursor.month);
    const from = dayAt(keyOf(keys[0]), 0).toISOString();
    const to = new Date(
      dayAt(keyOf(keys[keys.length - 1]), 0).getTime() + 24 * 60 * 60 * 1000,
    ).toISOString();
    const rows = await api(
      `/tasks?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    );
    if (!isCurrent()) return;
    tasks = Array.isArray(rows) ? rows : [];
    const open = tasks.filter((task) => task.status === 'todo').length;
    note.textContent = tasks.length
      ? `${tasks.length} tâche(s) sur la période · ${open} à faire`
      : 'Aucune tâche sur la période.';
    paintGrid();
    paintDay();
  }

  root.querySelectorAll('[data-cal]').forEach((button) => {
    button.onclick = async () => {
      const action = button.dataset.cal;
      if (action === 'today') {
        const key = todayKey();
        selected = key;
        cursor = { year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) - 1 };
      } else {
        const step = action === 'next' ? 1 : -1;
        const next = new Date(Date.UTC(cursor.year, cursor.month + step, 1, 12));
        cursor = { year: next.getUTCFullYear(), month: next.getUTCMonth() };
      }
      try {
        await load();
      } catch (error) {
        if (isCurrent()) note.textContent = error.message;
      }
    };
  });

  form.onsubmit = async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type=submit]');
    const fields = Object.fromEntries(new FormData(form));
    if (busy) return;
    busy = true;
    button.disabled = true;
    notify('');
    try {
      await api('/tasks', {
        method: 'POST',
        body: {
          title: fields.title,
          notes: fields.notes || undefined,
          dueAt: `${fields.date}T${fields.time}:00Z`,
          priority: fields.priority,
          assigneeId: fields.assigneeId || undefined,
        },
      });
      form.reset();
      dateInput.value = selected;
      form.elements.time.value = '09:00';
      await load();
      notify('Tâche ajoutée.');
    } catch (error) {
      notify(error.message, true);
    } finally {
      busy = false;
      button.disabled = false;
    }
  };

  try {
    const team = await api('/team');
    if (!isCurrent()) return;
    members = (team?.members || []).filter((member) => member.active);
    assignees.insertAdjacentHTML(
      'beforeend',
      members
        .map(
          (member) =>
            `<option value="${esc(member.id)}">${esc(member.name)}</option>`,
        )
        .join(''),
    );
  } catch {
    // Liste des membres indisponible : on garde « Toute l’équipe ».
  }
  // Le calendrier s’affiche même si les tâches ne peuvent pas être chargées.
  paintGrid();
  paintDay();
  try {
    await load();
  } catch (error) {
    if (!isCurrent()) return;
    note.textContent = error.message;
    notify(error.message, true);
  }
}
