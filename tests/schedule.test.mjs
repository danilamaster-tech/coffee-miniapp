import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';
import {
  ADMIN,
  ANNA,
  BORIS,
  TEST_CHAT_ID,
  TEST_TOKEN,
  VERA,
  api,
  signInitData,
  startFakeTelegram,
  startTestApp,
} from './helpers.mjs';

register('../server/sdk-loader.mjs', import.meta.url);

const { openDatabase, closeDatabase } = await import('../server/sdk.js');
const { migrateDatabase } = await import('../server/db.js');
const { saveUser } = await import('../tgcloud/lib/user.js');
const { isWorkday, CALENDAR_YEARS } = await import('../tgcloud/lib/calendar.js');
const {
  confirmDuty,
  getQueue,
  getScheduleView,
  maybeSendDutyNotification,
  updateQueue,
} = await import('../tgcloud/lib/schedule.js');
const { resetAccessCache } = await import('../tgcloud/lib/access.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpRoot = path.join(root, '.tmp', 'tests');
const stamp = `${process.pid}-${Date.now()}`;
let fakeTelegram;
let counter = 0;

function newDbPath() {
  fs.mkdirSync(tmpRoot, { recursive: true });
  counter += 1;
  return path.join(tmpRoot, `schedule-${stamp}-${counter}.sqlite`);
}

function cleanupDb(dbPath) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    fs.rmSync(dbPath + suffix, { force: true });
  }
}

function profileOf(user) {
  return {
    tgId: user.id,
    firstName: user.first_name || '',
    lastName: user.last_name || '',
    username: user.username || null,
  };
}

before(async () => {
  fakeTelegram = await startFakeTelegram({ members: new Set([ANNA.id, BORIS.id, VERA.id]) });
  process.env.TELEGRAM_API_BASE = fakeTelegram.url;
  process.env.BOT_TOKEN = TEST_TOKEN;
  process.env.ADMIN_USERNAMES = 'Daniiloldmoney';
  process.env.ACCESS_CHAT_ID = TEST_CHAT_ID;
  process.env.DUTY_CHAT_ID = TEST_CHAT_ID;
});

after(async () => {
  await fakeTelegram.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('производственный календарь 2026 и 2027: 247 рабочих дней и праздничные исключения', () => {
  assert.deepEqual(CALENDAR_YEARS, [2026, 2027]);
  for (const year of CALENDAR_YEARS) {
    let workdays = 0;
    let cursor = new Date(Date.UTC(year, 0, 1));
    while (cursor.getUTCFullYear() === year) {
      const dateStr = cursor.toISOString().slice(0, 10);
      if (isWorkday(dateStr)) workdays += 1;
      cursor = new Date(cursor.getTime() + 86400000);
    }
    assert.equal(workdays, 247, `рабочих дней в ${year}`);
  }
  assert.equal(isWorkday('2026-12-31'), false);
  assert.equal(isWorkday('2026-01-09'), false);
  assert.equal(isWorkday('2026-11-04'), false);
  assert.equal(isWorkday('2026-12-24'), true);
  assert.equal(isWorkday('2027-02-20'), true); // рабочая суббота
  assert.equal(isWorkday('2027-02-22'), false);
  assert.equal(isWorkday('2027-02-23'), false);
  assert.equal(isWorkday('2027-05-03'), false);
  assert.equal(isWorkday('2027-05-10'), false);
  assert.equal(isWorkday('2027-11-05'), false);
  assert.equal(isWorkday('2027-12-31'), false);
});

test('очередь замыкается по рабочим дням, пропускает праздники и сохраняет назначения', async () => {
  const dbPath = newDbPath();
  openDatabase(dbPath);
  migrateDatabase();
  try {
    await saveUser(profileOf(ANNA));
    await saveUser(profileOf(BORIS));
    await saveUser(profileOf(VERA));
    await updateQueue({ tgId: ADMIN.id }, [ANNA.id, BORIS.id, VERA.id], new Date('2026-12-24T09:00:00Z'));

    let queue = await getQueue();
    assert.deepEqual(queue.map((u) => u.tgId), [ANNA.id, BORIS.id, VERA.id]);

    let view = await getScheduleView(new Date('2026-12-24T10:00:00Z'));
    assert.equal(view.today.date, '2026-12-24');
    assert.equal(view.today.isWorkday, true);
    assert.equal(view.todayDuty.tgId, ANNA.id);
    assert.deepEqual(
      view.upcoming.slice(0, 6).map((item) => [item.date, item.tgId]),
      [
        ['2026-12-25', BORIS.id],
        ['2026-12-28', VERA.id],
        ['2026-12-29', ANNA.id],
        ['2026-12-30', BORIS.id],
        ['2027-01-11', VERA.id],
        ['2027-01-12', ANNA.id],
      ]
    );

    // Назначение на 24.12 уже зафиксировано; смена порядка не меняет его.
    await updateQueue({ tgId: ADMIN.id }, [VERA.id, BORIS.id, ANNA.id], new Date('2026-12-24T11:00:00Z'));
    view = await getScheduleView(new Date('2026-12-24T12:00:00Z'));
    assert.equal(view.todayDuty.tgId, ANNA.id);
    queue = await getQueue();
    assert.deepEqual(queue.map((u) => u.tgId), [VERA.id, BORIS.id, ANNA.id]);
    // Следующий после Анны в новом порядке — Вера (индекс 0).
    assert.equal(view.upcoming[0].date, '2026-12-25');
    assert.equal(view.upcoming[0].tgId, VERA.id);
    assert.equal(view.upcoming[1].date, '2026-12-28');
    assert.equal(view.upcoming[1].tgId, BORIS.id);

    // Выходной/праздник — дежурного нет.
    const holiday = await getScheduleView(new Date('2026-12-31T12:00:00Z'));
    assert.equal(holiday.today.isWorkday, false);
    assert.equal(holiday.today.dayOffReason, 'holiday');
    assert.equal(holiday.todayDuty, null);
  } finally {
    closeDatabase();
    cleanupDb(dbPath);
  }
});

test('уведомление в 15:45 МСК: только рабочий день, доставка в чат и без дублей', async () => {
  const dbPath = newDbPath();
  openDatabase(dbPath);
  migrateDatabase();
  try {
    await saveUser(profileOf(ANNA));
    await saveUser(profileOf(BORIS));
    await updateQueue({ tgId: ADMIN.id }, [ANNA.id, BORIS.id], new Date('2026-12-24T09:00:00Z'));

    fakeTelegram.sentMessages.length = 0;
    let result = await maybeSendDutyNotification(new Date('2026-12-24T11:44:00Z')); // 14:44 МСК
    assert.equal(result.sent, false);
    assert.equal(result.reason, 'before_time');
    assert.equal(fakeTelegram.sentMessages.length, 0);

    result = await maybeSendDutyNotification(new Date('2026-12-24T12:45:00Z')); // 15:45 МСК
    assert.equal(result.sent, true);
    assert.equal(fakeTelegram.sentMessages.length, 1);
    assert.equal(String(fakeTelegram.sentMessages[0].chat_id), TEST_CHAT_ID);
    assert.match(fakeTelegram.sentMessages[0].text, /24 декабря 2026/);
    assert.match(fakeTelegram.sentMessages[0].text, /Анна Иванова/);
    assert.match(fakeTelegram.sentMessages[0].text, /@anna/);

    result = await maybeSendDutyNotification(new Date('2026-12-24T12:46:00Z'));
    assert.equal(result.sent, false);
    assert.equal(result.reason, 'already_sent');
    assert.equal(fakeTelegram.sentMessages.length, 1);

    result = await maybeSendDutyNotification(new Date('2026-12-31T12:45:00Z')); // праздник
    assert.equal(result.sent, false);
    assert.equal(result.reason, 'non_workday');
    assert.equal(fakeTelegram.sentMessages.length, 1);

    // 20.02.2027 — рабочая суббота
    result = await maybeSendDutyNotification(new Date('2027-02-20T12:45:00Z'));
    assert.equal(result.sent, true, JSON.stringify(result));
    assert.equal(fakeTelegram.sentMessages.length, 2);
  } finally {
    closeDatabase();
    cleanupDb(dbPath);
  }
});

test('API очереди: только админ, только известные пользователи; расписание доступно сотруднику', async () => {
  const dbPath = newDbPath();
  const app = await startTestApp({ dbPath });
  resetAccessCache();
  try {
    for (const user of [ANNA, BORIS, VERA]) {
      const res = await api(app.baseUrl, 'getStats', { initData: signInitData(user) });
      assert.equal(res.status, 200);
    }
    let res = await api(app.baseUrl, 'adminUpdateQueue', {
      initData: signInitData(ANNA),
      body: { orderedUserIds: [ANNA.id, BORIS.id] },
    });
    assert.equal(res.status, 403);

    res = await api(app.baseUrl, 'adminUpdateQueue', {
      initData: signInitData(ADMIN),
      body: { orderedUserIds: [ANNA.id, 999999] },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.parameters.code, 'UNKNOWN_USER');

    res = await api(app.baseUrl, 'adminUpdateQueue', {
      initData: signInitData(ADMIN),
      body: { orderedUserIds: [ANNA.id, BORIS.id, VERA.id] },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.result.queue.map((u) => u.tgId), [ANNA.id, BORIS.id, VERA.id]);

    res = await api(app.baseUrl, 'getSchedule', { initData: signInitData(BORIS) });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.result.queue.map((u) => u.tgId), [ANNA.id, BORIS.id, VERA.id]);
    assert.equal(res.body.result.upcoming.length, 10);
  } finally {
    await app.close();
    cleanupDb(dbPath);
  }
});

test('Подмена сохраняет назначение и очередь, повтор не перезаписывает исполнителя', async () => {
  const file = newDbPath();
  openDatabase(file);
  migrateDatabase();
  try {
    const now = new Date('2026-12-24T10:00:00Z');
    for (const user of [ANNA, BORIS]) await saveUser(profileOf(user));
    await updateQueue(profileOf(ADMIN), [ANNA.id, BORIS.id], now);
    const before = await getScheduleView(now);
    const claim = (user) => confirmDuty(profileOf(user), before.today.date, now);
    await assert.rejects(confirmDuty(profileOf(ANNA), '2026-12-25', now));
    await claim(BORIS);
    const after = await claim(BORIS);
    assert.equal(after.performedBy.tgId, BORIS.id);
    assert.equal(after.todayDuty.tgId, ANNA.id);
    assert.deepEqual(after.upcoming, before.upcoming);
    await assert.rejects(claim(ANNA), (err) => err.parameters.code === 'DUTY_TAKEN');
    const tomorrow = new Date('2026-12-25T10:00:00Z');
    const next = await getScheduleView(tomorrow);
    assert.equal(next.performedBy, null);
    const own = await confirmDuty(profileOf(BORIS), next.today.date, tomorrow);
    assert.equal(own.performedBy.tgId, own.todayDuty.tgId);
  } finally {
    closeDatabase();
    cleanupDb(file);
  }
});
