import { db, EndpointError } from 'sdk';

const MAX_NAME_LENGTH = 128;

function clean(value) {
  return String(value ?? '').trim().slice(0, MAX_NAME_LENGTH);
}

// Пользователь берётся только из ctx.initData, который платформа уже проверила
// (Bothost: подпись проверена нашим сервером до вызова endpoint'а).
export function requireTelegramUser(ctx) {
  const user = ctx?.initData?.user;
  const tgId = Number(user?.id);
  if (!Number.isSafeInteger(tgId) || tgId <= 0) {
    throw new EndpointError('Не удалось определить пользователя Telegram', { code: 'AUTH' });
  }
  return {
    tgId,
    firstName: clean(user.first_name),
    lastName: clean(user.last_name),
    username: clean(user.username).replace(/^@/, '').toLowerCase() || null,
  };
}

export function displayName(row) {
  const fullName = [row?.first_name, row?.last_name].filter(Boolean).join(' ').trim();
  if (fullName) return fullName;
  return row?.username ? `@${row.username}` : 'Пользователь';
}

export async function saveUser(profile) {
  await db.run(
    `INSERT INTO users (tg_id, first_name, last_name, username, last_seen_at)
     VALUES (:tgId, :firstName, :lastName, :username, unixepoch())
     ON CONFLICT(tg_id) DO UPDATE SET
       first_name = excluded.first_name,
       last_name = excluded.last_name,
       username = excluded.username,
       last_seen_at = unixepoch()`,
    {
      ':tgId': profile.tgId,
      ':firstName': profile.firstName,
      ':lastName': profile.lastName,
      ':username': profile.username,
    }
  );
}
