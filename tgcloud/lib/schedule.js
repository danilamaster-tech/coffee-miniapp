import { db, api, EndpointError } from 'sdk';
import { addDays, isWorkday, dayOffReason, nextWorkday } from './calendar.js';
import { moscowParts, moscowDateString, formatDateRu } from './time.js';
import { getSetting, setSetting, getDutyChatId } from './access.js';
import { displayName } from './user.js';
import { writeAudit } from './audit.js';

const NOTIFY_MINUTES = 15 * 60 + 45; // 15:45 Europe/Moscow

function queueUser(row) {
  return {
    tgId: Number(row.tg_id),
    name: displayName(row),
    username: row.username || null,
  };
}

export async function getQueue() {
  const rows = await db.all(
    `SELECT q.tg_id, q.position, u.first_name, u.last_name, u.username
     FROM duty_queue q
     JOIN users u ON u.tg_id = q.tg_id
     ORDER BY q.position ASC`
  );
  return rows.map((row) => ({ ...queueUser(row), position: Number(row.position) }));
}

export async function getAllUsers() {
  const rows = await db.all(
    'SELECT tg_id, first_name, last_name, username FROM users ORDER BY first_name COLLATE NOCASE, last_name COLLATE NOCASE, tg_id'
  );
  return rows.map((row) => queueUser(row));
}

async function getLastAssignmentSince(startDate) {
  if (!startDate) return null;
  return db.get(
    `SELECT work_date, tg_id
     FROM duty_assignments
     WHERE work_date >= :startDate
     ORDER BY work_date DESC
     LIMIT 1`,
    { ':startDate': startDate }
  );
}

// Создаёт назначения на все пропущенные рабочие дни вплоть до dateStr.
// Уже существующие назначения не перезаписываются.
export async function ensureAssignmentsUpTo(dateStr) {
  const queue = await getQueue();
  if (!queue.length) return;

  let started = await getSetting('queue_started_date');
  if (!started) {
    started = dateStr;
    await setSetting('queue_started_date', started);
  }

  let last = await getLastAssignmentSince(started);
  let cursor = started;
  if (last) {
    const afterLast = addDays(last.work_date, 1);
    if (afterLast > cursor) cursor = afterLast;
  }

  for (let guard = 0; guard < 10000 && cursor <= dateStr; guard += 1) {
    if (isWorkday(cursor)) {
      const previous = await getLastAssignmentSince(started);
      let nextTgId;
      if (previous) {
        const index = queue.findIndex((user) => user.tgId === Number(previous.tg_id));
        nextTgId = index >= 0 ? queue[(index + 1) % queue.length].tgId : queue[0].tgId;
      } else {
        nextTgId = queue[0].tgId;
      }
      await db.run(
        `INSERT OR IGNORE INTO duty_assignments (work_date, tg_id)
         VALUES (:date, :tgId)`,
        { ':date': cursor, ':tgId': nextTgId }
      );
    }
    cursor = addDays(cursor, 1);
  }
}

async function getAssignmentForDate(dateStr) {
  const row = await db.get(
    `SELECT a.work_date, a.tg_id, u.first_name, u.last_name, u.username
     FROM duty_assignments a
     LEFT JOIN users u ON u.tg_id = a.tg_id
     WHERE a.work_date = :date`,
    { ':date': dateStr }
  );
  if (!row) return null;
  return {
    date: row.work_date,
    tgId: Number(row.tg_id),
    name: row.first_name !== null && row.first_name !== undefined ? displayName(row) : 'Сотрудник',
    username: row.username || null,
  };
}

export async function getScheduleView(now = new Date()) {
  const today = moscowDateString(now);
  await ensureAssignmentsUpTo(today);

  const queue = await getQueue();
  const started = await getSetting('queue_started_date');
  const completed = await db.get(
    `SELECT u.tg_id, u.first_name, u.last_name, u.username
     FROM duty_completions c JOIN users u ON u.tg_id = c.performed_by
     WHERE c.work_date = :date`, { ':date': today }
  );
  const todayDuty = await getAssignmentForDate(today);
  const last = await getLastAssignmentSince(started);

  let startIndex = 0;
  if (last && queue.length) {
    const index = queue.findIndex((user) => user.tgId === Number(last.tg_id));
    startIndex = index >= 0 ? (index + 1) % queue.length : 0;
  }

  const upcoming = [];
  if (queue.length) {
    let cursor = today;
    for (let i = 0; i < 10; i += 1) {
      cursor = nextWorkday(cursor);
      const user = queue[startIndex % queue.length];
      upcoming.push({ date: cursor, ...user });
      startIndex = (startIndex + 1) % queue.length;
    }
  }

  return {
    today: {
      date: today,
      isWorkday: isWorkday(today),
      dayOffReason: dayOffReason(today),
    },
    todayDuty,
    performedBy: completed ? queueUser(completed) : null,
    queue,
    upcoming,
    queueStartedDate: started || null,
    calendarYears: [2026, 2027],
  };
}

export async function updateQueue(profile, orderedUserIds, now = new Date()) {
  if (!Array.isArray(orderedUserIds)) {
    throw new EndpointError('orderedUserIds должен быть массивом', { code: 'INVALID_INPUT' });
  }
  if (orderedUserIds.length > 500) {
    throw new EndpointError('Слишком много сотрудников в очереди', { code: 'INVALID_INPUT' });
  }
  const ids = orderedUserIds.map((value) => Number(value));
  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new EndpointError('Некорректный идентификатор сотрудника', { code: 'INVALID_INPUT' });
  }
  if (new Set(ids).size !== ids.length) {
    throw new EndpointError('Сотрудник не может повторяться в очереди', { code: 'INVALID_INPUT' });
  }

  const knownUsers = await getAllUsers();
  const knownIds = new Set(knownUsers.map((user) => user.tgId));
  for (const id of ids) {
    if (!knownIds.has(id)) {
      throw new EndpointError(`Пользователь ${id} ещё не открывал приложение`, {
        code: 'UNKNOWN_USER',
      });
    }
  }

  const previous = await getQueue();
  const today = moscowDateString(now);

  await db.run('BEGIN IMMEDIATE');
  try {
    await db.run('DELETE FROM duty_queue');
    for (let i = 0; i < ids.length; i += 1) {
      await db.run(
        'INSERT INTO duty_queue (tg_id, position) VALUES (:tgId, :position)',
        { ':tgId': ids[i], ':position': i }
      );
    }
    if (ids.length > 0) {
      const existingStart = await getSetting('queue_started_date');
      if (previous.length === 0 || !existingStart) {
        await setSetting('queue_started_date', today);
      }
    }
    await writeAudit(profile.tgId, 'update_duty_queue', { orderedUserIds: ids });
    await db.run('COMMIT');
  } catch (error) {
    try {
      await db.run('ROLLBACK');
    } catch {
      // ignore
    }
    throw error;
  }

  return getScheduleView(now);
}

export async function maybeSendDutyNotification(now = new Date()) {
  const parts = moscowParts(now);
  if (!isWorkday(parts.dateStr)) {
    return { sent: false, reason: 'non_workday', date: parts.dateStr };
  }
  if (parts.minutesOfDay < NOTIFY_MINUTES) {
    return { sent: false, reason: 'before_time', date: parts.dateStr };
  }

  await ensureAssignmentsUpTo(parts.dateStr);
  const duty = await getAssignmentForDate(parts.dateStr);
  if (!duty) return { sent: false, reason: 'no_duty', date: parts.dateStr };

  const already = await db.get(
    'SELECT work_date FROM duty_notifications WHERE work_date = :date',
    { ':date': parts.dateStr }
  );
  if (already) return { sent: false, reason: 'already_sent', date: parts.dateStr };

  const chatId = await getDutyChatId();
  if (!chatId) return { sent: false, reason: 'no_chat', date: parts.dateStr };

  const text = `Сегодня, ${formatDateRu(parts.dateStr)}, дежурный: ${duty.name}${
    duty.username ? ` (@${duty.username})` : ''
  }`;
  try {
    await api.sendMessage({ chat_id: chatId, text });
  } catch (error) {
    console.error('Не удалось отправить уведомление о дежурном', {
      date: parts.dateStr,
      code: error?.code,
      description: error?.description || error?.message,
    });
    return { sent: false, reason: 'send_failed', date: parts.dateStr };
  }

  await db.run(
    `INSERT OR IGNORE INTO duty_notifications (work_date, sent_at)
     VALUES (:date, :sentAt)`,
    { ':date': parts.dateStr, ':sentAt': Math.floor(now.getTime() / 1000) }
  );
  return { sent: true, date: parts.dateStr, text, chatId };
}

export function startScheduler({ intervalMs = 30_000 } = {}) {
  const tick = () => {
    maybeSendDutyNotification().catch((error) => {
      console.error('Ошибка планировщика дежурств', error);
    });
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  return () => clearInterval(timer);
}

export async function confirmDuty(profile, date, now = new Date()) {
  if (date !== moscowDateString(now) || !isWorkday(date) || !(await getAssignmentForDate(date))) {
    throw new EndpointError('Обновите расписание. Подтвердить можно только сегодняшнюю смену.', {
      code: 'INVALID_DUTY',
    });
  }
  // The date key serializes competing claims. Retries by the same person are safe.
  await db.run(
    `INSERT INTO duty_completions (work_date, performed_by)
     VALUES (:date, :actor) ON CONFLICT(work_date) DO NOTHING`,
    { ':date': date, ':actor': profile.tgId }
  );
  const view = await getScheduleView(now);
  if (view.performedBy?.tgId !== Number(profile.tgId)) {
    throw new EndpointError('Смена уже подтверждена. Обновите расписание.', { code: 'DUTY_TAKEN' });
  }
  return view;
}
