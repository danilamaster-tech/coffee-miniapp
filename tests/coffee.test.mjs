import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';
import {
  ADMIN,
  ANNA,
  BORIS,
  TEST_CHAT_ID,
  TEST_TOKEN,
  api,
  signInitData,
  startFakeTelegram,
  startTestApp,
} from './helpers.mjs';

register('../server/sdk-loader.mjs', import.meta.url);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpRoot = path.join(root, '.tmp', 'tests');
const stamp = `${process.pid}-${Date.now()}`;

let fakeTelegram;
let fakeCounter = 0;

function newDbPath() {
  fs.mkdirSync(tmpRoot, { recursive: true });
  fakeCounter += 1;
  return path.join(tmpRoot, `coffee-${stamp}-${fakeCounter}.sqlite`);
}

function cleanupDb(dbPath) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    fs.rmSync(dbPath + suffix, { force: true });
  }
}

async function withApp(fn) {
  const dbPath = newDbPath();
  const app = await startTestApp({ dbPath });
  try {
    await fn(app, dbPath);
  } finally {
    await app.close();
    cleanupDb(dbPath);
  }
}

const annaInit = () => signInitData(ANNA);
const borisInit = () => signInitData(BORIS);
const adminInit = () => signInitData(ADMIN);

before(async () => {
  fakeTelegram = await startFakeTelegram({ members: new Set([ANNA.id, BORIS.id]) });
  process.env.TELEGRAM_API_BASE = fakeTelegram.url;
  process.env.BOT_TOKEN = TEST_TOKEN;
  process.env.ADMIN_USERNAMES = 'Daniiloldmoney';
  process.env.ACCESS_CHAT_ID = TEST_CHAT_ID;
  process.env.DUTY_CHAT_ID = TEST_CHAT_ID;
});

after(async () => {
  await fakeTelegram.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('аутентификация, доступ по членству в чате и роль администратора', async () => {
  await withApp(async ({ baseUrl }) => {
    let res = await api(baseUrl, 'getStats');
    assert.equal(res.status, 401);

    res = await api(baseUrl, 'getStats', {
      initData: 'auth_date=1&hash=' + '0'.repeat(64),
    });
    assert.equal(res.status, 401);

    const outsider = { id: 404, first_name: 'Чужой', username: 'outsider' };
    res = await api(baseUrl, 'getStats', { initData: signInitData(outsider) });
    assert.equal(res.status, 403);
    assert.equal(res.body.parameters.code, 'NO_ACCESS');

    res = await api(baseUrl, 'getStats', { initData: annaInit() });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.me.name, 'Анна Иванова');
    assert.equal(res.body.result.me.isAdmin, false);
    const costs = Object.fromEntries(res.body.result.drinks.map((d) => [d.id, d.cost]));
    assert.deepEqual(costs, {
      espresso: 21.6,
      americano: 21.6,
      latte: 49.1,
      cappuccino: 43.6,
    });
    assert.equal(res.body.result.syrup.grams, 15);
    assert.equal(res.body.result.syrup.cost, 7.5);

    res = await api(baseUrl, 'getStats', { initData: adminInit() });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.me.isAdmin, true);

    res = await api(baseUrl, 'adminGetSettings', { initData: annaInit() });
    assert.equal(res.status, 403);
    assert.equal(res.body.parameters.code, 'FORBIDDEN');

    res = await api(baseUrl, 'adminGetSettings', { initData: adminInit() });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.costs.prices.coffee, 1800);
    assert.equal(res.body.result.costs.prices.milk, 110);
    assert.equal(res.body.result.costs.prices.syrup, 500);
    assert.equal(res.body.result.costs.syrupGrams, 15);
  });
});

test('добавление чашек, сироп, себестоимость и несколько пользователей', async () => {
  await withApp(async ({ baseUrl }) => {
    let res = await api(baseUrl, 'addCup', {
      initData: annaInit(),
      body: { drink: 'espresso', userId: 999 },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.me.tgId, ANNA.id);
    assert.equal(res.body.result.me.total, 1);
    assert.equal(res.body.result.me.cost, 21.6);
    assert.equal(res.body.result.totalCups, 1);

    res = await api(baseUrl, 'addCup', {
      initData: annaInit(),
      body: { drink: 'latte', withSyrup: true },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.me.total, 2);
    assert.equal(res.body.result.me.cost, 78.2);
    assert.equal(res.body.result.me.byDrink.latte, 1);

    res = await api(baseUrl, 'addCup', {
      initData: borisInit(),
      body: { drink: 'espresso' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.totalCups, 3);
    assert.equal(res.body.result.totalCost, 99.8);
    assert.deepEqual(res.body.result.totalsByDrink, {
      espresso: 2,
      americano: 0,
      latte: 1,
      cappuccino: 0,
    });
    assert.equal(res.body.result.costByDrink.espresso, 43.2);
    assert.equal(res.body.result.costByDrink.latte, 56.6);
    assert.deepEqual(
      res.body.result.users.map((u) => [u.name, u.total, u.cost]),
      [
        ['Анна Иванова', 2, 78.2],
        ['Борис Петров', 1, 21.6],
      ]
    );

    res = await api(baseUrl, 'addCup', {
      initData: annaInit(),
      body: { drink: 'mocha' },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.parameters.code, 'INVALID_DRINK');

    // Меняем цены и рецепты: старые чашки не пересчитываются.
    res = await api(baseUrl, 'adminUpdateCosts', {
      initData: adminInit(),
      body: {
        prices: { coffee: 2000, milk: 100, syrup: 400 },
        recipes: {
          espresso: { coffee: 12 },
          americano: { coffee: 12 },
          latte: { coffee: 10, milk: 300 },
          cappuccino: { coffee: 12, milk: 200 },
        },
        syrupGrams: 20,
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.prices.coffee, 2000);
    assert.equal(res.body.result.syrupCost, 8);
    assert.equal(res.body.result.costByDrink.espresso, 24);
    assert.equal(res.body.result.costByDrink.latte, 50);

    res = await api(baseUrl, 'addCup', {
      initData: borisInit(),
      body: { drink: 'latte', withSyrup: true },
    });
    assert.equal(res.status, 200);
    // Старые 99.8 + новая латте 50 + сироп 8 = 157.8
    assert.equal(res.body.result.totalCost, 157.8);
    const anna = res.body.result.users.find((u) => u.tgId === ANNA.id);
    assert.equal(anna.cost, 78.2);
    const boris = res.body.result.users.find((u) => u.tgId === BORIS.id);
    // Старый эспрессо по 21.6 не пересчитан, новая латте 50 + сироп 8.
    assert.equal(boris.cost, 21.6 + 58);

    res = await api(baseUrl, 'adminUpdateCosts', {
      initData: annaInit(),
      body: { prices: { coffee: 1 } },
    });
    assert.equal(res.status, 403);

    res = await api(baseUrl, 'adminUpdateCosts', {
      initData: adminInit(),
      body: { prices: { coffee: -1 } },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.parameters.code, 'INVALID_INPUT');
  });
});

test('сброс периода только админом и только с подтверждением; архив доступен всем и не меняется', async () => {
  await withApp(async ({ baseUrl }) => {
    await api(baseUrl, 'addCup', { initData: annaInit(), body: { drink: 'latte' } });
    await api(baseUrl, 'addCup', { initData: borisInit(), body: { drink: 'espresso' } });

    let res = await api(baseUrl, 'getStats', { initData: annaInit() });
    const oldTotalCups = res.body.result.totalCups;
    const oldTotalCost = res.body.result.totalCost;
    const oldPeriodId = res.body.result.period.id;
    assert.equal(oldTotalCups, 2);
    assert.equal(oldTotalCost, 49.1 + 21.6);

    res = await api(baseUrl, 'adminResetPeriod', {
      initData: adminInit(),
      body: {},
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.parameters.code, 'CONFIRM_REQUIRED');

    res = await api(baseUrl, 'adminResetPeriod', {
      initData: annaInit(),
      body: { confirm: true },
    });
    assert.equal(res.status, 403);

    res = await api(baseUrl, 'adminResetPeriod', {
      initData: adminInit(),
      body: { confirm: true },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.closedPeriodId, oldPeriodId);
    assert.equal(res.body.result.stats.totalCups, 0);
    assert.notEqual(res.body.result.stats.period.id, oldPeriodId);
    assert.equal(res.body.result.stats.archives.length, 1);
    assert.equal(res.body.result.stats.archives[0].totalCups, oldTotalCups);
    assert.equal(res.body.result.stats.archives[0].totalCost, oldTotalCost);

    res = await api(baseUrl, 'getArchives', { initData: annaInit() });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.archives.length, 1);

    res = await api(baseUrl, 'getArchive', {
      initData: annaInit(),
      body: { periodId: oldPeriodId },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.totalCups, oldTotalCups);
    assert.equal(res.body.result.totalCost, oldTotalCost);
    assert.equal(res.body.result.period.endedDate.length, 10);

    // Меняем цены — архив не пересчитывается.
    await api(baseUrl, 'adminUpdateCosts', {
      initData: adminInit(),
      body: { prices: { coffee: 9999 } },
    });
    res = await api(baseUrl, 'getArchive', {
      initData: annaInit(),
      body: { periodId: oldPeriodId },
    });
    assert.equal(res.body.result.totalCost, oldTotalCost);

    // Новая чашка попадает уже в новый период.
    res = await api(baseUrl, 'addCup', { initData: annaInit(), body: { drink: 'espresso' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.result.totalCups, 1);
    assert.equal(res.body.result.period.id, oldPeriodId + 1);

    res = await api(baseUrl, 'getArchive', {
      initData: annaInit(),
      body: { periodId: res.body.result.period.id },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.parameters.code, 'ARCHIVE_NOT_FOUND');
  });
});
