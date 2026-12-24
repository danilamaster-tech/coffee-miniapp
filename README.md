# Кофе — Telegram Mini App (Bothost / Yandex Cloud)

Минимальное приложение для общего учёта выпитого кофе: сотрудник открывает
Mini App в Telegram, нажимает на напиток, и одна чашка записывается в его счётчик.
Все пользователи видят общую статистику по сотрудникам и напиткам.

![Интерфейс приложения](docs/screenshot.png)

## Актуальная версия 2 (задеплоена на Bothost)

Полное ТЗ: [docs/TZ.md](docs/TZ.md).

Что добавлено поверх минимальной версии:

- вход только для участников рабочего чата (проверка `getChatMember`) и
  администраторов из `ADMIN_USERNAMES` / `ADMIN_TELEGRAM_IDS`;
- три вкладки: «Кофе», «Расписание», «Админ» (админка только для админов);
- себестоимость: цены кофе 1800 ₽/кг, молока 110 ₽/л, сиропа 500 ₽/л; рецепты
  12/12/12+250/12+200 г; сироп — дополнительная порция 15 г (7,50 ₽) по
  желанию; всё редактируется в админке;
- статистика за отчётный период: чашки, стоимость по сотрудникам и напиткам;
- сброс периода админом только через подтверждающий popup; архив доступен всем;
- очередь дежурств (drag-and-drop + стрелки) и вкладка «Расписание» для всех;
- производственный календарь РФ 2026–2027 (247 рабочих дней в каждом году,
  учтена рабочая суббота 20.02.2027);
- уведомление о дежурном в 15:45 МСК в рабочий чат (один раз в день, без дублей
  после перезапуска);
- `telegram-web-app.js` лежит локально в `web/vendor/` — не зависит от
  доступности `telegram.org`.

### Переменные окружения Bothost

```text
BOT_TOKEN              # платформа задаёт сама
WEBHOOK_SECRET         # случайная строка (уже задан)
DATA_DIR=/app/data
PUBLIC_URL=https://electroprovod.bothost.tech
ADMIN_USERNAMES=Daniiloldmoney,DrCoQ
INIT_DATA_MAX_AGE_SECONDS=86400
```

`BOT_TOKEN` и `PORT` Bothost передаёт автоматически. `ADMIN_TELEGRAM_IDS` можно
добавить дополнительно (числовые ID через запятую), но для двух админов
достаточно `ADMIN_USERNAMES`. После изменения переменных нужен передеплой.

### Настройка доступа к чату и webhook (после деплоя)

1. Добавьте `@electroprovod_bot` в рабочий (тестовый) чат и сделайте его
   **администратором** чата — иначе Telegram не даст проверять участников.
2. Если webhook ещё не установлен, в Bothost откройте вкладку «Консоль» и
   выполните:
   ```bash
   cd /app
   PUBLIC_URL=https://electroprovod.bothost.tech node server/setup-telegram.mjs
   ```
   (скрипт также создаст кнопку меню «Кофе»).
3. Отправьте в рабочем чате команду `/setaccesschat` с аккаунта админа
   (`@Daniiloldmoney` или `@DrCoQ`). Бот ответит, что чат назначен рабочим.
   Эта же команда назначает чат для уведомлений о дежурном.
   Для проверки ID чата доступна команда `/chatid` (без секретов).
4. Откройте `@electroprovod_bot` → **Start** → **Кофе** внутри Telegram.
   Для входа нужен Telegram; обычный браузер по URL не подходит — Telegram
   передаёт `initData` только внутри Mini App.
5. Оба админа должны хотя бы раз открыть Mini App, сотрудники — тоже, чтобы
   появиться в списке очереди. Админ открывает вкладку «Админ»:
   - проверяет/меняет цены и рецепты;
   - добавляет сотрудников в очередь дежурств и сохраняет;
   - при необходимости сбрасывает период (с подтверждением).

Уведомление в 15:45 МСК уходит в рабочий чат, назначенный `/setaccesschat`.
Если очередь пуста, уведомление не отправляется.

### Тесты

```bash
npm test          # 13 серверных тестов + UI-тест в headless Chrome
npm run test:core # только серверные тесты (без браузера)
```

> Ниже — историческое описание минимальной версии 1 для Telegram Serverless;
> актуальная версия работает на Bothost (Node 22, SQLite в `/app/data`) и
> использует тот же `server/` + `tgcloud/`.

## Что умеет

- Меню из четырёх напитков: эспрессо, американо, латте, капучино.
- Одно нажатие — одна чашка в счётчике текущего пользователя.
- У каждого пользователя свои счётчики по каждому напитку и общий итог.
- Общая статистика: сколько всего чашек, сколько каждого напитка и кто сколько выпил.
- Пользователь определяется только по проверенному `ctx.initData.user.id`; имя и
  username берутся из данных Telegram. Поля запроса не могут подменить пользователя.
- Данные хранятся в SQLite-базе Telegram Serverless, а не в браузере.
- Интерфейс на русском, адаптивный, использует тему Telegram.

## Как устроено

Никакого отдельного backend, VPS или внешней базы данных нет. Всё работает на
штатных возможностях Telegram Serverless:

| Файл | Назначение |
|---|---|
| `tgcloud/schema.js` | Таблицы `users` и `cups` |
| `tgcloud/lib/drinks.js` | Список напитков и проверка `id` |
| `tgcloud/lib/coffee.js` | Профиль из `ctx.initData`, запись чашки, сбор статистики |
| `tgcloud/endpoints/getStats.js` | `POST /api/getStats` — профиль и общая статистика |
| `tgcloud/endpoints/addCup.js` | `POST /api/addCup` — добавить чашку и вернуть статистику |
| `tgcloud/handlers/message.js` | Ответы на `/start` и `/app` |
| `web/` | Статический Mini App: `index.html`, `styles.css`, `app.js` |
| `tgcloud.jsonc` | `"static": { "source": "web" }` — папка статики для push |
| `tests/` | Локальные тесты |

Схема данных:

- `users` — `tg_id` (уникальный), `first_name`, `last_name`, `username`.
- `cups` — `tg_id`, `drink`, `created_at`. Одна строка = одна выпитая чашка.

Счётчики не хранятся отдельно: они считаются по таблице `cups`, поэтому личная
и общая статистика всегда согласованы. Профиль пользователя создаётся или
обновляется при каждом вызове endpoint'а. Статистика обновляется после каждого
нажатия и при возврате в приложение.

Фронтенд вызывает backend через официальный мост
`Telegram.WebApp.Serverless.call(...)` из `telegram-web-app.js`. Платформа сама
проверяет init data до запуска endpoint'а; при невалидных данных вызов получает
`401` и код пользователя не выполняется. Названия напитков приходят с сервера,
поэтому меню и серверная проверка не расходятся.

## Локальная проверка

Требуется Node.js 24+ (в тестах используется встроенный `node:sqlite`).
Для запуска и публикации через CLI достаточно Node.js 18+, но проект
ориентирован на Node.js 24 LTS.

```bash
npm install
npm test
```

Что проверяется:

- `tests/coffee.test.mjs` — первый вход, добавление чашек, несколько
  пользователей, сохранение после закрытия и повторного открытия базы,
  обновление имени, неизвестный напиток, защита от подмены пользователя,
  параллельные нажатия;
- `tests/handler.test.mjs` — ответы бота на `/start` и `/app`;
- `tests/ui.test.mjs` — реальный Mini App в headless Chrome/Edge с мобильным
  viewport 390px: загрузка меню, клики по напиткам, обновление личных и общих
  счётчиков, отсутствие горизонтальной прокрутки, запись в базу.

Тесты не требуют токена и не обращаются к Telegram Cloud. Вместо платформенного
SDK используется локальный тестовый двойник `tests/mock-sdk.mjs` поверх
настоящего SQLite (`node:sqlite`); если Chrome/Edge не найден или запуск
браузера запрещён ограничениями среды, UI-тест помечается как пропущенный.
Задать браузер явно можно переменной `CHROME_PATH`:

```powershell
$env:CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
npm run test:ui
```

Необязательный скриншот для документации:

```powershell
$env:UI_SCREENSHOT = 'docs/screenshot.png'
npm run test:ui
```

## Публикация и запуск в Telegram Serverless

> Публикация и миграция базы **не выполняются автоматически**. Шаги ниже нужно
> запустить вручную, когда вы будете готовы. Сначала обязательно посмотрите
> предпросмотр миграции.

### 1. Создайте бота и включите Serverless

1. Откройте [@BotFather](https://t.me/BotFather) и отправьте `/newbot`.
2. Задайте имя и username бота (username должен заканчиваться на `bot`).
3. Откройте `/mybots` → выберите бота → **Serverless**. Если Serverless ещё
   выключен, включите его.
4. Там же: **Serverless → CLI Access → Access token**. Скопируйте токен вида
   `app<id>:<secret>`.

Это **не** обычный Bot API token из `/token` (`123456:AA...`). CLI принимает
только CLI access token формата `app<id>:<secret>`.

### 2. Установите зависимости и привяжите проект к боту

В папке проекта:

```bash
npm install
npx tgcloud login
```

Введите CLI access token, когда CLI его попросит (ввод скрыт). Токен сохранится
в `.tgcloud/`, эта папка уже в `.gitignore`.

Для CI или неинтерактивного запуска можно не делать `login`, а передать токен
через переменную окружения:

```powershell
$env:TGCLOUD_TOKEN = 'app<id>:<secret>'
npx tgcloud status
```

```bash
export TGCLOUD_TOKEN='app<id>:<secret>'
npx tgcloud status
```

Не коммитьте токен в репозиторий.

### 3. Опубликуйте код и статику

```bash
npx tgcloud status
npx tgcloud push
```

`push` загрузит модули из `tgcloud/` и статику из `web/` и выведет адрес
Mini App, например:

```text
Static: https://app<id>.tgcloud.ai/
```

Скопируйте этот URL — он понадобится для кнопки в Telegram. `push` не применяет
изменения схемы базы. Если бот уже использовал Serverless и CLI сообщает о
конфликте ревизий, выполните `npx tgcloud fetch` и повторите `npx tgcloud push`.

### 4. Примените схему базы

Сначала предпросмотр:

```bash
npx tgcloud migrate --dry-run
```

Убедитесь, что план создаёт таблицы `users` и `cups` и не содержит удалений.
Затем примените миграцию одним из способов:

```bash
npx tgcloud migrate
```

CLI покажет план и попросит подтверждение. Для неинтерактивного запуска
(в схеме только добавления, без удалений):

```bash
npx tgcloud migrate --safe
```

Не открывайте Mini App до применения миграции: без таблиц endpoint'ы не смогут
читать и записывать данные.

### 5. Настройте кнопку запуска в Telegram

**Способ 1 — через BotFather:**

1. `/mybots` → выберите бота → **Bot Settings** → **Menu Button** →
   **Configure menu button** (или отправьте `/setmenubutton` и следуйте
   подсказкам).
2. URL: `https://app<id>.tgcloud.ai/` (точный адрес из вывода `push`).
3. Текст кнопки: `Кофе`.

**Способ 2 — через Bot API** (одноразовый запрос, обычный Bot API token из
`@BotFather` → `/token`):

```powershell
$botToken = '<BOT_API_TOKEN>'
$appUrl = 'https://app<id>.tgcloud.ai/'
$body = @{
  menu_button = @{
    type = 'web_app'
    text = 'Кофе'
    web_app = @{ url = $appUrl }
  }
} | ConvertTo-Json -Depth 5
Invoke-RestMethod -Method Post -Uri "https://api.telegram.org/bot${botToken}/setChatMenuButton" `
  -ContentType 'application/json; charset=utf-8' -Body $body
```

```bash
curl -X POST "https://api.telegram.org/bot<BOT_API_TOKEN>/setChatMenuButton" \
  -H "Content-Type: application/json" \
  -d '{"menu_button":{"type":"web_app","text":"Кофе","web_app":{"url":"https://app<id>.tgcloud.ai/"}}}'
```

Рекомендуется первый способ через BotFather — он не требует передавать Bot API
token в командной строке.

Проверьте webhook бота (платформа настраивает его сама после `push`):

```bash
npx tgcloud webhook
```

В выводе должен быть URL вида `https://cloud.telegram.org/app<id>/webhook` и
статус `in sync`. Если есть расхождение — `npx tgcloud webhook sync`.

### 6. Запуск и проверка

1. Откройте бота в Telegram и нажмите **Start** (или отправьте `/start`).
2. Нажмите кнопку **Кофе** слева от поля ввода — откроется Mini App.
3. Нажмите, например, **Латте**. Должно появиться «Записано: Латте», личный
   счётчик увеличится на 1, а карточка в общей статистике и общий итог обновятся.
4. Чтобы проверить нескольких сотрудников, отправьте им ссылку на бота. Каждый
   нажимает Start, открывает **Кофе** и отмечает напиток. У каждого свои
   счётчики, а в разделе «Общая статистика» видны все сотрудники и их суммы.
5. При возврате в приложение общая статистика обновляется автоматически.

### 7. Обновление приложения

После изменений:

```bash
npm test
npx tgcloud push
npx tgcloud migrate --dry-run   # только если менялась схема в tgcloud/schema.js
```

Если менялись только `web/` или код без схемы, миграция не нужна. Если менялась
схема — после предпросмотра примените её командой `npx tgcloud migrate`
(или `--safe`). Сборка фронтенда не требуется: `web/` загружается как есть.

## Запуск на Yandex Cloud (ВМ + Docker Compose)

Этот вариант не требует раннего доступа Telegram Serverless: приложение
работает как обычный Node.js-сервер в контейнере, данные хранятся в SQLite на
постоянном диске ВМ. Проект уже адаптирован:

- `server/` — HTTP-сервер: статика из `web/`, `POST /api/getStats`,
  `POST /api/addCup`, `POST /telegram/webhook`, `GET /healthz`;
- `server/init-data.js` — проверка подписи Telegram `initData` по алгоритму
  `HMAC-SHA256(WebAppData, BOT_TOKEN)` и срока `auth_date`;
- `server/sdk.js` — локальная замена платформенного `sdk` поверх встроенного
  `node:sqlite` и Bot API; модули из `tgcloud/` не переписаны;
- `web/app.js` сам выбирает транспорт: официальный `Telegram.WebApp.Serverless.call`
  или обычный `fetch('/api/...')` с заголовком `X-Telegram-Init-Data`;
- `Dockerfile`, `docker-compose.yml`, `deploy/Caddyfile` — контейнер приложения
  и Caddy, который автоматически получает HTTPS-сертификат Let's Encrypt;
- `server/setup-telegram.mjs` — устанавливает webhook бота и кнопку меню «Кофе».

### 1. Создайте ВМ

В [консоли Yandex Cloud](https://console.yandex.cloud):

1. Выберите каталог (folder) с платёжным аккаунтом.
2. **Compute Cloud → Виртуальные машины → Создать ВМ**.
3. Образ: **Ubuntu 24.04 LTS**. Зона: `ru-central1-a`.
4. Ресурсы: **2 vCPU, 2 ГБ RAM**, диск 20–30 ГБ.
5. Сеть: публичный IP-адрес (**Автоматически**).
6. Доступ: SSH-ключ (создайте заранее `ssh-keygen -t ed25519` и вставьте
   публичный ключ `~/.ssh/id_ed25519.pub`).
7. Создайте ВМ и скопируйте её публичный IP.

Пользователь Ubuntu по умолчанию — `ubuntu` (если в карточке ВМ указан другой,
используйте его). Подключение:

```bash
ssh ubuntu@<IP_ВМ>
```

Если вы создавали собственную группу безопасности, откройте входящие
TCP-порты **22, 80, 443**. В группе безопасности по умолчанию весь входящий
трафик уже разрешён.

### 2. Установите Docker на ВМ

```bash
sudo apt update
sudo apt install -y docker.io docker-compose-v2
sudo systemctl enable --now docker
sudo usermod -aG docker $USER
newgrp docker
docker --version
docker compose version
```

Если Docker Hub недоступен из вашей сети, настройте зеркало реестра (по
состоянию на 2026 год для российских сетей рекомендуют GitVerse и зеркало
Google):

```bash
sudo tee /etc/docker/daemon.json >/dev/null <<'EOF'
{
  "registry-mirrors": ["https://dh-mirror.gitverse.ru", "https://mirror.gcr.io"]
}
EOF
sudo systemctl restart docker
```

### 3. Скопируйте проект на ВМ

На своём компьютере в папке проекта выполните (PowerShell):

```powershell
ssh ubuntu@<IP_ВМ> "mkdir -p ~/coffee"
scp -r server tgcloud web deploy Dockerfile docker-compose.yml .env.example package.json ubuntu@<IP_ВМ>:~/coffee/
```

Файлы `docs/`, `tests/`, `.git/` на ВМ не нужны.

### 4. Настройте `.env`

На ВМ:

```bash
cd ~/coffee
cp .env.example .env
openssl rand -hex 24
nano .env
```

Заполните:

```dotenv
BOT_TOKEN=<токен @electroprovod_bot от @BotFather, /token>
WEBHOOK_SECRET=<результат openssl rand -hex 24>
DOMAIN=<домен или IP-через-дефисы.sslip.io>
PUBLIC_URL=https://<тот же домен>
INIT_DATA_MAX_AGE_SECONDS=86400
```

Варианты `DOMAIN`:

- **Есть свой домен**: добавьте A-запись, например `coffee.example.ru → <IP_ВМ>`,
  затем `DOMAIN=coffee.example.ru`, `PUBLIC_URL=https://coffee.example.ru`.
- **Домена нет**: используйте временный домен `sslip.io`. Замените точки в IP
  на дефисы: для IP `203.0.113.10` получится
  `DOMAIN=203-0-113-10.sslip.io`, `PUBLIC_URL=https://203-0-113-10.sslip.io`.
  Разрешение имени и сертификат Let's Encrypt работают автоматически.

Не коммитьте `.env` в git. В чатах и тикетах токен не публикуйте.

### 5. Запустите контейнеры

```bash
docker compose up -d --build
docker compose ps
docker compose logs -f --tail=100 app caddy
```

Проверьте доступность с ВМ или компьютера:

```bash
curl -sS https://<DOMAIN>/healthz
# {"ok":true}
```

Первый запуск Caddy может занять до минуты, пока выпускается сертификат. Если
сертификат не выдаётся, проверьте, что 80 и 443 открыты наружу и A-запись
домена указывает на IP ВМ.

### 6. Подключите бота к приложению

На ВМ:

```bash
docker compose exec app node server/setup-telegram.mjs
```

Скрипт вызовет Bot API `setWebhook` (адрес
`https://<DOMAIN>/telegram/webhook`, секрет из `WEBHOOK_SECRET`,
`allowed_updates: ["message"]`) и `setChatMenuButton` (кнопка **Кофе** со
ссылкой на `https://<DOMAIN>/`). Оба токена для этого уже лежат в `.env`.

Проверьте статус webhook:

```bash
curl -sS "https://api.telegram.org/bot<BOT_TOKEN>/getWebhookInfo"
```

Должно быть поле `"url": "https://<DOMAIN>/telegram/webhook"` и не быть
`last_error_message`.

### 7. Проверьте в Telegram

1. Откройте [@electroprovod_bot](https://t.me/electroprovod_bot) и нажмите
   **Start** (или отправьте `/start`).
2. Нажмите кнопку **Кофе** слева от поля ввода.
3. Нажмите **Латте** — появится «Записано: Латте», счётчики обновятся.
4. Второй сотрудник открывает того же бота, нажимает Start → Кофе → отмечает
   напиток. Оба видят общую статистику, у каждого свои счётчики.

### 8. Обновление, перезапуск и резервная копия

```bash
# обновить код (скопировать изменённые файлы заново), затем:
cd ~/coffee
docker compose up -d --build

# перезапуск
docker compose restart

# резервная копия базы SQLite
docker compose cp app:/data/coffee.sqlite ./backup-$(date +%F).sqlite
```

Тома `coffee-data`, `caddy-data`, `caddy-config` сохраняют базу, сертификаты и
переживают пересоздание контейнеров. `docker compose down` тома не удаляет;
`docker compose down -v` удаляет данные.

Стоимость: работающая ВМ тарифицируется постоянно; уточняйте цену в
[калькуляторе Yandex Cloud](https://yandex.cloud/ru/prices) перед созданием.

## Альтернатива: Yandex Serverless Containers + YDB

Если не хочется платить за постоянно работающую ВМ и нужен HTTPS-адрес без
своего домена, подходит публичный Serverless Container с HTTPS-вызовом
`https://<id>.containers.yandexcloud.net`. Но файловая система контейнера
временная, поэтому SQLite в ней не подходит как общая база: контейнерный слой
данных придётся переписать с `node:sqlite` на YDB (сервисная база Yandex Cloud,
есть бесплатный объём) и настроить сервисный аккаунт с ролью на YDB. Dockerfile
и HTTP-часть из этого проекта при этом переиспользуются; нужна отдельная
доработка слоя данных. Этот вариант в текущей версии не реализован.

## Что проверено локально

- 8 backend-тестов: счётчики, общая статистика, несколько пользователей,
  сохранение после переоткрытия базы, обновление профиля, ошибки, защита от
  подмены пользователя, параллельные нажатия.
- 2 теста обработчика сообщений.
- 5 тестов сервера для Yandex Cloud: проверка подписи `initData`, отказы 401,
  API, статика, перезапуск с сохранением SQLite, webhook и вызов Bot API.
- UI-тест в headless-браузере с viewport 390px: меню, клики, личные и общие
  счётчики, запись в базу, отсутствие горизонтальной прокрутки.

Публикация в Telegram Cloud и миграция боевой базы в рамках подготовки проекта
не выполнялись. После получения CLI-токена и вашего подтверждения можно
выполнить шаги 3–4 и проверить приложение в настоящем Telegram.
