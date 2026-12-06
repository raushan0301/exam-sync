// Captures real Exam-Sync screens from the LOCAL dev app (localhost:3001) for the launch video.
// Usage: STATE=/path/demo_state.json ADMIN_EMAIL=... ADMIN_PASSWORD=... node capture/capture.mjs [only-prefix]
import { chromium } from 'playwright-core';
import { readFileSync, mkdirSync } from 'node:fs';

const WEB = 'http://localhost:3001';
const API = 'http://localhost:3000';
const OUT = new URL('../public/shots/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const st = JSON.parse(readFileSync(process.env.STATE, 'utf8'));
const only = process.argv[2];

async function api(method, path, body, token) {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });

async function asUser(email, password, fn) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(`${WEB}/login`);
  await page.fill('input[type=email]', email);
  await page.fill('input[type=password]', password);
  await page.press('input[type=password]', 'Enter');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
  await page.waitForLoadState('networkidle');
  try { await fn(page); } finally { await ctx.close(); }
}

async function shot(page, name, { url, full = false, wait = 1200, scrollTo, clip } = {}) {
  if (only && !name.startsWith(only)) return;
  if (url) { await page.goto(WEB + url); await page.waitForLoadState('networkidle'); }
  await page.waitForTimeout(wait);
  if (scrollTo) {
    const el = page.getByText(scrollTo, { exact: false }).first();
    await el.scrollIntoViewIfNeeded().catch(() => {});
    await page.evaluate(() => window.scrollBy(0, -90));
    await page.waitForTimeout(500);
  }
  await page.screenshot({ path: `${OUT}${name}.png`, fullPage: full, ...(clip ? { clip } : {}) });
  console.log('shot', name);
}

/** Screenshot one card/section: the closest bordered container around a heading. */
async function section(page, name, headingText) {
  if (only && !name.startsWith(only)) return;
  const h = page.getByText(headingText, { exact: true }).first();
  await h.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  const handle = await h.evaluateHandle((el) => {
    let n = el;
    for (let i = 0; i < 8 && n; i++) { if (n.parentElement && getComputedStyle(n).borderTopWidth !== '0px' && n.getBoundingClientRect().width > 500) return n; n = n.parentElement; }
    return el.parentElement?.parentElement ?? el;
  });
  await handle.asElement().screenshot({ path: `${OUT}${name}.png` });
  console.log('section', name);
}

const fpw = (code) => `Np!DEMOx9${code}`;
const F = st.fac;

// ---- Faculty: Dr. Ananya Sharma
await asUser(F['ananya.sharma'].email, fpw(F['ananya.sharma'].code), async (page) => {
  await shot(page, 'f01_dashboard', { url: '/faculty/dashboard' });
  await shot(page, 'f02_quizzes', { url: '/faculty/quizzes' });
  await shot(page, 'f03_quiz_new', { url: '/faculty/quizzes/new' });
  await shot(page, 'f04_sessions', { url: '/faculty/exam-sessions' });
  await shot(page, 'f05_s1_top', { url: `/faculty/exam-sessions/${st.S1}` });
  await shot(page, 'f05_s1_full', { full: true, wait: 300 });
  await shot(page, 'f06_s1_rooms', { scrollTo: 'Rooms', wait: 300 });
  await shot(page, 'f07_s1_seating', { scrollTo: 'Room A-101 layout', wait: 600 });
  await section(page, 'f08_s1_seatgrid', 'Room A-101 layout').catch((e) => console.log('seatgrid section failed', e.message));
  await shot(page, 'f09_s1_invig', { scrollTo: 'Invigilators', wait: 300 });
  // Conflict demo: attach a second DBMS assessment for the same students
  if (!only || 'f10'.startsWith(only) || only.startsWith('f10')) {
    await page.goto(`${WEB}/faculty/exam-sessions/${st.S4}`); await page.waitForLoadState('networkidle');
    const sel = page.locator('select').filter({ has: page.locator('option', { hasText: 'DBMS Lab Assessment' }) }).first();
    await sel.selectOption({ label: 'DBMS Lab Assessment' });
    await page.getByRole('button', { name: 'Attach', exact: true }).click();
    await page.waitForTimeout(1500);
    await shot(page, 'f10_conflict', { scrollTo: 'Quizzes', wait: 300 });
    await page.getByRole('button', { name: 'Check Conflicts' }).click().catch(() => {});
    await page.waitForTimeout(1500);
  }
});

// ---- Faculty: Prof. Rohan Mehta (room request flow)
await asUser(F['rohan.mehta'].email, fpw(F['rohan.mehta'].code), async (page) => {
  await shot(page, 'r01_s2', { url: `/faculty/exam-sessions/${st.S2}` });
  await shot(page, 'r02_s2_roomreq', { scrollTo: 'Rooms', wait: 300 });
});

// ---- Invigilator: Ms. Priya Das (live exam)
await asUser(F['priya.das'].email, fpw(F['priya.das'].code), async (page) => {
  await shot(page, 'i01_duties', { url: '/faculty/invigilation-duties' });
  await shot(page, 'i02_attendance', { url: `/faculty/exam-sessions/${st.S3}/attendance`, wait: 2000 });
  await shot(page, 'i02_attendance_full', { full: true, wait: 300 });
  await shot(page, 'i03_incidents', { url: '/faculty/incidents' });
  await shot(page, 'i04_incident_new', { url: '/faculty/incidents/new' });
});

// ---- Admin
await asUser(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD, async (page) => {
  await shot(page, 'a01_dashboard', { url: '/admin/dashboard', wait: 2000 });
  await shot(page, 'a02_approval', { url: '/admin/quizzes/approval-queue' });
  await shot(page, 'a03_s2', { url: `/admin/exam-sessions/${st.S2}` });
  await shot(page, 'a04_s2_rooms', { scrollTo: 'Rooms', wait: 300 });
  await shot(page, 'a05_rooms', { url: '/admin/rooms' });
  await shot(page, 'a06_room_detail', { url: `/admin/rooms/${st.R101}`, wait: 1500 });
  await shot(page, 'a07_live', { url: `/admin/exam-sessions/${st.S3}`, wait: 1500 });
  await shot(page, 'a08_incidents', { url: '/admin/incidents' });
  await shot(page, 'a09_reports', { url: '/admin/reports' });
  await shot(page, 'a10_audit', { url: '/admin/audit-log' });
  await shot(page, 'a11_students', { url: '/admin/people/students' });
});

// ---- Student (first login: change the default password through the API, then sign in)
const stu = st.students.find((s) => s.batch === 'A23');
const stuPw = `Np!DEMOx9${stu.roll}`;
let l = await api('POST', '/auth/login', { email: stu.email, password: stuPw });
if (l.status !== 200) {
  const def = `${stu.roll}_${stu.name.toLowerCase().replace(/\s+/g, '')}`;
  const l0 = await api('POST', '/auth/login', { email: stu.email, password: def });
  await api('POST', '/auth/change-password', { current_password: def, new_password: stuPw }, l0.data?.access_token);
}
await asUser(stu.email, stuPw, async (page) => {
  await shot(page, 's01_dashboard', { url: '/student/dashboard', wait: 2000 });
  await shot(page, 's02_notifications', { url: '/student/notifications' });
});
await asUser('x', 'x', async () => {}).catch(() => {});
await shot(await (await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 })).newPage(), 'z01_login', { url: '/login' });
await browser.close();
