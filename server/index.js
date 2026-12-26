import confirmDuty from '../tgcloud/endpoints/confirmDuty.js';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import {
  closeDatabase,
  openDatabase,
} from './sdk.js';
import { migrateDatabase } from './db.js';
import { verifyInitData } from './init-data.js';
import getStatsEndpoint from '../tgcloud/endpoints/getStats.js';
import addCupEndpoint from '../tgcloud/endpoints/addCup.js';
import getArchivesEndpoint from '../tgcloud/endpoints/getArchives.js';
import getArchiveEndpoint from '../tgcloud/endpoints/getArchive.js';
import getScheduleEndpoint from '../tgcloud/endpoints/getSchedule.js';
import adminGetSettingsEndpoint from '../tgcloud/endpoints/adminGetSettings.js';
import adminUpdateCostsEndpoint from '../tgcloud/endpoints/adminUpdateCosts.js';
import adminResetPeriodEndpoint from '../tgcloud/endpoints/adminResetPeriod.js';
import adminUpdateQueueEndpoint from '../tgcloud/endpoints/adminUpdateQueue.js';
import messageHandler from '../tgcloud/handlers/message.js';
import { startScheduler } from '../tgcloud/lib/schedule.js';

const SERVER_ROOT = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(SERVER_ROOT, '..', 'web');

const STATIC_FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/index.html', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/styles.css', { file: 'styles.css', type: 'text/css; charset=utf-8' }],
  ['/app.js', { file: 'app.js', type: 'text/javascript; charset=utf-8' }],
  [
    '/vendor/telegram-web-app.js',
    { file: 'vendor/telegram-web-app.js', type: 'text/javascript; charset=utf-8' },
  ],
]);

const API_ROUTES = {
  getStats: getStatsEndpoint,
  addCup: addCupEndpoint,
  getArchives: getArchivesEndpoint,
  getArchive: getArchiveEndpoint,
  confirmDuty,
  getSchedule: getScheduleEndpoint,
  adminGetSettings: adminGetSettingsEndpoint,
  adminUpdateCosts: adminUpdateCostsEndpoint,
  adminResetPeriod: adminResetPeriodEndpoint,
  adminUpdateQueue: adminUpdateQueueEndpoint,
};

const MAX_BODY_BYTES = 64 * 1024;

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, status, text, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        const error = new Error('Слишком большой запрос');
        error.status = 413;
        reject(error);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const error = new Error('Ожидался JSON-объект');
          error.status = 400;
          reject(error);
          return;
        }
        resolve(parsed);
      } catch {
        const error = new Error('Некорректный JSON');
        error.status = 400;
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function serveStatic(req, res, pathname) {
  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }
  const entry = STATIC_FILES.get(pathname);
  if (!entry || (req.method !== 'GET' && req.method !== 'HEAD')) {
    sendText(res, 404, 'Не найдено');
    return;
  }

  const filePath = path.join(WEB_ROOT, entry.file);
  let body;
  try {
    body = fs.readFileSync(filePath);
  } catch {
    sendText(res, 500, 'Файл интерфейса не найден');
    return;
  }

  res.writeHead(200, {
    'Content-Type': entry.type,
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

export function createCoffeeServer(options = {}) {
  const {
    dbPath = path.join(process.env.DATA_DIR || './data', 'coffee.sqlite'),
    botToken = process.env.BOT_TOKEN,
    webhookSecret = process.env.WEBHOOK_SECRET,
    maxAuthAgeSeconds = Number(process.env.INIT_DATA_MAX_AGE_SECONDS || 86400),
    logger = console,
  } = options;

  if (!botToken) throw new Error('BOT_TOKEN не задан');
  fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  openDatabase(dbPath);
  migrateDatabase();

  async function handleApi(req, res, name) {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error_type: 'METHOD_NOT_ALLOWED', description: 'Нужен POST' });
      return;
    }

    let input;
    try {
      input = await readJsonBody(req);
    } catch (error) {
      sendJson(res, error.status || 400, {
        ok: false,
        error_type: 'BAD_REQUEST',
        description: error.message,
      });
      return;
    }

    const initData = req.headers['x-telegram-init-data'];
    const verified = verifyInitData(initData, botToken, { maxAgeSeconds: maxAuthAgeSeconds });
    if (!verified.ok) {
      if (typeof logger.warn === 'function') {
        logger.warn('Отклонены данные Telegram Mini App', { reason: verified.reason });
      }
      sendJson(res, 401, {
        ok: false,
        error_type: 'AUTH',
        description: 'Откройте приложение внутри Telegram заново.',
        parameters: { code: 'AUTH' },
      });
      return;
    }

    const ctx = { initData: { user: verified.user, auth_date: verified.authDate } };
    try {
      const result = await API_ROUTES[name](input, ctx);
      sendJson(res, 200, { ok: true, result });
    } catch (error) {
      if (error && error.name === 'EndpointError') {
        const code = error.parameters?.code;
        const forbiddenCodes = new Set([
          'NO_ACCESS',
          'FORBIDDEN',
          'ACCESS_NOT_CONFIGURED',
        ]);
        const status = code === 'AUTH' ? 401 : forbiddenCodes.has(code) ? 403 : 400;
        sendJson(res, status, {
          ok: false,
          error_type: 'ENDPOINT_ERROR',
          description: error.description ?? error.message,
          parameters: error.parameters ?? {},
        });
        return;
      }
      logger.error('Ошибка endpoint', name, error);
      sendJson(res, 500, {
        ok: false,
        error_type: 'INTERNAL',
        description: 'Внутренняя ошибка сервера',
      });
    }
  }

  async function handleWebhook(req, res) {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error_type: 'METHOD_NOT_ALLOWED' });
      return;
    }

    if (
      !webhookSecret ||
      !safeEqual(req.headers['x-telegram-bot-api-secret-token'], webhookSecret)
    ) {
      sendJson(res, 401, { ok: false, error_type: 'AUTH' });
      return;
    }

    let update;
    try {
      update = await readJsonBody(req);
    } catch (error) {
      sendJson(res, error.status || 400, { ok: false, error_type: 'BAD_REQUEST' });
      return;
    }

    try {
      if (update.message) {
        await messageHandler(update.message, { update });
      }
    } catch (error) {
      // Отвечаем 200, чтобы Telegram не зациклил повторную доставку.
      logger.error('Ошибка обработки обновления', error);
    }
    sendJson(res, 200, { ok: true });
  }

  async function handleRequest(req, res) {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      sendText(res, 400, 'Некорректный URL');
      return;
    }

    if (req.method === 'GET' && (pathname === '/healthz' || pathname === '/health')) {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (pathname.startsWith('/api/')) {
      const name = pathname.slice('/api/'.length);
      if (!Object.prototype.hasOwnProperty.call(API_ROUTES, name)) {
        sendJson(res, 404, { ok: false, error_type: 'NOT_FOUND', description: 'Нет такого метода' });
        return;
      }
      await handleApi(req, res, name);
      return;
    }

    if (pathname === '/telegram/webhook') {
      await handleWebhook(req, res);
      return;
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      serveStatic(req, res, pathname);
      return;
    }

    sendText(res, 405, 'Метод не поддерживается');
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      logger.error('Необработанная ошибка HTTP', error);
      if (!res.headersSent) sendJson(res, 500, { ok: false, error_type: 'INTERNAL' });
      else res.end();
    });
  });

  return {
    server,
    close: async () => {
      await new Promise((resolve) => server.close(() => resolve()));
      closeDatabase();
    },
  };
}

export async function start() {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  if (!process.env.BOT_TOKEN) throw new Error('BOT_TOKEN не задан');
  if (!process.env.WEBHOOK_SECRET) throw new Error('WEBHOOK_SECRET не задан');

  const dbPath = process.env.DB_PATH || path.join(process.env.DATA_DIR || './data', 'coffee.sqlite');
  const { server, close } = createCoffeeServer({ dbPath });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  console.log(`Coffee Mini App слушает http://${host}:${port}, база: ${dbPath}`);
  startScheduler();

  const shutdown = async () => {
    try {
      await close();
    } finally {
      process.exit(0);
    }
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  start().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
