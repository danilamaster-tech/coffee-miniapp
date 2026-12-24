import http from 'node:http';
import { createHmac } from 'node:crypto';

export const TEST_TOKEN = '123456:TEST_TOKEN';
export const TEST_WEBHOOK_SECRET = 'test-webhook-secret';
export const TEST_CHAT_ID = '-1001234567890';

export function signInitData(user, options = {}) {
  const { token = TEST_TOKEN, authDate = Math.floor(Date.now() / 1000), extra = {} } = options;
  const params = new URLSearchParams({
    auth_date: String(authDate),
    query_id: 'AAHtest',
    user: JSON.stringify(user),
    ...extra,
  });
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

export async function startFakeTelegram({ members = new Set() } = {}) {
  const calls = [];
  const sentMessages = [];
  const memberStatus = new Map();
  for (const id of members) memberStatus.set(Number(id), 'member');

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    } catch {
      body = {};
    }
    const method = (req.url || '').split('/').pop().split('?')[0];
    calls.push({ method, body, url: req.url });

    let result = {};
    if (method === 'getChatMember') {
      const status = memberStatus.get(Number(body.user_id)) || 'left';
      result = { status, user: { id: Number(body.user_id), is_bot: false, first_name: 'Test' }, ...(status === 'restricted' ? { is_member: false } : {}) };
    } else if (method === 'sendMessage') {
      sentMessages.push(body);
      result = { message_id: sentMessages.length, chat: { id: body.chat_id, type: 'group' }, text: body.text };
    }

    const payload = JSON.stringify({ ok: true, result });
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload),
    });
    res.end(payload);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    calls,
    sentMessages,
    setMemberStatus(userId, status) {
      memberStatus.set(Number(userId), status);
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

export async function startTestApp({ dbPath, botToken = TEST_TOKEN, webhookSecret = TEST_WEBHOOK_SECRET } = {}) {
  const { createCoffeeServer } = await import('../server/index.js');
  const instance = createCoffeeServer({
    dbPath,
    botToken,
    webhookSecret,
    logger: { error() {} },
  });
  await new Promise((resolve, reject) => {
    instance.server.once('error', reject);
    instance.server.listen(0, '127.0.0.1', resolve);
  });
  return {
    baseUrl: `http://127.0.0.1:${instance.server.address().port}`,
    async close() {
      await instance.close();
    },
  };
}

export async function api(baseUrl, name, { initData, body = {} } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (initData !== undefined) headers['X-Telegram-Init-Data'] = initData;
  const response = await fetch(`${baseUrl}/api/${name}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

export const ANNA = { id: 101, first_name: 'Анна', last_name: 'Иванова', username: 'anna' };
export const BORIS = { id: 202, first_name: 'Борис', last_name: 'Петров', username: 'boris' };
export const VERA = { id: 303, first_name: 'Вера', last_name: 'Соколова', username: 'vera' };
export const ADMIN = { id: 900, first_name: 'Даниил', last_name: 'Админ', username: 'Daniiloldmoney' };
