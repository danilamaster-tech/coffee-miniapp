import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHmac } from 'node:crypto';
import { register } from 'node:module';
import {
  TEST_TOKEN,
  TEST_WEBHOOK_SECRET,
  startFakeTelegram,
  startTestApp,
} from './helpers.mjs';

register('../server/sdk-loader.mjs', import.meta.url);

const { verifyInitData } = await import('../server/init-data.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpRoot = path.join(root, '.tmp', 'tests');
const stamp = `${process.pid}-${Date.now()}`;
let fakeTelegram;
let counter = 0;

function newDbPath() {
  fs.mkdirSync(tmpRoot, { recursive: true });
  counter += 1;
  return path.join(tmpRoot, `server-${stamp}-${counter}.sqlite`);
}

function cleanupDb(dbPath) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    fs.rmSync(dbPath + suffix, { force: true });
  }
}

function signUser(user, token = TEST_TOKEN, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    user: JSON.stringify(user),
  });
  const data = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secret).update(data).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

before(async () => {
  fakeTelegram = await startFakeTelegram();
  process.env.TELEGRAM_API_BASE = fakeTelegram.url;
  process.env.BOT_TOKEN = TEST_TOKEN;
});

after(async () => {
  await fakeTelegram.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('verifyInitData принимает корректную подпись и отклоняет подделку, истечение и чужой токен', () => {
  const now = Math.floor(Date.now() / 1000);
  const user = { id: 101, first_name: 'Анна', username: 'anna' };
  const valid = signUser(user, TEST_TOKEN, now);
  const ok = verifyInitData(valid, TEST_TOKEN, { maxAgeSeconds: 3600, now });
  assert.equal(ok.ok, true);
  assert.equal(ok.user.id, 101);

  const tampered = valid.replace(encodeURIComponent('Анна'), encodeURIComponent('Тест'));
  assert.equal(verifyInitData(tampered, TEST_TOKEN, { maxAgeSeconds: 3600, now }).ok, false);
  const foreign = signUser(user, '999:OTHER', now);
  assert.equal(verifyInitData(foreign, TEST_TOKEN, { maxAgeSeconds: 3600, now }).reason, 'signature');
  const expired = signUser(user, TEST_TOKEN, now - 7200);
  assert.equal(verifyInitData(expired, TEST_TOKEN, { maxAgeSeconds: 3600, now }).reason, 'expired');
  for (const bad of [undefined, '', 'hash=abc']) {
    assert.equal(verifyInitData(bad, TEST_TOKEN, { now }).ok, false);
  }
});

test('статика, /health и /healthz отдаются без авторизации', async () => {
  const dbPath = newDbPath();
  const app = await startTestApp({ dbPath });
  try {
    for (const pathname of ['/health', '/healthz']) {
      const res = await fetch(`${app.baseUrl}${pathname}`);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true });
    }
    let res = await fetch(`${app.baseUrl}/`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-frame-options'), null);
    const html = await res.text();
    assert.match(html, /<title>Кофе<\/title>/);
    assert.match(html, /id="tabs"/);

    res = await fetch(`${app.baseUrl}/app.js`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /javascript/);

    res = await fetch(`${app.baseUrl}/styles.css`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /css/);
  } finally {
    await app.close();
    cleanupDb(dbPath);
  }
});

test('webhook проверяет секрет и пересылает /start через Bot API', async () => {
  const dbPath = newDbPath();
  const app = await startTestApp({ dbPath });
  const update = {
    update_id: 1,
    message: { message_id: 5, chat: { id: 777, type: 'private' }, text: '/start' },
  };
  try {
    fakeTelegram.sentMessages.length = 0;
    let res = await fetch(`${app.baseUrl}/telegram/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(update),
    });
    assert.equal(res.status, 401);

    res = await fetch(`${app.baseUrl}/telegram/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET,
      },
      body: JSON.stringify(update),
    });
    assert.equal(res.status, 200);
    assert.equal(fakeTelegram.sentMessages.length, 1);
    assert.equal(fakeTelegram.sentMessages[0].chat_id, 777);
    assert.match(fakeTelegram.sentMessages[0].text, /Кофе/);
  } finally {
    await app.close();
    cleanupDb(dbPath);
  }
});
