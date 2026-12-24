const PAGE = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Проверка Cloudflare Workers + D1</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0; padding: 20px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      line-height: 1.5;
      background: Canvas; color: CanvasText;
    }
    main { max-width: 640px; margin: 0 auto; }
    h1 { font-size: 22px; margin: 0 0 8px; }
    p { margin: 8px 0; }
    .card {
      margin-top: 14px; padding: 14px;
      border: 1px solid color-mix(in srgb, CanvasText 20%, transparent);
      border-radius: 14px;
    }
    .row { margin: 6px 0; }
    .ok { color: #0a7a2f; font-weight: 700; }
    .fail { color: #b3261e; font-weight: 700; }
    button {
      margin-top: 12px; padding: 10px 16px;
      border: 0; border-radius: 10px;
      background: #8a4b2a; color: white; font: inherit; font-weight: 600;
    }
    code { font-size: 13px; }
  </style>
</head>
<body>
  <main>
    <h1>Проверка Cloudflare Workers + D1</h1>
    <p>Если эта страница открыта внутри Telegram — значит, WebView пользователя
       смог загрузить статику с Cloudflare.</p>

    <div class="card">
      <div class="row">Статус загрузки страницы: <span id="page-status" class="ok">страница загружена</span></div>
      <div class="row">Worker /api/ping: <span id="ping" class="fail">проверяем…</span></div>
      <div class="row">D1 /api/hit: <span id="hit" class="fail">проверяем…</span></div>
      <button id="retry" type="button">Проверить ещё раз</button>
    </div>

    <div class="card">
      <p>Как читать результат:</p>
      <ul>
        <li>Все строки зелёные и число в D1 растёт после нажатия — Workers и D1 работают из этой сети.</li>
        <li>Страница не открылась, а через VPN открылась — Cloudflare блокируется вашим провайдером.</li>
        <li>Страница открылась, но /api/* падает — смотрите ошибку и логи <code>wrangler tail</code>.</li>
      </ul>
    </div>
  </main>
  <script>
    const pingEl = document.getElementById('ping');
    const hitEl = document.getElementById('hit');

    async function checkJson(url) {
      const response = await fetch(url, { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || ('HTTP ' + response.status));
      }
      return data;
    }

    async function run() {
      pingEl.className = 'fail';
      pingEl.textContent = 'проверяем…';
      hitEl.className = 'fail';
      hitEl.textContent = 'проверяем…';

      try {
        const data = await checkJson('/api/ping');
        pingEl.className = 'ok';
        pingEl.textContent = 'OK, colo=' + (data.colo || '?') + ', time=' + data.at;
      } catch (error) {
        pingEl.className = 'fail';
        pingEl.textContent = 'ОШИБКА: ' + error.message;
      }

      try {
        const data = await checkJson('/api/hit');
        hitEl.className = 'ok';
        hitEl.textContent = 'OK, всего записей в D1: ' + data.count + ' (colo=' + (data.colo || '?') + ')';
      } catch (error) {
        hitEl.className = 'fail';
        hitEl.textContent = 'ОШИБКА: ' + error.message;
      }
    }

    document.getElementById('retry').addEventListener('click', run);
    run();
  </script>
</body>
</html>`;

function json(payload, status = 200) {
  return Response.json(payload, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      return new Response(PAGE, {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (request.method === 'GET' && url.pathname === '/api/ping') {
      return json({
        ok: true,
        at: new Date().toISOString(),
        colo: request.cf?.colo ?? null,
        country: request.cf?.country ?? null,
      });
    }

    if (request.method === 'GET' && url.pathname === '/api/hit') {
      if (!env.DB) {
        return json({ ok: false, error: 'D1 binding DB не настроен' }, 500);
      }
      try {
        const id = crypto.randomUUID();
        await env.DB.prepare('INSERT INTO hits (id, created_at) VALUES (?, ?)')
          .bind(id, Date.now())
          .run();
        const row = await env.DB.prepare('SELECT COUNT(*) AS count FROM hits').first();
        return json({
          ok: true,
          count: Number(row?.count ?? 0),
          colo: request.cf?.colo ?? null,
        });
      } catch (error) {
        return json({ ok: false, error: String(error?.message || error) }, 500);
      }
    }

    if (request.method === 'POST' && url.pathname === '/telegram/webhook') {
      let update = null;
      try {
        update = await request.json();
      } catch {
        // тело не JSON — всё равно фиксируем факт доставки
      }
      console.log('telegram webhook reached Worker', JSON.stringify(update));
      return json({ ok: true });
    }

    return new Response('Not found', { status: 404 });
  },
};
