import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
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
import { ChromeLaunchError, closeChrome, launchChrome, openPage } from './cdp.mjs';

register('../server/sdk-loader.mjs', import.meta.url);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpRoot = path.join(root, '.tmp', 'tests');
const stamp = `${process.pid}-${Date.now()}`;
const dbPath = path.join(tmpRoot, `ui-${stamp}.sqlite`);
const profileDir = path.join(tmpRoot, `chrome-profile-${stamp}`);
const stderrPath = path.join(tmpRoot, `chrome-stderr-${stamp}.txt`);

const annaInit = signInitData(ANNA);
const adminInit = signInitData(ADMIN);

let fakeTelegram;
let app;
let server;
let baseUrl;
let browser;

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.EDGE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function pageHtml() {
  let html = fs.readFileSync(path.join(root, 'web', 'index.html'), 'utf8');
  html = html.replace(
    '<script src="./vendor/telegram-web-app.js"></script>',
    '<script src="/__test__/telegram-stub.js"></script>'
  );
  html = html.replace('</body>', '<script src="/__test__/driver.js"></script></body>');
  return html;
}

const telegramStub = `
window.__errors = [];
window.addEventListener('error', function (event) {
  window.__errors.push(String((event.error && event.error.message) || event.message || 'error'));
});
window.addEventListener('unhandledrejection', function (event) {
  window.__errors.push(String((event.reason && event.reason.message) || event.reason || 'rejection'));
});
window.__TEST_AS = new URLSearchParams(location.search).get('as') === 'admin' ? 'admin' : 'anna';
window.Telegram = {
  WebApp: {
    ready: function () {},
    expand: function () {},
    initData: window.__TEST_AS === 'admin' ? ${JSON.stringify(adminInit)} : ${JSON.stringify(annaInit)},
    initDataUnsafe: {
      user: window.__TEST_AS === 'admin'
        ? ${JSON.stringify(ADMIN)}
        : ${JSON.stringify(ANNA)}
    }
  }
};
`;

const driver = `
(function () {
  const out = document.createElement('pre');
  out.id = 'e2e-result';
  out.hidden = true;
  document.body.appendChild(out);

  function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
  function text(selector) {
    const node = document.querySelector(selector);
    return node ? node.textContent.trim() : '';
  }
  async function waitFor(check, label, timeout) {
    const started = Date.now();
    const limit = timeout || 10000;
    while (Date.now() - started < limit) {
      try {
        const value = check();
        if (value) return value;
      } catch (error) {
        // повторяем до таймаута
      }
      await sleep(80);
    }
    throw new Error('Таймаут: ' + label);
  }

  async function runAnna() {
    await waitFor(function () { return document.querySelectorAll('#menu .drink').length === 4; }, 'меню из 4 напитков');
    await waitFor(function () { return !document.getElementById('tabs').hidden; }, 'вкладки');
    if (!document.getElementById('tab-admin').hidden) throw new Error('Вкладка админа видна сотруднику');
    if (!text('#my-summary').includes('0 чашек')) throw new Error('Стартовый личный итог: ' + text('#my-summary'));
    const latteText = text('[data-drink="latte"]');
    if (!latteText.includes('49,10')) throw new Error('Стоимость латте: ' + latteText);

    document.querySelector('[data-drink="latte"]').click();
    if (document.getElementById('purchase-modal').hidden || text('#purchase-title') !== 'Латте' || !text('#purchase-total').includes('49,10')) throw new Error('Нет подтверждения латте');
    document.getElementById('purchase-cancel').click();
    if (!text('#my-summary').includes('0 чашек')) throw new Error('Отмена изменила итог');
    document.querySelector('[data-drink="latte"]').click();
    document.getElementById('purchase-confirm').click();
    await waitFor(function () { return text('#status') === 'Записано: Латте'; }, 'запись латте');
    await waitFor(function () { return text('#my-summary').includes('1 чашка') && text('#my-summary').includes('49,10'); }, 'итог после латте');

    document.querySelector('[data-drink="espresso"]').click();
    document.getElementById('syrup-toggle').click();
    document.getElementById('purchase-plus').click();
    if (!text('#purchase-total').includes('58,20')) throw new Error('Неверная стоимость двух напитков с сиропом');
    document.getElementById('purchase-minus').click();
    if (!text('#purchase-total').includes('29,10')) throw new Error('Неверная стоимость напитка с сиропом');
    document.getElementById('purchase-plus').click();
    document.getElementById('purchase-confirm').click();
    await waitFor(function () { return text('#status') === 'Записано: Эспрессо с сиропом · 2 чашки'; }, 'запись эспрессо с сиропом');
    await waitFor(function () { return text('#my-summary').includes('3 чашки') && text('#my-summary').includes('107,30'); }, 'итог после сиропа');
    await waitFor(function () { return document.querySelectorAll('#users .user-card').length >= 1; }, 'карточки сотрудников');
    if (!text('#users').includes('Анна Иванова')) throw new Error('Нет карточки Анны');

    document.querySelector('[data-tab="schedule"]').click();
    await waitFor(function () { return !document.getElementById('schedule-content').hidden; }, 'расписание');
    await waitFor(function () { return text('#schedule-queue').includes('Анна Иванова'); }, 'очередь в расписании');
    await waitFor(function () { return text('#schedule-queue').includes('Борис Петров'); }, 'второй сотрудник в очереди');
  }

  async function runAdmin() {
    await waitFor(function () { return document.querySelectorAll('#menu .drink').length === 4; }, 'меню админа');
    await waitFor(function () { return !document.getElementById('tab-admin').hidden; }, 'вкладка админа');
    document.querySelector('[data-tab="admin"]').click();
    await waitFor(function () { return !document.getElementById('costs-form').hidden && document.querySelector('[data-price="coffee"]'); }, 'форма себестоимости');

    const coffee = document.querySelector('[data-price="coffee"]');
    if (coffee.value !== '1800') throw new Error('Цена кофе: ' + coffee.value);
    coffee.value = '2000';
    document.getElementById('save-costs').click();
    await waitFor(
      function () { return text('#costs-status') === 'Сохранено'; },
      'сохранение цен'
    ).catch(function (error) {
      throw new Error(error.message + ' (статус: ' + JSON.stringify(text('#costs-status')) + ')');
    });

    await waitFor(function () { return document.querySelectorAll('#admin-queue .drag-item').length === 2; }, 'очередь в админке');
    if (!text('#admin-queue').includes('Анна Иванова')) throw new Error('Очередь не содержит Анну');
    document.querySelector('#admin-queue .drag-item button[title="Ниже"]').click();
    document.getElementById('save-queue').click();
    await waitFor(function () { return text('#queue-status') === 'Очередь сохранена'; }, 'сохранение очереди');

    document.getElementById('reset-period').click();
    await waitFor(function () { return !document.getElementById('modal').hidden; }, 'модальное окно сброса');
    document.getElementById('modal-cancel').click();
    await waitFor(function () { return document.getElementById('modal').hidden; }, 'отмена сброса');
    if (document.querySelectorAll('#archives .archive-item').length !== 0) throw new Error('Архив появился после отмены');

    document.getElementById('reset-period').click();
    await waitFor(function () { return !document.getElementById('modal').hidden; }, 'повторное окно сброса');
    document.getElementById('modal-confirm').click();
    await waitFor(function () { return document.querySelectorAll('#archives .archive-item').length === 1; }, 'период ушёл в архив');
  }

  (async function () {
    try {
      if (window.__TEST_AS === 'admin') await runAdmin();
      else await runAnna();
      if (window.__errors && window.__errors.length) throw new Error('Ошибки на странице: ' + JSON.stringify(window.__errors));
      out.textContent = 'E2E_RESULT: PASS:' + window.__TEST_AS;
    } catch (error) {
      out.textContent = 'E2E_RESULT: FAIL:' + (error && (error.stack || error.message) || error) +
        (window.__errors && window.__errors.length ? ' | JS errors: ' + JSON.stringify(window.__errors) : '');
    }
  })();
})();
`;

before(async () => {
  fs.mkdirSync(tmpRoot, { recursive: true });
  fakeTelegram = await startFakeTelegram({ members: new Set([ANNA.id, BORIS.id]) });
  process.env.TELEGRAM_API_BASE = fakeTelegram.url;
  process.env.BOT_TOKEN = TEST_TOKEN;
  process.env.ADMIN_USERNAMES = 'Daniiloldmoney';
  process.env.ACCESS_CHAT_ID = TEST_CHAT_ID;
  process.env.DUTY_CHAT_ID = TEST_CHAT_ID;
  app = await startTestApp({ dbPath });

  // Сохраняем сотрудников и заполняем очередь для UI-проверки.
  await api(app.baseUrl, 'getStats', { initData: signInitData(ANNA) });
  await api(app.baseUrl, 'getStats', { initData: signInitData(BORIS) });
  let res = await api(app.baseUrl, 'adminUpdateQueue', {
    initData: adminInit,
    body: { orderedUserIds: [ANNA.id, BORIS.id] },
  });
  assert.equal(res.status, 200);

  browser = findBrowser();
  if (!browser) return;

  server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const pathname = url.pathname;
      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        const html = pageHtml();
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': Buffer.byteLength(html),
          'Cache-Control': 'no-store',
        });
        res.end(html);
        return;
      }
      if (req.method === 'GET' && pathname === '/styles.css') {
        const body = fs.readFileSync(path.join(root, 'web', 'styles.css'));
        res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(body);
        return;
      }
      if (req.method === 'GET' && pathname === '/app.js') {
        const body = fs.readFileSync(path.join(root, 'web', 'app.js'));
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(body);
        return;
      }
      if (req.method === 'GET' && pathname === '/__test__/telegram-stub.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(telegramStub);
        return;
      }
      if (req.method === 'GET' && pathname === '/__test__/driver.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(driver);
        return;
      }
      if (req.method === 'POST' && pathname.startsWith('/api/')) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const headers = { 'Content-Type': 'application/json' };
        if (req.headers['x-telegram-init-data']) {
          headers['X-Telegram-Init-Data'] = req.headers['x-telegram-init-data'];
        }
        const upstream = await fetch(`${app.baseUrl}${pathname}`, {
          method: 'POST',
          headers,
          body: Buffer.concat(chunks).toString('utf8') || '{}',
        });
        const body = await upstream.text();
        res.writeHead(upstream.status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(body),
          'Cache-Control': 'no-store',
        });
        res.end(body);
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    } catch (error) {
      sendJson(res, 500, { ok: false, error: String(error?.message || error) });
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (app) await app.close();
  if (fakeTelegram) await fakeTelegram.close();
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    fs.rmSync(dbPath + suffix, { force: true });
  }
  fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  fs.rmSync(stderrPath, { force: true });
});

test('интерфейс в headless-браузере: сотрудник и админ', async (t) => {
  if (!browser) {
    t.skip('Chrome/Edge не найден; задайте CHROME_PATH, чтобы включить UI-тест');
    return;
  }

  let session = null;
  let page = null;
  try {
    try {
      session = await launchChrome(browser, { profileDir, stderrPath });
    } catch (error) {
      if (
        error instanceof ChromeLaunchError &&
        /crashpad|platform_channel|Access is denied|Отказано в доступе/i.test(error.stderr)
      ) {
        t.skip('Браузер не смог запуститься в этой среде (ограничения на IPC-каналы)');
        return;
      }
      throw error;
    }

    page = await openPage(session.port);
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });

    async function runScenario(query, expected) {
      await page.send('Page.navigate', { url: `${baseUrl}/?as=${query}` });
      const deadline = Date.now() + 25000;
      let resultText = '';
      while (Date.now() < deadline) {
        try {
          resultText =
            (await page.evaluate("document.querySelector('#e2e-result')?.textContent || ''")) || '';
          if (resultText.startsWith('E2E_RESULT:')) break;
        } catch {
          // страница ещё перезагружается
        }
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      if (resultText !== expected) {
        const dom = await page
          .evaluate('document.body.innerText.slice(0, 2000)')
          .catch(() => '');
        assert.fail(
          `Сценарий ${query}: ожидалось ${expected}, получено: ${resultText || '(нет результата)'}\n${dom}`
        );
      }
    }

    await runScenario('anna', 'E2E_RESULT: PASS:anna');
    await runScenario('admin', 'E2E_RESULT: PASS:admin');
  } finally {
    if (session || page) await closeChrome({ child: session?.child, page });
  }
});
