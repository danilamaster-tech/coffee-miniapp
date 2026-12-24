import { createHmac, timingSafeEqual } from 'node:crypto';

const HEX_SHA256 = /^[0-9a-f]{64}$/i;

// Проверка подписанных init data Telegram Web App.
// Алгоритм: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
export function verifyInitData(initData, botToken, options = {}) {
  const { maxAgeSeconds = 86400, now = Math.floor(Date.now() / 1000) } = options;

  if (typeof initData !== 'string' || !initData || typeof botToken !== 'string' || !botToken) {
    return { ok: false, reason: 'missing' };
  }

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !HEX_SHA256.test(hash)) return { ok: false, reason: 'hash' };
  params.delete('hash');

  const authDateRaw = params.get('auth_date');
  const authDate = Number(authDateRaw);
  if (!authDateRaw || !Number.isFinite(authDate)) return { ok: false, reason: 'auth_date' };
  if (maxAgeSeconds > 0 && now - authDate > maxAgeSeconds) {
    return { ok: false, reason: 'expired' };
  }
  if (authDate > now + 60) return { ok: false, reason: 'auth_date_future' };

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');

  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calculated = createHmac('sha256', secretKey).update(dataCheckString).digest();
  const expected = Buffer.from(hash, 'hex');
  if (calculated.length !== expected.length || !timingSafeEqual(calculated, expected)) {
    return { ok: false, reason: 'signature' };
  }

  let user;
  try {
    user = JSON.parse(params.get('user') || 'null');
  } catch {
    return { ok: false, reason: 'user' };
  }
  if (!user || typeof user !== 'object' || !Number.isSafeInteger(Number(user.id))) {
    return { ok: false, reason: 'user' };
  }

  return { ok: true, user, authDate };
}
