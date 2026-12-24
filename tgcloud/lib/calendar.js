// Производственный календарь РФ для пятидневной рабочей недели.
// 2026: Постановление Правительства РФ от 24.09.2025 № 1466.
// 2027: Постановление Правительства РФ от 17.09.2026 № 1187.
// Обычные выходные — суббота и воскресенье; исключения ниже.

const NON_WORKING_WEEKDAYS = new Set([
  // 2026 (247 рабочих дней)
  '2026-01-01',
  '2026-01-02',
  '2026-01-05',
  '2026-01-06',
  '2026-01-07',
  '2026-01-08',
  '2026-01-09',
  '2026-02-23',
  '2026-03-09',
  '2026-05-01',
  '2026-05-11',
  '2026-06-12',
  '2026-11-04',
  '2026-12-31',
  // 2027 (247 рабочих дней)
  '2027-01-01',
  '2027-01-04',
  '2027-01-05',
  '2027-01-06',
  '2027-01-07',
  '2027-01-08',
  '2027-02-22',
  '2027-02-23',
  '2027-03-08',
  '2027-05-03',
  '2027-05-10',
  '2027-06-14',
  '2027-11-04',
  '2027-11-05',
  '2027-12-31',
]);

// Рабочие субботы (перенос выходного на будний день).
const WORKING_WEEKEND_DAYS = new Set([
  '2027-02-20', // перенос с 20.02.2027 на 22.02.2027
]);

export const CALENDAR_YEARS = [2026, 2027];

function parseDateStr(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

export function isValidDateStr(dateStr) {
  return parseDateStr(dateStr) !== null;
}

export function addDays(dateStr, days) {
  const date = parseDateStr(dateStr);
  if (!date) throw new Error(`Некорректная дата: ${dateStr}`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function dayOfWeek(dateStr) {
  const date = parseDateStr(dateStr);
  return date ? date.getUTCDay() : null;
}

export function isWorkday(dateStr) {
  const date = parseDateStr(dateStr);
  if (!date) return false;
  if (WORKING_WEEKEND_DAYS.has(dateStr)) return true;
  const dow = date.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  if (NON_WORKING_WEEKDAYS.has(dateStr)) return false;
  return true;
}

export function dayOffReason(dateStr) {
  if (isWorkday(dateStr)) return null;
  if (NON_WORKING_WEEKDAYS.has(dateStr)) return 'holiday';
  const dow = dayOfWeek(dateStr);
  if (dow === 0 || dow === 6) return 'weekend';
  return 'holiday';
}

export function nextWorkday(dateStr, { includeToday = false } = {}) {
  let current = includeToday ? dateStr : addDays(dateStr, 1);
  for (let i = 0; i < 400; i += 1) {
    if (isWorkday(current)) return current;
    current = addDays(current, 1);
  }
  throw new Error('Не удалось найти следующий рабочий день');
}
