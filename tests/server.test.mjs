import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';

register('../server/sdk-loader.mjs', import.meta.url);

const { createCoffeeServer } = await import('../server/index.js');
const { verifyInitData } = await import('../server/init-data.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpRoot = path.join(root, '.tmp', 'tests');
const BOT_TOKEN = '123456:TEST_TOKEN';
const WEBHOOK_SECRET = 'test-webhook-secret';

const ANNA = { id: 101, first_name: 'Анна', last_name: 'Иванова', username: 'anna' };
const BORIS = { id: 202, first_name: 'Борис', last_name: 'Петров', username: 'boris' };

function signInitData(user, options = {}) {
  const {
    token = BOT_TOKEN,
    authDate = Math.floor(Date.now() / 1000),
    extra = {},
  } = options;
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

function tempDbPath() {
  fs.mkdirSync(tmpRoot, { recursive: true });
  return path.join(tmpRoot, `server-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`);
}

function cleanupDb(dbPath) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    fs.rmSync(dbPath + suffix, { force: true });
  }
}

async function startServer(dbPath = tempDbPath()) {
  const instance = createCoffeeServer({
    dbPath,
    botToken: BOT_TOKEN,
    webhookSecret: WEBHOOK_SECRET,
    maxAuthAgeSeconds: 3600,
    logger: { error() {} },
  });
  await new Promise((resolve, reject) => {
    instance.server.once('error', reject);
    instance.server.listen(0, '127.0.0.1', resolve);
  });
  const baseUrl = `http://127.0.0.1:${instance.server.address().port}`;
  return {
    baseUrl,
    dbPath,
    async close() {
      await instance.close();
    },
  };
}

async function apiCall(baseUrl, name, { initData, body = {} } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (initData !== undefined) headers['X-Telegram-Init-Data'] = initData;
  const response = await fetch(`${baseUrl}/api/${name}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

before(() => {
  fs.mkdirSync(tmpRoot, { recursive: true });
});

after(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('verifyInitData принимает корректную подпись и отклоняет подделку, истечение и чужой токен', () => {
  const now = Math.floor(Date.now() / 1000);
  const valid = signInitData(ANNA, { authDate: now });

  const ok = verifyInitData(valid, BOT_TOKEN, { maxAgeSeconds: 3600, now });
  assert.equal(ok.ok, true);
  assert.equal(ok.user.id, 101);
  assert.equal(ok.user.first_name, 'Анна');

  // Подмена пользователя ломает подпись.
  const tampered = valid.replace(encodeURIComponent('Анна'), encodeURIComponent('Злоумышленник'));
  assert.equal(verifyInitData(tampered, BOT_TOKEN, { maxAgeSeconds: 3600, now }).ok, false);

  // Чужой токен бота.
  const foreign = signInitData(ANNA, { authDate: now, token: '999:OTHER' });
  assert.equal(verifyInitData(foreign, BOT_TOKEN, { maxAgeSeconds: 3600, now }).reason, 'signature');

  // Просроченные данные.
  const expired = signInitData(ANNA, { authDate: now - 7200 });
  assert.equal(verifyInitData(expired, BOT_TOKEN, { maxAgeSeconds: 3600, now }).reason, 'expired');

  // Мусор вместо initData.
  for (const bad of [undefined, '', 'hash=abc', 'user=not-json&auth_date=1&hash=' + '0'.repeat(64)]) {
    assert.equal(verifyInitData(bad, BOT_TOKEN, { now }).ok, false);
  }
});

test('HTTP API без initData и с неверной подписью возвращает 401 и не создаёт данных', async () => {
  const srv = await startServer();
  try {
    let res = await apiCall(srv.baseUrl, 'getStats');
    assert.equal(res.status, 401);
    assert.equal(res.body.ok, false);

    res = await apiCall(srv.baseUrl, 'getStats', { initData: 'auth_date=1&hash=' + '0'.repeat(64) });
    assert.equal(res.status, 401);

    res = await apiCall(srv.baseUrl, 'addCup', { initData: signInitData(ANNA, { token: '999:OTHER' }), body: { drink: 'latte' } });
    assert.equal(res.status, 401);

    res = await apiCall(srv.baseUrl, 'getStats', { initData: signInitData(ANNA) });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.totalCups, 0);
    assert.equal(res.body.result.users.length, 1);
  } finally {
    await srv.close();
    cleanupDb(srv.dbPath);
  }
});

test('HTTP API сохраняет чашки, считает статистику и переживает перезапуск сервера', async () => {
  const dbPath = tempDbPath();
  const annaInit = signInitData(ANNA);
  const borisInit = signInitData(BORIS);

  let srv = await startServer(dbPath);
  try {
    let res = await apiCall(srv.baseUrl, 'addCup', { initData: annaInit, body: { drink: 'latte', userId: 999 } });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.me.total, 1);
    assert.equal(res.body.result.me.name, 'Анна Иванова');

    res = await apiCall(srv.baseUrl, 'addCup', { initData: borisInit, body: { drink: 'espresso' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.totalCups, 2);
    assert.deepEqual(res.body.result.users.map((u) => [u.name, u.total]), [
      ['Анна Иванова', 1],
      ['Борис Петров', 1],
    ]);

    // Неизвестный напиток — 400 от EndpointError.
    res = await apiCall(srv.baseUrl, 'addCup', { initData: annaInit, body: { drink: 'mocha' } });
    assert.equal(res.status, 400);
    assert.equal(res.body.error_type, 'ENDPOINT_ERROR');
    assert.equal(res.body.parameters.code, 'INVALID_DRINK');

    // Подмена пользователя в теле запроса игнорируется: id берётся из подписи.
    res = await apiCall(srv.baseUrl, 'getStats', { initData: annaInit });
    assert.equal(res.body.result.users.length, 2);
    assert.equal(res.body.result.users.find((u) => u.tgId === 999), undefined);
  } finally {
    await srv.close();
  }

  // Перезапуск с тем же файлом базы.
  srv = await startServer(dbPath);
  try {
    const res = await apiCall(srv.baseUrl, 'getStats', { initData: signInitData(BORIS) });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.totalCups, 2);
    assert.equal(res.body.result.me.total, 1);
    assert.equal(res.body.result.totalsByDrink.latte, 1);
    assert.equal(res.body.result.totalsByDrink.espresso, 1);
  } finally {
    await srv.close();
    cleanupDb(dbPath);
  }
});

test('статика и healthz отдаются без авторизации, заголовок iframe не запрещён', async () => {
  const srv = await startServer();
  try {
    let res = await fetch(`${srv.baseUrl}/healthz`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });

    res = await fetch(`${srv.baseUrl}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });

    res = await fetch(`${srv.baseUrl}/`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-frame-options'), null);
    assert.match(await res.text(), /<title>Кофе<\/title>/);

    res = await fetch(`${srv.baseUrl}/app.js`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /javascript/);

    res = await fetch(`${srv.baseUrl}/../server/sdk.js`);
    assert.equal(res.status, 404);
  } finally {
    await srv.close();
    cleanupDb(srv.dbPath);
  }
});

test('webhook проверяет секрет и пересылает /start через Bot API', async () => {
  const telegramCalls = [];
  const fakeTelegram = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    telegramCalls.push({ url: req.url, body });
    const payload = JSON.stringify({ ok: true, result: { message_id: 1 } });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) });
    res.end(payload);
  });
  await new Promise((resolve) => fakeTelegram.listen(0, '127.0.0.1', resolve));
  const oldBase = process.env.TELEGRAM_API_BASE;
  const oldToken = process.env.BOT_TOKEN;
  process.env.TELEGRAM_API_BASE = `http://127.0.0.1:${fakeTelegram.address().port}`;
  process.env.BOT_TOKEN = BOT_TOKEN;

  const srv = await startServer();
  const update = {
    update_id: 1,
    message: { message_id: 5, chat: { id: 777, type: 'private' }, text: '/start' },
  };
  try {
    let res = await fetch(`${srv.baseUrl}/telegram/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(update),
    });
    assert.equal(res.status, 401);

    res = await fetch(`${srv.baseUrl}/telegram/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET,
      },
      body: JSON.stringify(update),
    });
    assert.equal(res.status, 200);
    assert.equal(telegramCalls.length, 1);
    assert.equal(telegramCalls[0].url, `/bot${BOT_TOKEN}/sendMessage`);
    assert.equal(telegramCalls[0].body.chat_id, 777);
    assert.match(telegramCalls[0].body.text, /Кофе/);
  } finally {
    await srv.close();
    cleanupDb(srv.dbPath);
    await new Promise((resolve) => fakeTelegram.close(resolve));
    if (oldBase === undefined) delete process.env.TELEGRAM_API_BASE;
    else process.env.TELEGRAM_API_BASE = oldBase;
    if (oldToken === undefined) delete process.env.BOT_TOKEN;
    else process.env.BOT_TOKEN = oldToken;
  }
});
