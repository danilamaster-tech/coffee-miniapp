# Проверка Cloudflare Workers + D1

Пробный Worker отвечает на `/`, `/api/ping`, `/api/hit` (запись и подсчёт в D1)
и `/telegram/webhook` (журнал входящих обновлений Telegram). Страница сама
вызывает `/api/ping` и `/api/hit`, поэтому в браузере сразу видно, доступны ли
и Worker, и D1 из конкретной сети.

## Требования

- Node.js 22.19+ (wrangler 4.177 требует не ниже 22.19; подойдёт Node.js 24 LTS);
- бесплатный аккаунт Cloudflare (банковская карта для free-плана обычно не нужна);
- доступ к панели Cloudflare для первичного `wrangler login`. Если из вашей сети
  панель не открывается, включите VPN **только на время логина и деплоя**.

## Установка и деплой

Выполнять в папке `cf-probe`:

```bash
npm install
npx wrangler login
npx wrangler d1 create coffee-probe
```

Команда `d1 create` напечатает `database_id`. Скопируйте его в
`wrangler.jsonc` вместо `ВСТАВЬТЕ_ID_ИЗ_WRANGLER_D1_CREATE`.

Создайте таблицу в удалённой D1 и опубликуйте Worker:

```bash
npm run db:init
npm run deploy
```

`wrangler deploy` выведет адрес вида
`https://coffee-probe.<ваш-поддомен>.workers.dev/`.

Если `wrangler deploy` спрашивает про `workers.dev` subdomain, согласитесь.
Для неинтерактивного запуска можно задать `CLOUDFLARE_API_TOKEN` (и при
необходимости `CLOUDFLARE_ACCOUNT_ID`) в переменных окружения.

## Что проверять

### 1. Сама страница и D1 из разных сетей

Открывайте адрес **без VPN**:

1. на компьютере через домашнего провайдера;
2. на телефоне через мобильный интернет;
3. по возможности — у коллеги с другим оператором.

На странице должно быть:

- «Статус загрузки страницы: страница загружена»;
- «Worker /api/ping: OK…»;
- «D1 /api/hit: OK, всего записей в D1: N…».

Нажмите «Проверить ещё раз» или обновите страницу — число записей в D1 должно
увеличиваться. Это доказывает, что Worker не только отвечает, но и пишет/читает
D1.

### 2. Внутри Telegram WebView

В @BotFather: `/mybots` → выберите `@electroprovod_bot` → **Bot Settings** →
**Menu Button** → **Configure menu button** → вставьте адрес
`https://coffee-probe.<ваш-поддомен>.workers.dev/` и название `Тест CF`.

Откройте бота на телефоне (без VPN), нажмите кнопку **Тест CF**. Если страница
открылась и обе проверки зелёные — путь «телефон пользователя → Cloudflare»
работает.

После проверки верните кнопку меню на настоящий адрес приложения.

### 3. Доступность webhook со стороны Telegram (необязательно)

Этот путь не зависит от российской сети пользователя, но показывает, что
Telegram доставляет обновления в Worker:

```bash
curl -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://coffee-probe.<ваш-поддомен>.workers.dev/telegram/webhook"}'
```

В Windows PowerShell используйте `curl.exe` вместо `curl` (в Windows PowerShell
`curl` — это псевдоним `Invoke-WebRequest`).

В отдельном терминале запустите:

```bash
npx wrangler tail
```

Отправьте боту `/start`. В логе `wrangler tail` должна появиться строка
`telegram webhook reached Worker`. После проверки верните боевой webhook:

```bash
docker compose exec app node server/setup-telegram.mjs
```

или удалите тестовый webhook:

```bash
curl.exe "https://api.telegram.org/bot<BOT_TOKEN>/deleteWebhook"
```

Не используйте один и тот же бот одновременно с тестовым webhook и боевым
приложением.

## Как трактовать результаты

| Что видно | Вывод |
|---|---|
| Страница и оба API работают без VPN на Wi‑Fi и мобильном интернете, в том числе внутри Telegram | Workers + D1 доступны вашим пользователям; можно адаптировать приложение под них |
| Страница открывается только через VPN | `workers.dev` или IP Cloudflare фильтруются вашим провайдером. Можно попробовать свой домен на Cloudflare, но гарантии нет |
| Страница открывается, `/api/ping` падает | Запрос к Worker блокируется или Worker не задеплоен; смотрите `wrangler tail` и Network в DevTools |
| `/api/ping` работает, `/api/hit` падает | Проблема с D1: проверьте `database_id`, выполнение `schema.sql`, лог в `wrangler tail` |
| Внутри Telegram не открывается, в обычном браузере работает | Проблема WebView конкретного клиента; проверьте мобильный интернет/VPN и другого клиента Telegram |

## Удалить тестовый стенд

```bash
npx wrangler delete
npx wrangler d1 delete coffee-probe
```

D1-таблицу и Worker можно также удалить в панели Cloudflare.
