/**
 * PG Zoology planner - Apps Script backend.
 * Standalone or bound project. Set the SHEET_ID script property (or bind to the Sheet) to point at the data Sheet.
 * 1. Run configure() (from private/seed.gs) once, then setup(), and copy API_TOKEN from the execution log.
 * 2. Run seedData() (from private/seed.gs) once to load courses, timetable, syllabus and students.
 * 3. Deploy > New deployment > Web app: Execute as Me, Who has access: Anyone.
 */

const TZ = 'Asia/Kolkata';
const SLOTS = ['10:00-11:00', '11:00-12:00', '12:15-13:15', '14:00-15:00', '15:00-16:00'];
const SEMESTERS = [
  { name: 'Odd semester 2026-27', start: '2026-06-15', end: '2026-10-23' },
  { name: 'Even semester 2026-27', start: '2026-11-23', end: '2027-04-05' },
];
const HOLIDAYS = {
  '2026-06-26': 'Muharram',
  '2026-08-15': 'Independence Day',
  '2026-08-26': 'Milad-un-Nabi / Onam',
  '2026-09-04': 'Krishna Jayanthi',
  '2026-09-14': 'Vinayakar Chathurthi',
  '2026-10-02': 'Gandhi Jayanthi',
  '2026-10-19': 'Ayutha Pooja',
  '2026-10-20': 'Vijaya Dasami',
  '2026-11-08': 'Deepavali',
  '2026-12-25': 'Christmas',
  '2026-12-26': 'Winter break',
  '2026-12-27': 'Winter break',
  '2026-12-28': 'Winter break',
  '2026-12-29': 'Winter break',
  '2026-12-30': 'Winter break',
  '2026-12-31': 'Winter break',
  '2027-01-01': "New Year's Day",
  '2027-01-02': 'Winter break',
  '2027-01-03': 'Winter break',
  '2027-01-15': 'Thai Pongal / Thiruvalluvar Day',
  '2027-01-16': 'Uzhavar Thirunal',
  '2027-01-22': 'Thaipoosam',
  '2027-01-26': 'Republic Day',
  '2027-03-10': 'Ramzan',
  '2027-03-26': 'Good Friday',
  '2027-04-08': 'Telugu New Year',
  '2027-04-14': 'Dr Ambedkar Jayanthi / Tamil New Year',
  '2027-04-19': 'Mahaveer Jayanthi',
};
const EXTRA_WORKING = { '2026-07-25': 'Manavar Manram Inauguration (SF)' };
const ACADEMIC_DATES = [
  ['2026-06-15', 'Odd semester classes begin'],
  ['2026-08-11', 'Foundation Day'],
  ['2026-08-12', 'I CA Test'], ['2026-08-13', 'I CA Test'], ['2026-08-14', 'I CA Test'],
  ['2026-08-17', 'I CA Test'], ['2026-08-18', 'I CA Test'], ['2026-08-19', 'I CA Test'],
  ['2026-08-28', 'Exam fee payment starts'],
  ['2026-09-07', 'Exam fee last date (no fine)'],
  ['2026-09-18', 'Exam fee last date (with fine)'],
  ['2026-10-05', 'II CA Test'], ['2026-10-06', 'II CA Test'], ['2026-10-07', 'II CA Test'],
  ['2026-10-08', 'II CA Test'], ['2026-10-09', 'II CA Test'], ['2026-10-10', 'II CA Test'],
  ['2026-10-23', 'Last working day, odd semester'],
  ['2026-10-30', 'Comprehensive examinations begin'],
  ['2026-11-23', 'Even semester classes begin'],
  ['2027-01-27', 'I CA Test'], ['2027-01-28', 'I CA Test'], ['2027-01-29', 'I CA Test'],
  ['2027-01-30', 'I CA Test'], ['2027-02-01', 'I CA Test'], ['2027-02-02', 'I CA Test'],
  ['2027-02-11', 'Exam fee payment starts'],
  ['2027-02-22', 'Exam fee last date (no fine)'],
  ['2027-03-04', 'Exam fee last date (no fine)'],
  ['2027-03-19', 'II CA Test'], ['2027-03-20', 'II CA Test'], ['2027-03-22', 'II CA Test'],
  ['2027-03-23', 'II CA Test'], ['2027-03-24', 'II CA Test'], ['2027-03-25', 'II CA Test'],
  ['2027-04-05', 'Last working day, even semester'],
  ['2027-04-16', 'Comprehensive examinations begin'],
];
const KINDS = ['Exam', 'Assignment', 'Seminar', 'Custom'];
const SHEET_HEADERS = {
  courses: ['id', 'code', 'name', 'section'],
  timetable: ['section', 'dayOrder', 'slot', 'courseId'],
  syllabus: ['id', 'courseId', 'unit', 'topic', 'done'],
  events: ['id', 'date', 'title', 'kind', 'courseId', 'section', 'notes'],
  students: ['section', 'roll', 'name'],
  attendance: ['date', 'slot', 'courseId', 'roll', 'status'],
  daystatus: ['date', 'working'],
};

function doGet(e) {
  return respond_(() => {
    const p = (e && e.parameter) || {};
    requireToken_(p.token);
    if ((p.action || 'state') !== 'state') throw new Error('Unknown action');
    return getState_();
  });
}

function doPost(e) {
  return respond_(() => {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    requireToken_(body.token);
    const handler = ACTIONS_[body.action];
    if (!handler && body.action !== 'batch') throw new Error('Unknown action: ' + body.action);
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      if (body.action === 'batch') return runBatch_(body.payload || {});
      return handler(body.payload || {});
    } finally {
      lock.releaseLock();
    }
  });
}

function runBatch_(payload) {
  const ops = payload.ops || [];
  ops.forEach((op, i) => {
    const handler = ACTIONS_[op.action];
    if (!handler || op.action === 'batch') throw new Error('Op ' + i + ': unknown action ' + op.action);
    try {
      handler(op.payload || {});
    } catch (err) {
      throw new Error('Op ' + i + ' (' + op.action + '): ' + (err && err.message ? err.message : err));
    }
  });
  return { applied: ops.length };
}

const ACTIONS_ = {
  addEvent(p) {
    assert_(isIso_(p.date), 'Pick a valid date');
    assert_(String(p.title || '').trim(), 'Title is required');
    assert_(KINDS.indexOf(p.kind) >= 0, 'Unknown event kind');
    const id = p.id || Utilities.getUuid();
    if (readRows_('events').some(r => r.id === id)) return { id: id };
    const row = {
      id: id,
      date: p.date,
      title: String(p.title).trim(),
      kind: p.kind,
      courseId: p.courseId || '',
      section: p.section || '',
      notes: String(p.notes || '').trim(),
    };
    appendRows_('events', [row]);
    return { id: row.id };
  },
  deleteEvent(p) {
    writeRows_('events', readRows_('events').filter(r => r.id !== p.id));
    return {};
  },
  addTopic(p) {
    assert_(getCourse_(p.courseId), 'Unknown course');
    assert_(String(p.unit || '').trim() && String(p.topic || '').trim(), 'Unit and topic are required');
    const id = p.id || Utilities.getUuid();
    if (readRows_('syllabus').some(r => r.id === id)) return { id: id };
    const row = { id: id, courseId: p.courseId, unit: String(p.unit).trim(), topic: String(p.topic).trim(), done: false };
    appendRows_('syllabus', [row]);
    return { id: row.id };
  },
  toggleTopic(p) {
    const rows = readRows_('syllabus').map(r => (r.id === p.id ? Object.assign({}, r, { done: !!p.done }) : r));
    writeRows_('syllabus', rows);
    return {};
  },
  deleteTopic(p) {
    writeRows_('syllabus', readRows_('syllabus').filter(r => r.id !== p.id));
    return {};
  },
  saveAttendance(p) {
    assert_(isIso_(p.date) && SLOTS.indexOf(p.slot) >= 0, 'Invalid date or slot');
    assert_(getCourse_(p.courseId), 'Unknown course');
    const records = p.records || {};
    const rows = readRows_('attendance').filter(r => !(r.date === p.date && r.slot === p.slot && r.courseId === p.courseId));
    Object.keys(records).forEach(roll => {
      rows.push({ date: p.date, slot: p.slot, courseId: p.courseId, roll: roll, status: records[roll] === 'A' ? 'A' : 'P' });
    });
    writeRows_('attendance', rows);
    return { saved: Object.keys(records).length };
  },
  setDayWorking(p) {
    assert_(isIso_(p.date), 'Pick a valid date');
    const working = p.working === true || p.working === 'true';
    const rows = readRows_('daystatus').filter(r => String(r.date) !== p.date);
    if (working !== defaultWorking_(p.date)) rows.push({ date: p.date, working: working ? 'W' : 'N' });
    writeRows_('daystatus', rows);
    return { date: p.date, working: working };
  },
};

function getState_() {
  return {
    calendar: calendar_('2026-06-01', '2027-05-31'),
    courses: readRows_('courses'),
    timetable: readRows_('timetable'),
    syllabus: readRows_('syllabus'),
    events: readRows_('events'),
    students: readRows_('students'),
    attendance: readRows_('attendance'),
    daystatus: readRows_('daystatus'),
    rules: {
      semesters: SEMESTERS,
      holidays: HOLIDAYS,
      extraWorking: EXTRA_WORKING,
      academicDates: ACADEMIC_DATES,
    },
    slots: SLOTS,
    kinds: KINDS,
  };
}

function defaultWorking_(d) {
  return (dow_(d) >= 1 && dow_(d) <= 5 && !HOLIDAYS[d]) || !!EXTRA_WORKING[d];
}

function overrides_() {
  const map = {};
  readRows_('daystatus').forEach(r => { map[String(r.date)] = r.working === 'W'; });
  return map;
}

function isWorkingDay_(d, ov) {
  return ov.hasOwnProperty(d) ? ov[d] : defaultWorking_(d);
}

function semesterWorkingDays_(s, ov) {
  const working = [];
  for (let d = s.start; d <= s.end; d = isoAdd_(d, 1)) {
    if (isWorkingDay_(d, ov)) working.push(d);
  }
  return working;
}

function workingDays_() {
  const ov = overrides_();
  return SEMESTERS.reduce((all, s) => all.concat(semesterWorkingDays_(s, ov)), []);
}

function dayOrders_() {
  const ov = overrides_();
  const map = {};
  SEMESTERS.forEach(s => {
    semesterWorkingDays_(s, ov).forEach((d, i) => {
      map[d] = (i % 6) + 1;
    });
  });
  return map;
}

function calendar_(from, to) {
  const dayOrders = dayOrders_();
  const ov = overrides_();
  const academic = {};
  ACADEMIC_DATES.forEach(([d, label]) => {
    (academic[d] = academic[d] || []).push(label);
  });
  const out = [];
  for (let d = from; d <= to; d = isoAdd_(d, 1)) {
    out.push({
      date: d,
      weekday: dow_(d),
      dayOrder: dayOrders[d] || null,
      working: isWorkingDay_(d, ov),
      override: ov.hasOwnProperty(d) ? (ov[d] ? 'W' : 'N') : null,
      holiday: HOLIDAYS[d] || null,
      extra: EXTRA_WORKING[d] || null,
      academic: academic[d] || [],
      inSemester: SEMESTERS.some(s => d >= s.start && d <= s.end),
    });
  }
  return out;
}

function getCourse_(id) {
  return readRows_('courses').filter(c => c.id === id)[0];
}

function requireToken_(token) {
  const expected = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  if (!expected || token !== expected) throw new Error('Unauthorized');
}

function respond_(fn) {
  let out;
  try {
    out = { ok: true, data: fn() };
  } catch (err) {
    out = { ok: false, error: String(err && err.message ? err.message : err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function spreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new Error('SHEET_ID is not set. Run configure() first, then setup().');
  return SpreadsheetApp.openById(id);
}

function getSheet_(name) {
  const sh = spreadsheet_().getSheetByName(name);
  if (!sh) throw new Error('Missing sheet "' + name + '". Run setup() first.');
  return sh;
}

function readRows_(name) {
  const values = getSheet_(name).getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0];
  return values.slice(1).filter(r => r.some(v => v !== '')).map(r => {
    const o = {};
    headers.forEach((h, i) => {
      let v = r[i];
      if (v instanceof Date) v = Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
      o[h] = v;
    });
    return o;
  });
}

function writeRows_(name, rows) {
  const headers = SHEET_HEADERS[name];
  const sh = getSheet_(name);
  sh.clearContents();
  const data = [headers].concat(rows.map(r => headers.map(h => (r[h] === undefined || r[h] === null ? '' : r[h]))));
  sh.getRange(1, 1, data.length, headers.length).setValues(data);
}

function appendRows_(name, rows) {
  const headers = SHEET_HEADERS[name];
  const sh = getSheet_(name);
  const data = rows.map(r => headers.map(h => (r[h] === undefined ? '' : r[h])));
  sh.getRange(sh.getLastRow() + 1, 1, data.length, headers.length).setValues(data);
}

function isoAdd_(iso, days) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function dow_(iso) {
  return new Date(iso + 'T00:00:00Z').getUTCDay();
}

function isIso_(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
}

function assert_(cond, message) {
  if (!cond) throw new Error(message);
}

function setup() {
  const ss = spreadsheet_();
  Object.keys(SHEET_HEADERS).forEach(name => {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, SHEET_HEADERS[name].length).setValues([SHEET_HEADERS[name]]);
  });
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('API_TOKEN')) props.setProperty('API_TOKEN', Utilities.getUuid().replace(/-/g, ''));
  Logger.log('API_TOKEN = ' + props.getProperty('API_TOKEN'));
}
