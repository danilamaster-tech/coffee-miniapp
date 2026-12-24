import { db, api, EndpointError } from 'sdk';
import { requireTelegramUser, saveUser } from './user.js';

const memberCache = new Map();
const MEMBER_CACHE_TTL_ALLOWED_MS = 60_000;
const MEMBER_CACHE_TTL_DENIED_MS = 30_000;

function parseList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeUsername(value) {
  return String(value || '')
    .trim()
    .replace(/^@/, '')
    .toLowerCase();
}

function adminIds() {
  return new Set(
    parseList(process.env.ADMIN_TELEGRAM_IDS)
      .map((id) => Number(id))
      .filter((id) => Number.isSafeInteger(id) && id > 0)
  );
}

function adminUsernames() {
  return new Set(parseList(process.env.ADMIN_USERNAMES).map(normalizeUsername));
}

export function isAdminIdentity({ tgId, username } = {}) {
  const id = Number(tgId);
  if (Number.isSafeInteger(id) && adminIds().has(id)) return true;
  const normalized = normalizeUsername(username);
  return normalized !== '' && adminUsernames().has(normalized);
}

export async function getSetting(key) {
  const row = await db.get('SELECT value FROM settings WHERE key = :key', { ':key': key });
  return row?.value ?? null;
}

export async function setSetting(key, value) {
  await db.run(
    `INSERT INTO settings (key, value) VALUES (:key, :value)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    { ':key': key, ':value': String(value) }
  );
}

export async function getAccessChatId() {
  const envChat = String(process.env.ACCESS_CHAT_ID || '').trim();
  if (envChat) return envChat;
  return getSetting('access_chat_id');
}

export async function getDutyChatId() {
  const envDuty = String(process.env.DUTY_CHAT_ID || '').trim();
  if (envDuty) return envDuty;
  return (await getSetting('duty_chat_id')) || (await getAccessChatId());
}

async function fetchChatMembership(chatId, userId) {
  const key = `${chatId}:${userId}`;
  const now = Date.now();
  const cached = memberCache.get(key);
  if (cached && cached.expiresAt > now) return cached.allowed;

  try {
    const member = await api.getChatMember({ chat_id: chatId, user_id: userId });
    const status = member?.status;
    const allowed =
      status === 'creator' ||
      status === 'owner' ||
      status === 'administrator' ||
      status === 'member' ||
      (status === 'restricted' && member?.is_member === true);
    memberCache.set(key, {
      allowed,
      expiresAt: now + (allowed ? MEMBER_CACHE_TTL_ALLOWED_MS : MEMBER_CACHE_TTL_DENIED_MS),
    });
    return allowed;
  } catch (error) {
    console.warn('Не удалось проверить членство в чате через getChatMember', {
      chatId,
      userId,
      code: error?.code,
      description: error?.description || error?.message,
    });
    memberCache.set(key, { allowed: false, expiresAt: now + MEMBER_CACHE_TTL_DENIED_MS });
    return false;
  }
}

export function resetAccessCache() {
  memberCache.clear();
}

export async function requireAllowedUser(ctx) {
  const profile = requireTelegramUser(ctx);
  const isAdmin = isAdminIdentity({ tgId: profile.tgId, username: profile.username });

  if (!isAdmin) {
    const chatId = await getAccessChatId();
    if (!chatId) {
      throw new EndpointError(
        'Доступ ещё не настроен. Администратор должен отправить /setaccesschat в рабочем чате.',
        { code: 'ACCESS_NOT_CONFIGURED' }
      );
    }
    const allowed = await fetchChatMembership(chatId, profile.tgId);
    if (!allowed) {
      throw new EndpointError('Нет доступа: вы должны состоять в рабочем чате.', {
        code: 'NO_ACCESS',
      });
    }
  }

  await saveUser(profile);
  return { profile, isAdmin };
}

export async function requireAdmin(ctx) {
  const access = await requireAllowedUser(ctx);
  if (!access.isAdmin) {
    throw new EndpointError('Доступ только для администратора', { code: 'FORBIDDEN' });
  }
  return access;
}
