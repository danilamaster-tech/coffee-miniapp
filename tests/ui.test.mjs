import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';
import { ChromeLaunchError, closeChrome, launchChrome, openPage } from './cdp.mjs';

register('./loader.mjs', import.meta.url);

const sdk = await import('./mock-sdk.mjs');
const schema = await import('../tgcloud/schema.js');
const { default: addCupEndpoint } = await import('../tgcloud/endpoints/addCup.js');
const { default: getStatsEndpoint } = await import('../tgcloud/endpoints/getStats.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpRoot = path.join(root, '.tmp', 'tests');
const stamp = `${process.pid}-${Date.now()}`;
const dbPath = path.join(tmpRoot, `ui-${stamp}.sqlite`);
const profileDir = path.join(tmpRoot, `chrome-profile-${stamp}`);
const stderrPath = path.join(tmpRoot, `chrome-stderr-${stamp}.txt`);

const ANNA = { id: 101, first_name: 'Анна', last_name: 'Иванова', username: 'anna' };
const BORIS = { id: 202, first_name: 'Борис', last_name: 'Петров', username: 'boris' };
const VERA = { id: 303, first_name: 'Вера', last_name: 'Соколова', username: 'vera' };

const endpoints = { addCup: addCupEndpoint, getStats: getStatsEndpoint };

function ctxFor(user) {
  return { initData: { user } };
}

// Общая статистика других сотрудников до открытия приложения Анной.
async function seedOtherUsers() {
  await addCupEndpoint({ drink: 'espresso' }, ctxFor(BORIS));
  await addCupEndpoint({ drink: 'espresso' }, ctxFor(BORIS));
  await addCupEndpoint({ drink: 'cappuccino' }, ctxFor(BORIS));
  await addCupEndpoint({ drink: 'latte' }, ctxFor(VERA));
  await addCupEndpoint({ drink: 'latte' }, ctxFor(VERA));
  await addCupEndpoint({ drink: 'latte' }, ctxFor(VERA));
}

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
  });
  res.end(body);
}

function sendFile(res, file, type) {
  const body = fs.readFileSync(file);
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function pageHtml() {
  const telegramScript = '<script src="https://telegram.org/js/telegram-web-app.js"></script>';
  let html = fs.readFileSync(path.join(root, 'web', 'index.html'), 'utf8');
  assert.ok(html.includes(telegramScript), 'В index.html не найдено подключение telegram-web-app.js');

  // В браузере вне Telegram подменяем только официальный мост и клиентский
  // обработчик результата. HTML, CSS и app.js остаются настоящими.
  const prelude = `<script>
window.__errors = [];
window.addEventListener('error', function (event) {
  window.__errors.push(String((event.error && event.error.message) || event.message || 'error'));
});
window.addEventListener('unhandledrejection', function (event) {
  window.__errors.push(String((event.reason && event.reason.message) || event.reason || 'rejection'));
});
</script>
<script src="/__test__/telegram-stub.js"></script>`;

  html = html.replace(telegramScript, prelude);
  html = html.replace('</body>', '<script src="/__test__/driver.js"></script>\n</body>');
  return html;
}

const telegramStub = `
window.Telegram = {
  WebApp: {
    ready: function () {},
    expand: function () {},
    Serverless: {
      call: function (name, input, callback) {
        fetch('/api/' + encodeURIComponent(name), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input || {})
        }).then(function (response) {
          return response.json().catch(function () { return {}; }).then(function (payload) {
            if (!response.ok) {
              var error = new Error(payload.description || 'Ошибка запроса');
              error.type = payload.error_type;
              error.parameters = payload.parameters;
              callback(error);
              return;
            }
            callback(null, payload.result);
          });
        }).catch(function (error) {
          callback(error);
        });
      }
    }
  }
};
`;

const driver = `
(function () {
  var out = document.createElement('pre');
  out.id = 'e2e-result';
  out.hidden = true;
  document.body.appendChild(out);

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }
  function text(selector) {
    var node = document.querySelector(selector);
    return node ? node.textContent.trim() : null;
  }
  async function waitFor(check, label, timeout) {
    var started = Date.now();
    var limit = timeout || 8000;
    var lastError = null;
    while (Date.now() - started < limit) {
      try {
        var value = check();
        if (value) return value;
      } catch (error) {
        lastError = error;
      }
      await sleep(50);
    }
    throw new Error('Таймаут: ' + label + (lastError ? ' (' + lastError.message + ')' : ''));
  }
  function cardByName(name) {
    return Array.prototype.find.call(document.querySelectorAll('.user-card'), function (card) {
      var node = card.querySelector('.user-name');
      return node && node.textContent === name;
    });
  }
  function cardDrinks(card) {
    if (!card) return null;
    return Array.prototype.map.call(card.querySelectorAll('.user-drink'), function (item) {
      return item.querySelector('dt').textContent + '=' + item.querySelector('dd').textContent;
    }).join(', ');
  }
  function totalChip(title) {
    var chips = Array.prototype.slice.call(document.querySelectorAll('.total-chip'));
    var chip = chips.find(function (item) {
      var node = item.querySelector('.total-chip-title');
      return node && node.textContent === title;
    });
    return chip ? chip.querySelector('.total-chip-count').textContent : null;
  }

  (async function () {
    try {
      await waitFor(function () { return document.querySelectorAll('.drink').length === 4; }, 'меню из четырёх напитков');
      await waitFor(function () { return document.querySelectorAll('.user-card').length === 3; }, 'три пользователя в статистике');

      var names = Array.prototype.map.call(document.querySelectorAll('.drink-name'), function (node) {
        return node.textContent;
      });
      if (JSON.stringify(names) !== JSON.stringify(['Эспрессо', 'Американо', 'Латте', 'Капучино'])) {
        throw new Error('Неверное меню: ' + JSON.stringify(names));
      }
      if (text('#my-total') !== '0 чашек') throw new Error('Стартовый личный счётчик: ' + text('#my-total'));
      if (text('#all-total') !== 'Всего: 6 чашек') throw new Error('Стартовый общий счётчик: ' + text('#all-total'));
      if (totalChip('Эспрессо') !== '2' || totalChip('Американо') !== '0' || totalChip('Латте') !== '3' || totalChip('Капучино') !== '1') {
        throw new Error('Стартовые итоги по напиткам не совпали');
      }

      var anna = cardByName('Анна Иванова');
      if (!anna) throw new Error('Нет карточки Анны');
      if (!anna.classList.contains('is-me')) throw new Error('Карточка Анны не отмечена как своя');
      if (cardDrinks(anna) !== 'Эспрессо=0, Американо=0, Латте=0, Капучино=0') {
        throw new Error('Счётчики Анны до нажатия: ' + cardDrinks(anna));
      }
      if (!cardByName('Борис Петров') || !cardByName('Вера Соколова')) {
        throw new Error('В статистике нет других сотрудников');
      }

      document.querySelector('[data-drink="latte"]').click();
      await waitFor(function () { return text('#status') === 'Записано: Латте'; }, 'подтверждение записи латте');
      await waitFor(function () { return text('#my-total') === '1 чашка'; }, 'личный счётчик после латте');
      await waitFor(function () { return text('#all-total') === 'Всего: 7 чашек'; }, 'общий счётчик после латте');
      await waitFor(function () { return totalChip('Латте') === '4'; }, 'итог по латте');
      if (text('[data-drink="latte"] .drink-count') !== 'У вас: 1') {
        throw new Error('Счётчик латте на кнопке: ' + text('[data-drink="latte"] .drink-count'));
      }
      anna = cardByName('Анна Иванова');
      if (cardDrinks(anna) !== 'Эспрессо=0, Американо=0, Латте=1, Капучино=0') {
        throw new Error('Счётчики Анны после латте: ' + cardDrinks(anna));
      }
      if (anna.querySelector('.user-total').textContent !== '1 чашка') {
        throw new Error('Итог Анны после латте: ' + anna.querySelector('.user-total').textContent);
      }

      document.querySelector('[data-drink="espresso"]').click();
      await waitFor(function () { return text('#status') === 'Записано: Эспрессо'; }, 'подтверждение записи эспрессо');
      await waitFor(function () { return text('#my-total') === '2 чашки'; }, 'личный счётчик после эспрессо');
      await waitFor(function () { return text('#all-total') === 'Всего: 8 чашек'; }, 'общий счётчик после эспрессо');
      await waitFor(function () { return totalChip('Эспрессо') === '3'; }, 'итог по эспрессо');
      anna = cardByName('Анна Иванова');
      if (cardDrinks(anna) !== 'Эспрессо=1, Американо=0, Латте=1, Капучино=0') {
        throw new Error('Счётчики Анны после эспрессо: ' + cardDrinks(anna));
      }
      if (document.querySelectorAll('.user-card').length !== 3) {
        throw new Error('После нажатий изменилось число пользователей');
      }
      if (document.documentElement.scrollWidth > window.innerWidth) {
        throw new Error(
          'Горизонтальная прокрутка: ' + document.documentElement.scrollWidth + ' > ' + window.innerWidth
        );
      }
      if (window.__errors.length) throw new Error('Ошибки на странице: ' + JSON.stringify(window.__errors));

      out.textContent = 'E2E_RESULT: PASS';
      document.documentElement.setAttribute('data-e2e', 'pass');
    } catch (error) {
      out.textContent = 'E2E_RESULT: FAIL: ' + (error && (error.stack || error.message) || error);
    }
  })();
})();
`;

let server;
let baseUrl;
let browser;

before(async () => {
  fs.mkdirSync(tmpRoot, { recursive: true });
  sdk.__openDb(dbPath);
  sdk.__applySchema(schema);
  await seedOtherUsers();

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
        sendFile(res, path.join(root, 'web', 'styles.css'), 'text/css; charset=utf-8');
        return;
      }
      if (req.method === 'GET' && pathname === '/app.js') {
        sendFile(res, path.join(root, 'web', 'app.js'), 'text/javascript; charset=utf-8');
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
      if (req.method === 'GET' && pathname === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === 'POST' && pathname.startsWith('/api/')) {
        const name = pathname.slice('/api/'.length);
        const endpoint = endpoints[name];
        if (!endpoint) {
          sendJson(res, 404, { ok: false, error_type: 'NOT_FOUND', description: 'Нет такого endpoint' });
          return;
        }

        let input;
        try {
          input = await readBody(req);
        } catch {
          sendJson(res, 400, { ok: false, error_type: 'BAD_REQUEST', description: 'Некорректный JSON' });
          return;
        }

        try {
          const result = await endpoint(input, ctxFor(ANNA));
          sendJson(res, 200, { ok: true, result });
        } catch (error) {
          if (error?.name === 'EndpointError') {
            sendJson(res, 400, {
              ok: false,
              error_type: 'ENDPOINT_ERROR',
              description: error.message,
              parameters: error.parameters,
            });
          } else {
            sendJson(res, 500, { ok: false, error_type: 'INTERNAL', description: 'Внутренняя ошибка' });
          }
        }
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(String(error?.message || error));
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}/`;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  sdk.__closeDb();
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    fs.rmSync(dbPath + suffix, { force: true });
  }
  fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  fs.rmSync(stderrPath, { force: true });
});

test('интерфейс в headless-браузере: меню, нажатия, личные и общие счётчики', async (t) => {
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
    await page.send('Page.navigate', { url: baseUrl });

    const deadline = Date.now() + 20000;
    let resultText = '';
    let lastEvalError = null;
    while (Date.now() < deadline) {
      try {
        resultText =
          (await page.evaluate("document.querySelector('#e2e-result')?.textContent || ''")) || '';
        if (resultText.startsWith('E2E_RESULT:')) break;
      } catch (error) {
        lastEvalError = error;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    if (!resultText.startsWith('E2E_RESULT:')) {
      const dom = await page
        .evaluate('document.documentElement.outerHTML.slice(0, 2500)')
        .catch(() => '');
      assert.fail(
        'Драйвер UI-теста не завершился за 20 секунд.' +
          (lastEvalError ? ` Последняя ошибка: ${lastEvalError.message}` : '') +
          `\nDOM (фрагмент): ${dom}`
      );
    }
    if (resultText !== 'E2E_RESULT: PASS') {
      assert.fail(resultText.replace(/^E2E_RESULT:\s*/, 'UI-проверка не прошла: '));
    }

    assert.equal(await page.evaluate('window.innerWidth'), 390, 'Ожидался мобильный viewport 390px');
    assert.equal(await page.evaluate('window.__errors.length'), 0, 'На странице были ошибки JavaScript');
    assert.equal(await page.evaluate("document.documentElement.getAttribute('data-e2e')"), 'pass');

    // Проверяем, что нажатия в браузере действительно дошли до базы.
    const rows = sdk
      .__getDb()
      .prepare('SELECT tg_id, drink, COUNT(*) AS cups FROM cups GROUP BY tg_id, drink ORDER BY tg_id, drink')
      .all()
      .map((row) => ({ ...row }));
    assert.deepEqual(rows, [
      { tg_id: 101, drink: 'espresso', cups: 1 },
      { tg_id: 101, drink: 'latte', cups: 1 },
      { tg_id: 202, drink: 'cappuccino', cups: 1 },
      { tg_id: 202, drink: 'espresso', cups: 2 },
      { tg_id: 303, drink: 'latte', cups: 3 },
    ]);

    // Необязательный скриншот для документации: UI_SCREENSHOT=docs/screenshot.png
    const screenshotArg = process.env.UI_SCREENSHOT;
    if (screenshotArg) {
      const screenshotPath = path.resolve(root, screenshotArg);
      const metrics = await page.send('Page.getLayoutMetrics');
      const size = metrics.cssContentSize;
      const screenshot = await page.send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: true,
        clip: {
          x: 0,
          y: 0,
          width: Math.ceil(size.width),
          height: Math.ceil(size.height),
          scale: 1,
        },
      });
      fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
      fs.writeFileSync(screenshotPath, Buffer.from(screenshot.data, 'base64'));
      assert.ok(fs.statSync(screenshotPath).size > 0, 'Файл скриншота пуст');
    }
  } finally {
    if (session || page) {
      await closeChrome({ child: session?.child, page });
    }
  }
});
