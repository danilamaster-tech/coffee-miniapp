// Europe/Moscow — постоянный UTC+3 с 2014 года (без перехода на летнее время).
const MOSCOW_OFFSET_MS = 3 * 60 * 60 * 1000;

function pad2(value) {
  return String(value).padStart(2, '0');
}

export function moscowParts(date = new Date()) {
  const shifted = new Date(date.getTime() + MOSCOW_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  return {
    year,
    month,
    day,
    hour,
    minute,
    dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
    minutesOfDay: hour * 60 + minute,
  };
}

export function moscowDateString(date = new Date()) {
  return moscowParts(date).dateStr;
}

export function dateStringFromUnix(seconds) {
  return moscowDateString(new Date(Number(seconds || 0) * 1000));
}

const MONTHS_RU = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];

export function formatDateRu(dateStr) {
  const [year, month, day] = String(dateStr).split('-').map(Number);
  if (!year || !month || !day) return String(dateStr);
  return `${day} ${MONTHS_RU[month - 1] || month} ${year}`;
}
