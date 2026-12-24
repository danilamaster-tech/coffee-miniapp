import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';

register('./loader.mjs', import.meta.url);

const sdk = await import('./mock-sdk.mjs');
const schema = await import('../tgcloud/schema.js');
const { default: addCup } = await import('../tgcloud/endpoints/addCup.js');
const { default: getStats } = await import('../tgcloud/endpoints/getStats.js');

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpRoot = path.join(projectRoot, '.tmp', 'tests');
const dbPath = path.join(tmpRoot, `coffee-${process.pid}-${Date.now()}.sqlite`);

const ANNA = { id: 101, first_name: 'Анна', last_name: 'Иванова', username: 'anna' };
const BORIS = { id: 202, first_name: 'Борис', username: 'boris' };
const VERA = { id: 303, first_name: '', last_name: '', username: 'vera_k' };

function ctxFor(user) {
  return { initData: { user } };
}

function emptyDrinks() {
  return { espresso: 0, americano: 0, latte: 0, cappuccino: 0 };
}

async function add(user, drink) {
  return addCup({ drink }, ctxFor(user));
}

function countRows(table, where = '', params = {}) {
  const sql = `SELECT COUNT(*) AS n FROM ${table}${where ? ` WHERE ${where}` : ''}`;
  return Number(sdk.__getDb().prepare(sql).get(params).n);
}

before(() => {
  fs.mkdirSync(tmpRoot, { recursive: true });
  sdk.__openDb(dbPath);
});

beforeEach(() => {
  sdk.__applySchema(schema);
  sdk.__resetApiCalls();
});

after(() => {
  sdk.__closeDb();
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    fs.rmSync(dbPath + suffix, { force: true });
  }
});

test('getStats создаёт пользователя и возвращает четыре напитка с нулевыми счётчиками', async () => {
  const stats = await getStats({}, ctxFor(ANNA));

  assert.deepEqual(
    stats.drinks.map((drink) => drink.id),
    ['espresso', 'americano', 'latte', 'cappuccino']
  );
  assert.deepEqual(
    stats.drinks.map((drink) => drink.title),
    ['Эспрессо', 'Американо', 'Латте', 'Капучино']
  );
  assert.deepEqual(stats.me, {
    tgId: 101,
    name: 'Анна Иванова',
    username: 'anna',
    total: 0,
    byDrink: emptyDrinks(),
    isMe: true,
  });
  assert.equal(stats.totalCups, 0);
  assert.deepEqual(stats.totalsByDrink, emptyDrinks());
  assert.equal(stats.users.length, 1);
  assert.equal(countRows('users'), 1);
  assert.equal(countRows('cups'), 0);
});

test('нажатие на напиток добавляет чашку и обновляет личные и общие счётчики', async () => {
  let stats = await add(ANNA, 'espresso');
  assert.equal(stats.me.total, 1);
  assert.equal(stats.me.byDrink.espresso, 1);
  assert.equal(stats.totalCups, 1);
  assert.equal(stats.totalsByDrink.espresso, 1);

  stats = await add(ANNA, 'espresso');
  stats = await add(ANNA, 'latte');

  assert.equal(stats.me.total, 3);
  assert.deepEqual(stats.me.byDrink, { ...emptyDrinks(), espresso: 2, latte: 1 });
  assert.equal(stats.totalCups, 3);
  assert.deepEqual(stats.totalsByDrink, { ...emptyDrinks(), espresso: 2, latte: 1 });
  assert.equal(stats.users[0].total, 3);
  assert.equal(countRows('cups'), 3);
  assert.equal(countRows('cups', 'tg_id = :id AND drink = :drink', { ':id': 101, ':drink': 'espresso' }), 2);

  const stored = sdk
    .__getDb()
    .prepare('SELECT tg_id, drink, created_at FROM cups ORDER BY id')
    .all();
  assert.deepEqual(
    stored.map((row) => [row.tg_id, row.drink]),
    [
      [101, 'espresso'],
      [101, 'espresso'],
      [101, 'latte'],
    ]
  );
  assert.ok(stored.every((row) => Number.isInteger(row.created_at) && row.created_at > 0));
});

test('несколько пользователей видят общую статистику и счётчики друг друга', async () => {
  await add(ANNA, 'espresso');
  await add(ANNA, 'latte');
  await add(ANNA, 'latte');

  await add(BORIS, 'americano');
  await add(BORIS, 'latte');
  await add(BORIS, 'cappuccino');
  await add(BORIS, 'cappuccino');
  await add(BORIS, 'cappuccino');

  // Борис смотрит статистику: его карточка помечена isMe, Анна — нет.
  let stats = await getStats({}, ctxFor(BORIS));
  assert.equal(stats.totalCups, 8);
  assert.deepEqual(stats.totalsByDrink, {
    espresso: 1,
    americano: 1,
    latte: 3,
    cappuccino: 3,
  });
  assert.deepEqual(
    stats.users.map((user) => [user.name, user.total, user.isMe]),
    [
      ['Борис', 5, true],
      ['Анна Иванова', 3, false],
    ]
  );
  assert.deepEqual(stats.me.byDrink, {
    espresso: 0,
    americano: 1,
    latte: 1,
    cappuccino: 3,
  });
  assert.deepEqual(stats.users[1].byDrink, {
    espresso: 1,
    americano: 0,
    latte: 2,
    cappuccino: 0,
  });

  // Анна видит те же общие числа, но isMe уже у неё.
  stats = await getStats({}, ctxFor(ANNA));
  assert.equal(stats.totalCups, 8);
  assert.deepEqual(
    stats.users.map((user) => [user.name, user.total, user.isMe]),
    [
      ['Борис', 5, false],
      ['Анна Иванова', 3, true],
    ]
  );
  assert.equal(stats.me.byDrink.latte, 2);

  // Вера ещё не пила кофе, но уже видна в общей статистике с нулями.
  stats = await getStats({}, ctxFor(VERA));
  assert.equal(stats.totalCups, 8);
  assert.equal(stats.me.name, '@vera_k');
  assert.equal(stats.me.username, 'vera_k');
  assert.equal(stats.me.total, 0);
  assert.deepEqual(stats.me.byDrink, emptyDrinks());
  assert.deepEqual(
    stats.users.map((user) => [user.name, user.total, user.isMe]),
    [
      ['Борис', 5, false],
      ['Анна Иванова', 3, false],
      ['@vera_k', 0, true],
    ]
  );
  assert.equal(countRows('users'), 3);
  assert.equal(countRows('cups'), 8);
});

test('данные сохраняются после закрытия и повторного открытия базы', async () => {
  await add(ANNA, 'cappuccino');
  await add(ANNA, 'cappuccino');
  await add(BORIS, 'espresso');

  // Имитируем новый запуск serverless-функции: соединение закрыто и открыто заново.
  sdk.__closeDb();
  sdk.__openDb(dbPath);

  assert.equal(countRows('cups'), 3);
  assert.equal(countRows('users'), 2);

  const stats = await getStats({}, ctxFor(BORIS));
  assert.equal(stats.totalCups, 3);
  assert.deepEqual(stats.totalsByDrink, {
    espresso: 1,
    americano: 0,
    latte: 0,
    cappuccino: 2,
  });
  assert.equal(stats.me.total, 1);
  assert.equal(stats.me.byDrink.espresso, 1);
  assert.equal(stats.users.find((user) => user.tgId === 101).byDrink.cappuccino, 2);
});

test('имя и username обновляются из Telegram, а счётчики сохраняются', async () => {
  await add(ANNA, 'americano');

  const renamed = {
    id: ANNA.id,
    first_name: 'Анна',
    last_name: 'Петрова',
    username: 'anna_new',
  };
  const stats = await getStats({}, ctxFor(renamed));

  assert.equal(stats.me.name, 'Анна Петрова');
  assert.equal(stats.me.username, 'anna_new');
  assert.equal(stats.me.total, 1);
  assert.equal(stats.me.byDrink.americano, 1);
  assert.equal(countRows('users', 'tg_id = :id', { ':id': 101 }), 1);
  assert.equal(countRows('users'), 1);
});

test('неизвестный напиток отклоняется и не создаёт пользователя или чашку', async () => {
  await assert.rejects(
    () => add(ANNA, 'mocha'),
    (error) => {
      assert.equal(error.name, 'EndpointError');
      assert.equal(error.message, 'Неизвестный напиток');
      assert.equal(error.parameters.code, 'INVALID_DRINK');
      return true;
    }
  );
  await assert.rejects(() => addCup({}, ctxFor(ANNA)), { name: 'EndpointError' });
  await assert.rejects(() => addCup(null, ctxFor(ANNA)), { name: 'EndpointError' });

  assert.equal(countRows('users'), 0);
  assert.equal(countRows('cups'), 0);
});

test('пользователь определяется только по проверенному ctx.initData.user.id', async () => {
  // Поля input не могут подменить пользователя.
  await addCup(
    { drink: 'latte', userId: 999, tgId: 999, user: { id: 999 } },
    ctxFor(ANNA)
  );

  let rows = sdk.__getDb().prepare('SELECT tg_id FROM cups').all();
  assert.deepEqual(rows.map((row) => row.tg_id), [101]);
  assert.equal(countRows('users', 'tg_id = 999'), 0);

  // Без корректного пользователя в проверенных init data вызов отклоняется.
  for (const badCtx of [
    undefined,
    {},
    { initData: {} },
    { initData: { user: { id: 'abc', first_name: 'Тест' } } },
    { initData: { user: { id: 0 } } },
    { initData: { user: { id: -5 } } },
  ]) {
    await assert.rejects(
      () => addCup({ drink: 'latte' }, badCtx),
      (error) => {
        assert.equal(error.name, 'EndpointError');
        assert.equal(error.parameters.code, 'AUTH');
        return true;
      }
    );
  }

  assert.equal(countRows('cups'), 1);
  assert.equal(countRows('users'), 1);

  rows = sdk.__getDb().prepare('SELECT tg_id, first_name, last_name, username FROM users').all();
  assert.deepEqual(rows.map((row) => ({ ...row })), [
    { tg_id: 101, first_name: 'Анна', last_name: 'Иванова', username: 'anna' },
  ]);
});

test('параллельные нажатия не теряют чашки', async () => {
  const results = await Promise.all(
    Array.from({ length: 12 }, () => add(ANNA, 'latte'))
  );

  assert.ok(results.every((stats) => stats.me.total >= 1 && stats.me.total <= 12));
  const stats = await getStats({}, ctxFor(ANNA));
  assert.equal(stats.me.total, 12);
  assert.equal(stats.me.byDrink.latte, 12);
  assert.equal(stats.totalCups, 12);
  assert.equal(stats.totalsByDrink.latte, 12);
  assert.equal(countRows('cups', 'tg_id = :id AND drink = :drink', { ':id': 101, ':drink': 'latte' }), 12);
});
