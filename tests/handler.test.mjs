import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';
import { TEST_TOKEN, ADMIN, ANNA, startFakeTelegram } from './helpers.mjs';

register('../server/sdk-loader.mjs', import.meta.url);

const { openDatabase, closeDatabase } = await import('../server/sdk.js');
const { migrateDatabase } = await import('../server/db.js');
const { getSetting } = await import('../tgcloud/lib/access.js');
const { default: onMessage } = await import('../tgcloud/handlers/message.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpRoot = path.join(root, '.tmp', 'tests');
const dbPath = path.join(tmpRoot, `handler-${process.pid}-${Date.now()}.sqlite`);
let fakeTelegram;

function updateFrom(user, chatId, text) {
  return {
    message_id: 1,
    from: { id: user.id, username: user.username, first_name: user.first_name },
    chat: { id: chatId, type: chatId < 0 ? 'supergroup' : 'private' },
    text,
  };
}

before(async () => {
  fs.mkdirSync(tmpRoot, { recursive: true });
  fakeTelegram = await startFakeTelegram();
  process.env.TELEGRAM_API_BASE = fakeTelegram.url;
  process.env.BOT_TOKEN = TEST_TOKEN;
  process.env.ADMIN_USERNAMES = 'Daniiloldmoney';
  openDatabase(dbPath);
  migrateDatabase();
});

after(async () => {
  closeDatabase();
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    fs.rmSync(dbPath + suffix, { force: true });
  }
  await fakeTelegram.close();
});

test('/start и /app присылают подсказку про Mini App', async () => {
  for (const text of ['/start', '/start@coffee_bot', '/app', '/app@coffee_bot']) {
    fakeTelegram.sentMessages.length = 0;
    await onMessage(updateFrom(ANNA, 555, text));
    assert.equal(fakeTelegram.sentMessages.length, 1);
    assert.equal(fakeTelegram.sentMessages[0].chat_id, 555);
    assert.match(fakeTelegram.sentMessages[0].text, /Кофе/);
  }
});

test('/chatid сообщает ID чата, обычные сообщения игнорируются', async () => {
  fakeTelegram.sentMessages.length = 0;
  await onMessage(updateFrom(ANNA, -100999, '/chatid'));
  assert.equal(fakeTelegram.sentMessages.length, 1);
  assert.match(fakeTelegram.sentMessages[0].text, /-100999/);

  await onMessage(updateFrom(ANNA, -100999, 'просто сообщение'));
  await onMessage(updateFrom(ANNA, -100999, '/help'));
  await onMessage(updateFrom(ANNA, -100999, '/startle'));
  assert.equal(fakeTelegram.sentMessages.length, 1);
});

test('/setaccesschat доступна только админу и сохраняет чат доступа и уведомлений', async () => {
  fakeTelegram.sentMessages.length = 0;
  await onMessage(updateFrom(ANNA, -100777, '/setaccesschat'));
  assert.equal(fakeTelegram.sentMessages.length, 1);
  assert.match(fakeTelegram.sentMessages[0].text, /Недостаточно прав/);
  assert.equal(await getSetting('access_chat_id'), null);

  fakeTelegram.sentMessages.length = 0;
  await onMessage(updateFrom(ADMIN, -100777, '/setaccesschat@electroprovod_bot'));
  assert.equal(fakeTelegram.sentMessages.length, 1);
  assert.match(fakeTelegram.sentMessages[0].text, /-100777/);
  assert.equal(await getSetting('access_chat_id'), '-100777');
  assert.equal(await getSetting('duty_chat_id'), '-100777');
});
