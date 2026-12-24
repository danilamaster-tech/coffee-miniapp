import { db, EndpointError } from 'sdk';
import { DRINKS, isDrink } from './drinks.js';

const MAX_NAME_LENGTH = 128;

function clean(value) {
  return String(value ?? '').trim().slice(0, MAX_NAME_LENGTH);
}

// Пользователь берётся только из ctx.initData, который платформа уже проверила.
// Поля input от клиента для идентификации не используются.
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
    username: clean(user.username).replace(/^@/, '') || null,
  };
}

function displayName(row) {
  const fullName = [row.first_name, row.last_name].filter(Boolean).join(' ').trim();
  if (fullName) return fullName;
  return row.username ? `@${row.username}` : 'Пользователь';
}

async function saveUser(profile) {
  await db.run(
    `INSERT INTO users (tg_id, first_name, last_name, username)
     VALUES (:tgId, :firstName, :lastName, :username)
     ON CONFLICT(tg_id) DO UPDATE SET
       first_name = excluded.first_name,
       last_name = excluded.last_name,
       username = excluded.username`,
    {
      ':tgId': profile.tgId,
      ':firstName': profile.firstName,
      ':lastName': profile.lastName,
      ':username': profile.username,
    }
  );
}

export async function addCup(profile, drink) {
  if (!isDrink(drink)) {
    throw new EndpointError('Неизвестный напиток', { code: 'INVALID_DRINK' });
  }

  await saveUser(profile);
  await db.run('INSERT INTO cups (tg_id, drink) VALUES (:tgId, :drink)', {
    ':tgId': profile.tgId,
    ':drink': drink,
  });
}

export async function getCoffeeStats(profile) {
  await saveUser(profile);

  const userRows = await db.all(
    'SELECT tg_id, first_name, last_name, username FROM users ORDER BY id ASC'
  );
  const countRows = await db.all(
    'SELECT tg_id, drink, COUNT(*) AS cups FROM cups GROUP BY tg_id, drink'
  );

  const emptyByDrink = () => Object.fromEntries(DRINKS.map((drink) => [drink.id, 0]));
  const statsByUser = new Map();
  const users = userRows.map((row) => {
    const tgId = Number(row.tg_id);
    const entry = {
      tgId,
      name: displayName(row),
      username: row.username || null,
      total: 0,
      byDrink: emptyByDrink(),
      isMe: tgId === profile.tgId,
    };
    statsByUser.set(tgId, entry);
    return entry;
  });

  for (const row of countRows) {
    const entry = statsByUser.get(Number(row.tg_id));
    if (!entry) continue;

    const cups = Number(row.cups) || 0;
    if (Object.prototype.hasOwnProperty.call(entry.byDrink, row.drink)) {
      entry.byDrink[row.drink] = cups;
      entry.total += cups;
    }
  }

  const totalsByDrink = emptyByDrink();
  let totalCups = 0;
  for (const entry of users) {
    totalCups += entry.total;
    for (const drink of DRINKS) {
      totalsByDrink[drink.id] += entry.byDrink[drink.id];
    }
  }

  users.sort(
    (a, b) => b.total - a.total || a.name.localeCompare(b.name, 'ru') || a.tgId - b.tgId
  );

  return {
    drinks: DRINKS,
    me: statsByUser.get(profile.tgId),
    totalCups,
    totalsByDrink,
    users,
  };
}
