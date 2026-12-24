import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./loader.mjs', import.meta.url);

const sdk = await import('./mock-sdk.mjs');
const { default: onMessage } = await import('../tgcloud/handlers/message.js');

const CHAT_ID = 555;

beforeEach(() => {
  sdk.__resetApiCalls();
});

test('/start и /app присылают подсказку, как открыть Mini App', async () => {
  for (const text of ['/start', '/start@coffee_bot', '/app', '/app@coffee_bot']) {
    sdk.__resetApiCalls();
    await onMessage({ chat: { id: CHAT_ID }, text });

    const calls = sdk.__apiCalls();
    assert.equal(calls.length, 1, `ожидался ответ на ${text}`);
    assert.equal(calls[0].method, 'sendMessage');
    assert.equal(calls[0].params.chat_id, CHAT_ID);
    assert.match(calls[0].params.text, /Кофе/);
    assert.match(calls[0].params.text, /кнопку/i);
  }
});

test('обычные сообщения и команды с другим префиксом игнорируются', async () => {
  for (const update of [
    { chat: { id: CHAT_ID }, text: 'привет' },
    { chat: { id: CHAT_ID }, text: '/startle' },
    { chat: { id: CHAT_ID }, text: '/help' },
    { chat: { id: CHAT_ID } },
    { chat: { id: CHAT_ID }, text: 42 },
  ]) {
    await onMessage(update);
  }
  assert.equal(sdk.__apiCalls().length, 0);
});
