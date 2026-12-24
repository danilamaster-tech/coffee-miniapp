// Настраивает webhook бота и кнопку Menu Button в Telegram.
// Запуск: BOT_TOKEN=... PUBLIC_URL=https://... WEBHOOK_SECRET=... node server/setup-telegram.mjs

const base = (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
const token = process.env.BOT_TOKEN;
const publicUrlRaw = process.env.PUBLIC_URL;
const webhookSecret = process.env.WEBHOOK_SECRET;

if (!token) throw new Error('BOT_TOKEN не задан');
if (!publicUrlRaw) throw new Error('PUBLIC_URL не задан');
if (!webhookSecret) throw new Error('WEBHOOK_SECRET не задан');

let publicUrl;
try {
  publicUrl = new URL(publicUrlRaw);
} catch {
  throw new Error('PUBLIC_URL должен быть корректным URL, например https://coffee.example.ru');
}
if (publicUrl.protocol !== 'https:') {
  throw new Error('PUBLIC_URL должен начинаться с https:// — Telegram не принимает http');
}
const publicBase = publicUrl.href.replace(/\/+$/, '');

async function call(method, payload) {
  const response = await fetch(`${base}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) {
    throw new Error(`${method}: ${data.description || response.statusText}`);
  }
  return data.result;
}

const webhook = await call('setWebhook', {
  url: `${publicBase}/telegram/webhook`,
  secret_token: webhookSecret,
  allowed_updates: ['message'],
});
console.log('Webhook установлен:', webhook.url || `${publicBase}/telegram/webhook`);

await call('setChatMenuButton', {
  menu_button: {
    type: 'web_app',
    text: 'Кофе',
    web_app: { url: `${publicBase}/` },
  },
});
console.log('Кнопка меню «Кофе» настроена:', `${publicBase}/`);
