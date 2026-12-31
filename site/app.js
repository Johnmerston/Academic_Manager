(function () {
  'use strict';

  const cfg = window.PLANNER_CONFIG || {};
  const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const QUEUE_KEY = 'planner.pending';
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const truthy = (v) => v === true || v === 'TRUE' || v === 'true';
  const uuid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2));
  const todayIso = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const st = {
    server: null,
    data: null,
    calMap: {},
    month: null,
    selected: null,
    section: 'ALL',
    openAtt: null,
    queue: [],
    pushing: false,
  };

  const apiUrl = () => localStorage.getItem('planner.apiUrl') || cfg.apiUrl || '';
  const token = () => localStorage.getItem('planner.token') || '';

  function loadQueue() {
    try {
      st.queue = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    } catch (err) {
      st.queue = [];
    }
  }
  function saveQueue() {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(st.queue));
  }

  function notice(msg, isError) {
    const el = $('#notice');
    el.textContent = msg;
    el.className = 'notice' + (isError ? ' error' : '');
    el.hidden = !msg;
    if (msg && !isError) setTimeout(() => { if (el.textContent === msg) el.hidden = true; }, 3500);
  }

  async function readJson(res) {
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch (err) {
      throw new Error('The web app URL did not return data. Use the URL that ends in /exec from Deploy > Manage deployments (not the editor link), set Who has access to Anyone, and open that URL once in this browser while signed in as the script owner.');
    }
  }

  async function api(action, payload) {
    const res = await fetch(apiUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token: token(), action, payload: payload || {} }),
    });
    const json = await readJson(res);
    if (!json.ok) throw new Error(json.error || 'Request failed');
    return json.data;
  }

  async function fetchState() {
    if (!apiUrl()) throw new Error('Enter the web app URL in Connection first.');
    const res = await fetch(apiUrl() + '?action=state&token=' + encodeURIComponent(token()));
    const json = await readJson(res);
    if (!json.ok) throw new Error(json.error || 'Could not load data');
    return json.data;
  }

  function addDays(iso, n) {
    const d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function weekdayOf(iso) {
    return new Date(iso + 'T00:00:00Z').getUTCDay();
  }
  function defaultWorking(rules, d) {
    const wd = weekdayOf(d);
    return (wd >= 1 && wd <= 5 && !rules.holidays[d]) || !!rules.extraWorking[d];
  }

  function buildCalendar(rules, overrides, from, to) {
    const isWorking = (d) => (overrides.hasOwnProperty(d) ? overrides[d] : defaultWorking(rules, d));
    const dayOrders = {};
    rules.semesters.forEach((s) => {
      let i = 0;
      for (let d = s.start; d <= s.end; d = addDays(d, 1)) {
        if (isWorking(d)) {
          dayOrders[d] = (i % 6) + 1;
          i++;
        }
      }
    });
    const academic = {};
    rules.academicDates.forEach(([d, label]) => { (academic[d] = academic[d] || []).push(label); });
    const out = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      out.push({
        date: d,
        weekday: weekdayOf(d),
        dayOrder: dayOrders[d] || null,
        working: isWorking(d),
        override: overrides.hasOwnProperty(d) ? (overrides[d] ? 'W' : 'N') : null,
        holiday: rules.holidays[d] || null,
        extra: rules.extraWorking[d] || null,
        academic: academic[d] || [],
        inSemester: rules.semesters.some((s) => d >= s.start && d <= s.end),
      });
    }
    return out;
  }

  // Server data with the local queue applied on top, so edits show instantly.
  function overlay(server, queue) {
    const data = Object.assign({}, server);
    let events = server.events.slice();
    let syllabus = server.syllabus.slice();
    let attendance = server.attendance.slice();
    const overrides = {};
    server.daystatus.forEach((r) => { overrides[String(r.date)] = r.working === 'W'; });
    queue.forEach((op) => {
      const p = op.payload || {};
      switch (op.action) {
        case 'addEvent':
          events.push({ id: p.id, date: p.date, title: p.title, kind: p.kind, courseId: p.courseId || '', section: p.section || '', notes: p.notes || '' });
          break;
        case 'deleteEvent':
          events = events.filter((e) => e.id !== p.id);
          break;
        case 'addTopic':
          syllabus.push({ id: p.id, courseId: p.courseId, unit: p.unit, topic: p.topic, done: false });
          break;
        case 'toggleTopic':
          syllabus = syllabus.map((t) => (t.id === p.id ? Object.assign({}, t, { done: !!p.done }) : t));
          break;
        case 'deleteTopic':
          syllabus = syllabus.filter((t) => t.id !== p.id);
          break;
        case 'saveAttendance':
          attendance = attendance.filter((a) => !(a.date === p.date && a.slot === p.slot && a.courseId === p.courseId));
          Object.keys(p.records || {}).forEach((roll) => {
            attendance.push({ date: p.date, slot: p.slot, courseId: p.courseId, roll: roll, status: p.records[roll] === 'A' ? 'A' : 'P' });
          });
          break;
        case 'setDayWorking':
          overrides[p.date] = !!p.working;
          break;
      }
    });
    data.events = events;
    data.syllabus = syllabus;
    data.attendance = attendance;
    data.calendar = buildCalendar(server.rules, overrides, '2026-06-01', '2027-05-31');
    return data;
  }

  function rebuild() {
    st.data = overlay(st.server, st.queue);
    st.calMap = {};
    st.data.calendar.forEach((c) => { st.calMap[c.date] = c; });
  }

  async function load() {
    st.server = await fetchState();
    if (!st.month) {
      const t = todayIso();
      st.month = (t >= '2026-06-01' && t <= '2027-05-31') ? t.slice(0, 7) : '2026-06';
    }
    $('#connect').hidden = true;
    $('#app').hidden = false;
    rebuild();
    render();
    updatePush();
  }

  function enqueue(action, payload, message) {
    st.queue.push({ action: action, payload: payload });
    saveQueue();
    rebuild();
    render();
    updatePush();
    if (message) notice(message);
  }

  function updatePush() {
    const n = st.queue.length;
    const btn = $('#pushBtn');
    btn.textContent = n ? `Push ${n} change${n === 1 ? '' : 's'}` : 'Nothing to push';
    btn.disabled = !n || st.pushing;
    $('#discardBtn').hidden = !n;
  }

  async function pushChanges() {
    if (!st.queue.length || st.pushing) return;
    st.pushing = true;
    updatePush();
    const ops = st.queue.slice();
    try {
      await api('batch', { ops: ops });
      st.queue = [];
      saveQueue();
      await load();
      notice(`Pushed ${ops.length} change${ops.length === 1 ? '' : 's'}.`);
    } catch (err) {
      notice('Push failed. Your changes are kept on this device: ' + (err.message || err), true);
    } finally {
      st.pushing = false;
      updatePush();
    }
  }

  function discardChanges() {
    if (!st.queue.length) return;
    if (!confirm(`Discard ${st.queue.length} unpushed change(s)?`)) return;
    st.queue = [];
    saveQueue();
    rebuild();
    render();
    updatePush();
    notice('Unpushed changes discarded.');
  }

  async function run(fn) {
    try {
      await fn();
    } catch (err) {
      notice(err.message || String(err), true);
    }
  }

  function courseById(id) {
    return (st.data.courses || []).find((c) => c.id === id);
  }
  function sectionOK(section) {
    return st.section === 'ALL' || !section || section === st.section;
  }
  function slotIdx(slot) {
    const i = st.data.slots.indexOf(slot);
    return i < 0 ? 99 : i;
  }
  function shiftMonth(ym, delta) {
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  function fmtDate(iso) {
    return new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  }
  function kindClass(kind) {
    return 'kind-' + String(kind || 'custom').toLowerCase();
  }

  function render() {
    if (!st.data) return;
    renderCalendar();
    renderDay();
    renderUpcoming();
    renderSyllabus();
  }

  function renderCalendar() {
    const [y, m] = st.month.split('-').map(Number);
    $('#monthLabel').textContent = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    let html = '';
    for (let i = 0; i < lead; i++) html += '<div class="cell blank"></div>';
    for (let d = 1; d <= days; d++) {
      const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const c = st.calMap[iso] || {};
      const cls = ['cell'];
      if (c.dayOrder) cls.push('working');
      if (c.holiday) cls.push('holiday');
      if (iso === st.selected) cls.push('selected');
      const evs = st.data.events.filter((e) => e.date === iso && sectionOK(e.section));
      html += `<div class="${cls.join(' ')}" data-date="${iso}">
        <div class="cell-top"><span class="num">${d}</span>${c.dayOrder ? `<span class="do">DO ${c.dayOrder}</span>` : ''}</div>
        ${c.holiday ? `<span class="tag hol">${esc(c.holiday)}</span>` : ''}
        ${(c.academic || []).map((a) => `<span class="tag acad">${esc(a)}</span>`).join('')}
        ${evs.map((e) => `<span class="tag ev ${kindClass(e.kind)}">${esc(e.title)}</span>`).join('')}
      </div>`;
    }
    $('#grid').innerHTML = html;
  }

  function renderUpcoming() {
    const today = todayIso();
    const items = st.data.events
      .filter((e) => e.date >= today && sectionOK(e.section))
      .sort((a, b) => (a.date < b.date ? -1 : 1))
      .slice(0, 8);
    $('#upcoming').innerHTML = items.length
      ? items.map((e) => `<li><strong>${esc(e.title)}</strong> <span class="tag ev ${kindClass(e.kind)}" style="display:inline-block">${esc(e.kind)}</span><div class="muted">${esc(e.date)}${e.section ? ' · ' + esc(e.section) : ''}${e.courseId && courseById(e.courseId) ? ' · ' + esc(courseById(e.courseId).name) : ''}</div></li>`).join('')
      : '<li class="muted">Nothing scheduled yet.</li>';
  }

  function renderDay() {
    const el = $('#day');
    if (!st.selected) {
      el.innerHTML = '<p class="muted">Select a date to see its day order, classes, attendance and events.</p>';
      return;
    }
    const iso = st.selected;
    const c = st.calMap[iso] || {};
    let html = `<h2>${esc(fmtDate(iso))}</h2>`;
    html += c.dayOrder ? `<p class="do-big">Day order ${c.dayOrder}</p>` : '<p class="muted">No class day</p>';
    if (c.override === 'W') html += '<p><span class="tag acad">Set as working day</span></p>';
    if (c.override === 'N') html += '<p><span class="tag hol">Set as non-working day</span></p>';
    html += `<p><button class="ghost small" id="toggleDay" data-date="${esc(iso)}" data-working="${c.working ? 'true' : 'false'}">${c.working ? 'Mark as non-working day' : 'Mark as working day'}</button></p>`;
    if (c.holiday) html += `<p><span class="tag hol">${esc(c.holiday)}</span></p>`;
    if (c.extra) html += `<p><span class="tag acad">${esc(c.extra)}</span></p>`;
    (c.academic || []).forEach((a) => { html += `<p><span class="tag acad">${esc(a)}</span></p>`; });

    html += '<h3>Classes</h3>';
    if (c.dayOrder) {
      const rows = st.data.timetable
        .filter((t) => Number(t.dayOrder) === Number(c.dayOrder) && sectionOK(t.section))
        .sort((a, b) => slotIdx(a.slot) - slotIdx(b.slot));
      if (!rows.length) html += '<p class="muted">No classes in this section.</p>';
      rows.forEach((t) => {
        const course = courseById(t.courseId) || {};
        const key = [iso, t.slot, t.courseId].join('|');
        const open = st.openAtt === key;
        html += `<div class="class-row">
          <div><strong>${esc(t.slot)}</strong><br>${esc(course.name || t.courseId)} <span class="muted">${esc(course.section || '')}</span></div>
          <button class="ghost small" data-att="${esc(key)}">${open ? 'Close' : 'Attendance'}</button>
        </div>`;
        if (open) html += attendanceForm(iso, t.slot, t.courseId);
      });
    }

    html += '<h3>Events</h3>' + eventsHtml(iso) + eventForm(iso);
    el.innerHTML = html;
  }

  function attendanceForm(iso, slot, courseId) {
    const course = courseById(courseId) || {};
    const students = st.data.students.filter((s) => s.section === course.section);
    const existing = {};
    st.data.attendance
      .filter((a) => a.date === iso && a.slot === slot && a.courseId === courseId)
      .forEach((a) => { existing[a.roll] = a.status; });
    const rows = students.map((s, i) => {
      const present = (existing[s.roll] || 'P') === 'P';
      return `<tr><td>${i + 1}</td><td>${esc(s.roll)}</td><td>${esc(s.name)}</td>
        <td><input type="checkbox" data-roll="${esc(s.roll)}" ${present ? 'checked' : ''}></td></tr>`;
    }).join('');
    return `<form class="att" id="attForm" data-date="${esc(iso)}" data-slot="${esc(slot)}" data-course="${esc(courseId)}">
      <p class="muted">Untick a student to mark absent.</p>
      <table><thead><tr><th>#</th><th>Roll</th><th>Name</th><th>Present</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="muted">No students for this section.</td></tr>'}</tbody></table>
      <div class="row" style="margin-top:8px"><button type="submit">Save attendance</button></div>
    </form>`;
  }

  function eventsHtml(iso) {
    const evs = st.data.events.filter((e) => e.date === iso && sectionOK(e.section));
    if (!evs.length) return '<p class="muted">Nothing scheduled on this day.</p>';
    return '<ul class="list">' + evs.map((e) => {
      const course = e.courseId && courseById(e.courseId);
      return `<li>
        <span class="tag ev ${kindClass(e.kind)}" style="display:inline-block">${esc(e.kind)}</span>
        <strong>${esc(e.title)}</strong>
        ${course ? `<div class="muted">${esc(course.name)}</div>` : ''}
        ${e.section ? `<div class="muted">${esc(e.section)}</div>` : ''}
        ${e.notes ? `<div class="muted">${esc(e.notes)}</div>` : ''}
        <button class="ghost small" data-del="${esc(e.id)}" style="margin-top:6px">Delete</button>
      </li>`;
    }).join('') + '</ul>';
  }

  function eventForm(iso) {
    const courseOpts = '<option value="">No course</option>' + (st.data.courses || [])
      .map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.section)})</option>`).join('');
    const kindOpts = (st.data.kinds || []).map((k) => `<option>${esc(k)}</option>`).join('');
    return `<h3>Add to this day</h3>
      <form id="eventForm" class="stack" data-date="${esc(iso)}">
        <input name="title" placeholder="Title, e.g. Unit II class test" required>
        <div class="row">
          <select name="kind">${kindOpts}</select>
          <select name="section"><option value="">Both sections</option><option value="PG1">PG I</option><option value="PG2">PG II</option></select>
        </div>
        <select name="courseId">${courseOpts}</select>
        <input name="notes" placeholder="Notes (optional)">
        <button type="submit">Add to calendar</button>
      </form>`;
  }

  function renderSyllabus() {
    const sel = $('#topicCourse');
    const courses = st.data.courses.filter((c) => sectionOK(c.section));
    const prev = sel.value;
    sel.innerHTML = st.data.courses.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.section)})</option>`).join('');
    if (prev) sel.value = prev;

    const units = new Set(st.data.syllabus.map((t) => t.unit));
    $('#unitList').innerHTML = [...units].map((u) => `<option value="${esc(u)}">`).join('');

    $('#courses').innerHTML = courses.map((c) => {
      const topics = st.data.syllabus.filter((t) => t.courseId === c.id);
      const unitNames = [...new Set(topics.map((t) => t.unit))];
      const body = unitNames.map((u) => `<h4>${esc(u)}</h4><ul class="topics">` + topics
        .filter((t) => t.unit === u)
        .map((t) => `<li><label><input type="checkbox" data-topic="${esc(t.id)}" ${truthy(t.done) ? 'checked' : ''}><span>${esc(t.topic)}</span></label></li>`)
        .join('') + '</ul>').join('');
      return `<div class="panel course">
        <h3>${esc(c.name)} <span class="muted">${esc(c.section)} · ${esc(c.code)}</span></h3>
        ${body || '<p class="muted">No syllabus yet.</p>'}
        ${attendanceSummary(c)}
      </div>`;
    }).join('') || '<p class="muted">No courses for this section.</p>';
  }

  function attendanceSummary(course) {
    const recs = st.data.attendance.filter((a) => a.courseId === course.id);
    const sessions = new Set(recs.map((a) => a.date + '|' + a.slot));
    if (!sessions.size) return '<p class="muted">No attendance marked yet.</p>';
    const students = st.data.students.filter((s) => s.section === course.section);
    const rows = students.map((s) => {
      const mine = recs.filter((a) => a.roll === s.roll);
      const present = mine.filter((a) => a.status === 'P').length;
      const pct = mine.length ? Math.round((100 * present) / mine.length) : 0;
      return `<tr><td>${esc(s.roll)}</td><td>${esc(s.name)}</td><td>${present}/${mine.length}</td><td>${pct}%</td></tr>`;
    }).join('');
    return `<details><summary>Attendance summary (${sessions.size} sessions)</summary>
      <table><thead><tr><th>Roll</th><th>Name</th><th>Present</th><th>%</th></tr></thead><tbody>${rows}</tbody></table></details>`;
  }

  function showView(tab) {
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $('#view-calendar').hidden = tab !== 'calendar';
    $('#view-syllabus').hidden = tab !== 'syllabus';
  }

  function openConnect() {
    $('#apiUrl').value = apiUrl();
    $('#token').value = token();
    $('#connect').hidden = false;
    $('#app').hidden = true;
  }

  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t.id === 'toggleDay') {
      enqueue('setDayWorking', { date: t.dataset.date, working: t.dataset.working !== 'true' }, 'Day updated. Push to save.');
      return;
    }
    const cell = t.closest('.cell[data-date]');
    if (cell) {
      st.selected = cell.dataset.date;
      st.openAtt = null;
      render();
      return;
    }
    if (t.dataset.att) {
      st.openAtt = st.openAtt === t.dataset.att ? null : t.dataset.att;
      renderDay();
      return;
    }
    if (t.dataset.del) {
      if (!confirm('Delete this event?')) return;
      enqueue('deleteEvent', { id: t.dataset.del }, 'Event deleted. Push to save.');
    }
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.topic) {
      enqueue('toggleTopic', { id: t.dataset.topic, done: t.checked });
    }
  });

  document.addEventListener('submit', (e) => {
    const form = e.target;
    e.preventDefault();
    if (form.id === 'eventForm') {
      const f = new FormData(form);
      enqueue('addEvent', {
        id: uuid(),
        date: form.dataset.date,
        title: String(f.get('title') || '').trim(),
        kind: f.get('kind'),
        section: f.get('section'),
        courseId: f.get('courseId'),
        notes: String(f.get('notes') || '').trim(),
      }, 'Added to calendar. Push to save.');
    } else if (form.id === 'attForm') {
      const records = {};
      form.querySelectorAll('input[data-roll]').forEach((i) => { records[i.dataset.roll] = i.checked ? 'P' : 'A'; });
      st.openAtt = null;
      enqueue('saveAttendance', { date: form.dataset.date, slot: form.dataset.slot, courseId: form.dataset.course, records: records }, 'Attendance saved. Push to save.');
    } else if (form.id === 'topicForm') {
      const f = new FormData(form);
      form.reset();
      enqueue('addTopic', { id: uuid(), courseId: f.get('courseId'), unit: String(f.get('unit') || '').trim(), topic: String(f.get('topic') || '').trim() }, 'Topic added. Push to save.');
    }
  });

  $('#prev').addEventListener('click', () => { st.month = shiftMonth(st.month, -1); render(); });
  $('#next').addEventListener('click', () => { st.month = shiftMonth(st.month, 1); render(); });
  $('#section').addEventListener('change', (e) => { st.section = e.target.value; st.openAtt = null; render(); });
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => showView(b.dataset.tab)));
  $('#connectBtn').addEventListener('click', openConnect);
  $('#pushBtn').addEventListener('click', () => { run(pushChanges); });
  $('#discardBtn').addEventListener('click', discardChanges);
  $('#saveConnect').addEventListener('click', () => {
    localStorage.setItem('planner.apiUrl', $('#apiUrl').value.trim());
    localStorage.setItem('planner.token', $('#token').value.trim());
    run(() => load());
  });
  window.addEventListener('beforeunload', (e) => {
    if (st.queue.length) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  loadQueue();
  if (apiUrl() && token()) {
    run(() => load());
  } else {
    openConnect();
  }
})();
